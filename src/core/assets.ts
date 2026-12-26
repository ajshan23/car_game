import { useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { problem } from '@/ui/problem'
import { budget } from './budget'
import { device, giveUp, touch } from './device'
import type { Quality } from './types'
import { useGame } from './store'

/**
 * Texture sets live in public/textures/<res>/<set>_{albedo,normal,orm}.ktx2 with public/textures/manifest.json:
 *   { "<set>": { "metres": 4, "albedo": "#888", "roughness": 0.9 } }
 * `metres` is the real-world size of one tile. ORM = occlusion R, roughness G, metalness B.
 * A set that is missing falls back to its flat manifest colour, so a scene never fails to load.
 */
export type TextureSetName =
  | 'asphalt' | 'sidewalk' | 'concrete' | 'grass' | 'gravel' | 'brick' | 'stucco' | 'stone'
  | 'facade_glass' | 'facade_office' | 'facade_resi' | 'facade_shop' | 'metal_panel' | 'roof' | 'bark'
export interface TextureSet { map: THREE.Texture | null; normalMap: THREE.Texture | null; ormMap: THREE.Texture | null; emissiveMap: THREE.Texture | null; metres: number; /** vertical size of a tile that is not square */ metresV: number; color: string; roughness: number }

export type Res = '4k' | '2k' | '1k'
const SIZES: Res[] = ['1k', '2k', '4k']
/** Surfaces a driver sees from a metre or two. On a phone only these get more than 1K: all of them in 2K would take 250 MB there. */
const CLOSE_UP: Partial<Record<Quality, readonly TextureSetName[]>> = { medium: ['asphalt', 'grass', 'concrete'], high: ['asphalt', 'grass', 'concrete', 'sidewalk', 'gravel', 'stone', 'facade_shop'] }
/** What a set should have now: the setting, or less when nobody would see more. */
function sizeFor(name: TextureSetName, max: Res): Res {
  const { textureRes, quality } = useGame.getState(), most = touch && !(CLOSE_UP[quality === 'ultra' ? 'high' : quality]?.includes(name)) ? '1k' : max
  return SIZES[Math.min(SIZES.indexOf(textureRes), SIZES.indexOf(most))]
}
/** Files next to index.html, wherever the site is hosted. */
export const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`
let ktx2: KTX2Loader | null = null, renderer: THREE.WebGLRenderer | null = null
const gltf = new GLTFLoader()
gltf.setMeshoptDecoder(MeshoptDecoder)
const track = { total: 0, done: 0 }
const bump = (d: number) => { d ? track.done++ : track.total++; useGame.setState({ progress: track.total ? track.done / track.total : 0 }) }
export async function tracked<T>(p: Promise<T>): Promise<T> { bump(0); try { return await p } finally { bump(1); restWorkers() } }

let rest: ReturnType<typeof setTimeout> | undefined
/** Each transcoder holds a WASM heap the size of the largest texture it has seen. The pool starts new ones when it is asked again. */
function restWorkers() {
  clearTimeout(rest)
  rest = setTimeout(() => { if (track.done === track.total && !swapping) ktx2?.workerPool.dispose() }, 4000)
}

export function initLoaders(gl: THREE.WebGLRenderer) {
  if (ktx2) return
  ktx2 = new KTX2Loader().setTranscoderPath(asset('basis/')).setWorkerLimit(budget().transcoders).detectSupport(gl)
  gltf.setKTX2Loader(ktx2)
  // texture data is dropped once it is uploaded, so after a lost context only a fresh start brings everything back
  // only what was lost in the background comes back by itself: restarting after a failure would run into the same one for ever
  let away = false
  gl.domElement.addEventListener('webglcontextrestored', () => { if (away) location.reload() })
  renderer = gl
  let back = -1e9
  document.addEventListener('visibilitychange', () => { if (!document.hidden) back = performance.now() })
  gl.domElement.addEventListener('webglcontextlost', () => {
    // phones take the graphics away from a page in the background; that says nothing about memory, and 'restored' reloads
    away = document.hidden || performance.now() - back < 3000
    if (away) return
    giveUp(useGame.getState().quality); problem(device.bare ? 'small' : 'context')
  })
}

const manifest: Promise<Record<string, { metres: number; albedo: string; roughness: number; emissive?: boolean; metresV?: number }>> =
  typeof fetch === 'undefined' || typeof document === 'undefined' ? Promise.resolve({}) : fetch(asset('textures/manifest.json')).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
const texCache = new Map<string, Promise<TextureSet>>()

const NONE = new Uint8Array(0)
/** three keeps the texels of a compressed texture for the life of the page although only the upload needs them. */
const dropTexels = (t: THREE.Texture) => { for (const m of (t as THREE.CompressedTexture).mipmaps ?? []) m.data = NONE }
/** The same for a texture painted once on a canvas. */
export function dropCanvas(t: THREE.CanvasTexture): THREE.CanvasTexture {
  t.onUpdate = () => { const c = t.image as HTMLCanvasElement; c.width = c.height = 1 }
  return t
}

async function loadTexture(res: Res, file: string, srgb: boolean, upload = true): Promise<THREE.CompressedTexture | null> {
  try {
    const t = await ktx2!.loadAsync(asset(`textures/${res}/${file}.ktx2`))
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    t.anisotropy = { low: 2, medium: 4, high: 16, ultra: 16 }[useGame.getState().quality]
    t.minFilter = THREE.LinearMipmapLinearFilter
    t.onUpdate = dropTexels
    // at once: otherwise the texels wait in the page until something with this texture is on screen
    if (upload) renderer?.initTexture(t)
    return t
  } catch { return null }
}

/** Textures that follow the quality setting. Their contents are swapped in place, so no material needs to know. */
const followers: { t: THREE.CompressedTexture; name: TextureSetName; file: string; srgb: boolean; res: Res; max: Res }[] = []
let swapping = false
async function follow() {
  if (swapping) return
  swapping = true
  for (;;) {
    const f = followers.find((x) => x.res !== sizeFor(x.name, x.max))
    if (!f) break
    const want = (f.res = sizeFor(f.name, f.max))
    const n = await loadTexture(want, f.file, f.srgb, false)
    if (!n) continue
    f.t.dispose()
    f.t.source = n.source; f.t.mipmaps = n.mipmaps; f.t.format = n.format; f.t.anisotropy = n.anisotropy; f.t.needsUpdate = true
  }
  swapping = false
  restWorkers()
}
useGame.subscribe((s, was) => { if (s.textureRes !== was.textureRes || s.quality !== was.quality) void follow() })

/** The set follows the texture setting, also when that changes later, but never gets larger than `max`. */
export function loadTextureSet(name: TextureSetName, max: Res = '4k'): Promise<TextureSet> {
  const key = `${max}/${name}`
  let p = texCache.get(key)
  if (!p) {
    p = tracked((async () => {
      const m = (await manifest)[name] ?? { metres: 4, albedo: '#8a8a88', roughness: 0.9, metresV: undefined, emissive: false }
      const one = async (kind: string, srgb: boolean) => {
        const res = sizeFor(name, max), file = `${name}_${kind}`, t = (await loadTexture(res, file, srgb)) ?? (res === '1k' ? null : await loadTexture('1k', file, srgb))
        if (t) { followers.push({ t, name, file, srgb, res, max }); void follow() }
        return t
      }
      const known = name in (await manifest)
      const [map, normalMap, ormMap, emissiveMap] = known
        ? await Promise.all([one('albedo', true), one('normal', false), one('orm', false), m.emissive ? one('emissive', true) : null])
        : [null, null, null, null]
      return { map, normalMap, ormMap, emissiveMap, metres: m.metres, metresV: m.metresV ?? m.metres, color: m.albedo, roughness: m.roughness }
    })())
    texCache.set(key, p)
  }
  return p
}

const gltfCache = new Map<string, Promise<GLTF>>()
/** Shared and cached: clone before mutating. */
export function loadModel(url: string): Promise<GLTF> {
  let p = gltfCache.get(url)
  if (!p) { gltfCache.set(url, (p = tracked(gltf.loadAsync(url)))); p.catch(() => gltfCache.delete(url)) }
  return p
}
/** For a caller that has turned the file into something else and will not ask for it again. */
export const releaseModel = (url: string) => void gltfCache.delete(url)
/** Call once inside the Canvas before anything loads. */
export function useLoaders() { const gl = useThree((s) => s.gl); useMemo(() => initLoaders(gl), [gl]) }
