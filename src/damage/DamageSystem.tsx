import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'
import { visuals, type CarVisual } from '@/cars/CarVisual'
import { GLASS, P, PANELS, type PartName } from '@/cars/parts'
import { CARS } from '@/cars/specs'
import { blankTexture } from '@/cars/textures'
import { events, type CollisionEvent } from '@/core/events'
import { clock, registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import type { VehicleState } from '@/core/types'
import { surfaceHeight } from '@/world/layout'
import { Debris, Shards } from './debris'
import type { Shape } from './deform'
import { createEmitter, emitContact, emitVehicle, type EmitterState } from './emitters'
import { applyHit, createCrash, resetCrash, resetDamage, wear, zoneOf, type CrashState, type Hit } from './model'
import { createRig, swingPanels, type PanelRig } from './panels'
import { Fx, ParticlePool } from './particles'
import { ScratchPainter, regionsOf, type Region } from './scratches'
import { SkidMarks } from './skids'
import { SkinService } from './skin'
import { createDamage } from './state'

interface Record_ {
  crash: CrashState; rig: PanelRig; emitter: EmitterState; map: THREE.WebGLRenderTarget | null; damageRef: number[] | null
  /** parts cut loose, waiting for the deformer so they leave the car already bent */
  leaving: { part: PartName; kick: THREE.Vector3; at: number }[]
  touched: boolean; prepared: boolean
  dents: number
}
interface Pending { e: CollisionEvent; w: number; x2: number; used: boolean }

const ZONE_ID = { front: 0, rear: 1, left: 2, right: 3, roof: 4, floor: 5 } as const
const QUEUE = 48
const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _o = new THREE.Vector3()

/** Everything that follows from a contact: listens to 'collision', writes vehicle.damage, bends, scratches, breaks and sheds. */
class DamageRuntime {
  readonly records = new Map<string, Record_>()
  readonly soft: ParticlePool
  readonly hard: ParticlePool
  readonly skids: SkidMarks
  readonly debris: Debris
  readonly shards: Shards
  readonly skin = new SkinService()
  private readonly painter: ScratchPainter
  private readonly queue: Pending[] = Array.from({ length: QUEUE }, () => ({ e: { vehicleId: '', other: 'static', x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 1, impulse: 0, closing: 0, tangential: 0, tx: 0, ty: 0, tz: 0, energy: 0 }, w: 0, x2: 0, used: false }))
  private readonly hit: Hit = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, impulse: 0, closing: 0, tangential: 0, energy: 0, other: 'static', spread: 0 }
  private readonly scale = new Float32Array(P.Inner_H + 1)
  private readonly regions: Region[] = []
  private readonly torn: (typeof PANELS)[number][] = []
  private readonly off: (() => void)[]
  /** worst cost of one frame of crash handling, ms */
  worst = 0

  constructor(private readonly gl: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.soft = new ParticlePool(2600, scene); this.hard = new ParticlePool(2200, scene); this.skids = new SkidMarks(scene)
    this.debris = new Debris(scene); this.shards = new Shards(scene); this.painter = new ScratchPainter(gl)
    this.debris.onScrape = (x, y, z, speed, metal) => {
      if (metal && Math.random() < 0.5) for (let k = 0; k < 3; k++) this.hard.spawn(Fx.Spark, x, y, z, (Math.random() - 0.5) * speed * 0.6, Math.random() * 2, (Math.random() - 0.5) * speed * 0.6, 0.004, 0.002, 0.3 + Math.random() * 0.4, 8, 8, 8, 1, y - 0.02, 1, 9.8, 0.012)
      if (Math.random() < 0.3) this.soft.spawn(Fx.Smoke, x, y, z, 0, 0.4, 0, 0.12, 0.6, 0.8, 0.45, 0.43, 0.4, 0.12, y - 0.03, 2, 0, 0)
    }
    this.rehearse()
    this.off = [
      events.on('collision', (e) => this.enqueue(e)),
      events.on('session:start', () => this.resetAll()), events.on('session:end', () => this.resetAll()),
      events.on('vehicle:repair', (e) => { const r = this.records.get(e.vehicleId); if (r) this.restore(e.vehicleId, r) }),
      events.on('backfire', (e) => { const r = this.records.get(e.vehicleId); if (r) r.emitter.flame = 0.09 }),
      events.on('vehicle:reset', (e) => this.skids.forget(e.vehicleId)),
      events.on('splash', (e) => this.splash(e.x, e.y, e.z, e.speed)),
      events.on('prop:hit', (e) => { for (let k = 0; k < 5; k++) this.soft.spawn(Fx.Smoke, e.x, e.y + 0.3, e.z, (Math.random() - 0.5) * 2, 0.6, (Math.random() - 0.5) * 2, 0.2, 1, 1.1, 0.45, 0.43, 0.4, 0.14, e.y, 2, 0, 0) }),
    ]
  }

  /** Run the crash code on nothing a few dozen times while loading, so the first real crash meets compiled code. */
  private rehearse() {
    const h = this.hit, d = createDamage(), c = createCrash()
    for (let i = 0; i < 60; i++) {
      Object.assign(h, { x: 0.5, y: 0.5, z: 2, nx: i % 3 ? 0 : -1, ny: 0, nz: i % 3 ? -1 : 0, impulse: 2e4, closing: 14, tangential: 5, energy: 2e5, other: 'static', spread: 0.3 })
      applyHit(CARS.sedan, d, c, h); resetCrash(c); resetDamage(d)
      emitContact(this.soft, this.hard, 0, -900, 0, 0, 0, 1, 1, 0, 0, 8, 12, 'concrete', 0, 0, -901, 0.5)
    }
    this.soft.clear(); this.hard.clear()
  }

  /** Copies the event; contacts of one car with one normal in one frame merge into a single blow. */
  private enqueue(e: CollisionEvent) {
    const w = Math.max(1, e.impulse)
    let free: Pending | null = null
    for (const p of this.queue) {
      if (!p.used) { free ??= p; continue }
      const q = p.e
      if (q.vehicleId !== e.vehicleId || q.other !== e.other || q.otherId !== e.otherId || q.nx * e.nx + q.ny * e.ny + q.nz * e.nz < 0.8) continue
      const t = p.w + w, dx = e.x - q.x, dy = e.y - q.y, dz = e.z - q.z
      p.x2 += ((dx * dx + dy * dy + dz * dz) * w * p.w) / t
      q.x += (dx * w) / t; q.y += (dy * w) / t; q.z += (dz * w) / t
      q.impulse += e.impulse; q.energy += e.energy; q.closing = Math.max(q.closing, e.closing); q.tangential = Math.max(q.tangential, e.tangential); p.w = t
      return
    }
    if (!free) return
    Object.assign(free.e, e); free.e.otherId = e.otherId; free.e.otherMaterial = e.otherMaterial; free.w = w; free.x2 = 0; free.used = true
  }

  record(id: string): Record_ {
    let r = this.records.get(id)
    if (!r) this.records.set(id, (r = { crash: createCrash(), rig: createRig(), emitter: createEmitter(), map: null, damageRef: null, leaving: [], touched: false, prepared: false, dents: 0 }))
    return r
  }

  private resolve(p: Pending) {
    const e = p.e, v = runtime.vehicles.get(e.vehicleId)
    p.used = false
    if (!v) return
    const vis = visuals.get(v.id), rec = this.record(v.id), h = this.hit, near = this.nearness(v)
    _n.set(e.nx, e.ny, e.nz); _s.set(e.tx, e.ty, e.tz)
    // sparks fly with the wall, i.e. against the car's motion for the obstacle and with it for the car
    emitContact(this.soft, this.hard, e.x, e.y, e.z, e.nx, e.ny, e.nz, _s.x * 0.8, _s.y, _s.z * 0.8, e.tangential, e.closing, e.otherMaterial, v.velocity.x, v.velocity.z, surfaceHeight(e.x, e.z), near)

    _q.copy(v.quaternion).conjugate()
    _p.set(e.x, e.y, e.z).sub(v.position).applyQuaternion(_q); _n.applyQuaternion(_q); _s.applyQuaternion(_q)
    // the pose we draw lags the contact by up to a frame, so slide the point back onto the bodywork
    const d = v.spec.dims, zf = d.wheelbase / 2 + d.frontOverhang, zr = zf - d.length, W = d.width / 2
    _p.x = THREE.MathUtils.clamp(_p.x, -W, W); _p.y = THREE.MathUtils.clamp(_p.y, 0.12, d.height); _p.z = THREE.MathUtils.clamp(_p.z, zr, zf)
    h.x = _p.x; h.y = _p.y; h.z = _p.z; h.nx = _n.x; h.ny = _n.y; h.nz = _n.z
    h.impulse = e.impulse; h.closing = e.closing; h.tangential = e.tangential; h.energy = e.energy; h.other = e.other; h.spread = Math.min(0.9, Math.sqrt(p.x2 / Math.max(1, p.w)) + (e.other === 'vehicle' ? 0.4 : e.other === 'prop' ? 0 : 0.35))
    const zone = zoneOf(h)
    if (zone === 'front') h.z = zf; else if (zone === 'rear') h.z = zr; else if (zone === 'left') h.x = W; else if (zone === 'right') h.x = -W; else if (zone === 'roof') h.y = d.height
    const r = applyHit(v.spec, v.damage, rec.crash, h)
    rec.damageRef = v.damage.toe
    if (Math.abs(h.x) > 0.05) rec.rig.side = Math.sign(h.x)

    if (vis) this.scratch(rec, vis, h, _s, r.depth)
    if (r.depth > 0.004 && vis) {
      rec.touched = true
      const shape: Shape = { length: d.length, width: d.width, height: d.height, wheelbase: d.wheelbase, front: zf }
      const k = (rec.dents++ % 4) * 4, A = vis.uniforms.uDentA.value, B = vis.uniforms.uDentB.value
      A[k] = h.x; A[k + 1] = h.y; A[k + 2] = h.z; A[k + 3] = r.depth; B[k] = h.nx; B[k + 1] = h.ny; B[k + 2] = h.nz; B[k + 3] = r.radius
      this.scale.fill(1); this.scale.fill(0, P.Wheel_FL, P.Caliper_RR + 1); this.scale[P.SteeringWheel] = 0
      for (let i = P.Glass_Windshield; i <= P.Glass_Side_R; i++) this.scale[i] = 0.7
      for (const n of v.damage.detached) if (P[n as PartName] !== undefined && !r.detached.includes(n as never)) this.scale[P[n as PartName]] = 0
      this.skin.dent(v.id, vis, { x: h.x, y: h.y, z: h.z, nx: h.nx, ny: h.ny, nz: h.nz, depth: r.depth, radius: r.radius, zone: ZONE_ID[zone], seed: ((v.id.length * 7 + rec.crash.zone[ZONE_ID[zone] * 3]) * 3.7) % 31 }, shape, this.scale.slice())
    }
    const kick = Math.min(5, 0.6 + e.closing * 0.16)
    for (const n of r.detached) rec.leaving.push({ part: n, kick: this.kickFor(n, v, kick), at: clock.time })
    for (const w of r.blown) this.blow(v, w)
    for (const w of r.wheelsOff) rec.leaving.push({ part: PARTS_WHEEL[w], kick: this.kickFor(PARTS_WHEEL[w], v, kick * 0.8), at: clock.time })
    if (vis) for (const n of r.shattered) this.shatter(v, vis, n)
    this.publish(v, rec)
  }

  /** Copy the crash state into the visual: cracks, dead lamps, exposed structure. */
  private publish(v: VehicleState, rec: Record_) {
    const vis = visuals.get(v.id)
    if (!vis) return
    const c = rec.crash, u = vis.uniforms.uCrack.value
    for (let i = 0; i < 4; i++) {
      const b = vis.asset.parts[P[GLASS[i]]], k = i * 3
      // the model knows roughly where the pane is, the mesh knows exactly
      const t = 0.42
      u[i * 4] = i < 2 ? THREE.MathUtils.clamp(c.crackAt[k], b.min.x * 0.8, b.max.x * 0.8) : (b.min.x + b.max.x) / 2
      u[i * 4 + 1] = b.min.y + (b.max.y - b.min.y) * t
      u[i * 4 + 2] = i === 0 ? b.max.z + (b.min.z - b.max.z) * t : i === 1 ? b.min.z + (b.max.z - b.min.z) * t : THREE.MathUtils.clamp(c.crackAt[k + 2], b.min.z + 0.1, b.max.z - 0.1)
      u[i * 4 + 3] = c.crack[i]
    }
    for (let i = 0; i < 12; i++) vis.setLampBroken(P.Light_Head_L + i, c.lampOut[i] === 1)
  }

  private scratch(rec: Record_, vis: CarVisual, h: Hit, s: THREE.Vector3, depth: number) {
    if (h.tangential < 1 && h.closing < 1) return
    const map = this.mapFor(rec, vis)
    rec.touched = true
    const seed = Math.random() * 16, a = vis.asset, hard = h.other === 'prop' ? 0.6 : h.other === 'vehicle' ? 0.8 : 1
    for (const region of regionsOf(h.nx, h.ny, h.nz, this.regions)) {
      if (h.tangential > 1.5) {
        // the obstacle travels backwards over the paint
        const len = THREE.MathUtils.clamp(h.tangential * 0.055, 0.12, 1.3), press = THREE.MathUtils.clamp(0.35 + Math.log10(1 + h.impulse / 60) * 0.28, 0.3, 1) * hard, w = 0.02 + Math.min(0.13, Math.sqrt(h.impulse) * 0.0012)
        const y = h.y + (Math.random() - 0.5) * 0.12
        this.painter.stroke(a, region, h.x, y, h.z, h.x - s.x * len, y - s.y * len * 0.5, h.z - s.z * len, w, press, press * 0.75, 0.12, seed, 0)
        this.painter.stroke(a, region, h.x, y + (Math.random() - 0.5) * 0.3, h.z, h.x - s.x * len * 0.7, y - s.y * len, h.z - s.z * len * 0.7, w * 0.35, press * 0.9, press * 0.5, 0, seed + 5, 0)
      }
      if (depth > 0 || h.closing > 1.2) {
        const r = 0.05 + Math.min(0.45, depth * 0.75 + h.closing * 0.008), k = Math.min(1, 0.4 + depth * 2.4)
        this.painter.stroke(a, region, h.x, h.y, h.z, h.x + 0.01, h.y, h.z + 0.01, r, k, k * 0.7, Math.min(0.8, 0.25 + depth), seed, 1)
      }
    }
    this.painter.flush(a, map)
  }
  private mapFor(rec: Record_, vis: CarVisual) {
    if (!rec.map) { rec.map = this.painter.createMap(vis === visuals.get(runtime.playerId) ? 1024 : 512); vis.uniforms.uDamage.value = rec.map.texture }
    return rec.map
  }

  private kickFor(n: PartName, v: VehicleState, k: number) {
    const o = visuals.get(v.id)?.asset.parts[P[n]]
    if (!o) return new THREE.Vector3(0, k, 0)
    _p.copy(o.min).add(o.max).multiplyScalar(0.5); _p.y = 0
    return _p.normalize().multiplyScalar(k).add(_o.set(0, k * 0.55, 0)).applyQuaternion(v.quaternion)
  }
  private blow(v: VehicleState, w: 0 | 1 | 2 | 3) {
    const c = v.wheels[w]
    events.emit('tyre:blow', { vehicleId: v.id, wheel: w })
    for (let k = 0; k < 14; k++) this.hard.spawn(Fx.Chip, c.cx, c.cy + 0.2, c.cz, v.velocity.x * 0.7 + (Math.random() - 0.5) * 6, 1 + Math.random() * 4, v.velocity.z * 0.7 + (Math.random() - 0.5) * 6, 0.02, 0.03, 3, 0.02, 0.02, 0.02, 1, c.cy, 0.3, 9.8, 9)
    for (let k = 0; k < 6; k++) this.soft.spawn(Fx.Smoke, c.cx, c.cy + 0.15, c.cz, v.velocity.x * 0.4 + (Math.random() - 0.5) * 3, 0.6, v.velocity.z * 0.4 + (Math.random() - 0.5) * 3, 0.2, 1.2, 0.9, 0.5, 0.5, 0.5, 0.25, c.cy, 2.5, 0, 0)
  }
  private shatter(v: VehicleState, vis: CarVisual, n: (typeof GLASS)[number]) {
    const i = P[n], b = vis.asset.parts[i]
    vis.hidden[i] = 1
    vis.group.updateMatrixWorld(); vis.partMatrix(P.Body, _m)
    _p.copy(b.min).add(b.max).multiplyScalar(0.5); _o.set(n.endsWith('_L') ? 1 : n.endsWith('_R') ? -1 : 0, 0.2, n === 'Glass_Windshield' ? 0.8 : n === 'Glass_Rear' ? -0.8 : 0).applyQuaternion(v.quaternion)
    this.shards.burst(_m, b.min, b.max, v.velocity, _o, Math.round((n === 'Glass_Windshield' ? 150 : 110) * Math.max(0.3, this.nearness(v))))
    _p.applyMatrix4(_m); events.emit('glass:break', { vehicleId: v.id, part: n, x: _p.x, y: _p.y, z: _p.z })
  }
  private splash(x: number, y: number, z: number, speed: number) {
    for (let k = 0; k < Math.min(16, 3 + speed * 0.5); k++) this.soft.spawn(Fx.Spray, x + (Math.random() - 0.5) * 0.6, y + 0.05, z + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * speed * 0.5, 1 + Math.random() * speed * 0.16, (Math.random() - 0.5) * speed * 0.5, 0.18, 0.9, 0.7, 0.7, 0.74, 0.78, 0.3, y, 1, 7, 0)
  }
  private nearness(v: VehicleState) { const d = v.position.distanceTo(runtime.camera.position); return v.id === runtime.playerId || d < 40 ? 1 : d < 90 ? 0.5 : d < 160 ? 0.15 : 0 }

  /** Cut a part and everything bolted to it off the car. */
  private release(v: VehicleState, vis: CarVisual, rec: Record_, l: Record_['leaving'][number]) {
    const root = P[l.part]
    if (vis.hidden[root]) return
    const parts = [root]
    for (let i = 0; i < vis.asset.parts.length; i++) if (vis.asset.parts[i].parent === root && !vis.hidden[i] && i !== root) {
      if (i >= P.Glass_Side_L && i <= P.Glass_Side_R) {
        const g = i - P.Glass_Windshield
        if (!rec.crash.glassGone[g]) { rec.crash.glassGone[g] = 1; v.damage.brokenGlass.push(GLASS[g]); this.shatter(v, vis, GLASS[g]) }
        continue
      }
      parts.push(i)
      if (i >= P.Light_Head_L && i <= P.Light_Indicator_RR) rec.crash.lampOut[i - P.Light_Head_L] = 1
    }
    vis.group.updateMatrixWorld()
    if (vis.asset.parts[root].present && this.nearness(v) > 0) this.debris.launch(v.id, vis, parts, v.velocity, v.angularVelocity, l.kick, root >= P.Wheel_FL ? 2 : 4)
    for (const i of parts) vis.hidden[i] = 1
    if (root === P.Bumper_F) vis.hidden[P.Inner_F] = 0
    if (root === P.Bumper_R) vis.hidden[P.Inner_R] = 0
    if (root === P.Hood) vis.hidden[P.Inner_H] = 0
    vis.group.localToWorld(_p.copy(vis.asset.parts[root].origin))
    events.emit('part:detach', { vehicleId: v.id, part: l.part, x: _p.x, y: _p.y, z: _p.z })
    this.publish(v, rec)
  }

  private restore(id: string, rec: Record_) {
    resetCrash(rec.crash); rec.rig = createRig(); rec.leaving.length = 0; rec.touched = false; rec.damageRef = null
    this.skin.forget(id); this.debris.forget(id)
    const vis = visuals.get(id)
    if (vis) { vis.resetParts(); vis.uniforms.uDamage.value = blankTexture(); vis.pose.soot = 0; vis.uniforms.uDentA.value.fill(0); rec.dents = 0; vis.pose.dirt = Math.min(vis.pose.dirt, 0.05) }
    if (rec.map) { rec.map.dispose(); rec.map = null }
    rec.prepared = false
    const v = runtime.vehicles.get(id); if (v) this.publish(v, rec)
  }
  /** Undo all damage of one vehicle, including what physics reads. */
  repair(id: string) { const v = runtime.vehicles.get(id), r = this.records.get(id); if (v) resetDamage(v.damage); if (r) this.restore(id, r) }
  private resetAll() {
    for (const [id, r] of this.records) this.restore(id, r)
    this.records.clear(); for (const p of this.queue) p.used = false
    this.soft.clear(); this.hard.clear(); this.skids.clear(); this.shards.clear(); this.debris.dispose()
  }

  update(dt: number) {
    const t0 = performance.now()
    this.skin.update()
    for (const [id, r] of this.records) if (!runtime.vehicles.has(id)) { r.map?.dispose(); this.debris.forget(id); this.skin.forget(id); this.skids.forget(id); this.records.delete(id) }
    let shipped = false
    for (const [id, v] of runtime.vehicles) {
      const rec = this.record(id), vis = visuals.get(id)
      if (!vis) continue
      // the renderer moves the group later in the frame; everything emitted here must start from where the car is now
      vis.group.position.copy(v.position); vis.group.quaternion.copy(v.quaternion)
      if (!rec.prepared && !shipped) { shipped = true; if (this.skin.register(vis.asset)) { rec.prepared = true; if (v.kind === 'player') { this.skin.prepare(vis); this.mapFor(rec, vis) } } }
    }
    // a pile-up spreads over a few frames rather than costing one: nobody sees which car crumpled 16 ms later
    for (let n = 0, i = 0; i < QUEUE; i++) if (this.queue[i].used && (n++ === 0 || performance.now() - t0 < 1.5)) this.resolve(this.queue[i])
    for (const [id, v] of runtime.vehicles) {
      const rec = this.records.get(id)!, vis = visuals.get(id)
      if (!vis) continue
      if (rec.leaving.length && (!this.skin.busy(id) || clock.time - rec.leaving[0].at > 0.4)) { for (const l of rec.leaving) this.release(v, vis, rec, l); rec.leaving.length = 0 }
      if (rec.damageRef) {
        wear(v.damage, rec.crash, dt, v.speed, v.coolantTemp, v.engineOn, this.torn)
        for (const n of this.torn) rec.leaving.push({ part: n, kick: this.kickFor(n, v, 2.2), at: 0 })
        swingPanels(v, vis, rec.crash, rec.rig, Math.min(dt, 0.033), clock.time)
      }
      emitVehicle(v, vis, rec.crash, rec.emitter, this.soft, this.hard, this.skids, dt, v.position.distanceTo(runtime.camera.position))
    }
    this.debris.update(dt); this.shards.update(dt); this.skids.update(); this.soft.update(); this.hard.update()
    this.worst = Math.max(this.worst, performance.now() - t0)
  }
  dispose() {
    this.off.forEach((f) => f()); for (const r of this.records.values()) r.map?.dispose()
    this.records.clear(); this.soft.dispose(); this.hard.dispose(); this.skids.dispose(); this.debris.dispose(); this.shards.dispose(); this.painter.dispose(); this.skin.dispose()
  }
}
const PARTS_WHEEL = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'] as const
export type { DamageRuntime }

export function DamageSystem() {
  const gl = useThree((s) => s.gl), scene = useThree((s) => s.scene)
  useEffect(() => {
    const d = new DamageRuntime(gl, scene), off = registerSystem('damage', (dt) => d.update(dt))
    Object.assign(window, { __damage: d })
    return () => { off(); d.dispose() }
  }, [gl, scene])
  return null
}
