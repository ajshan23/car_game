import * as THREE from 'three'
import type { TextureSetName } from '@/core/assets'
import { patch } from '../kit/shader'
import { useSet } from '../kit/sets'
import { solid, textured } from '../kit/solid'
import { brandMaterial } from '../structures/brands'

/** Facade tiles: uv counts tiles (4 bays × 4 floors), vertex colour tints, alpha seeds which windows are lit. */
function facade(set: TextureSetName, o: { flat: string; day: number; night: number; lit: number; gloss?: number }): THREE.MeshStandardMaterial {
  const shop = set === 'facade_shop'
  const m = patch(new THREE.MeshStandardMaterial({ vertexColors: true, emissive: '#ffffff' }), {
    key: set, uniforms: { uGlow: { value: new THREE.Vector3(o.day, o.night, o.lit) } }, pars: 'uniform vec3 uGlow;',
    color: 'float seed = vColor.a; diffuseColor.a = 1.;',
    surface: /* glsl */ `
#ifdef USE_EMISSIVEMAP
{
  vec2 cell = floor(vMapUv * vec2(4., ${shop ? '1.' : '4.'}));
  float h = hash12(cell * 1.31 + seed * 917.), who = hash12(vec2(seed * 531., 7.));
  float on = step(h, uGlow.z * (.45 + .8 * who)), warm = hash12(cell + 31.7);
  totalEmissiveRadiance *= mix(uGlow.x, uGlow.y * on * (.55 + .9 * hash12(cell + 5.3)), smoothstep(.18, .5, uNight)) * mix(vec3(1., .86, .66), vec3(.86, .94, 1.), step(.72, warm));
}
#else
totalEmissiveRadiance = vec3(0.);
#endif
{
  float grime = texture2D(uNoise, vec2(wpos.x + wpos.z, wpos.y * .3) * .023).r, foot = smoothstep(7., .3, wpos.y);
  diffuseColor.rgb *= (.86 + .28 * grime) * (1. - .22 * foot);
  diffuseColor.rgb *= mix(1., .72, uWetness * step(.3, roughnessFactor));
  roughnessFactor = mix(roughnessFactor, roughnessFactor * .7, uWetness);
}`,
  })
  useSet(m, set, { flat: o.flat, normal: 1 })
  return m
}
/** Clay pantiles without a texture: rows of half-round tiles, each with its own firing. uv in metres, v up the slope. */
function pantiles(): THREE.MeshStandardMaterial {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), {
    key: 'pantiles', vpars: 'varying vec2 vRoof;', vend: 'vRoof = uv;', pars: 'varying vec2 vRoof;',
    color: /* glsl */ `
diffuseColor.a = 1.;
vec2 rp = vRoof / vec2(.21, .33), rc = vec2(floor(rp.x), floor(rp.y)), rf = fract(rp);
float fade = 1. - smoothstep(.25, .9, max(fwidth(rp.x), fwidth(rp.y)));
float clay = hash12(rc + 3.), moss = smoothstep(.55, .85, texture2D(uNoise, wpos.xz * .07).g + (clay - .5) * .25);
diffuseColor.rgb *= mix(1., .62 + .62 * clay, .35 + .65 * fade) * mix(vec3(1.), vec3(1.08, .92, .84), hash12(rc + 9.));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.07, .075, .04), moss * .5);
diffuseColor.rgb *= mix(1., mix(.45, 1.05, smoothstep(0., .3, rf.x) * smoothstep(1., .7, rf.x)) * mix(.55, 1., smoothstep(0., .16, rf.y)), fade);
`,
    surface: /* glsl */ `
{ vec3 tx = normalize(dFdx(-vViewPosition) * dFdy(vRoof.y) - dFdy(-vViewPosition) * dFdx(vRoof.y)); tx *= sign(dot(tx, dFdx(-vViewPosition) * dFdx(vRoof.x) + dFdy(-vViewPosition) * dFdy(vRoof.x)) + 1e-9);
  if (fade > .01) normal = normalize(normal + tx * cos(rf.x * 3.1416) * -.75 * fade); }
diffuseColor.rgb *= mix(1., .6, uWetness); roughnessFactor = mix(roughnessFactor, .35, uWetness);`,
  })
}
/** Iron railing as an alpha-tested drawing: uv.x in metres along, uv.y 0..1 up. */
function railing(): THREE.MeshStandardMaterial {
  const W = 256, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d')!; g.strokeStyle = g.fillStyle = '#fff'
  g.fillRect(0, 0, W, 17); g.fillRect(0, H - 20, W, 12); g.fillRect(0, 48, W, 8)
  for (let i = 0; i < 4; i++) { g.fillRect(i * 64 + 26, 10, 12, H - 20); g.lineWidth = 7; g.beginPath(); g.arc(i * 64 + 64, 33, 13, 0, 7); g.stroke(); if (!i) { g.beginPath(); g.arc(0, 33, 13, 0, 7); g.stroke() } }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8
  return patch(new THREE.MeshStandardMaterial({ alphaMap: t, alphaTest: 0.35, color: '#101113', roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide }), {
    key: 'railing', uv: 'vAlphaMapUv = vec2(uv.x / .5, uv.y);', surface: 'roughnessFactor = mix(roughnessFactor, .2, uWetness * .6);',
  })
}
/** Glazed lobby: a room is ray-traced behind each pane from its local position, so it shifts as you drive past. uv in metres. */
function lobby(): THREE.MeshStandardMaterial {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.05, metalness: 0 }), {
    key: 'lobby',
    vpars: 'varying vec3 vEyeT; varying vec2 vPane;',
    vend: `{ vec3 nW = normalize(mat3(modelMatrix) * objectNormal), tW = normalize(vec3(nW.z, 0., -nW.x)); vec3 e = wpos - cameraPosition; vEyeT = vec3(dot(e, tW), e.y, -dot(e, nW)); vPane = uv; }`,
    pars: 'varying vec3 vEyeT; varying vec2 vPane;',
    color: 'float seed = vColor.a; vec3 theme = vColor.rgb; diffuseColor = vec4(.012, .014, .016, 1.);',
    surface: /* glsl */ `
{
  const vec3 room = vec3(7., 4., 6.5); // width, height, depth
  vec3 d = normalize(vEyeT); float cellX = floor(vPane.x / room.x); vec3 o = vec3(vPane.x - cellX * room.x, vPane.y, 0.);
  vec3 lim = vec3(d.x > 0. ? room.x : 0., d.y > 0. ? room.y : 0., room.z), t3 = (lim - o) / (abs(d) + 1e-4) * sign(vec3(d.x, d.y, 1.));
  t3 = abs((lim - o) / vec3(abs(d.x) < 1e-4 ? 1e-4 : d.x, abs(d.y) < 1e-4 ? 1e-4 : d.y, max(d.z, 1e-3)));
  float t = min(t3.x, min(t3.y, t3.z)); vec3 h = o + d * t; float h1 = hash12(vec2(cellX, seed * 377.));
  vec3 lamp = mix(vec3(1., .78, .52), vec3(1., .93, .84), h1), c;
  if (t == t3.y && d.y > 0.) { vec2 q = abs(fract(h.xz * vec2(.4, .62)) - .5); c = vec3(.72, .7, .66) * .5 + step(q.x, .32) * step(q.y, .06) * 5. * lamp; }
  else if (t == t3.y) { vec2 q = abs(fract(h.xz * .8) - .5); c = mix(vec3(.3, .27, .23), theme * .5, .35) * (.8 + .2 * step(.02, .5 - max(q.x, q.y))); c += lamp * .25 * smoothstep(.5, .1, abs(fract(h.x * .4) - .5)); }
  else if (t == t3.z) { float pan = smoothstep(.5, .47, abs(fract(h.x * .9) - .5)); c = mix(vec3(.3, .19, .11), theme, h1 * .6) * (.55 + .45 * pan) * (.65 + .5 * smoothstep(0., 3.6, h.y));
    float desk = step(abs(h.x - 3.5), 1.7) * step(h.y, 1.12); c = mix(c, vec3(.55, .52, .47) * (.5 + .5 * step(1.02, h.y)), desk); float art = step(abs(h.x - 3.5), 1.1) * step(abs(h.y - 2.35), .5); c = mix(c, lamp * 1.1, art * step(.5, fract(h.x * 5. + h1)) * .8); }
  else c = mix(vec3(.62, .58, .52), theme, .25) * (.5 + .3 * smoothstep(0., 3.5, h.y));
  c *= (1. - .45 * h.z / room.z) * (.55 + .45 * smoothstep(0., .5, min(min(h.x, room.x - h.x), min(h.y, room.y - h.y)) + step(h.z, .01)));
  float ndv = saturate(dot(normal, normalize(vViewPosition)));
  // by day the street outside is far brighter than the room
  totalEmissiveRadiance = c * mix(.13, .55, smoothstep(.15, .5, uNight)) * (1. - pow(1. - ndv, 4.)); kSpec = 2.4;
}`,
  })
}
/** Lit sign boxes and screens' frames: vertex colour is the light, alpha the strength by day. */
function signGlow(): THREE.MeshStandardMaterial {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4 }), { key: 'sign-glow', color: 'float dayk = diffuseColor.a; vec3 lc = diffuseColor.rgb; diffuseColor = vec4(lc * .6, 1.);', surface: 'totalEmissiveRadiance = lc * mix(dayk, 2., smoothstep(.15, .5, uNight));' })
}
const make = {
  glass: () => facade('facade_glass', { flat: '#6f7b81', day: 0.03, night: 0.8, lit: 0.62 }),
  office: () => facade('facade_office', { flat: '#949086', day: 0.05, night: 0.8, lit: 0.55 }),
  resi: () => facade('facade_resi', { flat: '#a79b87', day: 0.03, night: 0.8, lit: 0.72 }),
  shop: () => facade('facade_shop', { flat: '#8d8478', day: 0.3, night: 0.95, lit: 1.2 }),
  brick: () => textured('brick', { flat: '#936858' }), stucco: () => textured('stucco', { flat: '#d2c9b7' }), stone: () => textured('stone', { flat: '#b0a38c' }),
  concrete: () => textured('concrete', { flat: '#a8a49d' }), roof: () => textured('roof', { flat: '#5a5858', res: '2k' }), panel: () => textured('metal_panel', { flat: '#a0a3a5', res: '2k' }),
  solid, /** same finish as solid, but small: dropped with distance */ trim: solid, tiles: pantiles, rail: railing, lobby, sign: signGlow, brand: brandMaterial,
}
export type Mat = keyof typeof make
const built: Partial<Record<Mat, THREE.MeshStandardMaterial>> = {}
export const cityMaterial = (m: Mat) => (built[m] ??= make[m]())
