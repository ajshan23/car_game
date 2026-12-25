import * as THREE from 'three'
import { budget } from '@/core/budget'
import { BLOCKS } from '../layout'
import { BUILDINGS, type Building } from '../plan/buildings'
import { Mesher } from '../kit/mesher'
import { BEACONS, erect, type Kit } from './buildings'
import { cityMaterial, type Mat } from './materials'

/** Small geometry that only reads up close; skipped beyond this distance from the block. */
const DETAIL: Partial<Record<Mat, number>> = { rail: 170, trim: 170 }
/** Kept per block for distance and shadow decisions; everything else merges into four quarters to save draw calls. */
const PER_BLOCK = new Set<Mat>(['solid', 'trim', 'rail'])
const SHADOW_DETAIL = 90

/** Invisible in the picture, solid in the shadow map: one draw call shades the whole city. */
function shadowHull(): THREE.Mesh {
  const m = new Mesher()
  for (const b of BUILDINGS) { m.frame(b.x, 0, b.z, b.yaw); m.box(-b.w / 2, Math.max(0, b.base - 1), -b.d / 2, b.w / 2, b.h, b.d / 2); if (b.roof === 'gable') { const alongX = (b.open & 5) !== 0 || (b.open & 10) === 0, L = (alongX ? b.w : b.d) / 2, D = (alongX ? b.d : b.w) / 2, t = b.h + D * 0.68; m.frame(b.x, 0, b.z, b.yaw + (alongX ? 0 : Math.PI / 2)); m.quad(-L, b.h, D, L, b.h, D, L, t, 0, -L, t, 0); m.quad(L, b.h, -D, -L, b.h, -D, -L, t, 0, L, t, 0); m.tri(L, b.h, D, L, b.h, -D, L, t, 0, [0, 0, 0, 0, 0, 0]); m.tri(-L, b.h, -D, -L, b.h, D, -L, t, 0, [0, 0, 0, 0, 0, 0]) } }
  const mesh = new THREE.Mesh(m.build(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }))
  mesh.name = 'city-shadow'; mesh.castShadow = true; mesh.frustumCulled = false; mesh.renderOrder = -10
  return mesh
}
/** Aviation lights on the tallest roofs, blinking together. */
function beacons(): THREE.Points {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(BEACONS.flat(), 3))
  const m = new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, transparent: true, depthWrite: false, color: '#ff1408', blending: THREE.AdditiveBlending })
  const u = { value: 0 }
  m.onBeforeCompile = (s) => { s.uniforms.uBeacon = u; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uBeacon;').replace('#include <color_fragment>', '#include <color_fragment>\n{ float r_ = length(gl_PointCoord - .5) * 2.; diffuseColor.rgb *= 9.; diffuseColor.a = smoothstep(1., .1, r_) * uBeacon; }') }
  const p = new THREE.Points(g, m); p.userData.level = u; p.name = 'beacons'
  return p
}

export function createCity() {
  const group = new THREE.Group(); group.name = 'city'
  const cells = new Map<string, Map<Mat, Mesher>>(), quarter = (b: Building) => (b.x < -50 ? (b.z < 82 ? 'old' : 'homes') : b.x < 248 ? 'centre' : 'east')
  const cellOf = (b: Building) => { const k = BLOCKS.find((q) => b.x > q.x0 - 4 && b.x < q.x1 + 4 && b.z > q.z0 - 4 && b.z < q.z1 + 4); return k ? (k.id === 15 ? `15${b.z > 160 ? 's' : 'n'}` : `${k.id}`) : b.x < 0 ? 'quay-w' : 'quay-e' }
  for (const b of BUILDINGS) {
    const kitOf = (c: string) => { let q = cells.get(c); if (!q) cells.set(c, (q = new Map())); return q }, block = kitOf(cellOf(b)), wide = kitOf(quarter(b))
    const k: Kit = (m) => { const kit = PER_BLOCK.has(m) ? block : wide; let q = kit.get(m); if (!q) kit.set(m, (q = new Mesher())); return q }
    erect(k, b, BUILDINGS)
  }
  const near: { mesh: THREE.Mesh; to: number; shadow: boolean }[] = []
  for (const kit of cells.values()) for (const [m, mesher] of kit) {
    if (mesher.empty || (m === 'trim' && !budget().trim)) continue
    const mesh = new THREE.Mesh(mesher.build(), cityMaterial(m)); mesh.name = `city-${m}`; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false
    group.add(mesh)
    if (PER_BLOCK.has(m)) near.push({ mesh, to: DETAIL[m] ?? Infinity, shadow: m !== 'trim' })
  }
  const hull = shadowHull(), lights = beacons(); group.add(hull, lights)
  return {
    group,
    update(cam: THREE.Vector3, _dt: number, time: number) {
      for (let i = 0; i < near.length; i++) {
        const n = near[i], b = n.mesh.geometry.boundingBox!, dx = Math.max(b.min.x - cam.x, 0, cam.x - b.max.x), dz = Math.max(b.min.z - cam.z, 0, cam.z - b.max.z), dy = Math.max(0, cam.y - b.max.y), d = Math.hypot(dx, dy, dz)
        n.mesh.visible = d < n.to; n.mesh.castShadow = n.shadow && d < SHADOW_DETAIL
      }
      const f = time % 1.6; lights.userData.level.value = Math.max(0, 1 - Math.abs(f - 0.35) * 3.4) * 0.9 + 0.1
    },
    dispose() { group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); (hull.material as THREE.Material).dispose(); (lights.material as THREE.Material).dispose() },
  }
}
