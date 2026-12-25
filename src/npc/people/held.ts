/** Flags, umbrellas and phones: instanced once for all body types, placed in the holder's hand by the shared rig. */
import * as THREE from 'three'
import { sharedUniforms } from '@/core/shared'
import type { PersonVariant } from './assets'
import { CROWD_GLSL, PED_GLSL, RIG_GLSL } from './rig.glsl'
import type { Rig } from './material'
import { COLOR_GLSL } from './palette'

export type HeldKind = 'flag' | 'umbrella' | 'phone'

/** aHold: x = 0 rigid / 1 cloth or canopy, y,z = cloth coordinates */
function geometry(kind: HeldKind): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], hold: number[] = [], idx: number[] = []
  const add = (g: THREE.BufferGeometry, tag: (x: number, y: number, z: number) => [number, number, number]) => {
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), base = pos.length / 3
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); hold.push(...tag(p.getX(i), p.getY(i), p.getZ(i))) }
    const ix = g.index!
    for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i))
    g.dispose()
  }
  if (kind === 'flag') {
    add(new THREE.CylinderGeometry(0.009, 0.012, 1.35, 5, 1, true).translate(0, 0.5, 0), () => [0, 0, 0])
    add(new THREE.PlaneGeometry(1, 1, 18, 5).translate(0.5, 0, 0), (x, y) => [1, x, y + 0.5])
  } else if (kind === 'umbrella') {
    add(new THREE.CylinderGeometry(0.008, 0.008, 0.95, 5, 1, true).translate(0, 0.37, 0), () => [0, 0, 0])
    // eight ribs: the cloth sags between them, so alternate the rim radius
    const rings = [[0.02, 0.86], [0.24, 0.82], [0.44, 0.71], [0.56, 0.58]], seg = 16, base = pos.length / 3
    for (const [r, y] of rings) for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2, sag = k % 2 && r > 0.1 ? 0.965 : 1
      pos.push(Math.cos(a) * r * sag, y - (k % 2 ? 0.012 * r : 0), Math.sin(a) * r * sag)
      const n = new THREE.Vector3(Math.cos(a) * r * 1.4, 0.75, Math.sin(a) * r * 1.4).normalize(); nor.push(n.x, n.y, n.z); hold.push(1, r / 0.56, k / seg)
    }
    for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < seg; k++) { const o = base + i * (seg + 1) + k; idx.push(o, o + 1, o + seg + 1, o + 1, o + seg + 2, o + seg + 1) }
  } else {
    add(new THREE.BoxGeometry(0.074, 0.15, 0.009), (_x, _y, z) => [z < 0 ? 1 : 0, 0, 0])
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aHold', new THREE.Float32BufferAttribute(hold, 3))
  g.setIndex(idx)
  return g
}
const cache = new Map<HeldKind, THREE.BufferGeometry>()
export const heldGeometry = (k: HeldKind) => { let g = cache.get(k); if (!g) cache.set(k, (g = geometry(k))); return g }

const PLACE: Record<HeldKind, string> = {
  flag: /* glsl */ `
    vec4 tilt = qmul(q, qx(-0.85)); // the pole lies across the palm, halfway between forearm and thumb
    vec3 base = at + qrot(tilt, vec3(0.0, position.y, 0.0));
    if (aHold.x > 0.5) {
      vec2 w = uWind; float speed = clamp(length(w), 0.6, 9.0);
      vec2 dir = normalize(w + vec2(0.001) + 2.5 * vec2(sin(uTime * 2.1 + hSeed * 40.0), cos(uTime * 1.7 + hSeed * 23.0)) * hActive);
      float u = aHold.y, v = aHold.z, ph = u * 6.0 + v * 0.8 - uTime * (4.0 + speed * 0.8) + hSeed * 30.0;
      vec3 side = vec3(-dir.y, 0.0, dir.x);
      float droop = mix(0.55, 0.08, clamp(speed / 6.0 + hActive * 0.6, 0.0, 1.0));
      vec3 topAt = at + qrot(tilt, vec3(0.0, 1.12 - 0.62 * (1.0 - v), 0.0));
      transformed = topAt + vec3(dir.x, 0.0, dir.y) * u * 0.92 * (1.0 - 0.25 * droop) - vec3(0.0, droop * u * u * 0.55, 0.0) + side * (sin(ph) * 0.075 + sin(ph * 2.1 + v * 3.0) * 0.02) * u;
      objectNormal = normalize(side + vec3(dir.x, 0.0, dir.y) * -(cos(ph) * 0.45 + cos(ph * 2.1 + v * 3.0) * 0.22) * u);
    } else { transformed = at + qrot(tilt, position); objectNormal = qrot(tilt, normal); }`,
  umbrella: /* glsl */ `
    float open = hActive;
    vec3 lp = position; if (aHold.x > 0.5) { lp.xz *= mix(0.1, 1.0, open); lp.y -= (1.0 - open) * aHold.y * 0.35; }
    vec4 tilt = qmul(qx(uWind.y * 0.02 + 0.05 * sin(hSeed * 50.0)), qz(-uWind.x * 0.02 + 0.05 * cos(hSeed * 70.0)));
    transformed = at + qrot(tilt, lp) * step(0.02, open); objectNormal = qrot(tilt, normal);`,
  phone: /* glsl */ `
    // the screen faces the eyes that read it
    vec3 C = 0.5 * (uPiv[5] + uPiv[7]), eye = pose.pelvis + qrot(pose.root, qrot(pose.torso, uPiv[0] + vec3(0.0, 0.15, 0.08) - C)) * pose.scale;
    vec3 bz = normalize(at - eye), bx = normalize(cross(qrot(pose.root, qrot(pose.torso, vec3(0.0, 1.0, 0.0))), bz)), by = cross(bz, bx);
    vec3 lp = position + vec3(0.028, 0.055, -0.013);
    transformed = at + (bx * lp.x + by * lp.y + bz * lp.z) * step(0.3, hActive); objectNormal = bx * normal.x + by * normal.y + bz * normal.z;`,
}

export function heldMaterial(kind: HeldKind, rig: Rig, variants: PersonVariant[], uniforms: Record<string, THREE.IUniform>): THREE.MeshStandardMaterial {
  // one plain colour, a band across it, or chequers: decided per pixel, the cloth has far too few vertices to carry them
  const pattern = kind === 'flag' ? 'if (vCloth.z > 0.4) diffuseColor.rgb = vCloth.z < 0.7 ? mix(vHeld, vec3(0.75), step(0.33, vCloth.y) * step(vCloth.y, 0.67)) : mix(vec3(0.02), vec3(0.78), mod(floor(vCloth.x * 6.0) + floor(vCloth.y * 4.0), 2.0));' : ''
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: kind === 'umbrella' ? 0.55 : 0.8, side: THREE.DoubleSide })
  m.defines = { ...m.defines, HELD: '' }
  const pivots = { value: variants.flatMap((v) => v.uniforms.uPiv.value) }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: sharedUniforms.uTime, uRain: sharedUniforms.uRain, uWind: sharedUniforms.uWind, uRestL: variants[0].uniforms.uRestL, uRestR: variants[0].uniforms.uRestR, uPivAll: pivots }, uniforms)
    const active = kind === 'umbrella' ? 'fan.rain' : kind === 'flag' ? 'fan.cheer' : 'fan.cheer * (1.0 - fan.gasp)'
    const read = rig === 'crowd'
      ? `Fan fan = readFan(aId); loadPivots(int(texelFetch(uCrowd, ivec2((int(aId + 0.5) * 3 + 1) % 768, (int(aId + 0.5) * 3 + 1) / 768), 0).w + 0.5)); Pose pose = crowdPose(fan); float hSeed = fan.seed, hActive = ${active}; vec3 hCol = unpackColor(fan.cols.z);`
      : `vec4 info, cols; Pose pose = readPed(aId, info, cols); loadPivots(int(info.w)); float hSeed = fract(info.w), hActive = ${kind === 'umbrella' ? 'smoothstep(0.04, 0.2, uRain)' : '1.0'}; vec3 hCol = unpackColor(cols.z);`
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', /* glsl */ `#include <common>
attribute float aId; attribute vec3 aHold; varying vec3 vHeld, vCloth; varying float vGlow; uniform vec2 uWind;
${rig === 'crowd' ? '' : 'uniform float uTime, uRain;'}
${COLOR_GLSL}${RIG_GLSL}${rig === 'crowd' ? CROWD_GLSL : PED_GLSL}`)
      .replace('#include <beginnormal_vertex>', /* glsl */ `
vec3 objectNormal, transformed; vHeld = vec3(0.12); vGlow = 0.0; vCloth = vec3(aHold.yz, -1.0);
{ ${read}
  vec3 at; vec4 q; handFrame(pose, -1.0, at, q);
  ${PLACE[kind]}
  ${kind === 'flag' ? 'if (aHold.x > 0.5) { vHeld = hCol; vCloth.z = fract(hSeed * 9.7); }' : ''}
  ${kind === 'umbrella' ? 'if (aHold.x > 0.5) { float s = fract(hSeed * 5.3); vec3 c = s < 0.5 ? vec3(0.015) : s < 0.62 ? vec3(0.4, 0.02, 0.03) : s < 0.76 ? vec3(0.02, 0.06, 0.22) : s < 0.88 ? hCol : vec3(0.55); vHeld = s > 0.76 ? mix(c, vec3(0.75), step(0.5, fract(aHold.z * 4.0)) * step(0.88, s)) : c; }' : ''}
  ${kind === 'phone' ? 'vHeld = vec3(0.02); vGlow = aHold.x;' : ''}
}`)
      .replace('#include <begin_vertex>', '')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHeld, vCloth; varying float vGlow;')
      .replace('#include <color_fragment>', `diffuseColor.rgb = vHeld; ${pattern}`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vGlow * vec3(0.35, 0.45, 0.6);')
  }
  m.customProgramCacheKey = () => `held-${kind}-${rig}`
  return m
}
