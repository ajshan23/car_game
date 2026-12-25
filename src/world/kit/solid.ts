import * as THREE from 'three'
import type { TextureSetName } from '@/core/assets'
import { patch } from './shader'
import { useSet } from './sets'

/**
 * Vertex-coloured materials for Mesher geometry. The colour's alpha is a finish code, so one draw call can hold paint,
 * rubber and steel: 0…0.49 = dielectric with roughness 2a, 0.5…1 = metal with roughness 2a − 1.
 */
export const matte = (rough: number) => rough * 0.49
export const metal = (rough: number) => 0.51 + rough * 0.49

const FINISH = /* glsl */ `float finish = vColor.a; diffuseColor.a = opacity;`
const FINISH_SURFACE = /* glsl */ `
if (finish < .5) { roughnessFactor = max(.04, finish * 2.04); metalnessFactor = 0.; } else { roughnessFactor = max(.06, (finish - .51) * 2.04); metalnessFactor = 1.; }
`
/** Rain on objects: darkens what soaks, polishes what faces up, and leaves dust streaks when dry. */
const WEATHER = /* glsl */ `
{
  vec3 nw = normalize((vec4(normal, 0.) * viewMatrix).xyz);
  float up = saturate(nw.y);
  float grime = texture2D(uNoise, vec2(wpos.x + wpos.z, wpos.y * .22) * .09).r;
  diffuseColor.rgb *= .84 + .3 * grime;
  float d_ = uWetness * mix(.45, 1., up);
  diffuseColor.rgb *= mix(1., mix(.62, 1., metalnessFactor), d_);
  roughnessFactor = mix(roughnessFactor, min(roughnessFactor, .28), d_ * .75);
}
`
let uni: THREE.MeshStandardMaterial | null = null
/** The catch-all: untextured parts with per-vertex colour and finish. */
export function solid(): THREE.MeshStandardMaterial {
  return (uni ??= patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), { key: 'solid', color: FINISH, surface: FINISH_SURFACE + WEATHER }))
}
let glow: THREE.MeshStandardMaterial | null = null
/** Lamps that burn at night. Vertex colour = light colour, alpha = brightness; fallen lamp posts go dark. */
export function nightGlow(): THREE.MeshStandardMaterial {
  return (glow ??= patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3 }), {
    key: 'glow', vpars: 'varying float vUpright;',
    vend: `vUpright = 1.;
#ifdef USE_INSTANCING
 vUpright = step(.9, instanceMatrix[1].y);
#endif`,
    pars: 'varying float vUpright;', color: 'float burn = diffuseColor.a; diffuseColor.a = 1.; vec3 lc = diffuseColor.rgb; diffuseColor.rgb = vec3(.55);',
    surface: 'totalEmissiveRadiance = lc * burn * 22. * smoothstep(.25, .55, uNight) * vUpright;',
  }))
}
const cache = new Map<string, THREE.MeshStandardMaterial>()
/** Textured wall or floor: Mesher uvs are metres, vertex colour tints, alpha is a free grime amount. */
export function textured(set: TextureSetName, o: { flat: string; normal?: number; side?: THREE.Side; res?: '2k' }): THREE.MeshStandardMaterial {
  const key = `${set}${o.side ?? 0}`
  let m = cache.get(key)
  if (!m) {
    const metres = { value: 4 }
    m = patch(new THREE.MeshStandardMaterial({ vertexColors: true, side: o.side ?? THREE.FrontSide }), {
      key: `tex-${key}`, uniforms: { uMetres: metres }, vpars: 'uniform float uMetres;', uv: 'SET_UV(uv / uMetres)',
      color: 'float dirt = 1. - vColor.a; diffuseColor.a = 1.;',
      surface: `{ float s_ = texture2D(uNoise, vec2(wpos.x + wpos.z, wpos.y * .12) * .13).r; diffuseColor.rgb *= 1. - dirt * (.35 + .65 * s_); }${WEATHER}`,
    })
    useSet(m, set, { metres, normal: o.normal ?? 1, flat: o.flat, res: o.res })
    cache.set(key, m)
  }
  return m
}
