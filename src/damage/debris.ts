import * as THREE from 'three'
import type { CarVisual } from '@/cars/CarVisual'
import { createCarMaterials } from '@/cars/materials'
import { P } from '@/cars/parts'
import { physics } from '@/physics/index'
import { surfaceHeight } from '@/world/layout'

const MAX_PIECES = 28, SUB = 1 / 90, G = 9.81
interface Piece {
  owner: string; mesh: THREE.Mesh; materials: { opaque: THREE.Material; glass: THREE.Material }
  pos: THREE.Vector3; quat: THREE.Quaternion; vel: THREE.Vector3; ang: THREE.Vector3
  half: THREE.Vector3; invMass: number; invI: THREE.Vector3
  /** wheels roll on an analytic disc instead of bumping along on corners */
  wheel: number; axis: THREE.Vector3; still: number; asleep: boolean; age: number
}
const _v = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3(), _t = new THREE.Vector3(), _a = new THREE.Vector3(), _q = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _m = new THREE.Matrix4(), _w = new THREE.Vector3()
const CORNERS = Array.from({ length: 8 }, (_, i) => new THREE.Vector3(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1))

/** Bumpers, doors and wheels that have come off: small rigid bodies that tumble, slide, roll and settle. */
export class Debris {
  private readonly pieces: Piece[] = []
  /** called when a piece strikes or scrapes the ground hard */
  onScrape: ((x: number, y: number, z: number, speed: number, metal: boolean) => void) | null = null
  constructor(private readonly scene: THREE.Scene) {}
  get count() { return this.pieces.length }

  /** Cut `parts` out of a car as one piece, keeping its dents, paint and scratches. Hide them on the car afterwards. */
  launch(owner: string, vis: CarVisual, parts: number[], velocity: THREE.Vector3, spin: THREE.Vector3, kick: THREE.Vector3, tumble: number) {
    const lod = vis.geo[vis.lod], src = lod.opaque, idx = src.index!.array, ranges = lod.opaqueParts.filter((r) => parts.includes(r.part))
    let n = 0; for (const r of ranges) n += r.count
    if (!n) return
    const out = new Uint32Array(n); let o = 0
    for (const r of ranges) { out.set((idx as Uint32Array).subarray(r.start, r.start + r.count), o); o += r.count }
    const g = new THREE.BufferGeometry()
    for (const [name, a] of Object.entries(src.attributes)) if (name !== 'skinIndex' && name !== 'skinWeight') g.setAttribute(name, a)
    g.setIndex(new THREE.BufferAttribute(out, 1))
    // bounds of the bent part, in car space
    const pos = src.getAttribute('position').array, lo = new THREE.Vector3(1e9, 1e9, 1e9), hi = new THREE.Vector3(-1e9, -1e9, -1e9)
    // a few hundred samples find the extents of a panel to the centimetre
    for (let i = 0, step = Math.max(1, n >> 10); i < n; i += step) { _v.fromArray(pos, out[i] * 3); lo.min(_v); hi.max(_v) }
    const centre = lo.clone().add(hi).multiplyScalar(0.5), half = hi.sub(lo).multiplyScalar(0.5).max(_v.set(0.02, 0.02, 0.02))
    g.boundingSphere = new THREE.Sphere(centre.clone(), half.length())
    const materials = createCarMaterials(vis.uniforms), mesh = new THREE.Mesh(g, materials.opaque)
    mesh.castShadow = mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.name = 'debris'
    const wheel = parts[0] >= P.Wheel_FL && parts[0] <= P.Wheel_RR ? half.y : 0
    vis.partMatrix(parts[0], _m)
    const p: Piece = {
      owner, mesh, materials, pos: centre.clone().applyMatrix4(_m), quat: new THREE.Quaternion().setFromRotationMatrix(_m), vel: velocity.clone(), ang: spin.clone(), half, wheel, axis: new THREE.Vector3(1, 0, 0),
      invMass: 1, invI: new THREE.Vector3(3 / (half.y ** 2 + half.z ** 2), 3 / (half.x ** 2 + half.z ** 2), 3 / (half.x ** 2 + half.y ** 2)), still: 0, asleep: false, age: 0,
    }
    if (wheel) p.invI.set(1.6 / wheel ** 2, 3 / wheel ** 2, 3 / wheel ** 2)
    // thin panels would need tiny steps to stay stable
    p.invI.min(_v.set(90, 90, 90))
    _r.copy(p.pos).sub(vis.group.position)
    p.vel.add(_v.crossVectors(spin, _r)).add(kick)
    p.ang.add(_v.set(Math.sin(p.pos.x * 9.1) * tumble, Math.sin(p.pos.z * 7.3) * tumble * 0.5, Math.cos(p.pos.x * 5.7) * tumble))
    mesh.userData.centre = centre
    this.place(p); this.scene.add(mesh); this.pieces.push(p)
    if (this.pieces.length > MAX_PIECES) this.remove(0)
  }
  private place(p: Piece) { const c = p.mesh.userData.centre as THREE.Vector3; p.mesh.matrix.compose(p.pos, p.quat, ONE).multiply(_m.makeTranslation(-c.x, -c.y, -c.z)); p.mesh.matrixWorldNeedsUpdate = true }

  /** Impulse response of one contact point at world offset r from the centre. */
  private contact(p: Piece, r: THREE.Vector3, depth: number, mu: number, bounce: number, dt: number) {
    _u.crossVectors(p.ang, r).add(p.vel)
    const vn = _u.y, inv = (nx: number, ny: number, nz: number) => {
      _a.set(nx, ny, nz); _t.crossVectors(r, _a).applyQuaternion(_qi.copy(p.quat).conjugate()); const k = _t.x * _t.x * p.invI.x + _t.y * _t.y * p.invI.y + _t.z * _t.z * p.invI.z
      return 1 / (p.invMass + k)
    }
    const push = Math.min(depth * 0.2 / dt, 1.5)
    const jn = Math.max(0, (-(1 + (vn < -0.8 ? bounce : 0)) * vn + push) * inv(0, 1, 0))
    if (jn <= 0) return 0
    this.impulse(p, r, 0, jn, 0)
    const sx = _u.x, sz = _u.z, s = Math.hypot(sx, sz)
    if (s > 1e-4) { const jt = Math.min(mu * jn, s * inv(sx / s, 0, sz / s)); this.impulse(p, r, (-sx / s) * jt, 0, (-sz / s) * jt) }
    return vn < -2 || s > 3 ? Math.max(-vn, s) : 0
  }
  private impulse(p: Piece, r: THREE.Vector3, x: number, y: number, z: number) {
    p.vel.x += x * p.invMass; p.vel.y += y * p.invMass; p.vel.z += z * p.invMass
    _t.crossVectors(r, _a.set(x, y, z)).applyQuaternion(_qi.copy(p.quat).conjugate()).multiply(p.invI).applyQuaternion(p.quat); p.ang.add(_t)
  }

  update(dt: number) {
    if (dt <= 0) return
    for (let k = this.pieces.length - 1; k >= 0; k--) {
      const p = this.pieces[k]
      p.age += dt
      if (p.age > 75) { this.remove(k); continue }
      if (p.asleep) continue
      // walls: one ray along the motion per frame is enough for something this small
      const v = p.vel.length()
      if (v > 1.5 && physics.ready) {
        const h = physics.raycast(p.pos.x, p.pos.y + 0.05, p.pos.z, p.vel.x / v, p.vel.y / v, p.vel.z / v, v * dt + 0.25, p.owner)
        if (h && Math.abs(h.ny) < 0.5) { const n = p.vel.x * h.nx + p.vel.z * h.nz; if (n < 0) { p.vel.x -= 1.35 * n * h.nx; p.vel.z -= 1.35 * n * h.nz; p.ang.multiplyScalar(0.6) } }
      }
      const steps = Math.min(8, Math.ceil(dt / SUB)), h = dt / steps
      let loud = 0
      for (let s = 0; s < steps; s++) {
        p.vel.y -= G * h
        // sheet metal is light for its size: air slows it quickly
        const drag = p.wheel ? 0.02 : 0.28; p.vel.multiplyScalar(1 - Math.min(0.5, drag * h)); p.ang.multiplyScalar(1 - (p.wheel ? 0.12 : 0.7) * h)
        const w = p.ang.length(); if (w > 45) p.ang.multiplyScalar(45 / w)
        p.pos.addScaledVector(p.vel, h)
        _q.set(p.ang.x * h * 0.5, p.ang.y * h * 0.5, p.ang.z * h * 0.5, 0).multiply(p.quat); p.quat.x += _q.x; p.quat.y += _q.y; p.quat.z += _q.z; p.quat.w += _q.w; p.quat.normalize()
        const gy = surfaceHeight(p.pos.x, p.pos.z)
        if (p.wheel) {
          _w.copy(p.axis).applyQuaternion(p.quat)
          for (const side of [-1, 1]) {
            // lowest point of the rim circle on this side of the tyre
            _r.set(_w.x * _w.y, _w.y * _w.y - 1, _w.z * _w.y); const l = _r.length(); if (l > 1e-3) _r.multiplyScalar(p.wheel / l)
            _r.addScaledVector(_w, side * p.half.x)
            const d = gy - (p.pos.y + _r.y); if (d > 0) loud = Math.max(loud, this.contact(p, _r, d, 0.75, 0.45, h) * 0.3)
          }
        } else for (const c of CORNERS) {
          _r.copy(c).multiply(p.half).applyQuaternion(p.quat)
          const d = gy - (p.pos.y + _r.y); if (d > 0) loud = Math.max(loud, this.contact(p, _r, d, 0.42, 0.22, h))
        }
      }
      if (loud > 4 && this.onScrape) this.onScrape(p.pos.x, surfaceHeight(p.pos.x, p.pos.z) + 0.03, p.pos.z, loud, !p.wheel)
      p.still = p.vel.lengthSq() < 0.03 && p.ang.lengthSq() < 0.12 ? p.still + dt : 0
      if (p.still > 0.5) p.asleep = true
      this.place(p)
    }
  }
  private remove(i: number) {
    const [p] = this.pieces.splice(i, 1), g = p.mesh.geometry
    // the vertices belong to the car the piece fell off; only the index is its own
    for (const name of Object.keys(g.attributes)) g.deleteAttribute(name)
    p.mesh.removeFromParent(); g.dispose(); p.materials.opaque.dispose(); p.materials.glass.dispose()
  }
  forget(owner: string) { for (let i = this.pieces.length - 1; i >= 0; i--) if (this.pieces[i].owner === owner) this.remove(i) }
  dispose() { while (this.pieces.length) this.remove(0) }
}
const ONE = new THREE.Vector3(1, 1, 1)

const SHARDS = 640
/** Broken glass: instanced splinters that fly, skip once or twice and lie glittering on the road. */
export class Shards {
  private readonly mesh: THREE.InstancedMesh
  private readonly p = new Float32Array(SHARDS * 3)
  private readonly v = new Float32Array(SHARDS * 3)
  private readonly spin = new Float32Array(SHARDS * 4)
  private readonly size = new Float32Array(SHARDS)
  private readonly born = new Float32Array(SHARDS).fill(-1)
  private head = 0
  private active = 0
  private time = 0
  private warm = 8
  constructor(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.6, -0.1, -0.4, 0.7, -0.1, -0.3, 0, -0.1, 0.65, -0.6, 0.1, -0.4, 0.7, 0.1, -0.3, 0, 0.1, 0.65], 3)); g.setIndex([0, 1, 2, 3, 5, 4, 0, 3, 1, 1, 3, 4, 1, 4, 2, 2, 4, 5, 2, 5, 0, 0, 5, 3])
    const flat = g.toNonIndexed(); flat.computeVertexNormals(); g.dispose()
    this.mesh = new THREE.InstancedMesh(flat, new THREE.MeshStandardMaterial({ color: '#cfe4e0', roughness: 0.04, metalness: 0.55, transparent: true, opacity: 0.72 }), SHARDS)
    this.mesh.frustumCulled = false; this.mesh.name = 'glass-shards'
    _m.makeScale(0, 0, 0); for (let i = 0; i < SHARDS; i++) this.mesh.setMatrixAt(i, _m)
    scene.add(this.mesh)
  }
  /** Spread n splinters over the box of a pane given by two car-space corners. */
  burst(m: THREE.Matrix4, lo: THREE.Vector3, hi: THREE.Vector3, vel: THREE.Vector3, out: THREE.Vector3, n: number, big = 1) {
    for (let k = 0; k < n; k++) {
      const i = this.head; this.head = (i + 1) % SHARDS
      _v.set(THREE.MathUtils.lerp(lo.x, hi.x, Math.random()), THREE.MathUtils.lerp(lo.y, hi.y, Math.random()), THREE.MathUtils.lerp(lo.z, hi.z, Math.random())).applyMatrix4(m).toArray(this.p, i * 3)
      const s = 0.6 + Math.random() * 2.6
      this.v[i * 3] = vel.x * 0.8 + out.x * s + (Math.random() - 0.5) * 2.4; this.v[i * 3 + 1] = vel.y * 0.6 + out.y * s + Math.random() * 1.8; this.v[i * 3 + 2] = vel.z * 0.8 + out.z * s + (Math.random() - 0.5) * 2.4
      _v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().toArray(this.spin, i * 4); this.spin[i * 4 + 3] = 6 + Math.random() * 18
      this.size[i] = (0.008 + Math.random() * Math.random() * 0.034) * big; this.born[i] = this.time
    }
    this.active = 1; this.mesh.visible = true
  }
  update(dt: number) {
    if (this.warm > 0 && --this.warm === 0 && !this.active) this.mesh.visible = false
    if (!this.active || dt <= 0) return
    this.time += dt; let moving = false, any = false
    for (let i = 0; i < SHARDS; i++) {
      if (this.born[i] < 0) continue
      any = true
      const age = this.time - this.born[i], o = i * 3, fade = 1 - THREE.MathUtils.smoothstep(age, 34, 40)
      if (fade <= 0) { this.born[i] = -1; this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0)); moving = true; continue }
      const rest = this.v[o] === 0 && this.v[o + 1] === 0 && this.v[o + 2] === 0
      if (rest && fade === 1) continue
      moving = true
      if (!rest) {
        this.v[o + 1] -= G * dt
        for (let a = 0; a < 3; a++) this.p[o + a] += this.v[o + a] * dt
        const y = surfaceHeight(this.p[o], this.p[o + 2]) + this.size[i] * 0.12
        if (this.p[o + 1] < y) {
          this.p[o + 1] = y; this.v[o + 1] = Math.abs(this.v[o + 1]) * 0.26; this.v[o] *= 0.62; this.v[o + 2] *= 0.62; this.spin[i * 4 + 3] *= 0.6
          if (Math.hypot(this.v[o], this.v[o + 1], this.v[o + 2]) < 0.35) { this.v[o] = this.v[o + 1] = this.v[o + 2] = 0; this.spin.set([this.spin[i * 4], 0, this.spin[i * 4 + 2], 0], i * 4) }
        }
      }
      const still = this.v[o] === 0 && this.v[o + 1] === 0 && this.v[o + 2] === 0
      if (still) _q.setFromAxisAngle(UP, i * 2.4); else _q.setFromAxisAngle(_v.fromArray(this.spin, i * 4), age * this.spin[i * 4 + 3])
      this.mesh.setMatrixAt(i, _m.compose(_r.fromArray(this.p, o), _q, _u.setScalar(this.size[i] * fade)))
    }
    if (moving) this.mesh.instanceMatrix.needsUpdate = true
    if (!any) { this.active = 0; this.mesh.visible = false }
  }
  clear() { this.born.fill(-1); _m.makeScale(0, 0, 0); for (let i = 0; i < SHARDS; i++) this.mesh.setMatrixAt(i, _m); this.mesh.instanceMatrix.needsUpdate = true; this.mesh.visible = false; this.active = 0 }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose() }
}
const UP = new THREE.Vector3(0, 1, 0)
