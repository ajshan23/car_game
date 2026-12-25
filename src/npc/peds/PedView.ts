/** Draws the pedestrians: one pose row each, two detail levels, real shadows, things in their hands. */
import * as THREE from 'three'
import type { PersonVariant } from '../people/assets'
import { heldGeometry, heldMaterial } from '../people/held'
import { InstanceList } from '../people/instances'
import { personDepthMaterial, personMaterial } from '../people/material'
import { COLORS } from '../people/palette'
import { PED_PHONE, PED_TEXELS, PED_UMBRELLA } from '../people/rig.glsl'
import { writePose } from './pose'
import type { Colorist, PedSim } from './sim'

export const pedColors: Colorist = (r) => {
  const pick = (a: number[]) => a[(r() * a.length) | 0]
  return [pick(COLORS.skin), pick(COLORS.hair), r() < 0.08 ? pick(COLORS.team) : pick(COLORS.top), pick(COLORS.bottom)]
}

export class PedView {
  readonly group = new THREE.Group()
  private readonly data: Float32Array
  private readonly texture: THREE.DataTexture
  private readonly near: InstanceList[]
  private readonly far: InstanceList[]
  private readonly umbrella: InstanceList
  private readonly phone: InstanceList
  private readonly caster: InstanceList
  private readonly all: InstanceList[]
  private readonly frustum = new THREE.Frustum()
  private readonly sphere = new THREE.Sphere()
  private readonly m4 = new THREE.Matrix4()

  constructor(private readonly variants: PersonVariant[], capacity: number) {
    this.data = new Float32Array(PED_TEXELS * capacity * 4)
    this.texture = new THREE.DataTexture(this.data, PED_TEXELS, capacity, THREE.RGBAFormat, THREE.FloatType)
    const u = { uPeds: { value: this.texture } }
    this.near = variants.map((v) => new InstanceList(v.near, personMaterial('ped', v, u, true), capacity, `ped-near-${v.index}`))
    this.far = variants.map((v) => new InstanceList(v.far, personMaterial('ped', v, u, false), capacity, `ped-far-${v.index}`))
    this.umbrella = new InstanceList(heldGeometry('umbrella'), heldMaterial('umbrella', 'ped', variants, u), capacity, 'ped-umbrellas')
    this.phone = new InstanceList(heldGeometry('phone'), heldMaterial('phone', 'ped', variants, u), capacity, 'ped-phones')
    // One light body casts everybody's shadow: a draw per cascade instead of twelve, and nobody can tell from a shadow.
    this.caster = new InstanceList(variants[0].far, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), capacity, 'ped-shadows')
    this.caster.mesh.castShadow = true; this.caster.mesh.customDepthMaterial = personDepthMaterial('ped', variants[0], u)
    this.all = [...this.near, ...this.far, this.umbrella, this.phone, this.caster]
    for (const l of this.all) { l.mesh.receiveShadow = l !== this.caster; this.group.add(l.mesh) }
  }

  update(sim: PedSim, dt: number, camera: THREE.PerspectiveCamera, reach: number) {
    camera.updateMatrixWorld()
    this.frustum.setFromProjectionMatrix(this.m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const lens = Math.tan((camera.fov * Math.PI) / 360) / 0.52
    for (const l of this.all) l.begin()
    for (const p of sim.peds) {
      const d = Math.hypot(p.x - camera.position.x, p.y - camera.position.y, p.z - camera.position.z)
      this.sphere.center.set(p.x, p.y + 1, p.z); this.sphere.radius = 1.4
      const seen = this.frustum.intersectsSphere(this.sphere)
      if (!seen && d > 30) continue // close ones still throw shadows into the picture
      const pose = sim.pose(p, dt), v = this.variants[p.variant], flags = sim.flags(p)
      writePose(this.data, p.i, pose, p.joints, 0, v, p.scale, p.x, p.y, p.z, p.yaw, flags, p.variant + p.seed * 0.999, p.colors, 0)
      if (d < 90) this.caster.push(p.i)
      if (!seen) continue
      if (d * lens < reach) this.near[p.variant].push(p.i); else this.far[p.variant].push(p.i)
      if (flags & PED_UMBRELLA) this.umbrella.push(p.i)
      if (flags & PED_PHONE && d < 60) this.phone.push(p.i)
    }
    for (const l of this.all) l.end()
    this.texture.needsUpdate = true
  }
  dispose() { for (const l of this.all) { l.mesh.customDepthMaterial?.dispose(); l.dispose() } this.texture.dispose() }
}
