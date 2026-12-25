import { useEffect, useRef } from 'react'
import { touch } from '@/core/device'
import { budget } from '@/core/budget'
import { events } from '@/core/events'
import { clock, registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { VehicleState } from '@/core/types'
import { CIRCUIT_LENGTH, districtAt, type District } from '@/world/layout'
import { clockTime, gearName, lapTime, runningTime, signed, speedIn, speedUnit } from '../format'
import { surface } from './canvas'
import { drawDamage, drawG, drawTraces, hitZone, resetTraces, totalG, zones } from './gauges'
import { carTrouble, shiftPrompt, type Tone } from './messages'
import { drawCircuitMap, drawCityMap } from './minimap'
import { drawTach, shiftState } from './tach'
import { Timing } from './timing'
import { Quaternion, Vector3 } from 'three'

const DISTRICT: Record<District, string> = { downtown: 'Downtown', residential: 'Westside', waterfront: 'Harbour front', park: 'The parkway', oldtown: 'Old town' }
const ROWS = 8
/** rows of the driver list left on a phone: whoever is ahead, the player, whoever is behind */
const NEAR = 3

/** Writes to the DOM only when the text really changed. */
class Text {
  private last = ''
  private n = NaN
  constructor(private el: HTMLElement) {}
  set(s: string) { if (s !== this.last) { this.last = s; this.el.textContent = s } }
  /** for figures: the string is only built when the rounded number moves */
  num(v: number, make: (n: number) => string = String) { if (v !== this.n) { this.n = v; this.set(make(v)) } }
}
const flag = (el: HTMLElement, name: string, v: string) => { if (el.dataset[name] !== v) el.dataset[name] = v }

const timing = new Timing(CIRCUIT_LENGTH)
const local = new Vector3(), inv = new Quaternion()
let flash: { text: string; tone: Tone; until: number } | null = null
const say = (text: string, tone: Tone, seconds: number) => { flash = { text, tone, until: clock.real + seconds } }

function attach(root: HTMLElement) {
  const $ = <T extends HTMLElement = HTMLElement>(k: string) => root.querySelector<T>(`[data-r="${k}"]`)!
  const t = (k: string) => new Text($(k)), cv = (k: string) => $<HTMLCanvasElement>(k)
  const gear = t('gear'), gearEl = $('gear'), speed = t('speed'), unit = t('unit'), g = t('g'), prompt = t('prompt'), promptEl = $('prompt')
  const abs = $('abs'), tc = $('tc'), msg = t('msg'), msgEl = $('msg'), lamps = $('lamps'), boostEl = $('boost'), lap = t('lap'), pos = t('pos'), of = t('of')
  const now = t('now'), delta = t('delta'), deltaEl = $('delta'), last = t('last'), best = t('best')
  const sect = [0, 1, 2].map((i) => ({ el: $(`s${i}`), text: t(`s${i}t`) }))
  const tower = Array.from({ length: ROWS }, (_, i) => { const li = $(`row${i}`); return { li, pos: new Text(li.children[0] as HTMLElement), name: new Text(li.children[1] as HTMLElement), gap: new Text(li.children[2] as HTMLElement) } })
  const place = t('place'), when = t('when')
  const wear = (['engine', 'gearbox', 'radiator', 'steering', 'aero'] as const).map((k) => ({ k, li: $(`w-${k}`), text: t(`w-${k}-v`) }))
  const tach = cv('tach'), traces = cv('traces'), gm = cv('gmeter'), map = cv('map'), car = cv('car')
  let slow = 0, wasBody = 1, frame = 0

  // the light car models have no instruments of their own, and on a phone nobody could read them
  const noDials = touch || budget().lightCars
  const pct = (n: number) => `${n}%`
  return (dt: number) => {
    const { phase, mode, units, cameraMode } = useGame.getState(), race = runtime.race, racing = mode === 'race'
    flag(root, 'phase', phase); flag(root, 'mode', mode); flag(root, 'view', noDials && cameraMode === 'cockpit' ? 'hood' : cameraMode)
    // Start lights: one more lamp for each count, all out to go.
    flag(lamps, 'n', race.countdown > 0 ? String(4 - race.countdown) : race.countdown === 0 && phase === 'racing' ? 'go' : '0')
    const v = runtime.player
    if (!v || phase === 'finished' || phase === 'grid') { if (phase !== 'racing') { msg.set(''); return } if (!v) return }

    const state = shiftState(v)
    // the car's own cluster is too small to read on a phone
    if (noDials || cameraMode !== 'cockpit') drawTach(surface(tach), v, dt, clock.real)
    gear.num(v.gear, gearName); flag(gearEl, 'shift', String(state)); flag(gearEl, 'busy', v.shifting > 0 ? '1' : '0')
    speed.num(Math.round(speedIn(v.speed, units))); unit.set(speedUnit(units))
    flag(boostEl, 'on', v.spec.engine.turboLag > 0 ? '1' : '0')
    const p = shiftPrompt(v, state === 2, dt)
    // on glass the shift button itself lights up, and the driver's own diagrams make room for the pedals
    if (touch) flag(root, 'ask', String(p))
    else {
      prompt.set(p > 0 ? 'Shift up' : p < 0 ? 'Shift down' : ''); flag(promptEl, 'on', p ? '1' : '0')
      drawTraces(surface(traces), v, dt)
      drawG(surface(gm), v, dt); g.num(Math.round(totalG() * 10), tenth)
    }
    flag(abs, 'on', v.absActive ? '1' : v.assists.abs ? '0' : 'off'); flag(tc, 'on', v.tcActive ? '1' : v.assists.tc ? '0' : 'off')
    if (!touch || frame++ % 3 === 0) { if (racing) drawCircuitMap(surface(map)); else drawCityMap(surface(map)) }

    if (racing && phase === 'racing') {
      const me = entryOf(v.id)
      now.num(Math.floor(race.lapTime * 10), fromTenths)
      if (me) {
        timing.update(me.lap, race.sector, me.s, race.lapTime, me.lastLap, me.bestLap)
        pos.num(me.position); of.num(race.entries.length); lap.num(me.lap * 100 + race.laps, lapOf)
        const d = Number.isNaN(timing.delta) ? NaN : Math.round(timing.delta * 100)
        if (Number.isNaN(d)) delta.set(''); else delta.num(d, hundredths)
        flag(deltaEl, 'tone', d < 0 ? 'good' : 'bad')
      }
    }

    // Everything that a person cannot read faster than this anyway.
    slow -= clock.paused ? 0 : dt
    if (slow > 0) return
    slow = 0.12
    const whole = touch && unhurt(v)
    if (touch) flag(root, 'hurt', whole ? '0' : '1')
    if (!whole) drawDamage(surface(car), v)
    for (const w of wear) { const h = Math.round(v.damage[w.k] * 100); flag(w.li, 'on', h < 97 ? (h < 45 ? '2' : '1') : '0'); w.text.num(h, pct) }
    if (v.damage.body > wasBody) zones.fill(0)
    wasBody = v.damage.body
    if (racing) {
      const me = entryOf(v.id)
      if (me) {
        last.num(me.lastLap, lapTime); best.num(me.bestLap, lapTime)
        for (let i = 0; i < 3; i++) { sect[i].text.num(Math.round(timing.sectors[i] * 10), sectorText); flag(sect[i].el, 'mark', race.sector === i && timing.sectors[i] === 0 ? 'now' : timing.marks[i]) }
        const from = Math.max(0, Math.min(race.entries.indexOf(me) - 1, race.entries.length - NEAR))
        for (let i = 0; i < ROWS; i++) {
          const e = race.entries[i], r = tower[i]
          flag(r.li, 'who', !e ? 'none' : e === me ? 'me' : 'rival')
          if (touch) flag(r.li, 'near', i >= from && i < from + NEAR ? '1' : '0')
          if (!e) continue
          r.pos.num(i + 1); r.name.set(e.name)
          r.gap.set(e === me ? '' : race.time < 3 ? '' : signed(e.gap - me.gap, 1))
        }
      }
    } else {
      place.set(DISTRICT[districtAt(v.position.x, v.position.z)])
      when.set(`${clockTime(runtime.env.time)}  ${Math.round(runtime.env.temperature)} °C`)
    }
    const trouble = carTrouble(v), shown = race.wrongWay && racing ? WRONG : trouble?.tone === 'stop' ? trouble : flash && clock.real < flash.until ? flash : trouble
    msg.set(shown?.text ?? ''); flag(msgEl, 'tone', shown?.tone ?? 'none')
  }
}
const unhurt = ({ damage: d }: VehicleState) => d.body > 0.97 && d.engine > 0.97 && d.steering > 0.97 && d.detached.length === 0 && !d.blown.includes(true) && !d.wheelOff.includes(true) && !zones.some((z) => z > 0.04)
const WRONG = { text: 'Wrong way', tone: 'stop' as Tone }
const tenth = (n: number) => (n / 10).toFixed(1)
const fromTenths = (n: number) => runningTime(n / 10 + 0.001)
const hundredths = (n: number) => signed(n / 100)
const sectorText = (n: number) => (n > 0 ? (n / 10).toFixed(1) : '')
const lapOf = (n: number) => `Lap ${Math.floor(n / 100)} of ${n % 100}`
const entryOf = (id: string) => { const e = runtime.race.entries; for (let i = 0; i < e.length; i++) if (e[i].id === id) return e[i]; return undefined }
const isMe = (v: { vehicleId: string }) => v.vehicleId === runtime.playerId
const me = (): VehicleState | undefined => runtime.player

export function Hud() {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    timing.reset(); zones.fill(0); resetTraces(); flash = null
    const offs = [
      registerSystem('ui', attach(root.current!)),
      events.on('session:start', () => { timing.reset(); zones.fill(0); resetTraces(); flash = null }),
      events.on('collision', (e) => {
        const v = me()
        if (!v || !isMe(e) || e.energy < 600 || e.other === 'ground') return
        local.set(e.x, e.y, e.z).sub(v.position).applyQuaternion(inv.copy(v.quaternion).invert())
        hitZone(v, local.x, local.z, e.energy)
      }),
      events.on('race:lap', (e) => { if (isMe(e) && e.best && e.lap > 1) say(`Best lap ${lapTime(e.time)}`, 'good', 4) }),
      events.on('race:falsestart', (e) => { if (isMe(e)) say(`False start. ${e.penalty} seconds added`, 'stop', 4) }),
      events.on('stall', (e) => { if (isMe(e)) say(me()?.transmission === 'manual' ? 'Stalled. Press the clutch, then accelerate' : 'Stalled. Accelerate to restart', 'warn', 4) }),
      events.on('shift', (e) => {
        const v = me()
        if (!v || !isMe(e) || !e.missed || v.transmission === 'manual' || e.to >= e.from) return
        say(e.to < 0 ? 'Stop before you reverse' : `Too fast for ${gearName(e.to)}. Brake first`, 'warn', 1.8)
      }),
      events.on('grind', (e) => { if (isMe(e)) say('Press the clutch before you change gear', 'warn', 2.5) }),
    ]
    return () => offs.forEach((off) => off())
  }, [])
  return (
    <div className="hud" ref={root} data-phase="grid" data-mode="race" aria-hidden>
      <div className="hud-tl race-only">
        <div className="hud-pos"><b data-r="pos">1</b><span>of <i data-r="of">1</i></span></div>
        <div className="hud-lap" data-r="lap">Lap 1</div>
        <ol className="tower">{Array.from({ length: ROWS }, (_, i) => <li key={i} data-r={`row${i}`} data-who="none"><i /><span /><b className="mono" /></li>)}</ol>
      </div>
      <div className="hud-tl roam-only"><div className="hud-place" data-r="place" /><div className="hud-when mono" data-r="when" /></div>
      <div className="hud-tr race-only">
        <div className="hud-now mono" data-r="now">0:00.0</div>
        <div className="hud-delta mono" data-r="delta" />
        <div className="hud-sectors">{[0, 1, 2].map((i) => <span key={i} data-r={`s${i}`} data-mark="none"><i className="mono" data-r={`s${i}t`} /></span>)}</div>
        <dl><dt>Last</dt><dd className="mono" data-r="last">–</dd><dt>Best</dt><dd className="mono" data-r="best">–</dd></dl>
      </div>
      <div className="hud-top"><div className="hud-lamps" data-r="lamps" data-n="0"><i /><i /><i /></div><div className="hud-msg" data-r="msg" data-tone="none" /></div>
      <div className="hud-bl">
        <canvas className="hud-map" data-r="map" />
        <div className="hud-car">
          <canvas data-r="car" />
          <ul>{([['engine', 'Engine'], ['gearbox', 'Gearbox'], ['radiator', 'Radiator'], ['steering', 'Steering'], ['aero', 'Aero']] as const).map(([k, name]) => <li key={k} data-r={`w-${k}`} data-on="0">{name}<b className="mono" data-r={`w-${k}-v`} /></li>)}</ul>
        </div>
      </div>
      <div className="hud-br">
        <div className="hud-side">
          <div className="hud-g"><canvas data-r="gmeter" /><span><b className="mono" data-r="g">0.0</b> g</span></div>
          <div className="hud-traces"><canvas data-r="traces" /><p><i className="thr">Throttle</i><i className="brk">Brake</i><i className="clu">Clutch</i></p></div>
        </div>
        <div className="hud-tach">
          <canvas data-r="tach" />
          <div className="hud-prompt" data-r="prompt" data-on="0" />
          <b className="hud-gear" data-r="gear">N</b>
          <span className="hud-boost" data-r="boost" data-on="0">Boost</span><span className="hud-clutch">Clutch</span>
          <div className="hud-speed"><b className="mono" data-r="speed">0</b><small data-r="unit">km/h</small></div>
          <span className="lamp abs" data-r="abs" data-on="0">ABS</span><span className="lamp tc" data-r="tc" data-on="0">TC</span>
        </div>
      </div>
    </div>
  )
}
