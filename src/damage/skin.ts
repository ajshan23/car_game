import * as THREE from 'three'
import type { CarAsset, CarLod } from '@/cars/carAsset'
import { disposeOwn, visuals, type CarVisual } from '@/cars/CarVisual'
import type { Dent, Shape } from './deform'
import type { FromWorker, SkinLayout, ToWorker } from './deform.worker'

const LODS = ['hero', 'lod1'] as const, BUCKETS = ['opaque', 'glass'] as const
type Lod = (typeof LODS)[number]
const lodsOf = (a: CarAsset): readonly Lod[] => (a.hero === a.lod1 ? ['lod1'] : LODS)
type Bucket = (typeof BUCKETS)[number]

/** Swap the shared skin of one car for a private copy it may bend. Everything that never changes stays shared. */
function own(vis: CarVisual, lod: Lod, bucket: Bucket): THREE.BufferGeometry {
  const shared = vis.asset[lod][bucket], cur = vis.geo[lod][bucket]
  if (cur !== shared) return cur
  const g = new THREE.BufferGeometry()
  for (const [name, a] of Object.entries(shared.attributes)) g.setAttribute(name, a)
  for (const name of ['position', 'normal', 'aDmg']) {
    const a = shared.getAttribute(name) as THREE.BufferAttribute, c = new THREE.BufferAttribute(a.array.slice(), a.itemSize, a.normalized)
    c.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, c)
  }
  g.setIndex(shared.index)
  vis.geo[lod][bucket] = g
  if (vis.lod === lod || lod === 'lod1') vis.applyGeometry()
  return g
}

/** Main-thread half of the deformer: sends dents to the worker and uploads the bent vertices, one buffer a frame. */
export class SkinService {
  private readonly worker = new Worker(new URL('./deform.worker.ts', import.meta.url), { type: 'module' })
  private readonly sent = new Set<string>()
  private readonly inbox: FromWorker[] = []
  /** jobs still out, by vehicle: a panel is cut loose only after it has been bent */
  private readonly pending = new Map<string, number>()
  /** results up to this job are out of date; kept only while some are still on their way */
  private readonly floor = new Map<string, number>()
  private job = 0
  /** worst main-thread cost of one upload, ms */
  worst = 0
  workerMs = 0

  constructor() {
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => { this.inbox.push(e.data) }
    this.worker.onerror = (e) => console.error('deform worker failed:', e.message)
  }
  private post(m: ToWorker, t: Transferable[] = []) { this.worker.postMessage(m, t) }

  /** Ship one rest skin per call, so the copies are spread over frames before anything crashes. Returns true when all are there. */
  register(asset: CarAsset): boolean {
    for (const lod of lodsOf(asset)) for (const b of BUCKETS) {
      const key = `${asset.id}:${lod}:${b}`
      if (this.sent.has(key)) continue
      const g = asset[lod][b], verts = asset[lod][`${b}Verts`]
      const layout: SkinLayout = { rest: (g.getAttribute('aRest').array as Float32Array).slice(), restN: (g.getAttribute('aRestN').array as Float32Array).slice(), parts: Int32Array.from(verts.flatMap((r) => [r.part, r.start, r.count])) }
      this.post({ type: 'asset', key, layout }, [layout.rest.buffer as ArrayBuffer, layout.restN.buffer as ArrayBuffer, layout.parts.buffer as ArrayBuffer])
      this.sent.add(key)
      return false
    }
    return true
  }
  /** Copy the skin up front for a car that is sure to be hit. */
  prepare(vis: CarVisual) { own(vis, vis.lod, 'opaque'); own(vis, vis.lod, 'glass') }

  dent(id: string, vis: CarVisual, dent: Dent, shape: Shape, scale: Float32Array) {
    while (!this.register(vis.asset)) { /* first crash of a type nobody prepared */ }
    const all = lodsOf(vis.asset), order = vis.lod === 'hero' ? all : [...all].reverse()
    for (const lod of order) for (const b of BUCKETS) {
      this.post({ type: 'dent', id, key: `${vis.asset.id}:${lod}:${b}`, job: ++this.job, dent, shape, scale })
      this.pending.set(id, (this.pending.get(id) ?? 0) + 1)
    }
  }
  busy(id: string) { return (this.pending.get(id) ?? 0) > 0 }

  /** Apply at most one finished buffer. */
  update() {
    const m = this.inbox.shift()
    if (!m) return
    const left = (this.pending.get(m.id) ?? 1) - 1, stale = m.job <= (this.floor.get(m.id) ?? 0)
    if (left > 0) this.pending.set(m.id, left); else { this.pending.delete(m.id); this.floor.delete(m.id) }
    this.workerMs = Math.max(this.workerMs, m.ms)
    const vis = visuals.get(m.id)
    if (!vis || stale || !m.patches.length) return
    const [car, lod, bucket] = m.key.split(':') as [string, Lod, Bucket]
    if (vis.asset.id !== car) return
    const t0 = performance.now(), g = own(vis, lod, bucket)
    const pos = g.getAttribute('position') as THREE.BufferAttribute, nrm = g.getAttribute('normal') as THREE.BufferAttribute, dmg = g.getAttribute('aDmg') as THREE.BufferAttribute
    for (const p of m.patches) {
      ;(pos.array as Float32Array).set(p.pos, p.start * 3); pos.addUpdateRange(p.start * 3, p.pos.length)
      ;(nrm.array as Float32Array).set(p.nrm, p.start * 3); nrm.addUpdateRange(p.start * 3, p.nrm.length)
      ;(dmg.array as Uint8Array).set(p.dmg, p.start * 4); dmg.addUpdateRange(p.start * 4, p.dmg.length)
    }
    pos.needsUpdate = nrm.needsUpdate = dmg.needsUpdate = true
    this.worst = Math.max(this.worst, performance.now() - t0)
  }

  /** Straighten a car: back to the shared skin, and ignore results still on their way. */
  forget(id: string) {
    if (this.busy(id)) this.floor.set(id, this.job)
    this.post({ type: 'forget', id })
    const vis = visuals.get(id)
    if (!vis) return
    for (const lod of LODS) for (const b of BUCKETS) if (vis.geo[lod][b] !== vis.asset[lod][b]) { disposeOwn(vis.geo[lod][b], vis.asset[lod][b]); (vis.geo[lod] as CarLod)[b] = vis.asset[lod][b] }
    vis.applyGeometry()
  }
  dispose() { this.worker.terminate() }
}
