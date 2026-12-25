import { useEffect, useLayoutEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { budget } from '@/core/budget'
import { events } from '@/core/events'
import { registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { GameMode, Quality } from '@/core/types'
import { onTheHighway } from '../highway/live'
import { usePeople, type PersonVariant } from '../people/assets'
import { heldGeometry, heldMaterial, type HeldKind } from '../people/held'
import { atlasRows, bakeAtlas, impostorMaterial, type ImpostorAtlas } from '../people/impostor'
import { personMaterial } from '../people/material'
import { InstanceList } from '../people/instances'
import { blobGeometry, blobMaterial } from '../people/shadowBlob'
import { FLAG_FLAG, FLAG_PHONE, FLAG_SEATED, FLAG_UMBRELLA, STRIDE, planCrowd, type CrowdPlan } from './plan'
import { CrowdReactions, KIND_CHEER } from './reactions'

/** Metres (at a 55° lens) up to which people are drawn with the full and the light mesh; impostors beyond. */
const REACH: Record<Quality, [number, number]> = { low: [9, 40], medium: [13, 55], high: [18, 72], ultra: [26, 100] }

const PLANS = new Map<GameMode, CrowdPlan>()
const planFor = (m: GameMode) => { let p = PLANS.get(m); if (!p) PLANS.set(m, (p = planCrowd(m, 5, budget().crowd))); return p }

/** Meshes and materials live as long as the component; only the plan underneath is swapped between modes. */
class CrowdView {
  readonly group = new THREE.Group()
  private readonly near: InstanceList[]
  private readonly far: InstanceList[]
  private readonly cards: InstanceList
  private readonly blobs: InstanceList
  private readonly held: Record<HeldKind, InstanceList>
  private readonly lists: InstanceList[]
  private readonly risers: THREE.InstancedMesh
  private readonly texture: THREE.DataTexture
  private readonly frustum = new THREE.Frustum()
  private readonly sphere = new THREE.Sphere()
  private readonly m4 = new THREE.Matrix4()
  private plan!: CrowdPlan
  private level = new Uint8Array(0)
  private flags = new Uint8Array(0)

  constructor(largest: CrowdPlan, variants: PersonVariant[], atlas: ImpostorAtlas, reactions: CrowdReactions) {
    const height = Math.max(1, Math.ceil((largest.count * 3) / 768))
    this.texture = new THREE.DataTexture(new Float32Array(768 * height * 4), 768, height, THREE.RGBAFormat, THREE.FloatType)
    const u = { uCrowd: { value: this.texture }, ...reactions.uniforms }, cap = largest.count, some = Math.ceil(cap / 3)
    this.near = variants.map((v) => new InstanceList(v.near, personMaterial('crowd', v, u, true), some, `crowd-near-${v.index}`))
    this.far = variants.map((v) => new InstanceList(v.far, personMaterial('crowd', v, u, false), some, `crowd-far-${v.index}`))
    this.cards = new InstanceList(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), impostorMaterial(atlas, atlasRows(variants.length), u), cap, 'crowd-cards')
    this.blobs = new InstanceList(blobGeometry(), blobMaterial(u.uCrowd), some, 'crowd-shadows', true)
    const hold = (k: HeldKind) => new InstanceList(heldGeometry(k), heldMaterial(k, 'crowd', variants, u), some, `crowd-${k}`)
    this.held = { flag: hold('flag'), umbrella: hold('umbrella'), phone: hold('phone') }
    this.lists = [...this.near, ...this.far, this.cards, this.blobs, this.held.flag, this.held.umbrella, this.held.phone]
    this.risers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: '#5d6266', roughness: 0.55, metalness: 0.6 }), Math.max(1, largest.risers.length))
    this.risers.castShadow = this.risers.receiveShadow = true; this.risers.name = 'crowd-risers'; this.group.add(this.risers)
    for (const l of this.lists) { l.mesh.receiveShadow = l !== this.blobs; this.group.add(l.mesh) }
  }
  setPlan(plan: CrowdPlan) {
    this.plan = plan
    ;(this.texture.image.data as unknown as Float32Array).set(plan.data); this.texture.needsUpdate = true
    this.flags = Uint8Array.from({ length: plan.count }, (_, i) => plan.data[i * STRIDE + 6])
    this.level = new Uint8Array(plan.chunks.length).fill(255)
    const q = new THREE.Quaternion(), at = new THREE.Vector3(), size = new THREE.Vector3()
    plan.risers.forEach((r, i) => this.risers.setMatrixAt(i, this.m4.compose(at.set(r.x, r.y, r.z), q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, r.yaw), size.set(r.length, r.height, 0.74))))
    this.risers.count = plan.risers.length; this.risers.visible = plan.risers.length > 0; this.risers.instanceMatrix.needsUpdate = true
    if (plan.risers.length) this.risers.computeBoundingSphere()
  }

  /** Per chunk visibility and detail; instance lists are only rewritten when some chunk changed. */
  update(camera: THREE.PerspectiveCamera, quality: Quality, raining: boolean) {
    camera.updateMatrixWorld()
    this.frustum.setFromProjectionMatrix(this.m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const lens = Math.tan((camera.fov * Math.PI) / 360) / 0.52, [r0, r1] = REACH[quality], p = camera.position
    const { chunks, variant } = this.plan
    let dirty = false
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i], was = this.level[i]
      this.sphere.center.set(c.x, c.y, c.z); this.sphere.radius = c.r + 0.5
      let lv = 3
      if (this.frustum.intersectsSphere(this.sphere)) {
        const d = Math.max(0, Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) - c.r) * lens
        lv = d < r0 * (was === 0 ? 1.1 : 1) ? 0 : d < r1 * (was <= 1 ? 1.08 : 1) ? 1 : 2
      }
      if (lv !== was) { this.level[i] = lv; dirty = true }
    }
    if (dirty) {
      for (const l of this.lists) l.begin()
      for (let i = 0; i < chunks.length; i++) {
        const lv = this.level[i]
        if (lv === 3) continue
        const c = chunks[i]
        for (let k = c.start, e = c.start + c.count; k < e; k++) {
          if (lv === 0) this.near[variant[k]].push(k); else if (lv === 1) this.far[variant[k]].push(k); else this.cards.push(k)
          const f = this.flags[k]
          if (f & FLAG_FLAG) this.held.flag.push(k)
          if (f & FLAG_UMBRELLA) this.held.umbrella.push(k)
          if (lv < 2) { if (f & FLAG_PHONE) this.held.phone.push(k); if (!(f & FLAG_SEATED)) this.blobs.push(k) }
        }
      }
      for (const l of this.lists) l.end()
    }
    this.held.umbrella.mesh.visible = raining && this.held.umbrella.count > 0
  }
  dispose() { this.risers.geometry.dispose(); (this.risers.material as THREE.Material).dispose(); this.risers.dispose(); for (const l of this.lists) l.dispose(); this.texture.dispose() }
}

/** The audience. `mode` fixes it for benches; in the game it follows the store, and during a highway run it is not there at all. */
export function Crowd({ mode }: { mode?: GameMode }) {
  const people = usePeople()
  const gl = useThree((s) => s.gl), camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const away = useGame(onTheHighway), roaming = useGame((s) => s.phase === 'roaming') && !away
  const kind: GameMode = mode ?? (roaming ? 'freeroam' : 'race')
  const reactions = useMemo(() => new CrowdReactions((e) => events.emit('crowd:react', e)), [])
  const atlas = useMemo(() => (people ? bakeAtlas(gl, people) : null), [gl, people])
  useEffect(() => () => atlas?.dispose(), [atlas])
  const view = useMemo(() => (people && atlas ? new CrowdView(planFor('race'), people, atlas, reactions) : null), [people, atlas, reactions])
  useEffect(() => () => view?.dispose(), [view])
  useLayoutEffect(() => { const plan = planFor(kind); reactions.setSites(plan.sites); view?.setPlan(plan) }, [view, kind, reactions])

  useEffect(() => {
    if (away) return
    const at = (id: string) => runtime.vehicles.get(id)?.position
    const cheer = (id: string, level: number, dur: number) => { const p = at(id); if (p) reactions.react(KIND_CHEER, p.x, p.z, level, dur) }
    const off = [
      registerSystem('npc', (dt, time) => reactions.update(dt, time, runtime.vehicles, runtime.playerId, useGame.getState().phase), 20),
      events.on('collision', (e) => reactions.onCollision(e, runtime.vehicles)),
      events.on('race:overtake', (e) => cheer(e.vehicleId, e.vehicleId === runtime.playerId ? 1 : e.position === 1 ? 0.85 : 0.5, 3.5)),
      events.on('race:lap', (e) => cheer(e.vehicleId, e.best || e.vehicleId === runtime.playerId ? 0.9 : 0.35, 4)),
      events.on('race:finish', (e) => cheer(e.vehicleId, e.vehicleId === runtime.playerId || e.position === 1 ? 1 : 0.6, 8)),
      events.on('race:go', () => reactions.react(KIND_CHEER, 0, 398, 1, 6)),
    ]
    return () => off.forEach((f) => f())
  }, [reactions, away])
  useEffect(() => {
    if (!view || away) return
    return registerSystem('world', () => view.update(camera, useGame.getState().quality, runtime.env.rain > 0.02), 20)
  }, [view, camera, away])
  return view && !away ? <primitive object={view.group} /> : null
}
