/**
 * Physically based clear-sky model: Rayleigh + Mie + ozone, single scattering along the view ray plus an isotropic
 * multiple-scattering term (Hillaire 2020). The two lookup tables are built once on the CPU and uploaded, so the
 * numbers that light the world on the CPU (sun colour, fog colour) and the sky drawn by the GPU come from the same data.
 * Distances in kilometres.
 */
import * as THREE from 'three'

export const GROUND_R = 6360, TOP_R = 6460
/** Observer altitude. A little above sea level hides the infinitely thin horizon line. */
const EYE_H = 0.25
const RAY = [0.005802, 0.013558, 0.0331], MIE_S = 0.003996, MIE_A = 0.0044, OZONE = [0.00065, 0.001881, 0.000085]
const MIE_G = 0.8, H_RAY = 8, H_MIE = 1.2
/** Irradiance of the unattenuated sun, scaled so a high sun arrives at about 4 through clean air. */
export const SUN_E = 4.9
/** Moonlight is some 10⁵ times weaker in reality; a game night has to be drivable. */
export const MOON_E = 0.125
export const MOON_TINT = [0.74, 0.86, 1] as const

const TW = 256, TH = 48, MS = 20
const Hh = Math.sqrt(TOP_R * TOP_R - GROUND_R * GROUND_R)
const ext = new Float64Array(3)
function extinction(h: number) {
  const r = Math.exp(-h / H_RAY), m = Math.exp(-h / H_MIE) * (MIE_S + MIE_A), o = Math.max(0, 1 - Math.abs(h - 25) / 15)
  for (let c = 0; c < 3; c++) ext[c] = RAY[c] * r + m + OZONE[c] * o
}
const toTop = (r: number, mu: number) => Math.max(0, -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + TOP_R * TOP_R)))

const trans = new Float32Array(TW * TH * 4)
const multi = new Float32Array(MS * MS * 4)
let built = false

function buildTransmittance() {
  for (let j = 0; j < TH; j++) for (let i = 0; i < TW; i++) {
    const rho = Hh * (j / (TH - 1)), r = Math.sqrt(rho * rho + GROUND_R * GROUND_R)
    const dMin = TOP_R - r, dMax = rho + Hh, d = dMin + (i / (TW - 1)) * (dMax - dMin)
    const mu = d === 0 ? 1 : Math.max(-1, Math.min(1, (Hh * Hh - rho * rho - d * d) / (2 * r * d)))
    let a = 0, b = 0, c = 0
    const N = 40
    for (let k = 0; k < N; k++) {
      const t = ((k + 0.5) / N) ** 1.5 * d, dt = (((k + 1) / N) ** 1.5 - (k / N) ** 1.5) * d
      extinction(Math.sqrt(r * r + t * t + 2 * r * mu * t) - GROUND_R)
      a += ext[0] * dt; b += ext[1] * dt; c += ext[2] * dt
    }
    const o = (j * TW + i) * 4
    trans[o] = Math.exp(-a); trans[o + 1] = Math.exp(-b); trans[o + 2] = Math.exp(-c); trans[o + 3] = 1
  }
}
function bilinear(t: Float32Array, w: number, h: number, u: number, v: number, out: Float64Array | number[]) {
  const x = Math.min(w - 1.001, Math.max(0, u * (w - 1))), y = Math.min(h - 1.001, Math.max(0, v * (h - 1)))
  const i = x | 0, j = y | 0, fx = x - i, fy = y - j
  for (let c = 0; c < 3; c++) {
    const a = t[(j * w + i) * 4 + c], b = t[(j * w + i + 1) * 4 + c], d = t[((j + 1) * w + i) * 4 + c], e = t[((j + 1) * w + i + 1) * 4 + c]
    out[c] = (a + (b - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy
  }
}
/** Transmittance from height h (km) to space along cos-zenith mu, softened across the horizon by the sun's own size. */
export function transmittance(h: number, mu: number, out: Float64Array | number[]) {
  const r = GROUND_R + Math.max(h, 0.001), rho = Math.sqrt(r * r - GROUND_R * GROUND_R)
  const d = toTop(r, mu), dMin = TOP_R - r, dMax = rho + Hh
  bilinear(trans, TW, TH, (d - dMin) / (dMax - dMin), rho / Hh, out)
  const hor = -Math.sqrt(1 - (GROUND_R / r) ** 2)
  const k = Math.min(1, Math.max(0, (mu - hor + 0.0046) / 0.0092)), vis = k * k * (3 - 2 * k)
  out[0] *= vis; out[1] *= vis; out[2] *= vis
}
const phaseR = (c: number) => (3 / (16 * Math.PI)) * (1 + c * c)
const phaseM = (c: number) => { const g = MIE_G, g2 = g * g; return ((3 / (8 * Math.PI)) * ((1 - g2) * (1 + c * c))) / ((2 + g2) * (1 + g2 - 2 * g * c) ** 1.5) }

const T = new Float64Array(3), tau = new Float64Array(3), psi = new Float64Array(3)
/** Radiance arriving at height h from cos-zenith mu, for unit solar irradiance. `cosS` = angle to the sun. */
export function skyRadiance(h: number, mu: number, sunMu: number, cosS: number, mie: number, out: number[] | Float64Array, steps = 28, multiple = true) {
  const r = GROUND_R + h
  let d = toTop(r, mu)
  const disc = r * r * (mu * mu - 1) + GROUND_R * GROUND_R
  if (mu < 0 && disc > 0) d = -r * mu - Math.sqrt(disc)
  // azimuth-free approximation of the sun's zenith angle along the ray
  tau.fill(0); out[0] = out[1] = out[2] = 0
  const pr = phaseR(cosS), pm = phaseM(cosS)
  for (let k = 0; k < steps; k++) {
    const a = (k / steps) ** 2 * d, b = ((k + 1) / steps) ** 2 * d, t = a + (b - a) * 0.4, dt = b - a
    const rr = Math.sqrt(r * r + t * t + 2 * r * mu * t), hh = rr - GROUND_R
    const sm = (r * sunMu + t * cosS) / rr
    extinction(hh)
    const dr = Math.exp(-hh / H_RAY), dm = Math.exp(-hh / H_MIE) * mie
    transmittance(hh, sm, T)
    if (multiple) bilinear(multi, MS, MS, sm * 0.5 + 0.5, Math.sqrt(Math.max(0, hh) / 100), psi)
    for (let c = 0; c < 3; c++) {
      const sR = RAY[c] * dr, sM = MIE_S * dm
      const S = T[c] * (sR * pr + sM * pm) + (multiple ? psi[c] * (sR + sM) : 0)
      const e = ext[c] + (MIE_S + MIE_A) * Math.exp(-hh / H_MIE) * (mie - 1)
      const seg = Math.exp(-e * dt)
      out[c] += (Math.exp(-tau[c]) * S * (1 - seg)) / Math.max(e, 1e-9)
      tau[c] += e * dt
    }
  }
}
function buildMultiple() {
  const DIRS = 32, STEPS = 10, L = new Float64Array(3), f = new Float64Array(3), tv = new Float64Array(3)
  for (let j = 0; j < MS; j++) for (let i = 0; i < MS; i++) {
    const sunMu = ((i + 0) / (MS - 1)) * 2 - 1, h = Math.max(0.01, (j / (MS - 1)) ** 2 * 99.9), r = GROUND_R + h
    const sx = Math.sqrt(1 - sunMu * sunMu)
    L.fill(0); f.fill(0)
    for (let k = 0; k < DIRS; k++) {
      const mu = 1 - (2 * (k + 0.5)) / DIRS, ph = k * 2.399963, sx2 = Math.sqrt(1 - mu * mu)
      const cosS = mu * sunMu + sx2 * sx * Math.cos(ph)
      let d = toTop(r, mu), ground = false
      const disc = r * r * (mu * mu - 1) + GROUND_R * GROUND_R
      if (mu < 0 && disc > 0) { d = -r * mu - Math.sqrt(disc); ground = true }
      tv.fill(1)
      for (let s = 0; s < STEPS; s++) {
        const t = ((s + 0.3) / STEPS) * d, dt = d / STEPS
        const rr = Math.sqrt(r * r + t * t + 2 * r * mu * t), hh = rr - GROUND_R
        extinction(hh); transmittance(hh, (r * sunMu + t * cosS) / rr, T)
        const dr = Math.exp(-hh / H_RAY), dm = Math.exp(-hh / H_MIE)
        for (let c = 0; c < 3; c++) {
          const sc = RAY[c] * dr + MIE_S * dm, seg = Math.exp(-ext[c] * dt), w = (tv[c] * (1 - seg)) / ext[c] / DIRS
          L[c] += (w * sc * T[c]) / (4 * Math.PI); f[c] += w * sc
          tv[c] *= seg
        }
      }
      if (ground) {
        const nl = Math.max(0, (r * sunMu + d * cosS) / GROUND_R)
        transmittance(0, nl, T)
        for (let c = 0; c < 3; c++) L[c] += (tv[c] * T[c] * nl * 0.25) / Math.PI / DIRS
      }
    }
    const o = (j * MS + i) * 4
    for (let c = 0; c < 3; c++) multi[o + c] = L[c] / (1 - f[c])
    multi[o + 3] = 1
  }
}

const half = (src: Float32Array, w: number, h: number) => {
  const a = new Uint16Array(src.length)
  for (let i = 0; i < src.length; i++) a[i] = THREE.DataUtils.toHalfFloat(src[i])
  const t = new THREE.DataTexture(a, w, h, THREE.RGBAFormat, THREE.HalfFloatType)
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}
let textures: { trans: THREE.DataTexture; multi: THREE.DataTexture } | null = null
export function atmosphereTables() {
  if (!built) { buildTransmittance(); buildMultiple(); built = true }
  return (textures ??= { trans: half(trans, TW, TH), multi: half(multi, MS, MS) })
}
export const eyeHeight = EYE_H

/** Direction ↔ sky-view texture. Elevation is square-root spaced: most texels sit near the horizon. */
export const SKYVIEW_GLSL = /* glsl */ `
vec2 skyUv(vec3 d) {
  float el = asin(clamp(d.y, -1.0, 1.0)) / 1.5707963;
  return vec2(atan(d.z, d.x) / 6.2831853 + 0.5, 0.5 / 144.0 + sqrt(max(el, 0.0)) * (143.0 / 144.0));
}
vec3 skyDir(vec2 uv) {
  float v = clamp((uv.y - 0.5 / 144.0) * (144.0 / 143.0), 0.0, 1.0);
  float el = v * v * 1.5707963, az = (uv.x - 0.5) * 6.2831853;
  return vec3(cos(az) * cos(el), sin(el), sin(az) * cos(el));
}`

export const SKYVIEW_FRAG = /* glsl */ `
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uTrans, uMulti;
uniform vec3 uSun, uMoon, uSunE, uMoonE;
uniform float uMie;
const float RG = ${GROUND_R.toFixed(1)}, RT = ${TOP_R.toFixed(1)}, HH = ${Hh.toFixed(4)};
const vec3 RAY = vec3(${RAY.join(',')}), OZ = vec3(${OZONE.join(',')});
const float MS_ = ${MIE_S}, MA_ = ${MIE_A};
${SKYVIEW_GLSL}
float toTop(float r, float mu) { return max(0.0, -r * mu + sqrt(max(0.0, r * r * (mu * mu - 1.0) + RT * RT))); }
vec3 trans(float r, float mu) {
  float rho = sqrt(max(r * r - RG * RG, 0.0)), d = toTop(r, mu), dMin = RT - r, dMax = rho + HH;
  vec2 uv = vec2((d - dMin) / (dMax - dMin), rho / HH);
  float hor = -sqrt(max(0.0, 1.0 - (RG / r) * (RG / r)));
  return texture(uTrans, uv * vec2(${TW - 1}.0 / ${TW}.0, ${TH - 1}.0 / ${TH}.0) + 0.5 / vec2(${TW}.0, ${TH}.0)).rgb * smoothstep(-0.0046, 0.0046, mu - hor);
}
vec3 multi(float h, float mu) { return texture(uMulti, vec2(mu * 0.5 + 0.5, sqrt(max(h, 0.0) / 100.0)) * ${(MS - 1) / MS} + ${0.5 / MS}).rgb; }
float pR(float c) { return 0.0596831 * (1.0 + c * c); }
float pM(float c) { const float g = ${MIE_G}, g2 = g * g; return 0.1193662 * (1.0 - g2) * (1.0 + c * c) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }
void main() {
  vec3 d = skyDir(vUv);
  float r = RG + ${EYE_H}, mu = d.y, len = toTop(r, mu), ca = dot(d, uSun), cb = dot(d, uMoon);
  vec3 L = vec3(0.0), T = vec3(1.0);
  const float N = 36.0;
  for (float k = 0.0; k < N; k += 1.0) {
    float a = k / N, b = (k + 1.0) / N; a *= a * len; b *= b * len;
    float t = mix(a, b, 0.4), dt = b - a;
    float rr = sqrt(r * r + t * t + 2.0 * r * mu * t), h = rr - RG;
    float dr = exp(-h / ${H_RAY}.0), dm = exp(-h / ${H_MIE}) * uMie;
    vec3 sR = RAY * dr; float sM = MS_ * dm;
    vec3 e = sR + (MS_ + MA_) * dm + OZ * max(0.0, 1.0 - abs(h - 25.0) / 15.0);
    float ma = (r * uSun.y + t * ca) / rr, mb = (r * uMoon.y + t * cb) / rr;
    vec3 S = uSunE * (trans(rr, ma) * (sR * pR(ca) + sM * pM(ca)) + multi(h, ma) * (sR + sM))
           + uMoonE * (trans(rr, mb) * (sR * pR(cb) + sM * pM(cb)) + multi(h, mb) * (sR + sM));
    vec3 seg = exp(-e * dt);
    L += T * S * (1.0 - seg) / max(e, 1e-7);
    T *= seg;
  }
  o = vec4(L, dot(T, vec3(0.333)));
}`
