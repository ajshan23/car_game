/** Last pass: optics, exposure, grade, film curve, dither. Everything here happens once per screen pixel. */
import { IGN_GLSL } from '../fullscreen'

export const FINAL_FRAG = /* glsl */ `
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uColor, uBloom, uRays, uExposure, uDepth, uLens;
uniform vec2 uTexel;
uniform float uBloomK, uRaysK, uBias, uSat, uContrast, uWarm, uVignette, uAberration, uSharpen, uFrame, uTime, uLensK, uHeat, uAspect, uHorizonY, uNight;
${IGN_GLSL}
/* AgX by Troy Sobotka, polynomial fit by Benjamin Wrensch, for linear sRGB in and out. */
const mat3 AGX_IN = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
const mat3 AGX_OUT = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
vec3 agxCurve(vec3 x) { vec3 x2 = x * x, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; }
vec3 agx(vec3 c) {
  c = AGX_IN * max(c, 0.0);
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  c = agxCurve(c);
  // a gentle look on top: AgX alone is a flat negative
  c = pow(max(c, 0.0), vec3(1.31 * uContrast));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = l + (c - l) * 1.24 * uSat;
  c = AGX_OUT * c;
  return pow(max(c, 0.0), vec3(2.2));
}
vec3 oetf(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec2 uv = vUv, q = vUv - 0.5;
  float lensA = 0.0;
  if (uHeat > 0.0) {
    // hot air shivers in a thin band over distant ground
    float z = texture(uDepth, uv).r, hy = (uv.y - uHorizonY) * 26.0, band = exp(-hy * hy) * smoothstep(0.99917, 0.9998, z);
    vec2 k = vec2(uv.x * uAspect, uv.y) * 46.0;
    uv += band * uHeat * uTexel * vec2(sin(k.y * 3.1 - uTime * 7.0 + 2.0 * sin(k.x * 1.3 + uTime * 2.1)), 1.3 * sin(k.x * 1.7 + k.y * 2.3 + uTime * 5.0)) * 1.1;
  }
  if (uLensK > 0.0) { vec4 l = texture(uLens, uv); uv += (l.rg - 0.5) * 0.1 * l.b * vec2(1.0, uAspect) * uLensK; lensA = l.b * uLensK; }
  vec3 c;
  if (uAberration > 0.0) {
    vec2 k = q * dot(q, q) * uAberration;
    c = vec3(texture(uColor, uv - k).r, texture(uColor, uv).g, texture(uColor, uv + k).b);
  } else c = texture(uColor, uv).rgb;
  if (uSharpen > 0.0) {
    // contrast-limited sharpening gives back what temporal resolve softens
    vec3 n = texture(uColor, uv + vec2(0.0, uTexel.y)).rgb, s = texture(uColor, uv - vec2(0.0, uTexel.y)).rgb, e = texture(uColor, uv + vec2(uTexel.x, 0.0)).rgb, w = texture(uColor, uv - vec2(uTexel.x, 0.0)).rgb;
    vec3 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
    vec3 amp = sqrt(clamp(min(lo, 4.0 - min(hi, vec3(4.0))) / max(hi, 1e-4), 0.0, 1.0));
    float a = -amp.g * uSharpen;
    c = max((c + a * (n + s + e + w)) / (1.0 + 4.0 * a), 0.0);
  }
  c = mix(c, texture(uBloom, uv).rgb, clamp(uBloomK + lensA * 0.5, 0.0, 1.0));
  if (uRaysK > 0.0) c += texture(uRays, uv).rgb * uRaysK;
  float ev = texture(uExposure, vec2(0.5)).r * uBias;
  // rods, not cones: dark scenes lose colour and drift to blue
  float dim = uNight * exp(-dot(c, vec3(0.2126, 0.7152, 0.0722)) * 26.0);
  c = mix(c, dot(c, vec3(0.1, 0.55, 0.35)) * vec3(0.82, 0.96, 1.25), dim * 0.35);
  c *= ev;
  float r2 = dot(q * vec2(1.0, 0.8), q * vec2(1.0, 0.8));
  c *= 1.0 / pow(1.0 + r2 * uVignette, 2.0);
  c *= vec3(1.0 + 0.10 * uWarm, 1.0 - 0.035 * uWarm, 1.0 - 0.12 * uWarm);
  c = oetf(agx(c));
  // triangular noise one code value wide: gradients never band
  float a = ign(gl_FragCoord.xy, uFrame), b = ign(gl_FragCoord.yx + 71.3, uFrame + 17.0);
  o = vec4(c + (a + b - 1.0) / 255.0, 1.0);
}`
