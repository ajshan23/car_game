import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { asset, loadModel } from '@/core/assets'
import { standinPerson } from './standin'

type V3 = [number, number, number]
export type PivotName = 'neck' | 'shoulderL' | 'elbowL' | 'shoulderR' | 'elbowR' | 'hipL' | 'kneeL' | 'hipR' | 'kneeR'
export type Pivots = Record<PivotName, V3>
export const PIVOT_ORDER: PivotName[] = ['neck', 'shoulderL', 'elbowL', 'shoulderR', 'elbowR', 'hipL', 'kneeL', 'hipR', 'kneeR']

export interface PersonVariant {
  index: number
  near: THREE.BufferGeometry
  far: THREE.BufferGeometry
  pivots: Pivots
  height: number
  /** pelvis centre height, thigh and shin lengths, in metres at scale 1 */
  hipY: number; thigh: number; shin: number
  uniforms: { uPiv: { value: THREE.Vector3[] }; uRestL: { value: THREE.Vector4 }; uRestR: { value: THREE.Vector4 }; uHand: { value: THREE.Vector2 }; uFace: { value: THREE.Vector3 } }
}
export const VARIANTS = 6

/** Quantised GLB attributes become plain floats in metres, with the node transform baked in. */
function plain(mesh: THREE.Mesh): THREE.BufferGeometry {
  const src = mesh.geometry, g = new THREE.BufferGeometry()
  for (const [name, size, from] of [['position', 3], ['normal', 3], ['_part', 1], ['_region', 1], ['_ao', 1, 'color']] as const) {
    const a = src.getAttribute(from ?? name)
    if (!a) { if (name === 'normal' || from) continue; throw new Error(`people.glb: ${mesh.name} has no ${name}`) }
    const out = new Float32Array(a.count * size)
    for (let i = 0; i < a.count; i++) { out[i * size] = a.getX(i); if (size === 3) { out[i * 3 + 1] = a.getY(i); out[i * 3 + 2] = a.getZ(i) } }
    if (size === 1 && !from) for (let i = 0; i < out.length; i++) out[i] = Math.round(out[i])
    g.setAttribute(name, new THREE.BufferAttribute(out, size))
  }
  if (src.index) g.setIndex(src.index.clone())
  mesh.updateWorldMatrix(true, false)
  g.applyMatrix4(mesh.matrixWorld)
  if (!g.getAttribute('normal')) g.computeVertexNormals()
  return g
}

/** Where the eyes go when people.json does not say: just above the middle of the head, at the front of the skin there. */
function faceOf(g: THREE.BufferGeometry, neck: number): [number, number] {
  const p = g.getAttribute('position'), part = g.getAttribute('_part'), region = g.getAttribute('_region')
  let top = -Infinity, chin = Infinity
  for (let i = 0; i < p.count; i++) if (part.getX(i) === 1) top = Math.max(top, p.getY(i))
  // the chin is the lowest point that still sticks out in front
  let front = -Infinity
  for (let i = 0; i < p.count; i++) if (part.getX(i) === 1 && region.getX(i) === 0) front = Math.max(front, p.getZ(i))
  for (let i = 0; i < p.count; i++) if (part.getX(i) === 1 && region.getX(i) === 0 && p.getZ(i) > front - 0.045 && p.getY(i) > neck) chin = Math.min(chin, p.getY(i))
  const eyes = chin + (top - chin) * 0.52
  let z = -Infinity
  for (let i = 0; i < p.count; i++) if (part.getX(i) === 1 && region.getX(i) === 0 && Math.abs(p.getY(i) - eyes) < 0.03 && Math.abs(p.getX(i)) > 0.015) z = Math.max(z, p.getZ(i))
  return [eyes, Number.isFinite(z) ? z : front]
}

/** The loader splits a mesh with several materials into a group; put it back together. */
function body(scene: THREE.Object3D, name: string): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  scene.getObjectByName(name)?.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.push(plain(o as THREE.Mesh)) })
  if (!parts.length) throw new Error(`people.glb has no ${name}`)
  return parts.length === 1 ? parts[0] : mergeGeometries(parts)
}

/** What people.json says beyond the pivots; stand-ins have none of it. */
interface Extras { face?: [number, number]; hand?: [number, number]; traits?: number }

function build(index: number, near: THREE.BufferGeometry, far: THREE.BufferGeometry, pivots: Pivots, extras: Extras = {}): PersonVariant {
  // a missing vertex attribute reads as zero, which would be black: unoccluded has to be written out
  for (const g of [near, far]) if (!g.getAttribute('_ao')) g.setAttribute('_ao', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(1), 1))
  near.computeBoundingBox()
  const v = (n: PivotName) => new THREE.Vector3(...pivots[n])
  const rest = (a: PivotName, b: PivotName) => {
    const q = new THREE.Quaternion().setFromUnitVectors(v(b).sub(v(a)).normalize(), new THREE.Vector3(0, -1, 0))
    return new THREE.Vector4(q.x, q.y, q.z, q.w)
  }
  const face = extras.face ?? faceOf(near, pivots.neck[1])
  const hipY = (pivots.hipL[1] + pivots.hipR[1]) / 2
  return {
    index, near, far, pivots, height: near.boundingBox!.max.y, hipY, thigh: hipY - pivots.kneeL[1], shin: pivots.kneeL[1],
    uniforms: { uPiv: { value: PIVOT_ORDER.map(v) }, uRestL: { value: rest('shoulderL', 'elbowL') }, uRestR: { value: rest('shoulderR', 'elbowR') }, // without a known wrist nothing is far enough down the arm to be a finger
      uHand: { value: new THREE.Vector2(...(extras.hand ?? [9, 1])) }, uFace: { value: new THREE.Vector3(...face, extras.traits ?? 0) } },
  }
}

let cache: Promise<PersonVariant[]> | null = null
export function loadPeople(): Promise<PersonVariant[]> {
  return (cache ??= (async () => {
    try {
      const [gltf, meta] = await Promise.all([loadModel(asset('models/people.glb')), fetch(asset('models/people.json')).then((r) => r.json())])
      return Array.from({ length: VARIANTS }, (_, i) => {
        const m = (meta[`Person_${i}`] ?? meta.meshes?.[`Person_${i}`]) as { pivots: Pivots } & Extras
        return build(i, body(gltf.scene, `Person_${i}`), body(gltf.scene, `Person_${i}_lod1`), m.pivots, m)
      })
    } catch (e) {
      console.warn('people.glb unavailable, using stand-ins:', (e as Error).message)
      return Array.from({ length: VARIANTS }, (_, i) => { const a = standinPerson(i, 0); return build(i, a.geometry, standinPerson(i, 1).geometry, a.pivots) })
    }
  })())
}
export function usePeople(): PersonVariant[] | null {
  const [v, set] = useState<PersonVariant[] | null>(null)
  useEffect(() => { let on = true; void loadPeople().then((p) => on && set(p)); return () => { on = false } }, [])
  return v
}
