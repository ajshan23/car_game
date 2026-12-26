import * as THREE from 'three'
import type { CarAsset, CarLod } from './carAsset'
import { createCarMaterials, createCarUniforms, setPaint, type CarMaterialOptions, type CarUniforms } from './materials'
import { P, PART_COUNT, PARTS } from './parts'

/** What a car looks like this frame. `Vehicles` fills it from a VehicleState, `CarModel` from props. */
export interface CarPose {
  steerWheel: number
  hubY: ArrayLike<number>
  steer: ArrayLike<number>
  camber: ArrayLike<number>
  spin: ArrayLike<number>
  omega: ArrayLike<number>
  brakeTemp: ArrayLike<number>
  /** lamp radiance: head L R, tail, brake, reverse, indicator L, indicator R */
  head: number; tail: number; brake: number; reverse: number; indL: number; indR: number
  dirt: number; wet: number; airflow: number; soot: number
}
export const createPose = (asset?: CarAsset): CarPose => ({
  steerWheel: 0, hubY: asset ? asset.hubs.map((h) => h.y) : [0.34, 0.34, 0.34, 0.34], steer: [0, 0, 0, 0], camber: [0, 0, 0, 0], spin: [0, 0, 0, 0], omega: [0, 0, 0, 0], brakeTemp: [20, 20, 20, 20],
  head: 0, tail: 0, brake: 0, reverse: 0, indL: 0, indR: 0, dirt: 0, wet: 0, airflow: 0, soot: 0,
})

/** A skeleton that is just a table of car-space matrices, one per part: no Bone objects to traverse. */
class PartSkeleton extends THREE.Skeleton {
  readonly local = Array.from({ length: PART_COUNT }, () => new THREE.Matrix4())
  constructor() { super(Array.from({ length: PART_COUNT }, () => IDLE_BONE), Array.from({ length: PART_COUNT }, () => IDENTITY)) }
  override update() {
    if (!this.boneTexture) this.computeBoneTexture()
    const out = this.boneMatrices as Float32Array
    for (let i = 0; i < PART_COUNT; i++) this.local[i].toArray(out, i * 16)
    this.boneTexture!.needsUpdate = true
  }
}
const IDLE_BONE = new THREE.Bone(), IDENTITY = new THREE.Matrix4()
const _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3()

/** offset xyz + euler xyz per part, written by the damage system: misaligned or flapping panels */
export const MOTION = 6

/**
 * Dispose a geometry but not the buffers it shares with `owner`. three deletes the GPU copy of every attribute it finds, and a
 * car that still draws from one then keeps showing its old shape: later dents go to a new buffer its vertex array never sees.
 */
export function disposeOwn(g: THREE.BufferGeometry, owner: THREE.BufferGeometry) {
  for (const [name, a] of Object.entries(g.attributes)) if (owner.attributes[name] === a) g.deleteAttribute(name)
  if (g.index === owner.index) g.setIndex(null)
  g.dispose()
}

export class CarVisual {
  readonly group = new THREE.Group()
  readonly opaque: THREE.SkinnedMesh
  /** The light model on layer 1, where only the sun looks: nobody can tell from its shadow how detailed a car is. */
  readonly caster: THREE.SkinnedMesh
  readonly glass: THREE.SkinnedMesh
  readonly skeleton = new PartSkeleton()
  readonly uniforms: CarUniforms
  readonly motion = new Float32Array(PART_COUNT * MOTION)
  readonly hidden = new Uint8Array(PART_COUNT)
  readonly pose: CarPose
  /** current geometry of each level: shared with every car of this type until the first dent */
  readonly geo: { hero: CarLod; lod1: CarLod }
  private materials: ReturnType<typeof createCarMaterials>
  lod: 'hero' | 'lod1' = 'hero'

  constructor(readonly asset: CarAsset, id: string, paint: string, opts: CarMaterialOptions = {}) {
    this.uniforms = createCarUniforms(asset, id)
    setPaint(this.uniforms, paint)
    this.materials = createCarMaterials(this.uniforms, opts)
    this.geo = { hero: { ...asset.hero }, lod1: { ...asset.lod1 } }
    if (asset.hero === asset.lod1) this.lod = 'lod1'
    this.pose = createPose(asset)
    const sphere = new THREE.Sphere(asset.min.clone().add(asset.max).multiplyScalar(0.5), asset.max.distanceTo(asset.min) * 0.6)
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const s = new THREE.SkinnedMesh(g, m)
      s.bindMode = THREE.DetachedBindMode; s.bind(this.skeleton, IDENTITY); s.boundingSphere = sphere
      this.group.add(s)
      return s
    }
    this.opaque = mesh(asset.hero.opaque, this.materials.opaque); this.opaque.receiveShadow = true
    this.caster = mesh(asset.lod1.opaque, this.materials.opaque); this.caster.castShadow = true; this.caster.layers.set(1)
    this.glass = mesh(asset.hero.glass, this.materials.glass); this.glass.renderOrder = 2
    this.resetParts()
    this.update()
  }

  setPaint(css: string) { setPaint(this.uniforms, css) }

  setLod(l: 'hero' | 'lod1') { if (l !== this.lod && this.asset.hero !== this.asset.lod1) { this.lod = l; this.applyGeometry() } }
  applyGeometry() { const g = this.geo[this.lod]; this.opaque.geometry = g.opaque; this.glass.geometry = g.glass; this.caster.geometry = this.geo.lod1.opaque }

  resetParts() {
    this.motion.fill(0); this.hidden.fill(0)
    this.hidden[P.Inner_F] = this.hidden[P.Inner_R] = this.hidden[P.Inner_H] = 1
  }

  /** Rebuild every part matrix and lamp value from `pose`, `motion` and `hidden`. */
  update() {
    const { asset, pose, skeleton, motion, hidden } = this, part = this.uniforms.uPart.value
    for (let i = 0; i < PART_COUNT; i++) {
      const m = skeleton.local[i]
      if (hidden[i]) { m.makeScale(0, 0, 0); continue }
      const o = i * MOTION, org = asset.parts[i].origin
      if (i >= P.Wheel_FL && i <= P.Caliper_RR) {
        const w = (i - P.Wheel_FL) % 4, h = asset.hubs[w]
        // camber is signed the way chassis people sign it: negative = top of the wheel leans in, on both sides
        _e.set(0, pose.steer[w], h.x > 0 ? -pose.camber[w] : pose.camber[w], 'YXZ')
        m.makeRotationFromEuler(_e)
        if (i <= P.Wheel_RR) m.multiply(_r.makeRotationX(pose.spin[w]))
        m.setPosition(h.x + motion[o], pose.hubY[w] + motion[o + 1], h.z + motion[o + 2]).multiply(_r.makeTranslation(-h.x, -h.y, -h.z))
        continue
      }
      if (i === P.SteeringWheel) {
        // turning left spins the rim anticlockwise as the driver sees it
        m.makeRotationAxis(asset.steerAxis, pose.steerWheel).setPosition(org).multiply(_r.makeTranslation(-org.x, -org.y, -org.z))
        continue
      }
      if (motion[o] || motion[o + 1] || motion[o + 2] || motion[o + 3] || motion[o + 4] || motion[o + 5]) {
        _e.set(motion[o + 3], motion[o + 4], motion[o + 5], 'XYZ')
        m.compose(_v.set(org.x + motion[o], org.y + motion[o + 1], org.z + motion[o + 2]), _q.setFromEuler(_e), ONE).multiply(_r.makeTranslation(-org.x, -org.y, -org.z))
      } else m.identity()
      const parent = asset.parts[i].parent
      if (parent) { if (hidden[parent]) m.makeScale(0, 0, 0); else m.premultiply(skeleton.local[parent]) }
    }
    for (let i = 0; i < 4; i++) {
      const blur = THREE.MathUtils.smoothstep(Math.abs(pose.omega[i]), 14, 42)
      part[(P.Wheel_FL + i) * 4] = pose.brakeTemp[i]; part[(P.Wheel_FL + i) * 4 + 1] = part[(P.Caliper_FL + i) * 4 + 1] = hidden[P.Wheel_FL + i] ? 0 : blur
    }
    const glow = (i: number, v: number) => { part[i * 4] = v }
    glow(P.Light_Head_L, pose.head); glow(P.Light_Head_R, pose.head); glow(P.Light_Tail_L, pose.tail); glow(P.Light_Tail_R, pose.tail)
    glow(P.Light_Brake_L, pose.brake); glow(P.Light_Brake_R, pose.brake); glow(P.Light_Reverse_L, pose.reverse); glow(P.Light_Reverse_R, pose.reverse)
    glow(P.Light_Indicator_FL, pose.indL); glow(P.Light_Indicator_RL, pose.indL); glow(P.Light_Indicator_FR, pose.indR); glow(P.Light_Indicator_RR, pose.indR)
    this.uniforms.uFilm.value.set(pose.dirt, pose.wet, pose.airflow, pose.soot)
  }
  setLampBroken(part: number, broken: boolean) { this.uniforms.uPart.value[part * 4 + 2] = broken ? 1 : 0 }

  /** car space → world, following a part as it currently hangs */
  partMatrix(part: number, out: THREE.Matrix4) { return out.multiplyMatrices(this.group.matrixWorld, this.skeleton.local[part]) }

  dispose() {
    this.materials.opaque.dispose(); this.materials.glass.dispose(); this.skeleton.dispose()
    for (const k of ['hero', 'lod1'] as const) for (const b of ['opaque', 'glass'] as const) if (this.geo[k][b] !== this.asset[k][b]) disposeOwn(this.geo[k][b], this.asset[k][b])
    this.group.removeFromParent()
  }
}
const ONE = new THREE.Vector3(1, 1, 1)

/** Live visuals by vehicle id: how the damage system finds the mesh to dent. */
export const visuals = new Map<string, CarVisual>()
export { PARTS }
