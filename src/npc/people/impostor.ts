/**
 * Far spectators: one camera-facing quad each, textured from an atlas baked at load time out of the real models.
 * The atlas stores how much of each texel is skin, top and trousers (hair and shoes are the rest) plus a normal, so
 * every impostor keeps its own colours and is lit like the mesh it replaces.
 */
import * as THREE from 'three'
import { budget } from '@/core/budget'
import { chores } from '@/core/chores'
import { sharedUniforms } from '@/core/shared'
import type { PersonVariant } from './assets'
import { COLOR_GLSL, ambientGLSL } from './palette'
import { CROWD_GLSL, PED_GLSL, PED_TEXELS, RIG_GLSL } from './rig.glsl'

const YAWS = 8, POSES = 8, COLS = 32
const CELL_W = 1.4, CELL_H = (CELL_W * 104) / 64, BOTTOM = -0.08

type Arms = [number, number, number, number]
/** sit angle, arms (flex, abduct, twist, elbow), torso lean. Order is known to the vertex shader below. */
const FRAMES: { sit: number; L: Arms; R: Arms; lean: number }[] = [
  { sit: 1.52, L: [0.45, 0.08, 0.4, 0.75], R: [0.45, 0.08, 0.4, 0.75], lean: 0.05 },
  { sit: 1.52, L: [0.75, 0.18, 0.75, 1.55], R: [0.75, 0.18, 0.75, 1.55], lean: 0.05 },
  { sit: 0.05, L: [0.04, 0.1, 0.1, 0.25], R: [0.3, 0.06, 0.4, 1.3], lean: 0 },
  { sit: 0.05, L: [2.8, 0.32, 0, 0.1], R: [2.8, 0.32, 0, 0.1], lean: 0.05 },
  { sit: 0.12, L: [2.55, 0.35, 0, 0.8], R: [2.6, 0.35, 0, 0.55], lean: 0.05 },
  { sit: 0.05, L: [1.0, 0.16, 0.8, 1.5], R: [1.0, 0.16, 0.8, 1.5], lean: 0.05 },
  { sit: 0.05, L: [2.05, 0.55, 0.35, 2.25], R: [2.05, 0.55, 0.35, 2.25], lean: -0.15 },
  { sit: 0.05, L: [0.05, 0.1, 0.1, 0.3], R: [2.6, 0.45, 0, 0.3], lean: 0 },
]

export interface ImpostorAtlas { weights: THREE.Texture; normals: THREE.Texture; dispose: () => void }

export function bakeAtlas(gl: THREE.WebGLRenderer, variants: PersonVariant[]): ImpostorAtlas {
  const rows = Math.ceil((variants.length * POSES * YAWS) / COLS), CW = budget().personCell, CH = (CW * 104) / 64
  // baked with multisampling and depth, about 130 MB, then copied into the two plain textures that stay; without samples on
  // small machines, where resolving the whole atlas after each of the 384 pictures takes longer than anything else at start
  const rt = new THREE.WebGLRenderTarget(COLS * CW, rows * CH, { count: 2, samples: CW < 64 ? 0 : 4, resolveDepthBuffer: false, depthBuffer: true })
  const out = new THREE.WebGLRenderTarget(rt.width, rt.height, { count: 2, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter })
  for (const t of out.textures) { t.generateMipmaps = true; t.anisotropy = 4 }
  const data = new Float32Array(PED_TEXELS * YAWS * 4), tex = new THREE.DataTexture(data, PED_TEXELS, YAWS, THREE.RGBAFormat, THREE.FloatType)
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uPeds: { value: tex }, uPiv: { value: [] }, uRestL: { value: new THREE.Vector4() }, uRestR: { value: new THREE.Vector4() }, uRow: { value: 0 } },
    vertexShader: /* glsl */ `in float _part; in float _region; uniform float uRow; out vec3 vN; out vec4 vW;
${RIG_GLSL}${PED_GLSL}
void main() { vec4 info, cols; Pose pose = readPed(uRow, info, cols); vec3 p = position, n = normal; poseVertex(pose, _part, p, n);
  vN = n; vW = vec4(_region < 0.5 ? 1.0 : 0.0, abs(_region - 2.0) < 0.5 ? 1.0 : 0.0, abs(_region - 3.0) < 0.5 ? 1.0 : 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
    fragmentShader: /* glsl */ `in vec3 vN; in vec4 vW; layout(location = 0) out vec4 oW; layout(location = 1) out vec4 oN;
void main() { oW = vW; oN = vec4(normalize(vN) * 0.5 + 0.5, 1.0); }`,
  })
  const cam = new THREE.OrthographicCamera(-CELL_W / 2, CELL_W / 2, BOTTOM + CELL_H, BOTTOM, -4, 4)
  const scene = new THREE.Scene(), mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>(variants[0].near, mat)
  mesh.frustumCulled = false; scene.add(mesh)
  const steps: (() => void)[] = [], step = (fn: () => void) => steps.push(() => {
    const keep = { rt: gl.getRenderTarget(), auto: gl.autoClear, color: gl.getClearColor(new THREE.Color()), alpha: gl.getClearAlpha(), shadow: gl.shadowMap.autoUpdate }
    gl.shadowMap.autoUpdate = false; gl.setClearColor(0x000000, 0); gl.autoClear = false
    fn()
    gl.setRenderTarget(keep.rt); gl.autoClear = keep.auto; gl.setClearColor(keep.color, keep.alpha); gl.shadowMap.autoUpdate = keep.shadow
  })
  step(() => { rt.viewport.set(0, 0, rt.width, rt.height); rt.scissorTest = false; gl.setRenderTarget(rt); gl.clear(true, true, false) })
  const q = new THREE.Quaternion(), e = new THREE.Euler()
  variants.forEach((v, vi) => FRAMES.forEach((f, fi) => step(() => {
    for (let y = 0; y < YAWS; y++) {
      const a = (-y / YAWS) * Math.PI * 2, foot = f.sit > 1 ? 0.3 : 0, pz = foot - v.thigh * Math.sin(f.sit), o = y * PED_TEXELS * 4
      data.set([Math.sin(a) * pz, v.thigh * Math.cos(f.sit) + v.shin, Math.cos(a) * pz, 1], o)
      q.setFromEuler(e.set(0, a, 0)); q.toArray(data, o + 4)
      q.setFromEuler(e.set(f.lean, 0, 0)); q.toArray(data, o + 8)
      q.setFromEuler(e.set(-f.lean, 0, 0)); q.toArray(data, o + 12)
      data.set(f.L, o + 16); data.set(f.R, o + 20)
      data.set([f.sit, 0.08, f.sit, 0.08], o + 24); data.set([f.sit, f.sit, 0, 0], o + 28)
    }
    tex.needsUpdate = true
    mesh.geometry = v.near
    mat.uniforms.uPiv.value = v.uniforms.uPiv.value; mat.uniforms.uRestL = v.uniforms.uRestL; mat.uniforms.uRestR = v.uniforms.uRestR
    for (let y = 0; y < YAWS; y++) {
      const cell = (vi * POSES + fi) * YAWS + y
      mat.uniforms.uRow.value = y; mat.uniformsNeedUpdate = true
      rt.viewport.set((cell % COLS) * CW, Math.floor(cell / COLS) * CH, CW, CH)
      gl.setRenderTarget(rt); gl.render(scene, cam)
    }
  })))
  const copy = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: { uW: { value: rt.textures[0] }, uN: { value: rt.textures[1] } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D uW, uN; layout(location = 0) out vec4 oW; layout(location = 1) out vec4 oN;
void main() { ivec2 p = ivec2(gl_FragCoord.xy); oW = texelFetch(uW, p, 0); oN = texelFetch(uN, p, 0); }`,
  }), quad = new THREE.PlaneGeometry(2, 2)
  step(() => {
    mesh.geometry = quad; mesh.material = copy
    gl.setRenderTarget(out); gl.render(scene, cam)
    mat.dispose(); tex.dispose(); copy.dispose(); quad.dispose(); rt.dispose()
  })
  void chores(steps)
  return { weights: out.textures[0], normals: out.textures[1], dispose: () => out.dispose() }
}

export function impostorMaterial(atlas: ImpostorAtlas, rows: number, uniforms: Record<string, THREE.IUniform>): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0 })
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: sharedUniforms.uTime, uRain: sharedUniforms.uRain, uWetness: sharedUniforms.uWetness, uAtlasW: { value: atlas.weights }, uAtlasN: { value: atlas.normals },
      uPiv: { value: Array.from({ length: 9 }, () => new THREE.Vector3()) }, uRestL: { value: new THREE.Vector4(0, 0, 0, 1) }, uRestR: { value: new THREE.Vector4(0, 0, 0, 1) } }, uniforms)
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', /* glsl */ `#include <common>
attribute float aId; varying vec2 vCell; varying vec3 vSkin, vHair, vTop, vBottom, vBx, vBy, vBz;
${RIG_GLSL}${CROWD_GLSL}
${COLOR_GLSL}`)
      .replace('#include <beginnormal_vertex>', /* glsl */ `
Fan f = readFan(aId);
int variant = int(texelFetch(uCrowd, ivec2((int(aId + 0.5) * 3 + 1) % 768, (int(aId + 0.5) * 3 + 1) / 768), 0).w + 0.5);
float r1 = hash1(f.seed + 4.0), beat = sin(uTime * (8.5 + 2.5 * hash1(f.seed + 5.0)) + f.seed * 6.2831853);
int frame = f.stand > 0.5 ? 2 : (f.excite > 0.25 && r1 < 0.6 ? 1 : 0);
if (f.gasp > 0.4) frame = 6;
else if (f.wave > 0.4) frame = 7;
else if (f.cheer > 0.4 && f.stand > 0.5) frame = f.wave < -0.25 ? 3 : r1 < 0.33 ? 5 : r1 < 0.72 ? (beat > 0.0 ? 3 : 4) : (beat > -0.2 ? 7 : 2);
vec3 toCam = cameraPosition - f.at; vec2 flat2 = normalize(toCam.xz);
float rel = atan(flat2.x, flat2.y) - f.yaw;
int turn = int(floor(rel / 0.78539816 + 0.5)); turn = ((turn % 8) + 8) % 8;
int cell = (variant * 8 + frame) * 8 + turn;
vCell = (vec2(float(cell % ${COLS}), float(cell / ${COLS})) + vec2(uv.x, uv.y)) / vec2(${COLS}.0, ${rows}.0);
vec3 bx = vec3(flat2.y, 0.0, -flat2.x), bz = vec3(flat2.x, 0.0, flat2.y);
vSkin = unpackColor(f.cols.x); vHair = hairFor(unpackColor(f.cols.y), vSkin, f.seed); vTop = unpackColor(f.cols.z); vBottom = unpackColor(f.cols.w);
if ((f.flags & PONCHO) != 0 && (f.flags & UMBRELLA) == 0) { float pick = fract(f.seed * 7.31); vec3 poncho = pick < 0.35 ? vec3(0.55, 0.6, 0.64) : pick < 0.6 ? vec3(0.75, 0.55, 0.06) : pick < 0.8 ? vec3(0.06, 0.16, 0.42) : vec3(0.5, 0.05, 0.05); vTop = mix(vTop, poncho, f.rain); vHair = mix(vHair, poncho, f.rain); vBottom = mix(vBottom, poncho, f.rain * 0.5); }
vBx = (viewMatrix * vec4(bx, 0.0)).xyz; vBy = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz; vBz = (viewMatrix * vec4(bz, 0.0)).xyz;
vec3 objectNormal = bz;`)
      .replace('#include <begin_vertex>', `vec3 transformed = f.at + (bx * position.x * ${CELL_W.toFixed(3)} + vec3(0.0, ${BOTTOM.toFixed(3)} + position.y * ${CELL_H.toFixed(4)}, 0.0)) * f.scale;`)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uAtlasW, uAtlasN; uniform float uWetness; varying vec2 vCell; varying vec3 vSkin, vHair, vTop, vBottom, vBx, vBy, vBz;')
      .replace('#include <color_fragment>', /* glsl */ `
vec4 w = texture2D(uAtlasW, vCell);
if (w.a < 0.42) discard;
diffuseColor.rgb = (vSkin * w.r + (vTop * w.g + vBottom * w.b) * (1.0 - 0.32 * uWetness) + vHair * max(0.0, w.a - w.r - w.g - w.b)) / w.a * 0.9;`)
      .replace('#include <normal_fragment_begin>', /* glsl */ `
vec4 nt = texture2D(uAtlasN, vCell); vec3 nb = nt.xyz / max(nt.a, 0.05) * 2.0 - 1.0;
vec3 normal = normalize(vBx * nb.x + vBy * nb.y + vBz * nb.z); vec3 nonPerturbedNormal = normal;`)
      // the average of what is baked into the meshes
      .replace('#include <aomap_fragment>', ambientGLSL('0.83', '0.4'))
  }
  m.customProgramCacheKey = () => 'person-impostor'
  return m
}
export const atlasRows = (variants: number) => Math.ceil((variants * POSES * YAWS) / COLS)
