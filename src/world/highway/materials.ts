/**
 * Surfaces of the highway. They respond to rain like the city's, but know where on the road they are: `aRoad` holds metres along
 * the piece, metres beside the road, the running lamp number and the share of open sky (see ./strips.ts). Paint, wheel tracks,
 * repairs and the pools of lamp light are all worked out from that, so they are sharp up close and need no texture.
 */
import * as THREE from 'three'
import { loadTextureSet } from '@/core/assets'
import { GRASS_COLOUR, HARD_WET, hardOut } from '../ground/materials'
import { useSet } from '../kit/sets'
import { GLSL_REFLECT, GLSL_WET, patch, reflectionUniforms } from '../kit/shader'
import { sharedUniforms } from '@/core/shared'
import { mirrorPlane } from '../reflection'
import { EDGE_IN, EDGE_OUT, LANES, PAVED, RAIL } from './layout'
import { WAY_POOL, wayLamp } from './light'
import { CHUNK_L, DASH, DASH_ON, FIELD, LINES, POST_STEP } from './plan'
import { SIDE_LAT } from './strips'

const f = (v: number) => v.toFixed(4)
/** Decay that marks the pooled lamps on the highway, see Lamps in src/sky/lighting.ts. */
const MARK = 1.999
/**
 * Near the camera real point lights stand in for the lamps. Cars take all their light from those; a surface that works out its own
 * pools takes only a share, as the city does with its baked light field.
 */
function pooled<M extends THREE.MeshStandardMaterial>(m: M): M {
  const install = m.onBeforeCompile
  m.onBeforeCompile = (s, gl) => {
    install.call(m, s, gl)
    const chunk = THREE.ShaderChunk.lights_fragment_begin.replace('decay < 1.995', `decay < ${MARK}`)
    s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_begin>', () => chunk)
  }
  return m
}
const ROAD_VERT = 'attribute vec4 aRoad; varying vec4 vRoad;', ROAD_VEND = 'vRoad = aRoad;', ROAD_FRAG = `varying vec4 vRoad;\n${WAY_POOL}`
/** Less sky below a deck, and the pools of the lamps. `gain` is how much of the light comes back from this kind of surface. */
const LIT = (gain = '1.') => /* glsl */ `
kAO *= vRoad.w;
if (uWayLamp.r > 0. && abs(vRoad.y) < 60.) {
  float up_l = max((vec4(normal, 0.) * viewMatrix).y, 0.);
  totalEmissiveRadiance += diffuseColor.rgb * uWayLamp.rgb * (RECIPROCAL_PI * ${gain} * (.45 + .55 * up_l) * wayPool(vRoad.z, vRoad.y));
}
`
/** Exact averages over a pixel, so thin paint fades with distance instead of shimmering. w = size of the pixel in the same units. */
const COVER = /* glsl */ `
float cover(float d, float hw, float w) { return clamp((min(d + .5 * w, hw) - max(d - .5 * w, -hw)) / w, 0., 1.); }
// on for the first part \`on\` of every unit of x
float pulses(float x, float on, float w) { vec2 e = vec2(x - .5 * w, x + .5 * w), i = floor(e) * on + min(fract(e), vec2(on)); return clamp((i.y - i.x) / w, 0., 1.); }
`
/** Stretch laid in one go, and the grooves of the rumble strip, both a whole number to the piece. */
const LAID = CHUNK_L / 1.5, GROOVE = DASH / 59, PATCH = CHUNK_L / 9

function roadMaterial() {
  const metres = { value: 4 }
  const m = patch(new THREE.MeshStandardMaterial({ color: '#4a4b4e', roughness: 0.9 }), {
    key: 'way-road', uniforms: { uMetres: metres, uWayLamp: wayLamp, uMirrorPlane: mirrorPlane },
    vpars: `${ROAD_VERT} attribute float aCell; varying float vCell; uniform float uMetres;`, uv: 'SET_UV(position.xz / uMetres)', vend: `${ROAD_VEND} vCell = aCell;`,
    pars: `${GLSL_WET}${GLSL_REFLECT}${ROAD_FRAG}${COVER} varying float vCell; uniform float uMetres; uniform vec4 uMirrorPlane;
float onWay(vec3 p) { return smoothstep(.7, .2, abs(dot(uMirrorPlane.xyz, p) - uMirrorPlane.w)); }`,
    color: /* glsl */ `
float n1 = texture2D(uNoise, wpos.xz * .0071).r, n2 = texture2D(uNoise, wpos.xz * .043 + .3).g, n3 = texture2D(uNoise, wpos.xz * .23).b, n4 = texture2D(uNoise, wpos.xz * 1.7).b;
float sm = vRoad.x, lat = vRoad.y;
float ws = max(length(vec2(dFdx(sm), dFdy(sm))), 1e-4), wl = max(length(vec2(dFdx(lat), dFdy(lat))), 1e-4);
bool aside = lat > 50.; if (aside) lat -= ${f(SIDE_LAT)};
float al = abs(lat), way_ = lat < 0. ? 31. : 0.;
#ifdef USE_MAP
{ // the same aggregate at another scale and angle, swapped in by noise, hides the tile
  vec2 q = mat2(.8, .6, -.6, .8) * wpos.xz / (uMetres * 1.37) + .31;
  diffuseColor.rgb = diffuse * mix(texture2D(map, vMapUv).rgb, texture2D(map, q).rgb, smoothstep(.35, .65, n2));
}
#endif
// laid in stretches of different age, with a sealed joint between them
float lay = vCell * 1.5 + way_ * .37, le = fract(lay), age = hash12(vec2(floor(lay), way_ + 3.));
diffuseColor.rgb *= mix(vec3(.84, .83, .82), vec3(.6, .61, .64), smoothstep(.3, .8, age)) * (.86 + .3 * n1) * (.93 + .14 * n2);
float seam = cover(min(le, 1. - le) * ${f(LAID)}, .03, ws);
// lanes: 0 fast, 1 middle, 2 slow, 3 hard shoulder
float lane = al < ${f(LINES[0])} ? 0. : al < ${f(LINES[1])} ? 1. : al < ${f(EDGE_OUT + 0.3)} ? 2. : 3.;
float lc = al - (lane == 0. ? ${f(LANES[0])} : lane == 1. ? ${f(LANES[1])} : ${f(LANES[2])}), busy = aside || lane == 3. ? 0. : lane == 2. ? 1. : lane == 1. ? .8 : .5;
float t_ = (abs(lc) - .8) / .33, track = exp(-t_ * t_) * busy, oil = exp(-lc * lc / .16) * busy;
diffuseColor.rgb *= (1. - track * .16 * (.7 + .6 * n2)) * (1. - oil * .13 * (.5 + n3));
if (lane == 3. && !aside) diffuseColor.rgb = mix(diffuseColor.rgb * 1.14, vec3(.2, .185, .16), .12 + .16 * n2);
seam = max(seam, aside ? 0. : .6 * cover(al - ${f(EDGE_OUT + 0.3)}, .012, wl));
// cracks sealed with bitumen, only where the road is old
float cn = texture2D(uNoise, vec2(wpos.x + wpos.z * .3, wpos.z) * .0173 + .7).r, cw = max(fwidth(cn), 1e-5);
seam = max(seam, (1. - smoothstep(.004, .004 + cw, abs(cn - .5))) * min(1., .008 / cw) * step(.76, hash12(vec2(floor(vCell * 5.), lane + way_))) * .85);
{ // a patch here and there, cut out square and filled
  float pc = vCell * 9., h = hash12(vec2(floor(pc), lane + way_ + 11.));
  if (h < .075 && lane < 3. && !aside) {
    vec2 b = vec2(2.2 + 110. * h, 1.35) - abs(vec2((fract(pc) - .5) * ${f(PATCH)}, lc));
    diffuseColor.rgb *= mix(1., mix(.7, .42, 1. - smoothstep(.02, .02 + max(.05, wl), min(b.x, b.y))), clamp(b.x / ws + .5, 0., 1.) * clamp(b.y / wl + .5, 0., 1.));
  }
}
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.028, .028, .03), seam * .8);
// silt collects along the median and at the edge
float gut = aside ? 0. : max(smoothstep(1.3, .3, al + (n3 - .5) * .4), smoothstep(${f(PAVED - 1)}, ${f(PAVED)}, al + (n3 - .5) * .5));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.125, .11, .088) * (.7 + .6 * n2), gut * .6);
float rib = aside ? 0. : cover(al - ${f(EDGE_OUT + 0.44)}, .16, wl) * pulses(sm / ${f(GROOVE)}, .5, ws / ${f(GROOVE)});
diffuseColor.rgb *= 1. - .42 * rib;
float paint = aside
  ? max(cover(al - 4.15, .06, wl), cover(lat, .06, wl) * pulses(sm / 9., .3333, ws / 9.))
  : max(max(cover(al - ${f(EDGE_IN)}, .09, wl), cover(al - ${f(EDGE_OUT)}, .1, wl)), (cover(al - ${f(LINES[0])}, .075, wl) + cover(al - ${f(LINES[1])}, .075, wl)) * pulses(sm / ${f(DASH)}, ${f(DASH_ON / DASH)}, ws / ${f(DASH)}));
// traffic scrubs paint off the high stones first
paint *= mix(.18, .95, smoothstep(.17, .4, n3 * .55 + n4 * .25 + n1 * .3));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.72, .715, .69) * (.82 + .25 * n1), paint);
`,
    surface: /* glsl */ `
roughnessFactor = clamp(roughnessFactor - track * .12 - oil * .06, .3, 1.); roughnessFactor = mix(mix(roughnessFactor, .55, paint), .42, seam * .7);
normal = normalize(mix(normal, normalize(vNormal), paint * .5));
${HARD_WET('mix(.42, .7, paint)', '(gut * .08 + track * .03)')}${LIT()}`,
    output: hardOut('onWay(wpos)'),
  })
  useSet(m, 'asphalt', { metres, normal: 1 })
  return pooled(m)
}

function countryMaterial() {
  const metres = { value: 4 }, gravel = { uGravel: { value: null as THREE.Texture | null }, uGravelM: { value: 3 }, uHasGravel: { value: 0 } }
  const m = patch(new THREE.MeshStandardMaterial({ color: '#5a6b38', roughness: 0.95 }), {
    key: 'way-country', uniforms: { uMetres: metres, uWayLamp: wayLamp, ...gravel },
    vpars: `${ROAD_VERT} attribute float aWood; varying float vWood; varying vec3 vNw; uniform float uMetres;`, uv: 'SET_UV(position.xz / uMetres)', vend: `${ROAD_VEND} vWood = aWood; vNw = normal;`,
    pars: `${GLSL_WET}${ROAD_FRAG}${COVER} varying float vWood; varying vec3 vNw; uniform float uMetres, uGravelM, uHasGravel; uniform sampler2D uGravel;`,
    color: /* glsl */ `
${GRASS_COLOUR}
float lat = abs(vRoad.y), eye_ = length(vViewPosition), mid_ = length(wpos.xz), g4 = texture2D(uNoise, wpos.xz * .0019).g;
float lum = dot(diffuseColor.rgb, vec3(.35, .5, .15)) / .12;
float forest = smoothstep(.3, .7, vWood + (g2 - .5) * .5), peaks = smoothstep(2050., 2700., mid_);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.5, 1.18, .72), smoothstep(.5, .78, g4) * .6);
{ // fields, bricks on a turned grid as in plan.ts, each with its own crop
  vec2 q = vec2(${f(FIELD.c)} * wpos.x - ${f(FIELD.n)} * wpos.z, ${f(FIELD.n)} * wpos.x + ${f(FIELD.c)} * wpos.z);
  float w = fwidth(q.x), col = floor(q.x / ${f(FIELD.w)}); q.y += ${f(FIELD.shift)} * mod(col, 2.);
  float row = floor(q.y / ${f(FIELD.d)}), h = hash12(vec2(col, row) + 17.3); vec2 p = vec2(q.x / ${f(FIELD.w)} - col, q.y / ${f(FIELD.d)} - row);
  float edge = min(min(p.x, 1. - p.x) * ${f(FIELD.w)}, min(p.y, 1. - p.y) * ${f(FIELD.d)});
  vec3 crop = h < .3 ? vec3(.095, .14, .036) : h < .48 ? vec3(.29, .225, .1) : h < .62 ? vec3(.13, .088, .055) : h < .84 ? vec3(.07, .125, .028) : vec3(.2, .185, .06);
  // drill rows up close, wheelings of the sprayer from further off
  crop *= 1. - (.12 + .1 * sin(q.x * 8.4)) * (1. - smoothstep(.12, .4, w)) - .3 * pulses(q.x / 15., .05, w / 15.);
  float in_ = smoothstep(33., 42., lat + (g2 - .5) * 12.) * smoothstep(1.2, 3.2, edge) * (1. - forest) * (1. - smoothstep(1950., 2300., mid_)) * smoothstep(.86, .94, vNw.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, crop * (.55 + .45 * lum) * (.78 + .44 * g1), in_ * (h < .3 ? .55 : .92));
}
// forest floor nearby, one closed canopy from afar
vec3 litter = mix(vec3(.1, .072, .042), vec3(.066, .08, .03), g3) * (.7 + .6 * g2), canopy = mix(vec3(.028, .046, .02), vec3(.082, .11, .044), g2 * .6 + g3 * .4) * (.65 + .7 * g3);
diffuseColor.rgb = mix(diffuseColor.rgb, mix(litter, canopy, smoothstep(90., 420., eye_)), forest);
float rock = 0.;
if (peaks > 0.) { // wooded slopes, bare rock on steep faces, thin snow on the tops
  float f1 = texture2D(uNoise, wpos.xz * .0021).g, f2 = texture2D(uNoise, wpos.xz * .0087 + .3).b, st = texture2D(uNoise, vec2(wpos.x + wpos.z, wpos.y * 5.) * .0019).g;
  rock = smoothstep(.9, .72, vNw.y + (f2 - .5) * .3 - smoothstep(150., 300., wpos.y) * .12);
  vec3 hills = mix(vec3(.03, .05, .024), vec3(.095, .12, .05), smoothstep(.35, .7, f1 * .6 + f2 * .4)) * (.65 + .7 * f2);
  hills = mix(hills, mix(vec3(.105, .1, .098), vec3(.24, .225, .205), st * .7 + f2 * .4), rock);
  hills = mix(hills, vec3(.62, .66, .72), smoothstep(255., 330., wpos.y + (f1 - .5) * 90. + (f2 - .5) * 50.) * smoothstep(.55, .75, vNw.y));
  diffuseColor.rgb = mix(diffuseColor.rgb, hills, peaks);
}
// beside the road: gravel, a mown strip, and rank growth in the ditch
float ditch = smoothstep(19.4, 21.2, lat) * smoothstep(25.5, 23., lat), stony = smoothstep(17.35, 16.2, lat + (g3 - .5) * 1.5 + (g2 - .5) * .7);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.1, 1.07, .9), smoothstep(19.6, 17.4, lat));
diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(.075, .095, .03), .45) * .72, ditch);
vec3 gr = mix(vec3(.27, .235, .18), vec3(.36, .32, .26), g3);
if (uHasGravel > .5) gr = texture2D(uGravel, wpos.xz / uGravelM).rgb * vec3(1.05, .98, .86);
diffuseColor.rgb = mix(diffuseColor.rgb, gr * (.78 + .4 * g2), stony);
diffuseColor.rgb *= 1. - .35 * smoothstep(.36, .04, abs(lat - ${f(RAIL + 0.05)}));
`,
    surface: /* glsl */ `
float rough_ = max(peaks, forest * smoothstep(90., 420., eye_));
if (rough_ > 0.) { // crags and tree tops too small for the mesh
  vec2 b1 = texture2D(uNoise, wpos.xz * .0071).rg - .5, b2 = texture2D(uNoise, wpos.xz * .023 + wpos.y * .004).gb - .5;
  normal = normalize(mix(normal, worldToView(vNw + vec3(b1.x * 1.3 + b2.x * .9, 0., b1.y * 1.3 + b2.y * .9) * (.35 + .65 * rock)), rough_)); kSpec = mix(1., .3, rough_);
}
diffuseColor.rgb *= mix(1., .62, uWetness); roughnessFactor = mix(max(roughnessFactor, .82), .5, uWetness * .8 * (1. - rough_)); kAO = mix(kAO, 1., .3);
${LIT()}`,
  })
  useSet(m, 'grass', { metres })
  void loadTextureSet('gravel', '2k').then((s) => { if (s.map) { gravel.uGravel.value = s.map; gravel.uGravelM.value = s.metres; gravel.uHasGravel.value = 1 } })
  return pooled(m)
}

/** Cast concrete between the carriageways. `run` is the way round its profile, from foot to foot. */
function medianMaterial(run: number) {
  const metres = { value: 4 }
  const m = patch(new THREE.MeshStandardMaterial({ color: '#a7a39c', roughness: 0.85 }), {
    key: 'way-median', uniforms: { uMetres: metres, uWayLamp: wayLamp },
    vpars: `${ROAD_VERT} varying vec2 vRun; uniform float uMetres;`, uv: 'SET_UV(uv / uMetres)', vend: `${ROAD_VEND} vRun = uv;`,
    pars: `varying vec2 vRun; ${ROAD_FRAG}${COVER}`,
    color: /* glsl */ `
float up_ = min(vRun.y, ${f(run)} - vRun.y), wx = max(fwidth(vRun.x), 1e-4), wy = fwidth(vRun.y);
float c1 = texture2D(uNoise, vec2(vRun.x * .31, up_ * .08)).g, c2 = texture2D(uNoise, vRun * .051).r, c3 = texture2D(uNoise, vRun * vec2(.43, .7)).b;
float piece = floor(vRun.x / 6.), j_ = (.5 - abs(fract(vRun.x / 6.) - .5)) * 6., joint = cover(j_, .018, wx);
diffuseColor.rgb *= (.9 + .16 * hash12(vec2(piece, 5.))) * (.74 + .42 * c1) * (.84 + .3 * c2);
// rubber where somebody leaned on it, road film along the foot
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.035), smoothstep(.6, .8, texture2D(uNoise, vec2(vRun.x * .017, up_ * .5 + .3)).b) * smoothstep(.8, .45, up_) * smoothstep(.05, .2, up_) * .55);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.105, .095, .08), smoothstep(.42, .02, up_ + (c3 - .5) * .25) * .7);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03), joint * .85);
`,
    surface: /* glsl */ `
{ float d_ = uWetness * mix(.55, 1., saturate((vec4(normal, 0.) * viewMatrix).y)); diffuseColor.rgb *= mix(1., .58, d_); roughnessFactor = mix(roughnessFactor, .34, d_ * .75); }
kAO *= .6 + .4 * smoothstep(0., .3, up_);
${LIT('.9')}`,
  })
  useSet(m, 'concrete', { metres, normal: 0.8, flat: '#a7a39c' })
  return pooled(m)
}

/** Galvanised beam, lapped at every other post. */
function railMaterial() {
  return pooled(patch(new THREE.MeshStandardMaterial({ color: '#b9bcbd', metalness: 1, roughness: 0.46, side: THREE.DoubleSide }), {
    key: 'way-rail', uniforms: { uWayLamp: wayLamp },
    vpars: `${ROAD_VERT} varying vec2 vRun;`, vend: `${ROAD_VEND} vRun = uv;`, pars: `varying vec2 vRun; ${ROAD_FRAG}${COVER}`,
    color: /* glsl */ `
float lap = vRun.x / ${f(POST_STEP * 2)}, r1 = texture2D(uNoise, vRun * vec2(.09, .8)).r, r2 = texture2D(uNoise, vRun * vec2(1.3, 2.6)).b, tone = hash12(vec2(floor(lap), step(0., vRoad.y)));
diffuseColor.rgb *= (.62 + .16 * tone) * (.84 + .3 * r1) * (.94 + .12 * r2);
float rust = smoothstep(.74, .9, r1 * .7 + r2 * .3 + .12 * tone);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.19, .085, .036), rust * .7);
diffuseColor.rgb *= 1. - .6 * cover((.5 - abs(fract(lap) - .5)) * ${f(POST_STEP * 2)}, .012, max(fwidth(vRun.x), 1e-4));
`,
    surface: /* glsl */ `
metalnessFactor *= 1. - rust * .8; roughnessFactor = clamp(roughnessFactor + (r1 - .5) * .25 + rust * .3, .25, .95);
{ float d_ = uWetness * .7; diffuseColor.rgb *= mix(1., .82, d_); roughnessFactor = mix(roughnessFactor, .24, d_ * .7); }
${LIT('.4')}`,
  }))
}

/** Printed plates. Their film throws headlamp light straight back, so at night they brighten as one drives up to them. */
function signMaterial(atlas: THREE.Texture) {
  return patch(new THREE.MeshStandardMaterial({ map: atlas, alphaTest: 0.5, roughness: 0.42 }), {
    key: 'way-sign', color: 'diffuseColor.rgb *= .84 + .2 * texture2D(uNoise, vec2(wpos.x + wpos.z, wpos.y) * .19).g;',
    surface: /* glsl */ `
{ float near_ = smoothstep(280., 25., length(vViewPosition)) * saturate(dot(normal, normalize(vViewPosition)));
  totalEmissiveRadiance = diffuseColor.rgb * smoothstep(.2, .55, uNight) * (.1 + .7 * near_ * near_); }
roughnessFactor = mix(roughnessFactor, .18, uWetness * .7);`,
  })
}

/** Rotors of the wind turbines, turned in the vertex shader. Local +Z is the axis. */
function bladeMaterial() {
  return patch(new THREE.MeshStandardMaterial({ color: '#d9dcde', roughness: 0.4 }), {
    key: 'way-blades',
    vnormal: 'float turn_ = uTime * 1.15 + instanceMatrix[3].x * .13, ct_ = cos(turn_), st_ = sin(turn_); objectNormal.xy = mat2(ct_, st_, -st_, ct_) * objectNormal.xy;',
    begin: 'transformed.xy = mat2(ct_, st_, -st_, ct_) * transformed.xy;',
  })
}

/** Lamps too far away for their heads to cover a pixel, and warning lights on the turbines. aGlint: colour, 0 lamp or 1 beacon. */
function glintMaterial(haze: THREE.IUniform<number>) {
  return new THREE.ShaderMaterial({
    name: 'way-glints', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uNight: sharedUniforms.uNight, uTime: sharedUniforms.uTime, uViewport: reflectionUniforms.uViewport, uHaze: haze },
    vertexShader: /* glsl */ `
attribute vec4 aGlint; uniform float uNight, uTime, uHaze; uniform vec2 uViewport; varying vec3 vGlint;
void main() {
  vec4 mv = viewMatrix * vec4(position, 1.); float d = length(mv.xyz), beacon = step(.5, aGlint.w);
  float blink = mix(1., smoothstep(.16, .06, abs(fract(uTime * .5) - .5)), beacon);
  float px = mix(.6, 1.3, beacon) * projectionMatrix[1][1] * uViewport.y * .5 / d;
  gl_PointSize = clamp(px * 2., 2., 8.);
  // smaller than a pixel: keep the point, lose the light
  float share = clamp(px * px, .12, 1.);
  vGlint = aGlint.rgb * (blink * share * exp(-d * uHaze) * smoothstep(.25, .55, uNight) * mix(smoothstep(110., 330., d), smoothstep(60., 160., d), beacon));
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: 'varying vec3 vGlint; void main() { float r = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(vGlint * smoothstep(1., .1, r), 1.); }',
  })
}

export function highwayMaterials(o: { atlas: THREE.Texture; medianRun: number; haze: THREE.IUniform<number> }) {
  const all = { road: roadMaterial(), country: countryMaterial(), median: medianMaterial(o.medianRun), rail: railMaterial(), sign: signMaterial(o.atlas), blades: bladeMaterial(), glint: glintMaterial(o.haze) }
  return { ...all, dispose() { for (const m of Object.values(all)) m.dispose() } }
}
export type HighwayMaterials = ReturnType<typeof highwayMaterials>
