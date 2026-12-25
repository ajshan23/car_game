import { Quaternion, Vector3 } from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { aftermath, snapAftermath } from '../src/camera/aftermath'
import { chase, snapChase } from '../src/camera/chase'
import { createPose } from '../src/camera/pose'
import { POSTS, spanned, standClear } from '../src/camera/roadside'
import { trackside, resetTrackside } from '../src/camera/trackside'
import { SUPERCARS } from '../src/cars/specs'
import { runtime } from '../src/core/runtime'
import type { VehicleState } from '../src/core/types'
import { resetPlayer } from '../src/input/reset'
import { physics } from '../src/physics/index'
import { distanceIn, gapText, thousands } from '../src/ui/format'
import { INK, type Surface } from '../src/ui/hud/canvas'
import { PassFeed } from '../src/ui/hud/passes'
import { drawRingMap } from '../src/ui/hud/ringmap'
import { GANTRIES, HIGHWAY_LENGTH, LANES, OVERPASSES, deltaH, highwayHere, highwayPos, highwayY, highwayYaw, onHighway } from '../src/world/highway/layout'
import { arena, surfaceHeight } from '../src/world/layout'

/** As much of a car as cameras, map and reset key look at. */
const place = (v: VehicleState, s: number, lat: number, dir: 1 | -1 = 1, speed = 0) => {
  const p = highwayPos(s, lat, { x: 0, z: 0 }), yaw = highwayYaw(s, dir)
  v.position.set(p.x, surfaceHeight(p.x, p.z), p.z); v.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), yaw); v.velocity.set(Math.sin(yaw) * speed, 0, Math.cos(yaw) * speed); v.speed = speed
}
const make = (id: string) => ({
  id, spec: SUPERCARS.meridian, position: new Vector3(), quaternion: new Quaternion(), velocity: new Vector3(), angularVelocity: new Vector3(), speed: 0, longG: 0, latG: 0, upsideDown: false, airborne: false,
  damage: { engine: 1, steering: 1, gearbox: 1, wheelOff: [false, false, false, false], blown: [false, false, false, false] },
}) as unknown as VehicleState

describe('figures', () => {
  it('group thousands and follow the units', () => {
    expect([0, 999, 1000, 12345.4, 1234567].map(thousands)).toEqual(['0', '999', '1,000', '12,345', '1,234,567'])
    expect(gapText(0.62, 'kmh')).toBe('0.6 m'); expect(gapText(0.62, 'mph')).toBe('2.0 ft')
    expect(distanceIn(1609.344, 'mph')).toBe(1); expect(distanceIn(2500, 'kmh')).toBe(2.5)
  })
})

describe('the line about overtaking', () => {
  const pass = (f: PassFeed, now: number, close: boolean, points: number, gap = 0.6) => { f.pass({ gap, close, points }, 'kmh', now); f.update(now) }
  it('names a close pass, is quieter about others, and goes out by itself', () => {
    const f = new PassFeed()
    f.update(10); expect(f.on).toBe(false)
    pass(f, 10, true, 180); expect([f.on, f.tone, f.text, f.points]).toEqual([true, 'close', 'Close pass 0.6 m', '+180'])
    f.update(12); expect(f.on).toBe(false); expect(f.text).toBe('Close pass 0.6 m')
    pass(f, 20, false, 50); expect([f.tone, f.text, f.points]).toEqual(['quiet', 'Passed', '+50'])
  })
  it('counts up what happens within a moment instead of changing its mind', () => {
    const f = new PassFeed()
    pass(f, 10, false, 50); pass(f, 10.5, true, 200); expect([f.tone, f.text, f.points]).toEqual(['close', '2 passed, 1 close', '+250'])
    pass(f, 11.1, false, 1000); expect([f.text, f.points]).toEqual(['3 passed, 1 close', '+1,250'])
    pass(f, 12.5, true, 100); pass(f, 12.6, true, 100); expect(f.text).toBe('2 close passes')
  })
  it('lets nothing talk over a lost streak, but shows afterwards what was passed meanwhile', () => {
    const f = new PassFeed()
    pass(f, 10, true, 100); f.bust(10.2); f.update(10.2); expect([f.tone, f.text, f.points]).toEqual(['bust', 'Streak lost', ''])
    pass(f, 11, true, 300); expect(f.tone).toBe('bust')
    f.update(11.7); expect([f.tone, f.points]).toEqual(['close', '+300'])
    f.reset(); f.update(11.8); expect(f.on).toBe(false)
  })
})

describe('roadside cameras', () => {
  it('never stand in a bridge, a pier or a gantry, and stay near where they were wanted', () => {
    for (let s = 0; s < HIGHWAY_LENGTH; s += 2.5) for (const [lat] of POSTS) {
      const at = standClear(s, lat)
      expect(Math.abs(deltaH(s, at))).toBeLessThan(25)
      // the deck runs askew, so what counts is its edge this far from the middle, whichever way it leans; the piers are no longer than the deck is wide
      for (const o of OVERPASSES) expect(Math.abs(deltaH(o.s, at))).toBeGreaterThan(o.hw / Math.cos(o.skew) + Math.abs(Math.tan(o.skew) * lat) + 2.9)
      for (const g of GANTRIES) expect(Math.abs(deltaH(g.s, at))).toBeGreaterThan(3.9)
    }
  })
  it('know when something spans the road before them, in both directions and across the start of the ring', () => {
    const o = OVERPASSES[0].s
    expect(spanned(o - 50, o + 50)).toBe(true); expect(spanned(o + 50, o - 50)).toBe(true); expect(spanned(o + 5, o + 60)).toBe(false)
    expect(spanned(HIGHWAY_LENGTH - 30, 20)).toBe(false)
  })
})

describe('the map of the ring', () => {
  const car = (id: string, s: number, lat: number, dir: 1 | -1 = 1) => { const v = make(id); place(v, s, lat, dir); runtime.vehicles.set(id, v) }
  it('is drawn without the city, with every car near by in the ink of its direction', () => {
    const inks: string[] = []
    // node has no document: painting the city's canvas would throw
    const ctx = new Proxy({} as Record<string, unknown>, { get: (o, k: string) => (k in o ? o[k] : () => { if (k === 'fill') inks.push(o.fillStyle as string) }), set: (o, k: string, v) => { o[k] = v; return true } })
    car('me', 3000, LANES[2]); car('a', 3060, LANES[1]); car('b', 2950, LANES[0]); car('c', 3100, -LANES[1], -1); car('far', 6000, LANES[0])
    runtime.playerId = 'me'
    for (const w of [94, 248]) {
      inks.length = 0
      drawRingMap({ ctx: ctx as unknown as CanvasRenderingContext2D, w, h: w, dpr: 1, u: 1 } satisfies Surface)
      expect(inks.filter((i) => i === INK.chalk)).toHaveLength(2); expect(inks.filter((i) => i === INK.cold)).toHaveLength(1); expect(inks.filter((i) => i === INK.sodium)).toHaveLength(2)
    }
    runtime.vehicles.clear(); runtime.playerId = ''
  })
})

describe('on the live ring', () => {
  beforeAll(() => { arena.highway = true })
  afterAll(() => { arena.highway = false })
  const DT = 1 / 60

  it('the view after the run goes on from the chase camera and settles above the traffic, looking at the car', () => {
    const car = make('p'), pose = createPose(), was = new Vector3(), look = new Vector3()
    place(car, 3000, LANES[1], 1, 40); snapChase(car, false)
    for (let i = 0; i < 60; i++) chase(pose, car, false, false, DT)
    was.copy(pose.pos); const quat = pose.quat.clone()
    expect(snapAftermath(pose, car)).toBe(true)
    aftermath(pose, car, DT)
    expect(pose.pos.distanceTo(was)).toBeLessThan(0.1); expect(pose.quat.angleTo(quat)).toBeLessThan(0.01)
    for (let i = 0; i < 60 * 8; i++) { was.copy(pose.pos); aftermath(pose, car, DT); expect(pose.pos.distanceTo(was)).toBeLessThan(0.12) }
    expect(Math.hypot(pose.pos.x - car.position.x, pose.pos.z - car.position.z)).toBeCloseTo(9.2, 1); expect(pose.pos.y - car.position.y).toBeCloseTo(4.3, 1)
    look.set(0, 0, -1).applyQuaternion(pose.quat); expect(look.dot(was.copy(car.position).sub(pose.pos).normalize())).toBeGreaterThan(0.99)
    // from inside the car, or from the other end of a straight, it cannot glide
    pose.pos.copy(car.position).y += 1; expect(snapAftermath(pose, car)).toBe(false); pose.pos.x += 80; expect(snapAftermath(pose, car)).toBe(false)
  })
  it('roadside cameras follow a whole lap from beside or above the road, without changing every moment', () => {
    const car = make('p'), pose = createPose(), last = new Vector3(), here = highwayHere(); let cuts = 0, s = 0, t = 0
    resetTrackside()
    for (; s < HIGHWAY_LENGTH; s += 83 * DT, t += DT) {
      place(car, s, LANES[0], 1, 83); trackside(pose, car, DT)
      if (pose.pos.distanceTo(last) < 1e-6) continue
      cuts++; last.copy(pose.pos); onHighway(pose.pos.x, pose.pos.z, here)
      const over = pose.pos.y - highwayY(here.s)
      expect(Math.abs(here.lat) > 16.5 || over > 6).toBe(true); expect(over).toBeGreaterThan(2)
      for (const o of OVERPASSES) expect(Math.abs(deltaH(o.s, here.s))).toBeGreaterThan(o.hw + 2)
    }
    expect(cuts).toBeGreaterThan(10); expect(t / cuts).toBeGreaterThan(2.5)
  })
  it('the reset key finds the nearest lane of the own carriageway even without the session', () => {
    const car = make('p'), to = vi.spyOn(physics, 'teleport').mockImplementation(() => undefined)
    runtime.vehicles.set('p', car); runtime.playerId = 'p'
    place(car, 5000, -6, -1); resetPlayer()
    const [, pose] = to.mock.calls[0], here = onHighway(pose.x, pose.z, highwayHere())
    expect(here.lat).toBeCloseTo(LANES[0], 1); expect(here.s).toBeCloseTo(5000, 1); expect(pose.yaw).toBeCloseTo(highwayYaw(here.s), 3)
    to.mockRestore(); runtime.vehicles.clear(); runtime.playerId = ''
  })
})
