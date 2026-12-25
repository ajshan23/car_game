import * as THREE from 'three'

export interface LodPart { geometry: THREE.BufferGeometry; material: THREE.Material; cast?: boolean; receive?: boolean; depth?: THREE.Material }
export interface LodLevel { /** used up to this distance in metres */ to: number; parts: LodPart[] }

const frustum = new THREE.Frustum(), pv = new THREE.Matrix4()
/** Scales every switching distance; set from the quality setting. */
const reach = { k2: 1 }
export const setDetail = (k: number) => { reach.k2 = k * k }
let turn = 0, made = 0, every = 1
/** 2 on weak machines: each field is then sorted only every other frame, half of them in each. */
export const setPace = (n: number) => { every = n }
/** View frustum of the active camera, refreshed once per frame before any field updates. */
export function updateFrustum(camera: THREE.Camera) { turn++; camera.updateMatrixWorld(); frustum.setFromProjectionMatrix(pv.multiplyMatrices((camera as THREE.PerspectiveCamera).projectionMatrix, camera.matrixWorldInverse)) }

/**
 * Many copies of a few models. Every frame the visible copies are packed into one InstancedMesh per part and level of
 * detail, so cost follows what is on screen, not what exists. Matrices live in one flat array that callers may edit.
 */
export class LodField {
  readonly group = new THREE.Group()
  readonly matrices: Float32Array
  private readonly levels: { to2: number; attr: THREE.InstancedBufferAttribute; extra: THREE.InstancedBufferAttribute | null; meshes: THREE.InstancedMesh[]; n: number }[]
  /** optional per-copy float (state, tint), exposed to shaders as `aState` */
  readonly state: Float32Array | null
  /** nearer than this, copies outside the view are kept because their shadows may fall into it */
  shadowReach = 45
  private readonly slot = made++

  constructor(readonly count: number, levels: LodLevel[], private readonly radius: (i: number) => number, o: { state?: boolean; capacity?: number } = {}) {
    this.matrices = new Float32Array(count * 16)
    this.state = o.state ? new Float32Array(count) : null
    const cap = Math.max(1, Math.min(count, o.capacity ?? count))
    this.levels = levels.map((l) => {
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16); attr.setUsage(THREE.DynamicDrawUsage)
      const extra = o.state ? new THREE.InstancedBufferAttribute(new Float32Array(cap), 1) : null
      extra?.setUsage(THREE.DynamicDrawUsage)
      const meshes = l.parts.map((p) => {
        let g = p.geometry
        if (extra) { g = new THREE.BufferGeometry(); g.index = p.geometry.index; for (const k in p.geometry.attributes) g.setAttribute(k, p.geometry.attributes[k]); g.setAttribute('aState', extra); g.boundingSphere = p.geometry.boundingSphere; g.boundingBox = p.geometry.boundingBox }
        const m = new THREE.InstancedMesh(g, p.material, 1)
        m.instanceMatrix = attr; m.count = 0; m.frustumCulled = false; m.castShadow = !!p.cast; m.receiveShadow = p.receive !== false; m.matrixAutoUpdate = false
        if (p.depth) m.customDepthMaterial = p.depth
        this.group.add(m)
        return m
      })
      return { to2: l.to * l.to, attr, extra, meshes, n: 0 }
    })
    this.group.matrixAutoUpdate = false
  }
  set(i: number, m: THREE.Matrix4) { m.toArray(this.matrices, i * 16) }
  update(cam: THREE.Vector3) {
    if ((turn + this.slot) % every && this.levels.some((l) => l.n)) return
    const L = this.levels, M = this.matrices, P = frustum.planes, k2 = reach.k2, near2 = this.shadowReach * this.shadowReach
    for (const l of L) l.n = 0
    for (let i = 0; i < this.count; i++) {
      const o = i * 16, x = M[o + 12], y = M[o + 13], z = M[o + 14], dx = x - cam.x, dy = y - cam.y, dz = z - cam.z, d2 = dx * dx + dy * dy + dz * dz
      let k = 0
      while (k < L.length && d2 > L[k].to2 * (k === L.length - 1 ? 1 : k2)) k++
      if (k === L.length) continue
      const r = this.radius(i)
      if (d2 > near2) {
        let out = false
        for (let p = 0; p < 6; p++) { const n = P[p].normal; if (n.x * x + n.y * (y + r * 0.5) + n.z * z + P[p].constant < -r) { out = true; break } }
        if (out) continue
      }
      const l = L[k]
      if (l.n >= l.attr.count) continue
      const a = l.attr.array as Float32Array, q = l.n * 16
      for (let j = 0; j < 16; j++) a[q + j] = M[o + j]
      if (l.extra) (l.extra.array as Float32Array)[l.n] = this.state![i]
      l.n++
    }
    for (const l of L) {
      for (const m of l.meshes) { m.count = l.n; m.visible = l.n > 0 }
      if (!l.n) continue
      l.attr.clearUpdateRanges(); l.attr.addUpdateRange(0, l.n * 16); l.attr.needsUpdate = true
      if (l.extra) { l.extra.clearUpdateRanges(); l.extra.addUpdateRange(0, l.n); l.extra.needsUpdate = true }
    }
  }
  dispose() { for (const l of this.levels) for (const m of l.meshes) { m.geometry.dispose(); m.dispose() } }
}
