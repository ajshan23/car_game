import * as THREE from 'three'
import { loadTextureSet } from '@/core/assets'
import { GLSL_REFLECT, GLSL_WET, patch } from '../kit/shader'
import { useSet } from '../kit/sets'
import { parkMap, roadMacro } from './macro'

/** Wet response of a horizontal hard surface; a positive bias collects more standing water, −1 none. Expects float pud, vec2 rip in scope afterwards. */
export const HARD_WET = (soak: string, bias: string) => /* glsl */ `
float pud = uPuddles > .01 ? puddleMask(wpos.xz, ${bias}) : 0.;
float far_ = length(vViewPosition);
vec2 rip = pud > 0. && uRain > .01 && far_ < 45. ? rainRipples(wpos.xz) * smoothstep(45., 12., far_) : vec2(0.);
if (uWetness > .003 || uPuddles > .01) {
  float damp = uWetness;
  diffuseColor.rgb *= mix(1., ${soak}, damp) * mix(1., .62, pud);
  roughnessFactor = mix(roughnessFactor, .2 + roughnessFactor * .28, damp);
  roughnessFactor = mix(roughnessFactor, .035, pud);
  kAO = mix(kAO, 1., pud);
  vec2 breeze = (texture2D(uNoise, wpos.xz * .11 + uWind * uTime * .012).rg - .5) * .035;
  normal = normalize(mix(normal, worldToView(vec3(-rip.x * .22 - breeze.x, 1., -rip.y * .22 - breeze.y)), pud));
}
`
/** Mirror image over a wet hard surface. `fit` says how well this point lies in the mirrored plane, 0..1. */
export const hardOut = (fit: string) => /* glsl */ `
if (uReflOn > 0. && uWetness > .02) {
  float w_ = max(pud, uWetness * .55) * uReflOn * ${fit};
  float ndv_ = saturate(dot(normal, normalize(vViewPosition)));
  float f_ = .02 + .98 * pow(1. - ndv_, 5.);
  outgoingLight -= reflectedLight.indirectSpecular * w_;
  outgoingLight += mirror(rip * .5 + (normal.xy - vNormal.xy) * .25, mix(.42, .0, pud)) * f_ * w_;
}
`
const HARD_OUT = hardOut('onPlane(wpos.y)')
/** Grass with its tiling hidden and broad patches of lush and dry. Expects the grass set and uMetres; leaves g1, g2, g3, three sizes of noise. */
export const GRASS_COLOUR = /* glsl */ `
float g1 = texture2D(uNoise, wpos.xz * .0063).r, g2 = texture2D(uNoise, wpos.xz * .031 + .2).g, g3 = texture2D(uNoise, wpos.xz * .17).b;
#ifdef USE_MAP
{ vec2 q = mat2(.6, .8, -.8, .6) * wpos.xz / (uMetres * 2.9) + .17; diffuseColor.rgb = diffuse * mix(texture2D(map, vMapUv).rgb, texture2D(map, q).rgb, .45); }
#endif
diffuseColor.rgb *= mix(vec3(.82, .92, .72), vec3(1.16, 1.1, .82), g1) * (.78 + .44 * g2);
`
export interface GroundMaterials { road: THREE.MeshStandardMaterial; paint: THREE.MeshStandardMaterial; kerb: THREE.MeshStandardMaterial; walk: THREE.MeshStandardMaterial; city: THREE.MeshStandardMaterial; park: THREE.MeshStandardMaterial; lawn: THREE.MeshStandardMaterial; rumble: THREE.MeshStandardMaterial; dispose(): void }

export function groundMaterials(paintAtlas: THREE.Texture): GroundMaterials {
  const macro = { value: roadMacro() }, park = { value: parkMap() }
  const M = (n = 4) => ({ value: n })
  const mAsphalt = M(), mWalk = M(), mStone = M(), mGrass = M(), mGravel = M()
  const xz = (u: string) => `SET_UV(position.xz / ${u})`

  const road = patch(new THREE.MeshStandardMaterial({ color: '#4a4b4e', roughness: 0.9 }), {
    key: 'road', uniforms: { uMetres: mAsphalt, uMacro: macro },
    vpars: 'attribute float aDist; varying float vDist; uniform float uMetres;', uv: xz('uMetres'), vend: 'vDist = aDist;',
    pars: `${GLSL_WET}${GLSL_REFLECT} varying float vDist; uniform sampler2D uMacro; uniform float uMetres;`,
    color: /* glsl */ `
vec4 mac = texture2D(uMacro, wpos.xz / 1000. + .5);
float n1 = texture2D(uNoise, wpos.xz * .0071).r, n2 = texture2D(uNoise, wpos.xz * .043 + .3).g, n3 = texture2D(uNoise, wpos.xz * .23).b;
#ifdef USE_MAP
{ // the same aggregate at another scale and angle, swapped in by noise, hides the tile
  vec2 q = mat2(.8, .6, -.6, .8) * wpos.xz / (uMetres * 1.37) + .31;
  diffuseColor.rgb = diffuse * mix(texture2D(map, vMapUv).rgb, texture2D(map, q).rgb, smoothstep(.35, .65, n2));
}
#endif
float fresh = smoothstep(.2, .5, mac.g + (n3 - .5) * .12);
diffuseColor.rgb *= mix(vec3(.82, .81, .8), vec3(.52, .53, .56), fresh) * (.84 + .34 * n1) * (.93 + .14 * n2);
diffuseColor.rgb *= 1. - mac.b * .3 * (.6 + .8 * n2);
diffuseColor.rgb *= 1. - min(.62, mac.r * .95) * (.75 + .5 * n3);
// silt and leaf dirt collect along the kerb
float gut = smoothstep(-.75, -.05, vDist + (n3 - .5) * .35);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.115, .1, .082) * (.7 + .6 * n2), gut * .55);
`,
    surface: `roughnessFactor = clamp(roughnessFactor - mac.r * .22 - mac.b * .12, .3, 1.);\n${HARD_WET('.42', '(gut * .10 + mac.b * .05)')}`,
    output: HARD_OUT,
  })
  useSet(road, 'asphalt', { metres: mAsphalt, normal: 1 })

  const paint = patch(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.62, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -6 }), {
    key: 'paint', uniforms: { uMetres: mAsphalt, uAtlas: { value: paintAtlas } },
    vpars: 'attribute vec4 aPaint; varying vec4 vPaint; varying vec2 vLocal; uniform float uMetres;', uv: xz('uMetres'), vend: 'vPaint = aPaint; vLocal = uv;',
    pars: `${GLSL_WET}${GLSL_REFLECT} varying vec4 vPaint; varying vec2 vLocal; uniform sampler2D uAtlas;`,
    // kinds: 0 solid bar with analytic edges, 1 atlas stencil, 2 rubber streak, 3 yellow hatching, 4 asphalt patch, 5 blister paving
    color: /* glsl */ `
float nF = texture2D(uNoise, wpos.xz * .41).b, nG = texture2D(uNoise, wpos.xz * .063).r, nH = texture2D(uNoise, wpos.xz * 1.7).b;
vec2 half_ = vPaint.yz, px = max(fwidth(vLocal), 1e-5);
float kind = floor(vPaint.x + .5), wear = vPaint.w, a_ = 1.;
if (kind != 1.) {
  vec2 e = clamp((half_ - abs(vLocal)) / px + .5, 0., 1.) * min(vec2(1.), 2. * half_ / px);
  a_ = e.x * e.y;
}
if (kind == 1.) a_ = texture2D(uAtlas, vLocal).r;
if (kind == 2.) { float u = abs(vLocal.y) / half_.y; a_ = smoothstep(1., .35, u) * smoothstep(half_.x, half_.x * .3, abs(vLocal.x)) * (.35 + .65 * nG) * (.7 + .3 * nH); }
if (kind == 3.) { vec2 d = abs(fract(vec2(vLocal.x + vLocal.y, vLocal.x - vLocal.y) * .3 + .5) - .5) / .3; vec2 w = fwidth(vLocal) * 1.5 + 1e-4; vec2 l = clamp((.075 - d) / w + .5, 0., 1.); vec2 b = clamp((.075 - (half_ - abs(vLocal))) / w + .5, 0., 1.); a_ *= max(max(l.x, l.y), max(b.x, b.y)); }
if (kind == 4.) { vec2 b = half_ - abs(vLocal) + (nF - .5) * .06; float seam = 1. - smoothstep(.02, .075, min(b.x, b.y)); a_ *= .82; diffuseColor.rgb *= mix(.8 + .4 * nG, .35, seam); }
else if (kind == 5.) {
  vec2 tl = abs(fract(vLocal / .4 + .5) - .5) * .4, bl = fract(vLocal / .0667) - .5; float near_ = 1. - smoothstep(.15, .6, fwidth(vLocal.x) / .0667), r_ = length(bl);
  diffuseColor.rgb *= (.8 + .3 * nG) * mix(1., .55, smoothstep(.012, .004, min(tl.x, tl.y)) * near_) * mix(1., .78 + .4 * smoothstep(.36, .2, r_ + bl.y * .25) - .35 * smoothstep(.04, 0., abs(r_ - .36)), near_);
}
else if (kind != 2.) {
  // traffic scrubs paint off the high stones first
  float flake = smoothstep(wear, wear + .22, nF * .55 + nH * .25 + nG * .3);
  a_ *= mix(.1, .94, flake); diffuseColor.rgb *= .78 + .3 * nG;
}
diffuseColor.a *= a_;
if (diffuseColor.a < .004) discard;
`,
    surface: `roughnessFactor = kind == 4. || kind == 2. ? .92 : .62;\n${HARD_WET('.62', '0.')} diffuseColor.a *= 1. - .45 * pud;`,
    output: HARD_OUT,
  })
  paint.normalScale.setScalar(0.5)
  loadTextureSet('asphalt').then((s) => { if (s.normalMap) { paint.normalMap = s.normalMap; paint.normalScale.setScalar(0.55); paint.needsUpdate = true } mAsphalt.value = s.metres })

  const kerb = patch(new THREE.MeshStandardMaterial({ color: '#9a9894', roughness: 0.75 }), {
    key: 'kerb', vpars: 'attribute float aRun; varying float vRun;', vend: 'vRun = aRun;', pars: `${GLSL_WET}${GLSL_REFLECT} varying float vRun;`,
    color: /* glsl */ `
// one-metre granite stones, each its own shade, with mortar joints
float st = floor(vRun), jf = abs(fract(vRun) - .5), jw = fwidth(vRun);
float joint = smoothstep(.5 - .009 - jw, .5 - .004, jf) * clamp(.03 / max(jw, 1e-4), 0., 1.);
float gn = texture2D(uNoise, wpos.xz * .9 + wpos.y).b, gd = texture2D(uNoise, wpos.xz * .05).r;
diffuseColor.rgb *= (.86 + .26 * hash12(vec2(st, 3.))) * (.86 + .28 * gn) * (.85 + .25 * gd);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.09, .085, .08), joint * .8);
`,
    surface: `roughnessFactor = mix(roughnessFactor, .95, joint);\n${HARD_WET('.6', '-1.')}`, output: HARD_OUT,
  })

  const paving = (key: string, metres: THREE.IUniform<number>, extra: string) => patch(new THREE.MeshStandardMaterial({ color: '#8d8b86', roughness: 0.85 }), {
    key, uniforms: { uMetres: metres },
    vpars: 'attribute float aDist; varying float vDist; uniform float uMetres;', uv: xz('uMetres'), vend: 'vDist = aDist;',
    pars: `${GLSL_WET}${GLSL_REFLECT} varying float vDist; uniform float uMetres;`,
    color: /* glsl */ `
float n1 = texture2D(uNoise, wpos.xz * .009).r, n2 = texture2D(uNoise, wpos.xz * .052 + .3).g, n3 = texture2D(uNoise, wpos.xz * .31).b;
diffuseColor.rgb *= (.8 + .4 * n1) * (.88 + .22 * n2);
float spots = smoothstep(.76, .8, texture2D(uNoise, wpos.xz * .57).b) * .3; // trodden gum
diffuseColor.rgb *= 1. - spots;
${extra}`,
    surface: HARD_WET('.55', '-.03'), output: HARD_OUT,
  })
  const walk = paving('walk', mWalk, 'diffuseColor.rgb *= 1. - .22 * smoothstep(1.1, .35, vDist + n3 * .3);')
  useSet(walk, 'sidewalk', { metres: mWalk })
  const city = paving('city', mStone, '')
  useSet(city, 'sidewalk', { metres: mStone })

  const parkUniforms = { uMetres: mGrass, uGravelM: mGravel, uPark: park, uGravel: { value: null as THREE.Texture | null }, uGravelN: { value: null as THREE.Texture | null }, uHasGravel: { value: 0 } }
  const parkMat = patch(new THREE.MeshStandardMaterial({ color: '#5a6b38', roughness: 0.95 }), {
    key: 'park', uniforms: parkUniforms,
    vpars: 'attribute float aDist; varying float vDist; varying vec3 vNw; uniform float uMetres;', uv: xz('uMetres'), vend: 'vDist = aDist; vNw = normal;',
    pars: `${GLSL_WET} varying float vDist; varying vec3 vNw; uniform float uMetres, uGravelM, uHasGravel; uniform sampler2D uPark, uGravel, uGravelN;`,
    color: /* glsl */ `
vec4 pk = texture2D(uPark, wpos.xz / 1024. + .5);
bool inMap = max(abs(wpos.x), abs(wpos.z)) < 500.; if (!inMap) pk = vec4(0., .55, 0., 0.);
${GRASS_COLOUR}
float litter = smoothstep(.28, .75, pk.g + (g3 - .5) * .5 + (g2 - .5) * .3) * (1. - pk.b * .25);
vec3 soil = mix(vec3(.105, .075, .043), vec3(.17, .115, .058), g3);
diffuseColor.rgb = mix(diffuseColor.rgb, soil * (.75 + .5 * g2), litter * .72);
float shoreH = wpos.y + .55 + (g2 - .5) * .3; bool lake = wpos.z < -100. && abs(wpos.x - 40.) < 125. && abs(wpos.z + 185.) < 66.;
float shore = lake ? smoothstep(.55, .12, shoreH) : 0.;
// ground under the canopy stays dim
diffuseColor.rgb *= 1. - .35 * smoothstep(.45, 1., pk.g);
float stony = max(max(smoothstep(.38, .6, pk.r + (g3 - .5) * .5), shore), inMap ? smoothstep(2.1, 1.1, vDist + (g3 - .5) * 1.6 + (g2 - .5) * .8) : 0.);
vec3 gr = mix(vec3(.27, .235, .18), vec3(.36, .32, .26), g3);
if (uHasGravel > .5) gr = texture2D(uGravel, wpos.xz / uGravelM).rgb * vec3(1.05, .98, .86);
gr *= .8 + .4 * g2; gr = mix(gr, gr * vec3(.5, .52, .5), lake ? smoothstep(.1, -.25, shoreH) : 0.);
diffuseColor.rgb = mix(diffuseColor.rgb, gr, stony);
float rock_ = 0.;
// beyond the map the ground is seen from afar: canopy tones on the hills, bare rock on steep faces, thin snow on the tops
if (!inMap) {
  float f1 = texture2D(uNoise, wpos.xz * .0021).g, f2 = texture2D(uNoise, wpos.xz * .0087 + .3).b, st = texture2D(uNoise, vec2(wpos.x + wpos.z, wpos.y * 5.) * .0019).g;
  float rock = smoothstep(.9, .72, vNw.y + (f2 - .5) * .3 - smoothstep(120., 260., wpos.y) * .12);
  vec3 woods = mix(vec3(.03, .05, .024), vec3(.095, .12, .05), smoothstep(.35, .7, f1 * .6 + f2 * .4)) * (.65 + .7 * f2);
  diffuseColor.rgb = mix(woods, mix(vec3(.105, .1, .098), vec3(.24, .225, .205), st * .7 + f2 * .4), rock);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .66, .72), smoothstep(205., 265., wpos.y + (f1 - .5) * 90. + (f2 - .5) * 50.) * smoothstep(.55, .75, vNw.y));
  rock_ = rock;
}
`,
    surface: /* glsl */ `
if (!inMap) { // crags and tree tops too small for the distant mesh
  vec2 b1 = texture2D(uNoise, wpos.xz * .0071).rg - .5, b2 = texture2D(uNoise, wpos.xz * .023 + wpos.y * .004).gb - .5;
  normal = worldToView(vNw + vec3(b1.x * 1.3 + b2.x * .9, 0., b1.y * 1.3 + b2.y * .9) * (.35 + .65 * rock_)); roughnessFactor = .95; kSpec = .3;
}
#ifdef USE_NORMALMAP
if (uHasGravel > .5 && stony > .01) { vec3 gn = texture2D(uGravelN, wpos.xz / uGravelM).xyz * 2. - 1.; vec3 gw = normalize(vNw + vec3(gn.x, 0., -gn.y)); normal = normalize(mix(normal, worldToView(gw), stony)); }
#endif
{ float damp = uWetness; diffuseColor.rgb *= mix(1., .62, damp); roughnessFactor = mix(max(roughnessFactor, .82), .5, damp * .8); kAO = mix(kAO, 1., .3); }
`,
  })
  useSet(parkMat, 'grass', { metres: mGrass })
  loadTextureSet('gravel', '2k').then((s) => { if (s.map) { const u = parkUniforms; u.uGravel.value = s.map; u.uGravelN.value = s.normalMap; u.uGravelM.value = s.metres; u.uHasGravel.value = 1 } })

  const lawn = patch(new THREE.MeshStandardMaterial({ color: '#5a6b38', roughness: 0.95 }), {
    key: 'lawn', uniforms: { uMetres: mGrass }, vpars: 'uniform float uMetres;', uv: xz('uMetres'), pars: 'uniform float uMetres;', color: GRASS_COLOUR,
    surface: 'diffuseColor.rgb *= mix(1., .65, uWetness); roughnessFactor = mix(max(roughnessFactor, .82), .55, uWetness);',
  })
  useSet(lawn, 'grass', { metres: mGrass })
  const rumble = patch(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 }), {
    key: 'rumble', vpars: 'attribute float aRun; varying float vRun;', vend: 'vRun = aRun;', pars: `${GLSL_WET}${GLSL_REFLECT} varying float vRun;`,
    color: /* glsl */ `
float k_ = vRun / 1.2, w_k = fwidth(k_), tr = abs(fract(k_ * .5) - .5) * 2., red = clamp((tr - .5) / max(w_k, 1e-4) + .5, 0., 1.);
float nn = texture2D(uNoise, wpos.xz * .5).b, nm = texture2D(uNoise, wpos.xz * .06).r;
diffuseColor.rgb = mix(vec3(.62, .61, .58), vec3(.46, .022, .02), red) * (.72 + .4 * nm);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.05), smoothstep(.52, .8, nn * .6 + nm * .5) * .7);
`,
    surface: `normal = normalize(normal + worldToView(vec3(0., 1., 0.)) * 0. + vec3(dFdx(red), dFdy(red), 0.) * 0.);
${HARD_WET('.6', '-1.')}`, output: HARD_OUT,
  })
  return { road, paint, kerb, walk, city, park: parkMat, lawn, rumble, dispose() { for (const m of [road, paint, kerb, walk, city, parkMat, lawn, rumble]) m.dispose(); macro.value.dispose(); park.value.dispose() } }
}
