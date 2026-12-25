import { P } from '@/cars/parts'
import { deform, type Dent, type Shape, type Skin } from './deform'

/** bumper covers, skirts, mirrors: moulded plastic */
const PLASTIC = new Set<number>([P.Bumper_F, P.Bumper_R, P.Mirror_L, P.Mirror_R, P.Splitter, P.Diffuser, P.Skirt_L, P.Skirt_R])

/** Owns a copy of every damaged car's skin and bends it off the main thread; sends back only the runs that moved. */
export interface SkinLayout { rest: Float32Array; restN: Float32Array; /** [part, firstVertex, count] triples */ parts: Int32Array }
export type ToWorker =
  | { type: 'asset'; key: string; layout: SkinLayout }
  | { type: 'dent'; id: string; key: string; job: number; dent: Dent; shape: Shape; /** part scale: 0 leaves a part alone */ scale: Float32Array }
  | { type: 'forget'; id: string }
export interface Patch { start: number; pos: Float32Array; nrm: Float32Array; dmg: Uint8Array }
export interface FromWorker { id: string; key: string; job: number; patches: Patch[]; ms: number }

const assets = new Map<string, SkinLayout>(), skins = new Map<string, Skin>()
const post = (m: FromWorker, t: Transferable[]) => (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(m, t)

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data
  if (m.type === 'asset') { assets.set(m.key, m.layout); return }
  if (m.type === 'forget') { for (const k of skins.keys()) if (k.startsWith(m.id + '|')) skins.delete(k); return }
  const a = assets.get(m.key)
  if (!a) return
  const t0 = performance.now(), sk = `${m.id}|${m.key}`
  let s = skins.get(sk)
  if (!s) skins.set(sk, (s = { rest: a.rest, restN: a.restN, pos: a.rest.slice(), nrm: a.restN.slice(), dmg: new Uint8Array((a.rest.length / 3) * 4) }))
  const patches: Patch[] = [], transfer: Transferable[] = []
  for (let i = 0; i < a.parts.length; i += 3) {
    const part = a.parts[i], start = a.parts[i + 1], count = a.parts[i + 2], k = m.scale[part]
    if (k <= 0 || !deform(s, start, count, m.dent, m.shape, k, PLASTIC.has(part) ? 0.3 : 1)) continue
    const p: Patch = { start, pos: s.pos.slice(start * 3, (start + count) * 3), nrm: s.nrm.slice(start * 3, (start + count) * 3), dmg: s.dmg.slice(start * 4, (start + count) * 4) }
    patches.push(p); transfer.push(p.pos.buffer as ArrayBuffer, p.nrm.buffer as ArrayBuffer, p.dmg.buffer as ArrayBuffer)
  }
  post({ id: m.id, key: m.key, job: m.job, patches, ms: performance.now() - t0 }, transfer)
}
