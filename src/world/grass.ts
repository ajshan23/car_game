/** Blades around the camera. Tufts sit on a grid that scrolls with the viewer; height, cover and length come from two small maps. */
import * as THREE from 'three'
import { mulberry32, smoothstep } from '@/core/rng'
import { LAKE, cityMask, roadSDF, terrainHeight } from './layout'
import { nearStand } from './plan/trees'
import { pathDist } from './plan/streets'
import { useGame } from '@/core/store'
import { patch } from './kit/shader'

const N = 512, EXT = 1024
/** R height in metres, G signed clearance to anything that is not grass (metres), B 1 = mown short. */
function fieldMap(): THREE.DataTexture {
  const d = new Float32Array(N * N * 4), s = EXT / N
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -EXT / 2 + (i + 0.5) * s, z = -EXT / 2 + (j + 0.5) * s, o = (j * N + i) * 4
    if (z > -60 && x > -405) { d[o + 1] = -9; continue }
    const h = terrainHeight(x, z), r = roadSDF(x, z), lake = z < -100 && Math.abs(x - LAKE.x) < 140 ? (h - LAKE.level - 0.42) * 5 : 9
    d[o] = h
    d[o + 1] = Math.max(-9, Math.min(9, r - 1.9, pathDist(x, z) - 0.25, lake, (0.5 - cityMask(x, z)) * 22, nearStand(x, z, 0) ? -4 : 9))
    d[o + 2] = Math.max(1 - smoothstep(4, 8, r), z < -100 ? 1 - smoothstep(1.35, 1.7, Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz)) : 0)
  }
  // half floats: phones do not filter full ones, and a centimetre is all the blades need
  const half = Uint16Array.from(d, THREE.DataUtils.toHalfFloat), t = new THREE.DataTexture(half, N, N, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true
  return t
}
/** A tuft of blades, each a tapering strip. position.xz = root offset, y = 0..1 along the blade; aBlade = side, lean x, lean z, tone. */
function tuft(blades: number, seg: number, radius: number, seed: number): THREE.InstancedBufferGeometry {
  const r = mulberry32(seed), p: number[] = [], a: number[] = [], idx: number[] = []
  for (let b = 0; b < blades; b++) {
    const t = r() * 6.283, q = Math.sqrt(r()) * radius, x = Math.cos(t) * q, z = Math.sin(t) * q, l = r() * 6.283, k = 0.12 + r() * 0.5, tone = r(), base = p.length / 3
    for (let i = 0; i <= seg; i++) for (const s of i === seg ? [0] : [-1, 1]) { p.push(x, i / seg, z); a.push(s, Math.cos(l) * k, Math.sin(l) * k, tone) }
    for (let i = 0; i < seg - 1; i++) { const v = base + i * 2; idx.push(v, v + 1, v + 3, v, v + 3, v + 2) } const v = base + (seg - 1) * 2; idx.push(v, v + 1, v + 2)
  }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setAttribute('aBlade', new THREE.Float32BufferAttribute(a, 4)); g.setIndex(idx)
  return g
}
function layer(map: THREE.Texture, cell: number, reach: number, near: number, blades: number, seg: number, width: number, height: number, seed: number) {
  const n = Math.ceil((reach * 2) / cell), g = tuft(blades, seg, cell * 0.72, seed), ids = new Float32Array(n * n * 2)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { ids[(j * n + i) * 2] = i - n / 2; ids[(j * n + i) * 2 + 1] = j - n / 2 }
  g.setAttribute('aCell', new THREE.InstancedBufferAttribute(ids, 2)); g.instanceCount = n * n
  const eye = { value: new THREE.Vector3() }
  const m = patch(new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide }), {
    key: 'grass', uniforms: { uField: { value: map }, uEye: eye, uG: { value: new THREE.Vector4(cell, reach, near, width) }, uH: { value: height } },
    vpars: 'attribute vec4 aBlade; attribute vec2 aCell; uniform sampler2D uField; uniform vec3 uEye; uniform vec4 uG; uniform float uH; varying vec4 vG;',
    begin: /* glsl */ `
{
  vec2 id = floor(uEye.xz / uG.x) + aCell, h2 = hash22(id), c = (id + h2) * uG.x; float yaw = h2.x * 6.28318, cs = cos(yaw), sn = sin(yaw); mat2 R = mat2(cs, sn, -sn, cs);
  vec2 root = c + R * position.xz; vec4 f = texture2D(uField, root / ${EXT}. + .5);
  float dist = distance(root, uEye.xz), edge = smoothstep(0., .7, f.g + (h2.y - .5) * .5), fade = smoothstep(uG.y, uG.y * .72, dist) * smoothstep(uG.z * .8, uG.z, dist + .001);
  float n1 = texture2D(uNoise, root * .031 + .2).g, n2 = texture2D(uNoise, root * .11).b;
  float len = uH * (.55 + .9 * n1 * n2 * 2.) * mix(1., .34, f.b) * (.7 + .6 * aBlade.w) * edge * fade; float t = position.y;
  float sp = length(uWind); vec2 wd = sp > .1 ? uWind / sp : vec2(1., 0.); float gust = texture2D(uNoise, root * .012 - wd * uTime * .03 * (1. + sp * .12)).r;
  vec2 lean = R * aBlade.yz + wd * (gust * gust * .22 * min(sp, 10.) * .5 + .05 * sin(uTime * 4.3 + root.x * 3.1 + root.y * 2.3) * min(1., sp * .2));
  vec2 side = normalize(vec2(-lean.y, lean.x) + 1e-4); vec2 toE = normalize(uEye.xz - root); side = normalize(mix(side, vec2(toE.y, -toE.x), .6));
  float wdt = uG.w * (1. - t * t * .75) * (1. + dist * .035);
  vec2 xz = root + lean * len * t * t + side * aBlade.x * wdt * step(.02, len);
  transformed = vec3(xz.x, f.r + len * t * (1. - .22 * dot(lean, lean) * t) - .015, xz.y);
  if (len < .015 || max(abs(root.x), abs(root.y)) > 496.) transformed = vec3(root.x, -50., root.y);
  vG = vec4(t, aBlade.w, n1, n2);
}`,
    vnormal: 'objectNormal = normalize(vec3(aBlade.y * .35 + aBlade.x * .22, 1., aBlade.z * .35));',
    pars: 'varying vec4 vG;',
    color: /* glsl */ `
{ float g1 = texture2D(uNoise, wpos.xz * .0063).r;
  vec3 root_ = vec3(.085, .125, .03), tip = mix(vec3(.17, .25, .055), vec3(.34, .34, .13), smoothstep(.7, 1.05, vG.y * .6 + vG.w * .5));
  diffuseColor.rgb = mix(root_, tip, .12 + .88 * vG.x) * mix(vec3(.82, .92, .72), vec3(1.16, 1.1, .82), g1) * (.75 + .5 * vG.z); }`,
    surface: 'if (!gl_FrontFacing) normal = -normal; kAO = .62 + .38 * vG.x; kSpec = mix(.25, .4, uWetness); diffuseColor.rgb *= mix(1., .72, uWetness); roughnessFactor = mix(.75, .35, uWetness);',
    output: '#if NUM_DIR_LIGHTS > 0\n { vec3 L_ = directionalLights[0].direction; outgoingLight += diffuseColor.rgb * directionalLights[0].color * pow(saturate(dot(normalize(vViewPosition), -L_)), 3.) * vG.x * .28; }\n#endif',
  })
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false
  return { mesh, eye }
}
export function createGrass() {
  const group = new THREE.Group(); group.name = 'grass'
  const map = fieldMap(), layers = [layer(map, 0.36, 18, 0, 7, 2, 0.0088, 0.24, 3), layer(map, 0.86, 50, 16, 6, 2, 0.018, 0.26, 7)]
  for (const l of layers) group.add(l.mesh)
  return {
    group,
    update(cam: THREE.Vector3) {
      // grass only grows in the park and along the western edge
      group.visible = (cam.z < 0 || cam.x < -360) && cam.y < terrainHeight(cam.x, cam.z) + 32 && Math.abs(cam.x) < 560 && cam.z > -560
      if (!group.visible) return
      const q = useGame.getState().quality
      layers[0].mesh.visible = q !== 'low'; layers[1].mesh.visible = q === 'high' || q === 'ultra'
      for (const l of layers) l.eye.value.copy(cam)
    },
    dispose() { for (const l of layers) { l.mesh.geometry.dispose(); l.mesh.material.dispose() } map.dispose() },
  }
}
