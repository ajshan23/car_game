import * as THREE from 'three'
import { LAKE, SEA_LEVEL, SEA_Z } from '../layout'
import { waterMaterial } from './material'

/** Fan-shaped grid: fine beside the shore where waves have shape, stretching to the horizon. */
function seaGeometry(): THREE.BufferGeometry {
  const xs: number[] = [], zs: number[] = []
  for (let x = -4000; x < -700; x += 300) xs.push(x); for (let x = -700; x < 700; x += 5) xs.push(x); for (let x = 700; x <= 4000; x += 300) xs.push(x)
  let z = SEA_Z - 0.4, dz = 1.6; while (z < 4000) { zs.push(z); z += dz; dz *= z > 620 ? 1.32 : 1.035 } zs.push(4000)
  const p: number[] = [], idx: number[] = [], nx = xs.length
  for (const q of zs) for (const x of xs) p.push(x, 0, q)
  for (let j = 0; j + 1 < zs.length; j++) for (let i = 0; i + 1 < nx; i++) { const a = j * nx + i; idx.push(a, a + nx, a + nx + 1, a, a + nx + 1, a + 1) }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(idx); g.computeBoundingSphere()
  return g
}
function lakeGeometry(): THREE.BufferGeometry {
  const R = 22, S = 72, p: number[] = [0, 0, 0], idx: number[] = []
  for (let r = 1; r <= R; r++) for (let s = 0; s < S; s++) { const a = (s / S) * Math.PI * 2, k = (r / R) * 1.12; p.push(Math.cos(a) * LAKE.rx * k, 0, Math.sin(a) * LAKE.rz * k) }
  const at = (r: number, s: number) => (r ? 1 + (r - 1) * S + (s % S) : 0)
  for (let s = 0; s < S; s++) { idx.push(0, at(1, s + 1), at(1, s)); for (let r = 1; r < R; r++) idx.push(at(r, s), at(r, s + 1), at(r + 1, s + 1), at(r, s), at(r + 1, s + 1), at(r + 1, s)) }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(idx); g.computeBoundingSphere()
  return g
}
export function createWater() {
  const group = new THREE.Group(); group.name = 'water'
  const sea = new THREE.Mesh(seaGeometry(), waterMaterial({ kind: 'sea' })), lake = new THREE.Mesh(lakeGeometry(), waterMaterial({ kind: 'lake' }))
  sea.position.y = SEA_LEVEL; lake.position.set(LAKE.x, LAKE.level, LAKE.z); lake.renderOrder = 2
  for (const m of [sea, lake]) { m.receiveShadow = true; group.add(m) }
  return { group, sea, lake, dispose() { for (const m of [sea, lake]) { m.geometry.dispose(); m.material.dispose() } } }
}
