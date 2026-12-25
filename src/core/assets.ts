import { useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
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

let ktx2: KTX2Loader | null = null
const gltf = new GLTFLoader()
gltf.setMeshoptDecoder(MeshoptDecoder)
const track = { total: 0, done: 0 }
const bump = (d: number) => { d ? track.done++ : track.total++; useGame.setState({ progress: track.total ? track.done / track.total : 0 }) }
async function tracked<T>(p: Promise<T>): Promise<T> { bump(0); try { return await p } finally { bump(1) } }

export function initLoaders(gl: THREE.WebGLRenderer) {
  if (ktx2) return
  ktx2 = new KTX2Loader().setTranscoderPath('/basis/').detectSupport(gl)
  gltf.setKTX2Loader(ktx2)
}

const manifest: Promise<Record<string, { metres: number; albedo: string; roughness: number; emissive?: boolean; metresV?: number }>> =
  typeof fetch === 'undefined' || typeof document === 'undefined' ? Promise.resolve({}) : fetch('/textures/manifest.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
const texCache = new Map<string, Promise<TextureSet>>()

export function loadTextureSet(name: TextureSetName, res = useGame.getState().textureRes): Promise<TextureSet> {
  const key = `${res}/${name}`
  let p = texCache.get(key)
  if (!p) {
    p = tracked((async () => {
      const m = (await manifest)[name] ?? { metres: 4, albedo: '#8a8a88', roughness: 0.9, metresV: undefined, emissive: false }
      const one = async (kind: string, srgb: boolean) => {
        try {
          const t = await ktx2!.loadAsync(`/textures/${res}/${name}_${kind}.ktx2`)
          t.wrapS = t.wrapT = THREE.RepeatWrapping
          t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
          t.anisotropy = 16
          t.minFilter = THREE.LinearMipmapLinearFilter
          return t as THREE.Texture
        } catch { return null }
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
  if (!p) gltfCache.set(url, (p = tracked(gltf.loadAsync(url))))
  return p
}
/** Call once inside the Canvas before anything loads. */
export function useLoaders() { const gl = useThree((s) => s.gl); useMemo(() => initLoaders(gl), [gl]) }
