import * as THREE from 'three'
import { sharedUniforms } from '@/core/shared'
import { noiseTexture } from './noise'

/**
 * Planar reflection of the street level, rendered by ../reflection.ts while the ground is wet or water is in view.
 * uReflOn fades it in; without it wet surfaces fall back to the environment map.
 */
export const reflectionUniforms = {
  uRefl: { value: null as THREE.Texture | null }, uReflOn: { value: 0 }, uReflPlane: { value: 0 }, uViewport: { value: new THREE.Vector2(1, 1) },
}
export const worldUniforms = { uNoise: { value: null as THREE.Texture | null } }

/** Hooks into MeshStandardMaterial. Each is a GLSL snippet; see the insertion points in `patch`. */
export interface Patch {
  key: string
  uniforms?: Record<string, THREE.IUniform>
  defines?: Record<string, string | number>
  /** vertex declarations */
  vpars?: string
  /** after uv_vertex: may rewrite vMapUv and friends through SET_UV(vec2) */
  uv?: string
  /** after begin_vertex: may move `transformed` (object space) */
  begin?: string
  /** after beginnormal_vertex: may change objectNormal */
  vnormal?: string
  /** end of the vertex shader; wpos is the world position */
  vend?: string
  /** fragment declarations */
  pars?: string
  /** after map_fragment + color_fragment: diffuseColor */
  color?: string
  /** all surface inputs final: diffuseColor, roughnessFactor, metalnessFactor, normal (view), totalEmissiveRadiance, kAO, kSpec */
  surface?: string
  /** before opaque_fragment: outgoingLight */
  output?: string
}

export const GLSL_COMMON = /* glsl */ `
uniform float uTime, uWetness, uPuddles, uRain, uNight, uFlash;
uniform vec2 uWind; uniform vec3 uSunDir;
uniform sampler2D uNoise;
varying vec3 wpos;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
`
export const GLSL_WET = /* glsl */ `
uniform sampler2D uRefl; uniform float uReflOn, uReflPlane; uniform vec2 uViewport;
// one ring per cell and period: x,y = slope
vec2 ripple(vec2 p, float t){
  vec2 c = floor(p), f = fract(p) - .5, s = vec2(0.);
  float h = hash12(c), k = t * 1.35 + h * 7.; vec2 o = (hash22(c + floor(k) * 7.7) - .5) * .5;
  vec2 d = f - o; float r = length(d), a = fract(k), w = (r - a * .42) * 34.;
  float e = smoothstep(3.14, 0., abs(w)) * (1. - a) * smoothstep(.5, .38, r);
  return d / max(r, 1e-3) * sin(w) * e;
}
vec2 rainRipples(vec2 p){ return (ripple(p * 2.1, uTime) + ripple(p * 3.3 + 17.3, uTime * 1.13 + 3.) + ripple(p * 5.2 + 5.1, uTime * 1.31 + 9.)) * uRain; }
// standing water: broad hollows broken up by finer noise, 0..1
float puddleMask(vec2 p, float bias){
  float n = texture2D(uNoise, p * .0137).r * .62 + texture2D(uNoise, p * .061 + .37).g * .38;
  float lvl = mix(.88, .56, uPuddles) - bias;
  return uPuddles > .01 ? smoothstep(lvl, lvl + .045, n) : 0.;
}
// the mirror image only fits surfaces near its plane
float onPlane(float y){ return smoothstep(2.2, .9, abs(y - uReflPlane)); }
vec3 worldToView(vec3 n){ return normalize((viewMatrix * vec4(n, 0.)).xyz); }
`
export const GLSL_REFLECT = /* glsl */ `
// mirror image of the scene, smeared vertically by roughness
vec3 mirror(vec2 slope, float rough){
  vec2 uv = gl_FragCoord.xy / uViewport; uv += slope * vec2(.05, .09); uv.x = 1. - uv.x; // the mirrored camera sees left and right swapped
  float l = rough * 6.5;
  vec3 c = textureLod(uRefl, uv, l).rgb;
  float s = rough * .045; c += textureLod(uRefl, uv + vec2(0., s), l).rgb + textureLod(uRefl, uv - vec2(0., s), l).rgb;
  return c / 3.;
}
`
const UV_MACRO = /* glsl */ `
#ifdef USE_MAP
  #define SET_MAP(q) vMapUv = q;
#else
  #define SET_MAP(q)
#endif
#ifdef USE_NORMALMAP
  #define SET_NRM(q) vNormalMapUv = q;
#else
  #define SET_NRM(q)
#endif
#ifdef USE_ROUGHNESSMAP
  #define SET_RGH(q) vRoughnessMapUv = q;
#else
  #define SET_RGH(q)
#endif
#ifdef USE_EMISSIVEMAP
  #define SET_EMI(q) vEmissiveMapUv = q;
#else
  #define SET_EMI(q)
#endif
#define SET_UV(q) { vec2 _q = q; SET_MAP(_q) SET_NRM(_q) SET_RGH(_q) SET_EMI(_q) }
`
/** Install a patch. ORM textures go in `roughnessMap` only: occlusion and metalness are read from the same texel. */
export function patch<M extends THREE.MeshStandardMaterial>(mat: M, p: Patch): M {
  worldUniforms.uNoise.value ??= noiseTexture()
  if (p.defines) mat.defines = { ...mat.defines, ...p.defines }
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, sharedUniforms, worldUniforms, reflectionUniforms, p.uniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${GLSL_COMMON}\n${UV_MACRO}\n${p.vpars ?? ''}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n${p.uv ?? ''}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${p.vnormal ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${p.begin ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
{ vec4 wp_ = vec4(transformed, 1.);
#ifdef USE_INSTANCING
  wp_ = instanceMatrix * wp_;
#endif
  wpos = (modelMatrix * wp_).xyz; }
${p.vend ?? ''}`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL_COMMON}\n${p.pars ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n float kAO = 1., kSpec = 1.;\n${p.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n#ifdef USE_ROUGHNESSMAP\n kAO = texelRoughness.r;\n#endif')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n#ifdef USE_ROUGHNESSMAP\n metalnessFactor *= texelRoughness.b;\n#endif')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${p.surface ?? ''}`)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n reflectedLight.indirectDiffuse *= kAO; reflectedLight.indirectSpecular *= mix(1., kAO, .7) * kSpec; reflectedLight.directSpecular *= kSpec;')
      .replace('#include <opaque_fragment>', `${p.output ?? ''}\n#include <opaque_fragment>`)
  }
  mat.customProgramCacheKey = () => `world:${p.key}`
  return mat
}
