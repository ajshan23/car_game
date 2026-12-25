import { useEffect } from 'react'
import { view } from '@/camera/view'
import { events } from '@/core/events'
import { registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { CameraMode, VehicleControls } from '@/core/types'
import { physics } from '@/physics/index'
import { ACTION_OF, PAD, type Action } from './bindings'
import { PedalLogic, footLimit, slewPedal } from './pedals'
import { resetPlayer } from './reset'
import { Rumble } from './rumble'
import { SteeringFilter } from './steering'
import { letGo, thumbs } from './touch'

const CAMERAS: CameraMode[] = ['chase', 'chaseFar', 'hood', 'cockpit', 'cinematic']
const deadzone = (v: number, d: number) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d))
const larger = (a: number, b: number) => (Math.abs(b) > Math.abs(a) ? b : a)
const drives = (p: string) => p === 'grid' || p === 'racing' || p === 'roaming'

/** Keyboard, gamepad and thumbs to the player's car. Runs in the input phase, also while paused so pause can be undone. */
class PlayerInput {
  private readonly held = new Set<Action>()
  private readonly codes = new Set<string>()
  private readonly edges: Action[] = []
  private readonly padWas: boolean[] = []
  private readonly steering = new SteeringFilter()
  private readonly pedals = new PedalLogic()
  private readonly rumble = new Rumble()
  private go = 0
  private stop = 0
  private hand = 0
  private clutch = 0
  private lights = false
  private carId = ''
  private active = false
  private readonly c: Partial<VehicleControls> = {}

  readonly down = (e: KeyboardEvent) => {
    const a = ACTION_OF.get(e.code), g = useGame.getState()
    if (!a || e.defaultPrevented || !drives(g.phase) || e.metaKey || e.altKey) return
    const t = e.target as HTMLElement | null
    if (g.paused && a !== 'pause') return
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && a !== 'pause') return
    e.preventDefault()
    if (e.repeat) return
    this.codes.add(e.code)
    this.held.add(a); this.edges.push(a)
  }
  readonly up = (e: KeyboardEvent) => {
    const a = ACTION_OF.get(e.code)
    if (!a) return
    this.codes.delete(e.code)
    // another key for the same action may still be down
    for (const c of this.codes) if (ACTION_OF.get(c) === a) return
    this.held.delete(a)
  }
  readonly release = () => { this.held.clear(); this.codes.clear(); this.edges.length = 0; letGo() }

  private button(p: Gamepad | null, i: number): boolean { return !!p?.buttons[i]?.pressed }
  private pressed(p: Gamepad | null, i: number): boolean { const now = this.button(p, i), edge = now && !this.padWas[i]; this.padWas[i] = now; return edge }

  readonly update = (dt: number) => {
    const g = useGame.getState(), car = runtime.player
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : null
    let pad: Gamepad | null = null
    if (pads) for (const p of pads) if (p?.connected && p.mapping === 'standard') { pad = p; break }

    if (!drives(g.phase) || !car) {
      if (this.active && car && g.phase !== 'finished') physics.setControls(car.id, { throttle: 0, brake: 0, steer: 0, horn: false, clutch: 0 })
      this.active = false; this.release(); view.lookBack = false
      return
    }
    if (!this.active || this.carId !== car.id) {
      this.active = true; this.carId = car.id
      this.steering.reset(); this.go = this.stop = this.hand = this.clutch = 0
      this.lights = runtime.env.night > 0.25 || runtime.env.fog > 0.45 || runtime.env.rain > 0.3
    }

    for (let i = 0; i < thumbs.taps.length; i++) this.edges.push(thumbs.taps[i])
    thumbs.taps.length = 0
    let shift: 0 | 1 | -1 = 0, gear: number | null = null
    for (let i = 0; i < this.edges.length; i++) {
      const a = this.edges[i]
      if (a === 'pause') { g.set({ paused: !useGame.getState().paused }); continue }
      if (a === 'shiftUp') shift = 1
      else if (a === 'shiftDown') shift = -1
      else if (a === 'neutral') gear = 0
      else if (a === 'reverse') gear = -1
      else if (a.startsWith('gear')) gear = Number(a[4])
      else this.command(a, g.cameraMode)
    }
    this.edges.length = 0
    if (useGame.getState().paused) { for (let i = 0; i < 17; i++) this.padWas[i] = this.button(pad, i); return }

    if (pad) {
      if (this.pressed(pad, PAD.shiftUp)) shift = 1
      if (this.pressed(pad, PAD.shiftDown)) shift = -1
      if (this.pressed(pad, PAD.camera)) this.command('camera', g.cameraMode)
      if (this.pressed(pad, PAD.lights)) this.command('lights', g.cameraMode)
      if (this.pressed(pad, PAD.reset)) this.command('reset', g.cameraMode)
    }

    const h = this.held, foot = footLimit(car)
    // a thumb on glass feels as little of the tyres as a finger on a key, so it gets the same foot
    this.go = slewPedal(this.go, h.has('throttle') || thumbs.throttle > 0, dt, 5.5, 9, h.has('throttle') ? foot : Math.min(foot, thumbs.throttle))
    this.stop = slewPedal(this.stop, h.has('brake') || thumbs.brake > 0, dt, 6, 10, h.has('brake') ? 1 : thumbs.brake)
    this.hand = slewPedal(this.hand, h.has('handbrake') || thumbs.handbrake, dt, 12, 12)
    this.clutch = slewPedal(this.clutch, h.has('clutch') || thumbs.clutch, dt, 9, 3.2)
    const go = Math.max(this.go, pad ? deadzone(pad.buttons[PAD.throttle]?.value ?? 0, 0.04) : 0), stop = Math.max(this.stop, pad ? deadzone(pad.buttons[PAD.brake]?.value ?? 0, 0.04) : 0)
    const keys = (h.has('left') ? 1 : 0) - (h.has('right') ? 1 : 0), stick = larger(pad ? -deadzone(pad.axes[0] ?? 0, 0.1) : 0, deadzone(thumbs.steer, 0.05))
    // a gentle curve gives the stick resolution around the centre
    const analog = keys === 0 && (stick !== 0 || thumbs.steering)

    // settings may change while a car is on the road
    if (car.transmission !== g.transmission) car.transmission = g.transmission
    if (car.assists.abs !== g.assists.abs || car.assists.tc !== g.assists.tc || car.assists.stability !== g.assists.stability || car.assists.autoClutch !== g.assists.autoClutch) Object.assign(car.assists, g.assists)

    const p = this.pedals.update(car, go, stop, dt, g.phase !== 'grid')
    const c = this.c
    c.throttle = p.throttle; c.brake = p.brake
    c.steer = this.steering.update(car, analog ? Math.sign(stick) * Math.pow(Math.abs(stick), 1.45) : keys, analog, dt)
    c.handbrake = Math.max(this.hand, this.button(pad, PAD.handbrake) ? 1 : 0)
    c.clutch = Math.max(this.clutch, this.button(pad, PAD.clutch) ? 1 : 0)
    c.horn = h.has('horn') || this.button(pad, PAD.horn)
    c.headlights = this.lights
    c.shift = shift
    c.gearRequest = gear ?? p.gearRequest
    physics.setControls(car.id, c)
    view.lookBack = h.has('lookBack') || this.button(pad, PAD.lookBack)
    this.rumble.update(pad, car, dt)
  }

  private command(a: Action, camera: CameraMode) {
    const g = useGame.getState(), car = runtime.player
    if (a === 'camera') g.set({ cameraMode: CAMERAS[(CAMERAS.indexOf(camera) + 1) % CAMERAS.length] })
    else if (a === 'lights') this.lights = !this.lights
    else if (a === 'reset') { this.steering.reset(); resetPlayer() }
    else if (a === 'ignition' && car) events.emit('ignition', { vehicleId: car.id, on: !car.engineOn })
    else if (a === 'abs') g.set({ assists: { ...g.assists, abs: !g.assists.abs } })
    else if (a === 'tc') g.set({ assists: { ...g.assists, tc: !g.assists.tc } })
    else if (a === 'esc') g.set({ assists: { ...g.assists, stability: !g.assists.stability } })
  }

  mount(): () => void {
    addEventListener('keydown', this.down); addEventListener('keyup', this.up); addEventListener('blur', this.release)
    const off = [registerSystem('input', this.update), this.rumble.listen()]
    return () => {
      removeEventListener('keydown', this.down); removeEventListener('keyup', this.up); removeEventListener('blur', this.release)
      off.forEach((f) => f())
    }
  }
}

export function InputSystem() {
  useEffect(() => new PlayerInput().mount(), [])
  return null
}
