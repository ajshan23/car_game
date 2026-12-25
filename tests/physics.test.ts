import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { SUPERCARS, SUPERCAR_IDS } from '@/cars/specs'
import { events, type GameEvents } from '@/core/events'
import { FIXED_DT } from '@/core/loop'
import { mulberry32 } from '@/core/rng'
import { runtime } from '@/core/runtime'
import type { VehicleState } from '@/core/types'
import { PedalLogic, footLimit, slewPedal } from '@/input/pedals'
import { SteeringFilter } from '@/input/steering'
import { Simulation } from '@/physics/simulation'
import { CIRCUIT, roadSDF, surfaceHeight } from '@/world/layout'
import { OBSTACLES, PROPS } from '@/world/placements'

// up to a minute of simulated driving per test; the default 5 s of wall clock is not enough on a busy machine
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 })

const KMH = 3.6, RPM = 30 / Math.PI
/** `flat` is an endless proving ground, `city` the game's own map; both run the same simulation. */
const flat = new Simulation({ ground: 'flat' }), city = new Simulation()
const measured: Record<string, string> = {}

beforeAll(async () => { await flat.init(); await city.init() })
afterEach(() => { flat.reset(); city.reset(); Object.assign(runtime.env, { windX: 0, windZ: 0, wetness: 0, puddles: 0 }) })
const run = (sim: Simulation, seconds: number, each?: (t: number) => void | boolean) => {
  const n = Math.round(seconds / FIXED_DT)
  for (let i = 0; i < n; i++) { sim.step(FIXED_DT); if (each?.((i + 1) * FIXED_DT) === true) return (i + 1) * FIXED_DT }
  return seconds
}
const record = <K extends keyof GameEvents>(k: K) => { const got: GameEvents[K][] = [], off = events.on(k, (e) => got.push(e)); return { got, off } }
const within = (value: number, target: number, tolerance: number) => { expect(value).toBeGreaterThan(target * (1 - tolerance)); expect(value).toBeLessThan(target * (1 + tolerance)) }
const finite = (s: VehicleState) => [...s.position.toArray(), ...s.quaternion.toArray(), ...s.velocity.toArray(), s.rpm, ...s.wheels.flatMap((w) => [w.load, w.omega, w.hubY, w.tyreTemp, w.brakeTemp])].every(Number.isFinite)
runtime.env.windX = runtime.env.windZ = 0

describe.each(SUPERCAR_IDS)('%s against its data sheet', (id) => {
  const spec = SUPERCARS[id], T = spec.targets
  test('0-100 km/h with launch control', () => {
    const s = flat.spawnVehicle({ id: 'a', carId: id, kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'auto' })
    flat.setHold('a', true); flat.setControls('a', { throttle: 1 })
    run(flat, 1.5)
    expect(Math.abs(s.speed)).toBeLessThan(0.05)
    flat.setHold('a', false)
    const t = run(flat, 12, () => s.speed * KMH >= 100)
    measured[`${id} 0-100`] = `${t.toFixed(2)} s (target ${T.zeroTo100})`
    within(t, T.zeroTo100, 0.08)
  })
  test('top speed', () => {
    const s = flat.spawnVehicle({ id: 'a', carId: id, kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'auto', speed: 60 })
    flat.setControls('a', { throttle: 1 })
    run(flat, 75)
    const v = s.speed * KMH
    run(flat, 5)
    expect(Math.abs(s.speed * KMH - v)).toBeLessThan(1.5) // really settled
    measured[`${id} top`] = `${(s.speed * KMH).toFixed(1)} km/h (target ${T.topSpeedKmh})`
    within(s.speed * KMH, T.topSpeedKmh, 0.08)
  })
  test('100-0 km/h, measured from pressing the pedal', () => {
    const s = flat.spawnVehicle({ id: 'a', carId: id, kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'auto', speed: 101 / KMH })
    run(flat, 3, () => s.speed * KMH <= 100)
    const z = s.position.z
    flat.setControls('a', { brake: 1 })
    run(flat, 8, () => s.speed < 0.05)
    const d = s.position.z - z
    measured[`${id} 100-0`] = `${d.toFixed(2)} m (target ${T.brake100to0m})`
    within(d, T.brake100to0m, 0.08)
    expect(Math.abs(s.position.x)).toBeLessThan(0.3)
  })
  test('gears give the right speed at the redline', () => {
    for (let g = 2; g <= 5; g++) {
      const total = spec.gearbox.ratios[g - 1] * spec.gearbox.final, expected = (spec.engine.redline / RPM / total) * (spec.wheels.radiusR - 0.005)
      const s = flat.spawnVehicle({ id: 'a', carId: id, kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'sequential', speed: expected * 0.9 })
      flat.setControls('a', { gearRequest: g })
      run(flat, 0.3)
      flat.setControls('a', { throttle: 1 })
      run(flat, 30, () => s.rpm >= spec.engine.redline)
      expect(s.gear).toBe(g)
      // the tyre always slips a little under power, so take that out
      within(s.speed * (1 + Math.max(s.wheels[2].slipRatio, s.wheels[3].slipRatio)), expected, 0.025)
      flat.despawnVehicle('a')
    }
  })
  test('settles and then stands still, level or on the steepest grade', () => {
    let grade = 0, at = CIRCUIT[0]
    CIRCUIT.forEach((p, i) => { const d = Math.abs(CIRCUIT[(i + 2) % CIRCUIT.length].y - p.y) / 4; if (d > grade) { grade = d; at = p } })
    expect(grade).toBeGreaterThan(0.05)
    for (const [x, z, yaw] of [[-200, 390, 1.2], [at.x, at.z, Math.atan2(at.tx, at.tz)], [at.x, at.z, Math.atan2(at.tx, at.tz) + 1.2]]) {
      const s = city.spawnVehicle({ id: 'a', carId: id, kind: 'player', x, z, yaw, transmission: 'auto' })
      run(city, 2)
      const p = s.position.clone(); let vmax = 0
      run(city, 10, () => { vmax = Math.max(vmax, s.velocity.length()) })
      expect(s.position.distanceTo(p)).toBeLessThan(0.002)
      expect(vmax).toBeLessThan(0.005)
      // the origin sits on the ground plane between the axles
      expect(Math.abs(s.position.y - surfaceHeight(s.position.x, s.position.z))).toBeLessThan(0.03)
      expect(s.wheels.reduce((a, w) => a + w.load, 0)).toBeGreaterThan(spec.mass * 9.81 * 0.97)
    }
  })
})

test('stays finite and on the map through 60 s of random driving', () => {
  const rnd = mulberry32(99)
  for (const [i, id] of SUPERCAR_IDS.entries()) city.spawnVehicle({ id: `v${i}`, carId: id, kind: 'rival', x: -300 + i * 60, z: 390, yaw: 1.57, transmission: (['auto', 'sequential', 'manual'] as const)[i], assists: { abs: i !== 1, tc: i !== 1, stability: i === 0, autoClutch: i !== 2 } })
  city.setRaceBarriers(true)
  let next = 0
  run(city, 60, (t) => {
    if (t >= next) {
      next = t + 0.35
      for (let i = 0; i < 3; i++) city.setControls(`v${i}`, {
        throttle: rnd() < 0.65 ? 1 : rnd(), brake: rnd() < 0.2 ? rnd() : 0, steer: rnd() * 2 - 1, handbrake: rnd() < 0.1 ? 1 : 0, clutch: rnd() < 0.25 ? 1 : 0,
        shift: rnd() < 0.3 ? 1 : rnd() < 0.15 ? -1 : 0, gearRequest: rnd() < 0.05 ? Math.floor(rnd() * 9) - 1 : null,
      })
    }
    for (const v of runtime.vehicles.values()) {
      if (!finite(v)) throw new Error(`${v.id} went non-finite at ${t}`)
      if (Math.abs(v.position.x) > 502 || Math.abs(v.position.z) > 502 || v.position.y < -12 || v.position.y > 60 || v.velocity.length() > 130) throw new Error(`${v.id} left the world at ${t}: ${v.position.toArray()} ${v.velocity.toArray()}`)
    }
  })
})

describe('contacts', () => {
  test('50 km/h into the sea wall', () => {
    const v0 = 50 / KMH, m = SUPERCARS.meridian.mass
    const s = city.spawnVehicle({ id: 'a', carId: 'meridian', kind: 'player', x: -188, z: 436, yaw: 0, transmission: 'auto', speed: v0 })
    const c = record('collision')
    run(city, 1.2)
    c.off()
    const hits = c.got.filter((e) => e.other === 'static')
    expect(hits.length).toBeGreaterThan(0)
    const first = hits[0], total = hits.reduce((a, e) => a + e.impulse, 0), peak = Math.max(...hits.map((e) => e.impulse))
    measured['wall 50 km/h'] = `peak impulse ${peak.toFixed(0)} N·s, total ${total.toFixed(0)}, m·v ${(m * v0).toFixed(0)}, closing ${first.closing.toFixed(2)} m/s`
    expect(first.otherMaterial).toBe('stone')
    within(first.closing, v0, 0.06)
    // stops it and bounces it back a little: Δv between v and 1.35 v
    expect(peak / m).toBeGreaterThan(v0 * 0.9); expect(peak / m).toBeLessThan(v0 * 1.35)
    expect(first.nz).toBeLessThan(-0.95)
    expect(Math.abs(first.energy - (first.impulse * first.closing) / 2)).toBeLessThan(1)
    expect(s.velocity.length()).toBeLessThan(3.5)
  })
  test('a car leaning on a wall is silent', () => {
    city.spawnVehicle({ id: 'a', carId: 'stahl', kind: 'player', x: -188, z: 442.4, yaw: 0, transmission: 'auto', speed: 1.5 })
    run(city, 2)
    const c = record('collision')
    city.setControls('a', { throttle: 0.2 })
    run(city, 3)
    c.off()
    expect(c.got.length).toBeLessThan(3)
  })
  test('two cars conserve momentum and feel equal and opposite impulses', () => {
    const a = flat.spawnVehicle({ id: 'a', carId: 'meridian', kind: 'player', x: 0.5, z: -10, yaw: 0, speed: 20 })
    const b = flat.spawnVehicle({ id: 'b', carId: 'fulgor', kind: 'rival', x: 0, z: 10, yaw: Math.PI, speed: 15 })
    const ma = a.spec.mass, mb = b.spec.mass, c = record('collision')
    let before = 0, after = 0
    run(flat, 2, () => { const p = ma * a.velocity.z + mb * b.velocity.z; if (c.got.length === 0) before = p; else { after = p; return true } })
    c.off()
    // the tyres still push during that one step, hence not exactly zero
    expect(Math.abs(after - before)).toBeLessThan(0.01 * (ma * 20 + mb * 15))
    const ea = c.got.find((e) => e.vehicleId === 'a')!, eb = c.got.find((e) => e.vehicleId === 'b')!
    measured['head-on 72 vs 54 km/h'] = `momentum ${before.toFixed(0)} → ${after.toFixed(0)} N·s, impulse ${ea.impulse.toFixed(0)}, closing ${ea.closing.toFixed(1)} m/s`
    expect(ea.otherId).toBe('b'); expect(eb.otherId).toBe('a')
    expect(ea.impulse).toBeCloseTo(eb.impulse, 3)
    expect(ea.nz + eb.nz).toBeCloseTo(0, 5)
    expect(ea.nz).toBeLessThan(0)
    within(ea.closing, 35, 0.05)
  })
  test('a lamp post shears at speed and holds at walking pace', () => {
    // a lamp with a clear run-up and nothing else to hit behind it, from whichever side that is
    const solid = [...PROPS, ...OBSTACLES.map((o) => ({ ...o, r: Math.hypot(o.hx, o.shape === 'box' ? o.hz : 0) }))] as { x: number; z: number; r?: number }[]
    let lamp = PROPS[0], yaw = NaN
    for (const p of PROPS) if (p.kind === 'lamp' && Number.isNaN(yaw)) for (let a = 0; a < 6.28; a += 0.2) {
      const fx = Math.sin(a), fz = Math.cos(a), h = surfaceHeight(p.x, p.z)
      if ([-9, -6, -3, 3, 6, 9, 13].some((d) => Math.abs(surfaceHeight(p.x + fx * d, p.z + fz * d) - h) > 0.2)) continue
      if (solid.some((q) => { if (q === p) return false; const dx = q.x - p.x, dz = q.z - p.z, along = dx * fx + dz * fz, r = q.r ?? 0.5; return along > -11 - r && along < 15 + r && Math.abs(dx * fz - dz * fx) < 1.5 + r })) continue
      lamp = p; yaw = a; break
    }
    expect(yaw).not.toBeNaN()
    const behind = (d: number) => ({ x: lamp.x - Math.sin(yaw) * d, z: lamp.z - Math.cos(yaw) * d, yaw })
    const s = city.spawnVehicle({ id: 'a', carId: 'fulgor', kind: 'player', ...behind(6), speed: 25 })
    const h = record('prop:hit')
    run(city, 0.6)
    expect(h.got.some((e) => e.id === lamp.id)).toBe(true)
    expect(runtime.props[lamp.id].moved).toBe(true)
    expect(s.speed).toBeGreaterThan(18); expect(s.speed).toBeLessThan(24.8)
    city.reset()
    expect(runtime.props[lamp.id].moved).toBe(false)
    expect(runtime.props[lamp.id].x).toBe(lamp.x)
    h.got.length = 0
    const t = city.spawnVehicle({ id: 'a', carId: 'fulgor', kind: 'player', ...behind(3.2), speed: 1.2 })
    run(city, 1.5)
    h.off()
    expect(runtime.props[lamp.id].moved).toBe(false)
    expect(Math.hypot(t.position.x - lamp.x, t.position.z - lamp.z)).toBeGreaterThan(1.5)
  })
  test('traffic drives to its target, stops, and tumbles free when hit hard', () => {
    const s = city.spawnVehicle({ id: 't', carId: 'sedan', kind: 'traffic', fidelity: 'simple', x: -300, z: 393.5, yaw: Math.PI / 2 })
    run(city, 12, () => city.setTarget('t', 12, s.position.x + 12, 393.5))
    within(s.speed, 12, 0.05)
    expect(Math.abs(s.position.z - 393.5)).toBeLessThan(0.3)
    run(city, 4, () => city.setTarget('t', 0, s.position.x + 12, 393.5))
    expect(Math.abs(s.speed)).toBeLessThan(0.05)
    const p = s.position.clone()
    run(city, 5)
    expect(s.position.distanceTo(p)).toBeLessThan(0.02)
    const x = s.position.x
    city.spawnVehicle({ id: 'a', carId: 'fulgor', kind: 'player', x: x - 14, z: 393, yaw: Math.PI / 2, speed: 40 })
    let vmax = 0
    run(city, 1.5, () => { vmax = Math.max(vmax, s.velocity.length()) })
    expect(vmax).toBeGreaterThan(12)
    expect(s.position.x - x).toBeGreaterThan(6)
  })
})

describe('water', () => {
  const brakeFrom = (kmh: number) => {
    const s = flat.spawnVehicle({ id: 'a', carId: 'meridian', kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'auto', speed: kmh / KMH })
    flat.setControls('a', { brake: 1 })
    run(flat, 20, () => s.speed < 0.05)
    const d = s.position.z
    flat.despawnVehicle('a')
    return d
  }
  test('wet roads and standing water lengthen braking', () => {
    const dry = brakeFrom(130)
    runtime.env.wetness = 1
    const wet = brakeFrom(130)
    runtime.env.puddles = 1
    const flooded = brakeFrom(130)
    measured['130-0 km/h'] = `dry ${dry.toFixed(1)} m, wet ${wet.toFixed(1)} m, standing water ${flooded.toFixed(1)} m`
    expect(wet).toBeGreaterThan(dry * 1.25); expect(wet).toBeLessThan(dry * 1.8)
    expect(flooded).toBeGreaterThan(wet * 1.03)
  })
})

describe('three pedals', () => {
  const manual = (speed = 0) => flat.spawnVehicle({ id: 'a', carId: 'stahl', kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'manual', speed, assists: { autoClutch: false } })
  test('stalls when stopped in gear, restarts with the clutch down', () => {
    const s = manual(8), stall = record('stall')
    flat.setControls('a', { brake: 1 })
    run(flat, 3)
    stall.off()
    expect(stall.got.length).toBe(1)
    expect(s.engineOn).toBe(false); expect(s.rpm).toBeLessThan(50)
    flat.setControls('a', { clutch: 1 })
    run(flat, 1.2)
    expect(s.engineOn).toBe(true)
    within(s.rpm, s.spec.engine.idle, 0.15)
  })
  test('pulls away on the clutch and shifts cleanly with it', () => {
    const s = manual()
    run(flat, 1)
    expect(s.gear).toBe(0); expect(s.engineOn).toBe(true) // parked in neutral, idling
    flat.setControls('a', { clutch: 1, shift: 1 })
    run(flat, 0.4)
    expect(s.gear).toBe(1)
    const shift = record('shift'), grind = record('grind')
    // revs first, then let the pedal up through the bite
    flat.setControls('a', { throttle: 0.55 })
    run(flat, 0.35)
    run(flat, 1.6, (t) => flat.setControls('a', { clutch: Math.max(0, 0.75 - t * 0.5) }))
    expect(s.engineOn).toBe(true); expect(s.speed).toBeGreaterThan(5)
    flat.setControls('a', { clutch: 1, throttle: 0 })
    run(flat, 0.1)
    flat.setControls('a', { gearRequest: 2 })
    run(flat, 0.4)
    flat.setControls('a', { clutch: 0, throttle: 0.6 })
    run(flat, 1)
    shift.off(); grind.off()
    expect(s.gear).toBe(2)
    expect(shift.got).toEqual([{ vehicleId: 'a', from: 1, to: 2, missed: false }]); expect(grind.got.length).toBe(0)
  })
  test('grinds without the clutch and over-revs on a money shift', () => {
    const s = manual(45), shift = record('shift'), grind = record('grind')
    flat.setControls('a', { gearRequest: 6, clutch: 1 }); run(flat, 0.5)
    flat.setControls('a', { clutch: 0, throttle: 1 }); run(flat, 1)
    const from = s.gear
    flat.setControls('a', { gearRequest: 2 }); run(flat, 0.3)
    expect(s.gear).toBe(from); expect(grind.got.length).toBeGreaterThan(0); expect(shift.got.at(-1)!.missed).toBe(true)
    grind.got.length = 0
    flat.setControls('a', { throttle: 0, clutch: 1, gearRequest: 2 }); run(flat, 0.4)
    flat.setControls('a', { clutch: 0 })
    let peak = 0
    run(flat, 0.8, () => { peak = Math.max(peak, s.rpm) })
    shift.off(); grind.off()
    expect(peak).toBeGreaterThan(s.spec.engine.limiter * 1.07)
    expect(grind.got.length).toBeGreaterThan(0)
  })
})

describe('driving with keys', () => {
  test('holding the brake at rest reverses, the accelerator stops and drives on', () => {
    const s = flat.spawnVehicle({ id: 'a', carId: 'meridian', kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'sequential', speed: 8 }), pedals = new PedalLogic()
    const hold = (go: number, stop: number, seconds: number) => run(flat, seconds, () => { flat.setControls('a', pedals.update(s, go, stop, FIXED_DT, true)) })
    hold(0, 1, 4)
    expect(s.gear).toBe(-1); expect(s.speed).toBeLessThan(-3)
    hold(1, 0, 3)
    expect(s.gear).toBeGreaterThan(0); expect(s.speed).toBeGreaterThan(5)
  })
  test('quick pulls on the down paddle all count, also when one comes a moment too early', () => {
    const s = flat.spawnVehicle({ id: 'a', carId: 'meridian', kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'sequential', speed: 150 / KMH })
    run(flat, 0.1)
    const from = s.gear
    flat.setControls('a', { brake: 0.8 })
    for (let i = 0; i < 3; i++) { flat.setControls('a', { shift: -1 }); run(flat, 0.12) }
    run(flat, 1.5)
    expect(s.gear).toBe(from - 3)
    // one that can never be right is refused, and says so
    flat.despawnVehicle('a')
    const t = flat.spawnVehicle({ id: 'a', carId: 'meridian', kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'sequential', speed: 260 / KMH }), shift = record('shift')
    flat.setControls('a', { throttle: 1 }); for (let i = 0; i < 4; i++) flat.setControls('a', { shift: -1 }), run(flat, 0.02)
    run(flat, 3); shift.off()
    expect(shift.got.some((e) => e.missed)).toBe(true); expect(t.rpm).toBeLessThan(t.spec.engine.limiter * 1.05)
  })
  test('an automatic keeps the gear the driver picked', () => {
    const s = flat.spawnVehicle({ id: 'a', carId: 'meridian', kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'auto', speed: 120 / KMH })
    flat.setControls('a', { throttle: 0.3 }); run(flat, 2)
    const from = s.gear
    flat.setControls('a', { shift: -1 }); run(flat, 2)
    expect(s.gear).toBe(from - 1)
    run(flat, 8)
    expect(s.gear).toBeGreaterThanOrEqual(from)
  })
  test.each(SUPERCAR_IDS)('%s: with every aid on, a handbrake slide lasts while it is wanted and ends when it is not', (id) => {
    for (const speed of [16, 24]) {
      const s = flat.spawnVehicle({ id: 'a', carId: id, kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'sequential', speed }), wheel = new SteeringFilter()
      const slide = () => { const q = s.quaternion; return (-Math.atan2((1 - 2 * (q.y * q.y + q.z * q.z)) * s.velocity.x + 2 * (q.x * q.z - q.y * q.w) * s.velocity.z, Math.max(1, s.speed)) * 180) / Math.PI }
      let go = 0, held = 0, widest = 0, back = 0
      run(flat, 6, (t) => {
        go = slewPedal(go, true, FIXED_DT, 5.5, 9, footLimit(s))
        flat.setControls('a', { throttle: go, steer: wheel.update(s, t > 0.3 && t < 4 ? 1 : 0, false, FIXED_DT), handbrake: t > 0.6 && t < 1.1 ? 1 : 0 })
        const a = slide(); widest = Math.max(widest, a); if (t < 4 && a > 12) held += FIXED_DT; if (t > 4) back = Math.min(back, a)
      })
      expect(held).toBeGreaterThan(2.6); expect(widest).toBeLessThan(45); expect(back).toBeGreaterThan(-8); expect(Math.abs(slide())).toBeLessThan(3)
      flat.despawnVehicle('a')
    }
  })
  test.each(SUPERCAR_IDS)('%s: straightens after a bend without swinging the other way', (id) => {
    for (const kmh of [100, 160, 230]) {
      const s = flat.spawnVehicle({ id: 'a', carId: id, kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'sequential', speed: kmh / KMH }), wheel = new SteeringFilter()
      let into = 0, back = 0
      run(flat, 3.5, (t) => { flat.setControls('a', { throttle: 1, steer: wheel.update(s, t < 2 ? 1 : 0, false, FIXED_DT) }); if (t < 2) into = Math.max(into, s.angularVelocity.y); else back = Math.min(back, s.angularVelocity.y) })
      expect(into).toBeGreaterThan(0.28); expect(-back).toBeLessThan(into * 0.8); expect(Math.abs(s.angularVelocity.y)).toBeLessThan(0.03)
      flat.despawnVehicle('a')
    }
  })
  test.each(SUPERCAR_IDS)('%s: slides can be held on the keyboard and never end in a spin', (id) => {
    let total = 0, widest = 0, entries = 0
    for (const stab of [0.25, 0.35, 0.5]) for (const speed of [16, 20, 26]) {
      const s = flat.spawnVehicle({ id: 'a', carId: id, kind: 'player', x: 0, z: 0, yaw: 0, transmission: 'sequential', speed, assists: { stability: false, tc: false } })
      // second gear keeps the engine in its torque, as anyone drifting would
      flat.setControls('a', { gearRequest: 2 })
      const wheel = new SteeringFilter()
      let go = 0
      run(flat, 9, (t) => {
        const q = s.quaternion, side = (1 - 2 * (q.y * q.y + q.z * q.z)) * s.velocity.x + 2 * (q.x * q.z - q.y * q.w) * s.velocity.z
        const angle = (-Math.atan2(side, Math.max(1, s.speed)) * 180) / Math.PI
        // left held down throughout, a stab of handbrake, then only the throttle key by feel
        const steer = wheel.update(s, t < 0.4 ? 0 : 1, false, FIXED_DT)
        go = slewPedal(go, t < 0.5 || (t > 0.9 && angle < 34), FIXED_DT, 5.5, 9, footLimit(s))
        flat.setControls('a', { steer, handbrake: t > 0.55 && t < 0.55 + stab ? 1 : 0, throttle: go })
        if (t > 1.2) { if (angle > 9 && angle < 60) total += FIXED_DT; widest = Math.max(widest, Math.abs(angle)) }
      })
      entries++
      flat.despawnVehicle('a')
    }
    measured[`${id} drift`] = `${(total / entries).toFixed(1)} s of 7.8 sideways on average, widest ${widest.toFixed(0)}°`
    expect(widest).toBeLessThan(65)
    expect(total / entries).toBeGreaterThan(4)
  })
})

test('rays find the ground, buildings and cars, and skip the ignored car', () => {
  const p = CIRCUIT[40], s = city.spawnVehicle({ id: 'a', carId: 'stahl', kind: 'player', x: p.x, z: p.z, yaw: 0 })
  run(city, 0.1)
  for (let i = 0; i < CIRCUIT.length; i += 50) {
    const q = CIRCUIT[i], h = city.raycast(q.x + 0.3, q.y + 4, q.z, 0, -1, 0, 20)
    if (roadSDF(q.x, q.z) < -3 && h && !h.vehicleId) expect(Math.abs(h.y - surfaceHeight(h.x, h.z))).toBeLessThan(0.05)
    expect(h).not.toBeNull()
  }
  expect(city.raycast(p.x, p.y + 10, p.z, 0, -1, 0, 30)!.vehicleId).toBe('a')
  expect(city.raycast(p.x, p.y + 10, p.z, 0, -1, 0, 30, 'a')!.vehicleId).toBeUndefined()
  expect(s.id).toBe('a')
})

test('measurements', () => { console.info(Object.entries(measured).map(([k, v]) => `${k}: ${v}`).join('\n')); expect(Object.keys(measured).length).toBeGreaterThan(8) })
