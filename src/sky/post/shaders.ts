/** Screen-space passes between the scene and the final grade. All work in linear HDR. */
import { IGN_GLSL } from '../fullscreen'

const HEAD = 'precision highp float; precision highp sampler2D;\nin vec2 vUv; out vec4 o;\n'
const LUMA = 'float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }'
export const MAX_BOXES = 8

/**
 * Screen motion of every pixel since the last frame. The static world follows from depth and the two camera poses;
 * pixels inside a vehicle's bounding box follow that vehicle, so a car the camera chases stays sharp and unghosted.
 */
export const VELOCITY_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uDepth; uniform mat4 uInvVP, uVP, uPrevVP; uniform vec3 uEye;
uniform int uBoxes; uniform mat4 uBoxInv[${MAX_BOXES}], uBoxPrev[${MAX_BOXES}]; uniform vec3 uBoxMin[${MAX_BOXES}], uBoxMax[${MAX_BOXES}];
void main() {
  float z = texture(uDepth, vUv).r;
  vec4 w = uInvVP * vec4(vec3(vUv, z) * 2.0 - 1.0, 1.0); vec3 p = w.xyz / w.w, was = p;
  if (z >= 1.0) was = p = uEye + (p - uEye) * 200.0;
  else for (int i = 0; i < uBoxes; i++) {
    vec3 l = (uBoxInv[i] * vec4(p, 1.0)).xyz;
    if (all(greaterThan(l, uBoxMin[i])) && all(lessThan(l, uBoxMax[i]))) { was = (uBoxPrev[i] * vec4(l, 1.0)).xyz; break; }
  }
  vec4 a = uVP * vec4(p, 1.0), b = uPrevVP * vec4(was, 1.0);
  o = vec4((a.xy / a.w - b.xy / b.w) * 0.5, 0.0, 1.0);
}`

/** Temporal resolve: variance-clipped, Catmull-Rom history, luminance-weighted so highlights do not flicker. */
export const TAA_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uColor, uHistory, uVelocity, uDepth; uniform vec2 uTexel, uJitter; uniform float uReset;
${LUMA}
vec3 enc(vec3 c) { c = c / (1.0 + luma(c)); return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 dec(vec3 y) { vec3 c = max(vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z), 0.0); return c / max(1.0 - luma(c), 1e-3); }
vec3 history(vec2 uv) {
  vec2 p = uv / uTexel, c = floor(p - 0.5) + 0.5, f = p - c, f2 = f * f, f3 = f2 * f;
  vec2 w0 = -0.5 * f3 + f2 - 0.5 * f, w1 = 1.5 * f3 - 2.5 * f2 + 1.0, w3 = 0.5 * f3 - 0.5 * f2, w2 = 1.0 - w0 - w1 - w3, w12 = w1 + w2;
  vec2 t0 = (c - 1.0) * uTexel, t3 = (c + 2.0) * uTexel, t12 = (c + w2 / w12) * uTexel;
  vec4 r = vec4(texture(uHistory, vec2(t12.x, t0.y)).rgb, 1.0) * (w12.x * w0.y) + vec4(texture(uHistory, vec2(t0.x, t12.y)).rgb, 1.0) * (w0.x * w12.y)
         + vec4(texture(uHistory, t12).rgb, 1.0) * (w12.x * w12.y) + vec4(texture(uHistory, vec2(t3.x, t12.y)).rgb, 1.0) * (w3.x * w12.y) + vec4(texture(uHistory, vec2(t12.x, t3.y)).rgb, 1.0) * (w12.x * w3.y);
  return max(r.rgb / r.a, 0.0);
}
void main() {
  vec3 m1 = vec3(0.0), m2 = vec3(0.0), sum = vec3(0.0); float wsum = 0.0, zMin = 2.0; vec2 at = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 k = vec2(x, y), uv = vUv + k * uTexel;
    vec3 c = enc(texture(uColor, uv).rgb); float z = texture(uDepth, uv).r;
    m1 += c; m2 += c * c;
    if (z < zMin) { zMin = z; at = k; }
    // rebuild the pixel centre from the jittered samples around it
    vec2 d = k - uJitter; float w = exp(-2.3 * dot(d, d)); sum += c * w; wsum += w;
  }
  vec3 cur = sum / wsum, mean = m1 / 9.0, dev = sqrt(max(m2 / 9.0 - mean * mean, 0.0));
  vec2 v = texture(uVelocity, vUv + at * uTexel).rg, was = vUv - v;
  if (uReset > 0.5 || any(lessThan(was, vec2(0.0))) || any(greaterThan(was, vec2(1.0)))) { o = vec4(dec(cur), 1.0); return; }
  vec3 h = enc(history(was));
  float px = length(v / uTexel);
  vec3 e = dev * mix(1.35, 0.9, clamp(px * 0.12, 0.0, 1.0)) + 1e-4, d = h - mean, k = abs(d / e);
  float over = max(k.x, max(k.y, k.z));
  h = over > 1.0 ? mean + d / over : h;
  float a = mix(0.055, 0.14, clamp(px * 0.05, 0.0, 1.0));
  a = mix(a, 0.22, clamp((over - 1.0) * 0.25, 0.0, 1.0));
  o = vec4(dec(mix(h, cur, a)), 1.0);
}`

/** Camera and object motion blur along the velocity, over half the frame's exposure. */
export const MOTION_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uColor, uVelocity, uDepth; uniform vec2 uTexel; uniform float uAmount, uFrame; uniform vec2 uNF;
${IGN_GLSL}
void main() {
  vec3 c = texture(uColor, vUv).rgb;
  vec2 v = texture(uVelocity, vUv).rg * uAmount; float len = length(v / uTexel);
  if (len < 0.6) { o = vec4(c, 1.0); return; }
  vec2 full = v / uTexel; float raw = len;
  v *= min(1.0, 46.0 / len);
  float z = uNF.x / (1.0 - texture(uDepth, vUv).r * uNF.y), j = ign(gl_FragCoord.xy, uFrame) - 0.5, w = 1.0;
  float n = clamp(ceil(len * 0.5), 5.0, 18.0);
  for (float i = 0.0; i < n; i += 1.0) {
    vec2 uv = vUv + v * ((i + 0.5 + j) / n - 0.5);
    float zs = uNF.x / (1.0 - texture(uDepth, uv).r * uNF.y), dv = length(texture(uVelocity, uv).rg * uAmount / uTexel - full) / raw;
    // something nearer that moves differently, the car in front, must not smear into the road beneath and behind it
    float k = zs < z * 1.08 ? smoothstep(0.75, 0.35, dv) : 1.0;
    c += texture(uColor, uv).rgb * k; w += k;
  }
  o = vec4(c / w, 1.0);
}`

/** Lens blur for the garage and film shots: golden-angle gather, near field allowed to spill over the subject. */
export const DOF_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uColor, uDepth, uFocus; uniform vec2 uTexel; uniform float uAperture, uMaxR, uFrame, uDeep; uniform vec2 uNF;
${LUMA}
${IGN_GLSL}
float dist(vec2 uv) { return uNF.x / (1.0 - texture(uDepth, uv).r * uNF.y); }
// uDeep: metres either side of the focus that stay sharp, so a car is in focus from nose to tail
float coc(float z, float f) { float d = z - f; d = sign(d) * max(abs(d) - uDeep, 0.0); return clamp(uAperture * d / max(z, 0.05), -uMaxR, uMaxR); }
void main() {
  float f = texture(uFocus, vec2(0.5)).r, z = dist(vUv), r0 = coc(z, f), a0 = abs(r0);
  vec3 c = texture(uColor, vUv).rgb; float w = 1.0, ph = ign(gl_FragCoord.xy, uFrame) * 6.2831853;
  if (a0 < 0.4 && z < f + uDeep) { o = vec4(c, 0.0); return; }
  const float N = 42.0;
  for (float i = 1.0; i <= N; i += 1.0) {
    float r = sqrt(i / N) * uMaxR, a = i * 2.3999632 + ph;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r * uTexel;
    float zs = dist(uv), rs = abs(coc(zs, f));
    // a sample reaches us if its own disc is wide enough; what lies behind is limited by ours
    float k = smoothstep(r - 1.5, r + 1.5, zs > z ? min(rs, a0 * 1.5) : rs);
    vec3 s = texture(uColor, uv).rgb;
    k *= 1.0 + min(luma(s), 8.0) * 0.6;
    c += s * k; w += k;
  }
  o = vec4(c / w, a0);
}`
/** Settles the grain the gather leaves behind, inside the blur only: alpha carries the disc radius and sharp pixels stay as they are. */
export const DOF_SMOOTH_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uColor; uniform vec2 uTexel;
void main() {
  vec4 m = texture(uColor, vUv); float own = smoothstep(0.4, 2.0, m.a);
  vec3 c = m.rgb; float w = 1.0;
  if (own > 0.0) for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    if (x == 0 && y == 0) continue;
    vec4 s = texture(uColor, vUv + vec2(x, y) * uTexel);
    float k = own * smoothstep(0.4, 2.0, s.a) * exp(-float(x * x + y * y) * 0.22);
    c += s.rgb * k; w += k;
  }
  o = vec4(c / w, 1.0);
}`
/** Autofocus on whatever fills the middle of the frame, with the lag of a focus puller. */
export const FOCUS_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uDepth, uPrev; uniform float uRate, uTarget; uniform vec2 uNF;
void main() {
  float s = 0.0, w = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -3; x <= 3; x++) {
    vec2 k = vec2(x, y); float z = uNF.x / (1.0 - texture(uDepth, vec2(0.5, 0.46) + k * vec2(0.035, 0.04)).r * uNF.y);
    float g = exp(-dot(k, k) * 0.12) / (1.0 + z * 0.12); s += log(z) * g; w += g;
  }
  float f = uTarget > 0.0 ? uTarget : exp(s / w), p = texture(uPrev, vec2(0.5)).r;
  o = vec4(p > 0.0 ? mix(p, f, uRate) : f, 0.0, 0.0, 1.0);
}`

export const DOWN_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uColor; uniform vec2 uTexel; uniform float uFirst;
${LUMA}
// one broken pixel must not spread: max() turns NaN into black
vec3 t(float x, float y) { return min(max(texture(uColor, vUv + vec2(x, y) * uTexel).rgb, 0.0), 400.0); }
vec4 k(vec3 c) { float w = uFirst > 0.5 ? 1.0 / (1.0 + luma(c)) : 1.0; return vec4(c * w, w); }
void main() {
  vec3 a = t(-2.0, 2.0), b = t(0.0, 2.0), c = t(2.0, 2.0), d = t(-2.0, 0.0), e = t(0.0, 0.0), f = t(2.0, 0.0), g = t(-2.0, -2.0), h = t(0.0, -2.0), i = t(2.0, -2.0);
  vec3 j = t(-1.0, 1.0), l = t(1.0, 1.0), m = t(-1.0, -1.0), n = t(1.0, -1.0);
  vec4 s = k((j + l + m + n) * 0.25) * 0.5 + k((a + b + d + e) * 0.25) * 0.125 + k((b + c + e + f) * 0.25) * 0.125 + k((d + e + g + h) * 0.25) * 0.125 + k((e + f + h + i) * 0.25) * 0.125;
  o = vec4(min(s.rgb / s.a, vec3(400.0)), 1.0);
}`
export const UP_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uColor, uBase; uniform vec2 uTexel; uniform float uSpread;
void main() {
  vec2 t = uTexel; vec3 s = texture(uColor, vUv).rgb * 4.0;
  s += (texture(uColor, vUv + vec2(t.x, 0.0)).rgb + texture(uColor, vUv - vec2(t.x, 0.0)).rgb + texture(uColor, vUv + vec2(0.0, t.y)).rgb + texture(uColor, vUv - vec2(0.0, t.y)).rgb) * 2.0;
  s += texture(uColor, vUv + t).rgb + texture(uColor, vUv - t).rgb + texture(uColor, vUv + vec2(t.x, -t.y)).rgb + texture(uColor, vUv + vec2(-t.x, t.y)).rgb;
  o = vec4(mix(texture(uBase, vUv).rgb, s / 16.0, uSpread), 1.0);
}`

/** Eye adaptation into a single texel. Darker scenes are meant to look darker, so the key falls with them. */
export const EXPOSURE_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uColor, uPrev; uniform float uDt, uMin, uMax;
${LUMA}
void main() {
  float s = 0.0, w = 0.0;
  for (int y = 0; y < 9; y++) for (int x = 0; x < 16; x++) {
    vec2 uv = (vec2(x, y) + 0.5) / vec2(16.0, 9.0), q = uv - vec2(0.5, 0.45);
    float l = luma(texture(uColor, uv).rgb), g = exp(-dot(q, q) * 3.0);
    s += log(clamp(l, 1e-4, 6.0)) * g; w += g;
  }
  float L = exp(s / w), key = 0.115 + 0.085 * smoothstep(-2.6, -0.5, log(L) / 2.302585);
  float want = clamp(key / L, uMin, uMax), p = texture(uPrev, vec2(0.5)).r;
  if (!(want > 0.0)) want = p > 0.0 ? p : 1.0;
  // eyes shut down fast and open slowly
  float rate = 1.0 - exp(-uDt * (want < p ? 2.6 : 1.1));
  o = vec4(p > 0.0 ? exp(mix(log(p), log(want), rate)) : want, L, 0.0, 1.0);
}`

export const RAYS_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uColor, uDepth; uniform vec2 uSun; uniform float uStep, uMask, uAspect, uFrame;
${IGN_GLSL}
void main() {
  if (uMask > 0.5) {
    // only open sky feeds the shafts, and only near the sun
    vec2 d = (vUv - uSun) * vec2(uAspect, 1.0); float open = step(1.0, texture(uDepth, vUv).r);
    vec3 c = min(texture(uColor, vUv).rgb, vec3(12.0));
    o = vec4(c * open * exp(-dot(d, d) * 9.0), 1.0); return;
  }
  vec2 k = (uSun - vUv) * uStep; vec3 s = vec3(0.0); float w = 0.0, a = 1.0, j = ign(gl_FragCoord.xy, uFrame);
  for (float i = 0.0; i < 10.0; i += 1.0) { s += texture(uColor, vUv + k * (i + j) / 10.0).rgb * a; w += a; a *= 0.92; }
  o = vec4(s / w, 1.0);
}`

/** Drops on the lens: a few resting ones and some that run. RG offset, B coverage. */
export const LENS_FRAG = /* glsl */ `${HEAD}
uniform float uTime, uAmount, uAspect;
vec3 h(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.11369, 0.13787)); q += dot(q, q.yzx + 19.19); return fract(vec3((q.x + q.y) * q.z, (q.x + q.z) * q.y, (q.y + q.z) * q.x)); }
vec3 rest(vec2 uv, float n, float t) {
  vec2 g = uv * n, id = floor(g), f = fract(g) - 0.5; vec3 r = h(id + n); vec2 d = f - (r.xy - 0.5) * 0.6;
  float life = fract(t * 0.09 + r.z), rad = (0.05 + 0.15 * r.x * r.x * r.x) * smoothstep(0.0, 0.03, life) * (1.0 - smoothstep(0.5, 1.0, life));
  float on = step(fract(r.z * 17.0), uAmount * 0.2), k = length(d * vec2(1.0, 0.86)) / max(rad, 1e-3), m = on * smoothstep(1.0, 0.45, k);
  return vec3(d / max(rad, 1e-3), m);
}
vec3 run(vec2 uv, float t) {
  vec2 n = vec2(9.0, 1.6), g = uv * n; float col = floor(g.x), sp = 0.12 + 0.2 * h(vec2(col, 3.0)).x; g.y += t * sp + h(vec2(col, 9.0)).y * 7.0;
  vec2 id = vec2(col, floor(g.y)), f = fract(g) - vec2(0.5); vec3 r = h(id);
  float x = (r.x - 0.5) * 0.6 + 0.09 * sin(uv.y * 23.0 + r.y * 6.0), y = 0.36 * sin(6.2831 * (f.y * 0.2 + r.z)) * 0.4 - 0.2;
  vec2 d = (f - vec2(x, y)) * vec2(1.0 / n.x, 1.0 / n.y) * 9.0; float on = step(r.z, uAmount * 0.5), k = length(d) / 0.11;
  float drop = on * smoothstep(1.0, 0.45, k);
  // the film a runner leaves bends light sideways only, and thins out behind it
  float trail = on * smoothstep(0.055, 0.0, abs(f.x - x)) * smoothstep(y, y + 0.05, f.y) * smoothstep(0.5, y, f.y) * 0.3;
  return drop > trail ? vec3(d / 0.11, drop) : vec3((f.x - x) * 12.0, 0.0, trail);
}
void main() {
  vec2 uv = vUv * vec2(uAspect, 1.0);
  vec3 a = rest(uv, 7.0, uTime), b = rest(uv * 1.7 + 3.3, 11.0, uTime * 1.3), c = run(uv, uTime);
  vec3 d = a.z > b.z ? a : b; d = c.z > d.z ? c : d;
  o = vec4(clamp(d.xy, -1.0, 1.0) * 0.5 + 0.5, d.z, 1.0);
}`

export const COPY_FRAG = /* glsl */ `${HEAD}
uniform sampler2D uColor; void main() { o = texture(uColor, vUv); }`
