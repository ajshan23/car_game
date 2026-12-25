import * as THREE from 'three'
import { LAKE } from '../layout'
import { GLSL_REFLECT, GLSL_WET, patch } from '../kit/shader'

/** Shared depth of both water bodies along a shore, for tint, transparency and foam. */
const DEPTH = {
  sea: `float dep = 6.; float shore_ = wpos.z - 445.7;`,
  // same basin as terrainHeight(): an ellipse whose bed rises from -3.2 to the surrounding meadow
  lake: `vec2 le = (wpos.xz - vec2(${LAKE.x.toFixed(1)}, ${LAKE.z.toFixed(1)})) / vec2(${LAKE.rx.toFixed(1)}, ${LAKE.rz.toFixed(1)}); float e_ = length(le); float t_ = clamp((e_ - .72) / .53, 0., 1.); t_ = t_ * t_ * (3. - 2. * t_); float dep = max(0., ${LAKE.level.toFixed(2)} - mix(-3.2, .7, t_)); float shore_ = dep * 5.;`,
  pool: 'float dep = .35; float shore_ = 9.;',
}
const WAVES = /* glsl */ `
// Gerstner sum; returns displacement, accumulates the surface slope
vec3 swell(vec2 p, float amp, inout vec2 slope){
  vec3 o = vec3(0.); vec2 w = length(uWind) > .1 ? normalize(uWind) : vec2(.8, .6);
  for (int i = 0; i < 5; i++) {
    float fi = float(i), a = (fi - 2.) * .55 + sin(fi * 2.4) * .3; vec2 d = vec2(w.x * cos(a) - w.y * sin(a), w.x * sin(a) + w.y * cos(a));
    float L = 34. / pow(1.72, fi), k = 6.28318 / L, c = sqrt(9.81 / k), A = amp * L * .0042, f = k * (dot(d, p) - c * uTime);
    o += vec3(d.x * A * cos(f), A * sin(f), d.y * A * cos(f)); slope += d * k * A * cos(f);
  }
  return o;
}`
export function waterMaterial(o: { kind: 'sea' | 'lake' | 'pool' }): THREE.MeshStandardMaterial {
  const { kind } = o, amp = { sea: '(.45 + .16 * min(length(uWind), 14.))', lake: '(.05 + .035 * min(length(uWind), 14.))', pool: '0.' }[kind]
  return patch(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.06, transparent: kind !== 'sea', depthWrite: kind === 'sea' }), {
    key: `water-${kind}`,
    vpars: `varying vec2 vSlope; varying float vCrest; ${WAVES}`,
    begin: /* glsl */ `
vec2 wp0 = (modelMatrix * vec4(position, 1.)).xz, sl0 = vec2(0.); float camD = distance(wp0, cameraPosition.xz), calm = ${kind === 'sea' ? 'smoothstep(445., 458., wp0.y) * .85 + .15' : '1.'};
vec3 sw = swell(wp0, ${amp} * calm, sl0) * smoothstep(900., 250., camD); transformed += sw; vSlope = sl0 * smoothstep(900., 250., camD); vCrest = sw.y;`,
    pars: `${GLSL_WET}${GLSL_REFLECT} varying vec2 vSlope; varying float vCrest;`,
    surface: /* glsl */ `
${DEPTH[kind]}
float dist_ = length(vViewPosition), wind_ = min(length(uWind), 14.);
// three layers of drifting chop, fading with distance before they alias
vec2 q_ = wpos.xz, dir_ = wind_ > .1 ? uWind / wind_ : vec2(.8, .6); float tt = uTime;
#define CHOP(s, v, k) ((texture2D(uNoise, q_ * s + (v)).rg + texture2D(uNoise, q_ * s * 1.7 - (v).yx * .8 + .37).gr - 1.) * k)
vec2 n_ = CHOP(.021, dir_ * tt * .012, .32) + CHOP(.083, dir_ * tt * .021, .8) * smoothstep(700., 120., dist_) + CHOP(.27, dir_ * tt * .05, .75) * smoothstep(160., 20., dist_);
float rough_ = ${kind === 'sea' ? '.075 + .016 * wind_' : kind === 'lake' ? '.022 + .008 * wind_' : '.10'};
vec2 slope = vSlope + n_ * rough_;
if (uRain > .01 && dist_ < 60.) slope += rainRipples(wpos.xz * .8) * .16 * smoothstep(60., 15., dist_);
vec3 nW = normalize(vec3(-slope.x, 1., -slope.y));
normal = worldToView(nW); vec3 V_ = normalize(cameraPosition - wpos);
float ndv_ = max(dot(nW, V_), .02), fres = .02 + .98 * pow(1. - ndv_, 5.);
// absorption: red goes first
vec3 deepC = ${kind === 'sea' ? 'vec3(.004, .03, .05)' : kind === 'lake' ? 'vec3(.008, .03, .024)' : 'vec3(.02, .09, .1)'}, bed = ${kind === 'lake' ? 'vec3(.13, .12, .07)' : 'vec3(.12, .2, .2)'};
float path_ = dep / max(ndv_, .3); vec3 body = mix(deepC, bed * exp(-path_ * vec3(1.6, .55, .7)), exp(-path_ * .9));
// light through the backs of waves
body += ${kind === 'sea' ? 'vec3(.0, .055, .05) * smoothstep(.1, .8, vCrest) * (1. - uNight)' : 'vec3(0.)'};
float fo = 0.;
${kind === 'pool' ? 'fo = smoothstep(.62, .8, texture2D(uNoise, wpos.xz * .9 + uTime * .11).b) * .35;' : /* glsl */ `
{ // foam: breaking lines that wash in and out along the shore, streaks on steep crests
  float f1 = texture2D(uNoise, q_ * .13 + dir_ * tt * .02).b, f2 = texture2D(uNoise, q_ * .39 - dir_ * tt * .035).b, lace = smoothstep(.42, .78, f1 * .55 + f2 * .6);
  float wash = sin(tt * .7 + texture2D(uNoise, q_ * .02).r * 9.) * .5 + .5, band = smoothstep(${kind === 'sea' ? '3.6' : '1.7'} * (.45 + .55 * wash), .1, shore_);
  fo = band * lace * ${kind === 'sea' ? '1.' : '.55'} + smoothstep(.74, .92, f1 * .6 + f2 * .5) * smoothstep(7., 13., wind_) * smoothstep(300., 40., dist_) * ${kind === 'sea' ? '.45' : '.2'};
  ${kind === 'sea' ? 'fo += smoothstep(.35, 1.1, vCrest) * smoothstep(.5, .85, f1 * .5 + f2 * .6) * smoothstep(4., 11., wind_) * .75;' : ''}
}`}
fo = clamp(fo, 0., 1.) * smoothstep(320., 70., dist_);
diffuseColor.rgb = mix(body, vec3(.93, .95, .97), fo);
roughnessFactor = mix(mix(.05, .3, smoothstep(60., 700., dist_)), .8, fo); metalnessFactor = 0.;
diffuseColor.a = ${kind === 'lake' ? 'clamp(max(1. - exp(-path_ * 1.5), max(fres, fo)), 0., 1.) * smoothstep(0., .05, dep)' : kind === 'pool' ? 'clamp(.45 + fres + fo, 0., 1.)' : '1.'};
`,
    output: /* glsl */ `
if (uReflOn > 0.) { vec3 r_ = mirror(vec2(slope.x, slope.y) * 1.6, ${kind === 'sea' ? '.1' : '.02'}); float k_ = uReflOn * onPlane(wpos.y) * (1. - fo) * ${kind === 'sea' ? 'smoothstep(500., 120., dist_)' : '1.'}; outgoingLight += (r_ * fres - reflectedLight.indirectSpecular) * k_; }
`,
  })
}
