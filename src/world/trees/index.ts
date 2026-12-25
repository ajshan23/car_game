import * as THREE from 'three'
import { budget } from '@/core/budget'
import { chores } from '@/core/chores'
import { mulberry32, smoothstep } from '@/core/rng'
import { SEA_Z, roadSDF, surfaceHeight } from '../layout'
import { TREES, fbm2, type TreeKind } from '../plan/trees'
import { groundHeight } from '../ground/mesh'
import { LodField, type LodPart } from '../kit/lod'
import { patch } from '../kit/shader'
import { useSet } from '../kit/sets'
import { grow, TREE_H } from './grow'
import { leafTexture } from './leaves'

const KINDS: TreeKind[] = ['plane', 'birch', 'pine', 'palm'], VARIANTS = 2, VIEWS = 8, NEAR = 42, MID = 125
/** Bends with height; `k` adds the leaves' own flutter. Offsets are world space, taken back through the copy's rotation. */
const SWAY = (flutter: string) => /* glsl */ `
#ifdef USE_INSTANCING
{
  mat3 im = mat3(instanceMatrix); float sc = dot(im[1], im[1]); vec2 at = instanceMatrix[3].xz;
  float h_ = transformed.y / 11., sp = length(uWind), gust = .55 + .45 * sin(uTime * .37 + at.x * .021 + at.y * .017) * sin(uTime * .23 + at.y * .03);
  vec2 dir = sp > .01 ? uWind / sp : vec2(1., 0.);
  vec2 off = dir * h_ * h_ * sp * .034 * (gust + .5 * sin(uTime * (1.1 + .2 * fract(at.x)) + at.x * .7 + at.y));
  vec3 w_ = vec3(off.x, 0., off.y);
  ${flutter}
  transformed += (w_ * im) / sc;
}
#endif`

function barkMaterial() {
  const metres = { value: 1.5 }
  const m = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), {
    key: 'bark', uniforms: { uMetres: metres }, vpars: 'uniform float uMetres;', uv: 'SET_UV(uv / uMetres)', begin: SWAY(''),
    color: /* glsl */ `
if (vColor.a < .5) { // birch: white skin, dark lenticels and scars
  float band = texture2D(uNoise, vec2((wpos.x + wpos.z) * .35, wpos.y * 1.9)).b, scar = texture2D(uNoise, vec2((wpos.x - wpos.z) * .5, wpos.y * .55)).g;
  diffuseColor.rgb = mix(vec3(.62, .6, .55), vec3(.05, .045, .04), max(smoothstep(.66, .74, band), smoothstep(.7, .78, scar))) * mix(.45, 1., smoothstep(.2, 1.6, wpos.y));
}
else if (vColor.a < .9) { // palm: pale trunk with the scars of old fronds
  float rg = fract(wpos.y * 7. + texture2D(uNoise, vec2(wpos.x + wpos.z, wpos.y) * .4).b * .5); diffuseColor.rgb = (diffuseColor.rgb * .8 + .09) * vec3(1.12, 1., .82) * (.62 + .5 * smoothstep(0., .3, rg) * smoothstep(1., .85, rg));
}
diffuseColor.a = 1.;`,
    surface: 'diffuseColor.rgb *= mix(1., .55, uWetness); roughnessFactor = mix(roughnessFactor, .5, uWetness * .7);',
  })
  useSet(m, 'bark', { metres, normal: 1.2, flat: '#6c6255', res: '2k' })
  return m
}
const LEAF_LIGHT = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
{ // sun through the leaves, seen when looking towards it
  vec3 L = directionalLights[0].direction; float thru = pow(saturate(dot(normalize(vViewPosition), -L)), 2.) * .5 + saturate(-dot(normal, L)) * .22;
  outgoingLight += diffuseColor.rgb * vec3(1.1, 1.15, .55) * directionalLights[0].color * thru * .2;
}
#endif`
function leafMaterial() {
  return patch(new THREE.MeshStandardMaterial({ map: leafTexture(), vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.62 }), {
    key: 'leaf',
    begin: SWAY('w_ += vec3(sin(uTime * 3.1 + color.a * 40. + transformed.x), sin(uTime * 2.7 + color.a * 61.), cos(uTime * 3.4 + color.a * 23. + transformed.z)) * color.a * .012 * (1. + sp);'),
    vpars: 'varying vec3 vCopy;', vend: `vCopy = vec3(0.);\n#ifdef USE_INSTANCING\n vCopy = vec3(instanceMatrix[3].xz, 0.);\n#endif`, pars: 'varying vec3 vCopy;',
    color: /* glsl */ `
#ifdef USE_MAP
diffuseColor.a = sampledDiffuseColor.a;
#endif
{ float a_ = hash12(floor(vCopy.xy * 7.)), b_ = hash12(floor(vCopy.yx * 5.) + 3.); diffuseColor.rgb *= mix(vec3(.78, .86, .8), vec3(1.2, 1.08, .78), a_) * (.86 + .28 * b_); }`,
    // cards are lit by the crown's shape, not by which way they happen to face
    surface: 'if (!gl_FrontFacing) normal = -normal; diffuseColor.rgb *= mix(1., .8, uWetness); roughnessFactor = mix(roughnessFactor, .34, uWetness); kSpec = mix(.18, .24, uWetness);',
    output: LEAF_LIGHT,
  })
}

/** Photograph every variant from eight sides: colour + coverage and view-space normals. */
function bakeImpostors(gl: THREE.WebGLRenderer, models: { kind: TreeKind; bark: THREE.BufferGeometry; leaf: THREE.BufferGeometry }[]) {
  const C = budget().treeCell, W = C * VIEWS, H = C * models.length, opt = { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 }
  const albedo = new THREE.WebGLRenderTarget(W, H, { ...opt, colorSpace: THREE.NoColorSpace }), normals = new THREE.WebGLRenderTarget(W, H, opt)
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(), map = leafTexture()
  const flat = (normal: boolean, leaf: boolean) => new THREE.ShaderMaterial({
    side: THREE.DoubleSide, vertexColors: true, uniforms: { map: { value: map } },
    vertexShader: 'varying vec2 vUv_; varying vec3 vN; varying vec4 vC; varying vec3 vP; void main(){ vUv_ = uv; vN = normalMatrix * normal; vC = color; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform sampler2D map; varying vec2 vUv_; varying vec3 vN; varying vec4 vC; varying vec3 vP;
void main(){ ${leaf ? 'vec4 t = texture2D(map, vUv_); if (t.a < .4) discard; vec3 c = sqrt(t.rgb * vC.rgb);' : 'vec3 c = sqrt(vC.a < .5 ? vec3(.5) : vec3(.12, .1, .075) * vC.rgb);'}
gl_FragColor = vec4(${normal ? 'normalize(vN) * .5 + .5' : 'c'}, 1.); }`,
  })
  const mats = [[flat(false, false), flat(false, true)], [flat(true, false), flat(true, true)]]
  const steps: (() => void)[] = [], step = (fn: () => void) => steps.push(() => {
    const old = gl.getRenderTarget(), oldClear = gl.getClearColor(new THREE.Color()), oldA = gl.getClearAlpha(), auto = gl.autoClear
    gl.autoClear = false; fn(); gl.setRenderTarget(old); gl.setClearColor(oldClear, oldA); gl.autoClear = auto
  })
  ;[albedo, normals].forEach((rt, n) => {
    // one set of mip levels at the end instead of one after each of the 64 pictures
    rt.texture.generateMipmaps = false
    models.forEach((m, row) => step(() => {
      if (!row) { rt.viewport.set(0, 0, W, H); gl.setRenderTarget(rt); if (n) gl.setClearColor(new THREE.Color(0.5, 0.5, 1), 0); else gl.setClearColor(new THREE.Color(0.2, 0.26, 0.13), 0); gl.clear() }
      const h = TREE_H[m.kind] * 1.06, half = h / 2; cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half; cam.near = 0; cam.far = 60; cam.updateProjectionMatrix()
      scene.clear(); scene.add(new THREE.Mesh(m.bark, mats[n][0]), new THREE.Mesh(m.leaf, mats[n][1]))
      for (let v = 0; v < VIEWS; v++) { const a = (v / VIEWS) * Math.PI * 2; cam.position.set(Math.sin(a) * 30, half - 0.1, Math.cos(a) * 30); cam.lookAt(0, half - 0.1, 0); rt.viewport.set(v * C, row * C, C, C); gl.setRenderTarget(rt); gl.render(scene, cam) }
    }))
    step(() => { rt.texture.generateMipmaps = true; scene.clear(); gl.setRenderTarget(rt); gl.render(scene, cam) })
  })
  void chores(steps).then(() => { for (const p of mats) for (const m of p) m.dispose() })
  return { albedo, normals, dispose() { albedo.dispose(); normals.dispose() } }
}
/** Upright card turned to the camera, showing the photograph nearest to the viewing side. aState = atlas row. */
function impostorMaterial(rows: number, atlas: { albedo: THREE.WebGLRenderTarget; normals: THREE.WebGLRenderTarget }) {
  return patch(new THREE.MeshStandardMaterial({ map: atlas.albedo.texture, alphaTest: 0.32, roughness: 0.8 }), {
    key: 'impostor', uniforms: { uNrm: { value: atlas.normals.texture } }, defines: { ROWS: `${rows}.` },
    vpars: 'attribute float aState; varying vec3 vRight, vToCam; varying vec3 vCopy;',
    uv: '',
    begin: /* glsl */ `
vec3 at_ = instanceMatrix[3].xyz, toC = cameraPosition - at_; toC.y = 0.; toC = normalize(toC); vec3 rt_ = vec3(toC.z, 0., -toC.x);
mat3 im_ = mat3(instanceMatrix); float sc_ = dot(im_[1], im_[1]);
transformed = ((rt_ * position.x + vec3(0., position.y, 0.)) * length(im_[1])) * im_ / sc_;
{ vec2 l_ = (toC * im_).xz; float v_ = mod(floor(atan(l_.x, l_.y) / 6.28318 * ${VIEWS}. + .5), ${VIEWS}.);
  vMapUv = (vec2(v_, aState) + mix(vec2(.006), vec2(.994), uv)) / vec2(${VIEWS}., ROWS); }
vRight = rt_; vToCam = toC; vCopy = at_;`,
    pars: 'varying vec3 vRight, vToCam, vCopy; uniform sampler2D uNrm;',
    color: `diffuseColor.rgb *= diffuseColor.rgb; { float a_ = hash12(floor(vCopy.xz * 7.)), b_ = hash12(floor(vCopy.zx * 5.) + 3.); diffuseColor.rgb *= mix(vec3(.78, .86, .8), vec3(1.2, 1.08, .78), a_) * (.86 + .28 * b_); }`,
    surface: `{ vec3 n_ = texture2D(uNrm, vMapUv).xyz * 2. - 1.; normal = normalize((viewMatrix * vec4(vRight * n_.x + vec3(0., 1., 0.) * n_.y + vToCam * n_.z, 0.)).xyz); } diffuseColor.rgb *= mix(1., .8, uWetness); kSpec = .15;`,
    output: LEAF_LIGHT,
  })
}

/** Woods beyond the fence, only ever seen from a distance. */
function outskirts(): { x: number; z: number; kind: TreeKind; scale: number }[] {
  const out: { x: number; z: number; kind: TreeKind; scale: number }[] = [], r = mulberry32(606)
  for (let i = 0; i < 26000 && out.length < budget().farTrees; i++) {
    const x = (r() * 2 - 1) * 1150, z = -1150 + r() * 1590, d = Math.max(Math.abs(x) - 500, -500 - z)
    if (d < 2 || z > SEA_Z - 20 || (x > 500 && z > -110)) continue
    const g = fbm2(x / 85, z / 85); if (r() > smoothstep(0.42, 0.56, g + 0.12 * Math.exp(-d / 60)) * (1 - 0.72 * smoothstep(80, 640, d))) continue
    out.push({ x, z, kind: r() < 0.55 + g * 0.3 ? 'pine' : r() < 0.4 ? 'birch' : 'plane', scale: 0.8 + r() * 0.75 })
  }
  return out
}

export interface TreeSpot { x: number; y: number; z: number; scale: number; yaw: number }
export interface TreeKit {
  /** Many trees of one kind and shape, sorted by distance every frame. */
  sow(kind: TreeKind, variant: number, trees: readonly TreeSpot[]): LodField
  /** Takes a field away again and leaves the models it borrowed alone. */
  clear(f: LodField): void
}
let kit: TreeKit | null = null
/** Models, photographs and materials of the city's trees, for whoever else plants some. Null until the city has made them. */
export const treeKit = () => kit

function createKit(gl: THREE.WebGLRenderer): TreeKit & { dispose(): void } {
  const bark = barkMaterial(), leaf = leafMaterial(), models: { kind: TreeKind; bark: THREE.BufferGeometry; leaf: THREE.BufferGeometry }[] = []
  const lods = KINDS.flatMap((kind) => Array.from({ length: VARIANTS }, (_, v) => { const seed = 100 + KINDS.indexOf(kind) * 17 + v * 5, a = grow(kind, seed, 0), b = grow(kind, seed, 1); const near = { kind, bark: a.bark.build(), leaf: a.leaf.build() }; models.push(near); return { kind, near, mid: { bark: b.bark.build(), leaf: b.leaf.build() } } }))
  const atlas = bakeImpostors(gl, models), card = impostorMaterial(models.length, atlas)
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), m4 = new THREE.Matrix4(), up = THREE.Object3D.DEFAULT_UP
  const shared = new Set<THREE.BufferAttribute | THREE.InterleavedBufferAttribute>(lods.flatMap((l) => [l.near.bark, l.near.leaf, l.mid.bark, l.mid.leaf]).map((g) => g.getAttribute('position') as THREE.BufferAttribute))
  return {
    sow(kind, variant, trees) {
      const part = (geometry: THREE.BufferGeometry, material: THREE.Material): LodPart => ({ geometry, material, cast: true })
      const H = TREE_H[kind] * 1.06, row = KINDS.indexOf(kind) * VARIANTS + variant, L = lods[row], radii = new Float32Array(trees.length)
      const f = new LodField(trees.length, [
        { to: NEAR, parts: [part(L.near.bark, bark), part(L.near.leaf, leaf)] }, { to: MID, parts: [part(L.mid.bark, bark), part(L.mid.leaf, leaf)] },
        { to: 2600, parts: [{ geometry: new THREE.PlaneGeometry(H, H).translate(0, H / 2 - 0.1, 0), material: card, cast: false }] },
      ], (i) => radii[i], { state: true })
      trees.forEach((t, i) => { radii[i] = H * t.scale * 0.62; f.set(i, m4.compose(p.set(t.x, t.y, t.z), q.setFromAxisAngle(up, t.yaw), s.setScalar(t.scale))); f.state![i] = row })
      return f
    },
    clear(f) {
      // three frees every buffer a geometry holds, also those the other map still draws with, and their data left the page long ago
      f.group.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (g && shared.has(g.getAttribute('position'))) { for (const k in g.attributes) if (k !== 'aState') g.deleteAttribute(k); g.setIndex(null) } })
      f.dispose()
    },
    dispose() { atlas.dispose(); bark.dispose(); leaf.dispose(); card.dispose() },
  }
}

export function createTrees(gl: THREE.WebGLRenderer) {
  const group = new THREE.Group(); group.name = 'trees'
  const made = createKit(gl), fields: LodField[] = [], r = mulberry32(3); kit = made
  const far = [...TREES.map((t, i) => ({ ...t, i })), ...outskirts().map((t, i) => ({ ...t, i: -1 - i }))]
  for (const kind of KINDS) for (let v = 0; v < VARIANTS; v++) {
    const mine = far.filter((t) => t.kind === kind && ((t.i < 0 ? -t.i : (t as { seed?: number }).seed ?? 0) % VARIANTS) === v)
    const f = made.sow(kind, v, mine.map((t) => ({ x: t.x, y: t.i < 0 ? groundHeight(t.x, t.z) : surfaceHeight(t.x, t.z) - (roadSDF(t.x, t.z) < 6 ? 0 : 0.05), z: t.z, scale: t.scale, yaw: r() * 6.283 })))
    fields.push(f); group.add(f.group)
  }
  return {
    group,
    update(cam: THREE.Vector3) { for (const f of fields) f.update(cam) },
    dispose() { for (const f of fields) f.dispose(); made.dispose(); if (kit === made) kit = null },
  }
}
