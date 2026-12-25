import * as THREE from 'three'
import { sharedUniforms } from '@/core/shared'
import type { PersonVariant } from './assets'
import { COLOR_GLSL, ambientGLSL } from './palette'
import { CROWD_GLSL, PED_GLSL, RIG_GLSL, TRAITS_GLSL } from './rig.glsl'

type Uniforms = Record<string, THREE.IUniform>
export type Rig = 'crowd' | 'ped'

const READ = (rig: Rig) => rig === 'crowd'
  ? /* glsl */ `Fan fan = readFan(aId); Pose pose = crowdPose(fan); vec4 cols = fan.cols; float pSeed = fan.seed, pRain = fan.rain; bool pHood = (fan.flags & (PONCHO | HOOD)) != 0 && (fan.flags & UMBRELLA) == 0, pPoncho = (fan.flags & PONCHO) != 0 && (fan.flags & UMBRELLA) == 0;
vMouth = (fan.flags & PHONE) != 0 ? 0.0 : max(fan.gasp * 0.9, fan.cheer * smoothstep(0.2, 0.5, hash1(fan.seed + 7.0)) * (0.65 + 0.35 * sin(uTime * 6.0 + fan.seed * 50.0)));`
  : /* glsl */ `vec4 info, cols; Pose pose = readPed(aId, info, cols); if (_part > 5.5) settleFeet(pose); float pSeed = fract(info.w), pRain = uRain; bool pHood = (int(info.z + 0.5) & 4) != 0, pPoncho = false; vMouth = 0.0;`

const VERT_HEAD = (rig: Rig) => /* glsl */ `
attribute float aId;
attribute float _part;
attribute float _region;
attribute float _ao;
varying vec3 vRest;
varying vec3 vBase;
varying vec3 vAccent;
varying vec3 vHairCol;
varying vec4 vInfo; // region, part, seed, occlusion
varying float vMouth; // 0 closed .. 1 shouting
uniform vec3 uFace; // eye height, depth of the face at the eyes, traits
${TRAITS_GLSL}
${rig === 'crowd' ? '' : 'uniform float uTime, uRain;'}
${RIG_GLSL}
${rig === 'crowd' ? CROWD_GLSL : PED_GLSL}
${COLOR_GLSL}`
const VERT_BODY = (rig: Rig) => /* glsl */ `
${READ(rig)}
vec3 pp = position, pn = normal;
{
  int traits = int(uFace.z + 0.5);
  bool cap = (traits & CAP) != 0; // a cap stays on and does for a hood
  float cover = pRain * (pPoncho ? 1.0 : 0.0), hood = pHood && !cap ? smoothstep(0.1, 0.4, pRain) : 0.0;
  bool bare = _region < 0.5, hair = _region > 0.5 && _region < 1.5;
  bool shinPart = abs(_part - 7.0) < 0.5 || _part > 8.5;
  bool onHead = _part > 0.5 && _part < 1.5;
  // a poncho hangs loose: close at the shoulders, wide at the hips and over the thighs
  if (!bare && !hair && !shinPart && !onHead) pp += normal * (_part < 0.5 || _part > 5.5 ? mix(0.05, 0.016, smoothstep(uFace.x * 0.56, uFace.x * 0.84, position.y)) : 0.024) * cover;
  if (hair) {
    // the same six heads of hair, longer or shorter, flat or full; hair under a cap stays where it is
    float cut = uFace.x - 0.03;
    if ((traits & LONG_HAIR) != 0 && position.y < cut) pp.y = cut - (cut - position.y) * mix(0.62, 1.1, fract(pSeed * 41.9));
    pp += normal * (0.014 * hood + (cap ? 0.0 : mix(-0.002, 0.007, fract(pSeed * 31.7))));
  }
  // some carry more round the middle than others
  if (_part < 0.5) { float b = fract(pSeed * 19.3), up = (position.y - uFace.x * 0.655) / 0.11; pp.xz += normal.xz * (b * b * 0.03 - 0.004) * exp(-up * up); }
  vec3 skin = unpackColor(cols.x), hairC = hairFor(unpackColor(cols.y), skin, pSeed), top = unpackColor(cols.z), bottom = unpackColor(cols.w);
  float pick = fract(pSeed * 7.31);
  vec3 poncho = pick < 0.35 ? vec3(0.55, 0.6, 0.64) : pick < 0.6 ? vec3(0.75, 0.55, 0.06) : pick < 0.8 ? vec3(0.06, 0.16, 0.42) : vec3(0.5, 0.05, 0.05);
  vec3 shoe = pick < 0.45 ? vec3(0.03) : pick < 0.75 ? vec3(0.5) : vec3(0.16, 0.09, 0.05);
  vBase = bare ? skin : hair ? mix(hairC, cover > 0.0 ? poncho : top * 0.85, hood) : _region < 2.5 ? mix(top, poncho, onHead ? 0.0 : cover) : _region < 3.5 ? mix(bottom, poncho, shinPart ? 0.0 : cover) : shoe;
  vAccent = pick < 0.3 ? vec3(0.6) : pick < 0.6 ? vec3(0.03) : hsvAccent(fract(pSeed * 13.7));
  vInfo = vec4(_region + (hair && hood > 0.5 ? 1.0 : 0.0), _part, cover > 0.5 && !onHead ? -1.0 - pSeed : pSeed, _ao);
  vRest = position; vHairCol = hairC;
}
poseVertex(pose, _part, pp, pn);
`
const HSV = /* glsl */ `vec3 hsvAccent(float h) { vec3 p = abs(fract(vec3(h) + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0); return pow(mix(vec3(0.7), clamp(p - 1.0, 0.0, 1.0), 0.4) * 0.66, vec3(2.2)); }\n`

const FRAG_HEAD = /* glsl */ `
varying vec3 vRest;
varying vec3 vBase;
varying vec3 vAccent;
varying vec3 vHairCol;
varying vec4 vInfo;
varying float vMouth;
uniform vec3 uFace;
uniform float uWetness, uNight;
${TRAITS_GLSL}
float pHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float pNoise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(pHash(i), pHash(i + vec3(1,0,0)), f.x), mix(pHash(i + vec3(0,1,0)), pHash(i + vec3(1,1,0)), f.x), f.y), mix(mix(pHash(i + vec3(0,0,1)), pHash(i + vec3(1,0,1)), f.x), mix(pHash(i + vec3(0,1,1)), pHash(i + vec3(1,1,1)), f.x), f.y), f.z); }
`
/** Eyes, brows, lips, stubble and glasses painted on the head: the mesh carries the shape, this carries the expression. */
const FRAG_FACE = /* glsl */ `
#ifdef PERSON_NEAR
// pow() of a negative number is undefined, and phones make use of that
float sqr(float x) { return x * x; }
vec3 face(vec3 skin, vec3 q, float seed, bool woman, inout float gloss) {
  float front = smoothstep(-0.055, -0.02, q.z), ax = abs(q.x), s1 = fract(seed * 11.3), s2 = fract(seed * 29.9), s3 = fract(seed * 53.1), s4 = fract(seed * 71.7);
  vec3 c = skin * (1.0 - 0.3 * smoothstep(-0.085, -0.13, q.y) * front); // under the chin
  c = mix(c, c * vec3(1.1, 0.84, 0.8), (0.35 + 0.35 * s2) * front * exp(-dot(vec2(ax - 0.042, q.y + 0.036) * 32.0, vec2(ax - 0.042, q.y + 0.036) * 32.0))); // cheeks
  c = mix(c, c * vec3(1.06, 0.88, 0.86), 0.5 * front * exp(-sqr(ax / 0.012) - sqr((q.y + 0.036) / 0.012))); // tip of the nose
  float socket = exp(-sqr((ax - 0.031) / 0.02) - sqr((q.y - 0.004) / 0.014)); c *= 1.0 - 0.26 * socket * front;
  // eyes
  vec2 e = vec2((ax - 0.031) / 0.0132, q.y / 0.0056), at = vec2(ax - 0.031, q.y - 0.0004);
  vec3 iris = dot(skin, vec3(0.33)) < 0.3 || s1 > 0.6 ? vec3(0.045, 0.022, 0.012) : s1 < 0.36 ? vec3(0.07, 0.14, 0.2) : vec3(0.08, 0.1, 0.045);
  vec3 ball = mix(vec3(0.5, 0.48, 0.46), mix(iris, vec3(0.008), 1.0 - smoothstep(0.0018, 0.0028, length(at))), 1.0 - smoothstep(0.0048, 0.006, length(at)));
  c = mix(c, ball, (1.0 - smoothstep(0.7, 1.05, dot(e, e))) * front);
  c = mix(c, skin * (woman ? 0.12 : 0.28), front * (1.0 - smoothstep(0.0014, 0.0032, abs(q.y - 0.006 + (ax - 0.031) * (ax - 0.031) * 14.0))) * step(abs(ax - 0.031), 0.0165)); // lash line
  float brow = woman ? 0.0022 + 0.0014 * s2 : 0.0030 + 0.0022 * s2;
  c = mix(c, vHairCol * 0.8, 0.85 * front * (1.0 - smoothstep(brow, brow * 2.0, abs(q.y - 0.021 + (ax - 0.028) * (ax - 0.028) * 10.0 + (ax - 0.028) * (s3 - 0.4) * 0.22))) * (1.0 - smoothstep(0.017, 0.022, abs(ax - 0.031))));
  // the mouth: some smile by nature, everybody does when they cheer, and shouting opens it
  float open = vMouth, wide = mix(0.021, 0.025, s3) - 0.004 * open, m = q.y + 0.066 - (mix(-1.0, 9.0, s1) + 6.0 * min(open * 3.0, 1.0)) * (ax * ax - 0.00016);
  float gap = 0.019 * open * (1.0 - sqr(ax / wide)), lm = m < 0.0 ? min(m + max(gap, 0.0), 0.0) : m;
  float lip = (1.0 - smoothstep(0.6, 1.1, sqr(ax / wide) + sqr(lm / (woman ? 0.0088 : 0.0074)))) * front;
  c = mix(c, woman && s2 < 0.4 ? mix(skin * vec3(0.7, 0.3, 0.3), vec3(0.3, 0.03, 0.04), 0.55) : skin * vec3(0.86, 0.5, 0.48), 0.75 * lip);
  c = mix(c, skin * 0.18, front * (1.0 - smoothstep(0.0008, 0.0022, abs(lm))) * (1.0 - smoothstep(wide * 0.8, wide, ax)));
  if (m < 0.0 && m > -gap) c = mix(c, m > -0.0055 && ax < wide * 0.75 ? vec3(0.42, 0.4, 0.37) : vec3(0.035, 0.01, 0.01), front * smoothstep(0.0, 0.3, open));
  if (!woman && seed < 0.36) { float b = front * smoothstep(-0.036, -0.056, q.y - ax * 0.22) * smoothstep(-0.135, -0.105, q.y) * (1.0 - lip) * (1.0 - smoothstep(0.0, 0.3, open) * step(-gap, m) * step(m, 0.0)); c = mix(c, vHairCol, b * (seed < 0.14 ? 0.72 : 0.26)); }
  // glasses: dark ones by day, clear ones for a few
  bool dark = s4 < 0.17 && uNight < 0.4 && uWetness < 0.3;
  if (dark || (s4 > 0.17 && s4 < 0.27)) {
    vec2 g = abs(vec2(ax - 0.0325, q.y + 0.0015)); float lens = length(max(g - vec2(0.0125, 0.0075), 0.0)) - 0.0085;
    float rim = max(max(1.0 - smoothstep(0.0010, 0.0022, abs(lens)), step(ax, 0.013) * (1.0 - smoothstep(0.0012, 0.0024, abs(q.y - 0.0045)))) * front, (1.0 - smoothstep(0.0016, 0.0028, abs(q.y - 0.005))) * step(q.z, -0.012) * step(-0.095, q.z) * step(0.05, ax));
    if (dark) { float f = (1.0 - smoothstep(-0.001, 0.0005, lens)) * front; c = mix(c, mix(vec3(0.006, 0.007, 0.009), vec3(0.03, 0.02, 0.012), step(s2, 0.4)), f); gloss = f; }
    c = mix(c, s3 < 0.6 ? vec3(0.01) : vec3(0.09, 0.04, 0.02), rim);
  }
  return c;
}
#endif
`
/** Clothes: prints, stripes, checks and open jackets from the instance seed, so 11,000 people do not wear 6 outfits. */
const FRAG_COLOR = /* glsl */ `
float pGloss = 0.0;
{
  vec3 c = vBase; float seed = vInfo.z;
  float reg = floor(vInfo.x + 0.5), part = floor(vInfo.y + 0.5);
  int traits = int(uFace.z + 0.5);
  if (reg == 2.0 && part == 1.0) { if ((traits & CAP) != 0 && fract(seed * 17.3) < 0.45) c = vAccent; }
  else if (reg == 2.0 && seed >= 0.0) {
    float k = fract(seed * 23.17), y = vRest.y, x = vRest.x;
    bool torso = part < 0.5, front = vRest.z > 0.02, plain = false;
    if (k < 0.12) c = mix(c, vAccent, step(0.5, fract(y * 13.0)));
    else if (k < 0.2) c = mix(c, vAccent, torso ? smoothstep(0.0, 0.004, 0.045 - abs(y - 1.3)) : 0.0);
    else if (k < 0.34) {
      if (torso && front) { // a print on the chest: badge, bold bar with small type, or a chevron
        vec2 q = vec2(x, y - 1.3); float m = fract(seed * 61.7), ink;
        if (m < 0.35) { float r = length(q); ink = (1.0 - smoothstep(0.05, 0.053, r)) * (1.0 - step(abs(q.y + q.x * 0.4), 0.009) * step(r, 0.04)); }
        else if (m < 0.7) ink = step(abs(q.x), 0.085) * (step(abs(q.y - 0.02), 0.016) + step(abs(q.y + 0.016), 0.006) * step(0.35, pHash(vec3(floor(q.x * 130.0), 3.0, floor(seed * 90.0)))));
        else ink = step(abs(q.x), 0.075) * step(abs(q.y + abs(q.x) * 0.7 - 0.02), 0.014);
        c = mix(c, vAccent, min(ink, 1.0));
      }
    }
    else if (k < 0.46) { if (torso && front) c = mix(c, vAccent, 1.0 - smoothstep(0.028, 0.032, abs(x) - (y - 1.1) * 0.05)); }
    else if (k < 0.58) { float a = step(0.55, fract(x * 11.0)), b = step(0.55, fract(y * 11.0)); c = mix(c, vAccent, 0.35 * (a + b)); }
    else if (k < 0.66) { if (!torso) c = mix(c, vAccent, 0.85); }
    else plain = true;
#ifdef PERSON_NEAR
    if (plain && torso && front && (traits & JACKET) != 0) c *= 1.0 - 0.55 * (1.0 - smoothstep(0.0016, 0.0032, abs(x))) - 0.14 * (1.0 - smoothstep(0.0008, 0.0022, abs(abs(x) - 0.017))); // zip and its placket
#endif
  }
#ifdef PERSON_NEAR
  if (reg == 3.0) c *= 0.82 + 0.36 * pNoise(vec3(vRest.x * 9.0, vRest.y * 3.0, vRest.z * 9.0)); // worn denim
  if (reg > 1.5) c *= 0.93 + 0.14 * pNoise(vRest * 160.0);
  if (reg == 1.0) c *= 0.66 + 0.68 * pNoise(vec3(vRest.x * 170.0, vRest.y * 28.0, vRest.z * 60.0));
  if (reg == 4.0) c = mix(c, fract(abs(seed) * 29.3) < 0.45 ? vec3(0.5) : c * 0.4 + 0.01, 1.0 - smoothstep(0.016, 0.02, vRest.y)); // soles
#endif
  if (reg > 1.5) c *= 1.0 - 0.32 * uWetness;
#ifdef PERSON_NEAR
  if (part == 1.0 && reg == 0.0) c = face(c, vRest - vec3(0.0, uFace.xy), fract(abs(vInfo.z) * 37.7), (traits & WOMAN) != 0, pGloss);
#endif
  diffuseColor.rgb = c * sqrt(vInfo.w);
}
`
const FRAG_ROUGH = /* glsl */ `
{ float reg = floor(vInfo.x + 0.5); roughnessFactor = reg < 0.5 ? mix(0.55, 0.12, pGloss) : reg < 1.5 ? 0.66 : vInfo.z < 0.0 ? 0.28 : reg > 3.5 ? 0.45 : mix(0.92, 0.6, uWetness); }
`
/** Folds, creases and strands of hair as a derivative bump, near people only. */
const FRAG_NORMAL = /* glsl */ `
#ifdef PERSON_NEAR
{
  float reg = floor(vInfo.x + 0.5), hgt = 0.0, px = length(fwidth(vRest)); // relief finer than a pixel would only sparkle
  if (reg == 1.0) hgt = pNoise(vec3(vRest.x * 150.0, vRest.y * 16.0, vRest.z * 95.0)) * 0.0030 * (1.0 - smoothstep(0.0015, 0.004, px));
  else if (reg == 2.0 || reg == 3.0) {
    // cloth hangs in long soft folds on the body and bunches across the sleeves and trouser legs
    bool body = vInfo.y < 0.5;
    vec3 q = vRest * (body ? vec3(15.0, 6.0, 15.0) : vec3(8.0, 12.0, 8.0)) + vInfo.z * 20.0; q.y += (vRest.x + vRest.z) * 5.0;
    float fold = pNoise(q), crease = pNoise(q * 2.1 + 5.1);
    hgt = (fold * 0.0065 + crease * crease * 0.0034) * (body ? 1.0 : 0.8) * (1.0 - smoothstep(0.006, 0.016, px));
  }
  if (hgt != 0.0) {
    vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
    vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
    float det = dot(dpx, r1);
    normal = normalize(abs(det) * normal - sign(det) * (dFdx(hgt) * r1 + dFdy(hgt) * r2));
  }
}
#endif
`

export function personMaterial(rig: Rig, variant: PersonVariant, uniforms: Uniforms, near: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0 })
  if (near) m.defines = { ...m.defines, PERSON_NEAR: '' }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: sharedUniforms.uTime, uRain: sharedUniforms.uRain, uWetness: sharedUniforms.uWetness, uNight: sharedUniforms.uNight }, variant.uniforms, uniforms)
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${HSV}${VERT_HEAD(rig)}`)
      .replace('#include <beginnormal_vertex>', `${VERT_BODY(rig)}\nvec3 objectNormal = pn;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = pp;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEAD}${FRAG_FACE}`)
      .replace('#include <color_fragment>', FRAG_COLOR)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAG_NORMAL}`)
      .replace('#include <aomap_fragment>', ambientGLSL('vInfo.w', 'vInfo.x > 3.5 || vInfo.z < 0.0 ? 0.8 : vInfo.x < 0.5 ? mix(0.45, 1.0, pGloss) : 0.3'))
  }
  m.customProgramCacheKey = () => `person-${rig}-${near}`
  return m
}

/** Shadow casters need the same pose. */
export function personDepthMaterial(rig: Rig, variant: PersonVariant, uniforms: Uniforms): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: sharedUniforms.uTime, uRain: sharedUniforms.uRain }, variant.uniforms, uniforms)
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aId; attribute float _part;\n${rig === 'crowd' ? CROWD_GLSL_WITH_RIG : `uniform float uTime, uRain;\n${RIG_GLSL}${PED_GLSL}`}`)
      .replace('#include <begin_vertex>', `vec3 pp = position, pn = vec3(0.0, 1.0, 0.0); ${rig === 'crowd' ? 'Pose pose = crowdPose(readFan(aId));' : 'vec4 info, cols; Pose pose = readPed(aId, info, cols); settleFeet(pose);'} poseVertex(pose, _part, pp, pn); vec3 transformed = pp;`)
  }
  m.customProgramCacheKey = () => `person-depth-${rig}`
  return m
}
const CROWD_GLSL_WITH_RIG = RIG_GLSL + CROWD_GLSL
