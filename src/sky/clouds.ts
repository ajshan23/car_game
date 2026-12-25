/**
 * Volumetric clouds, ray-marched into a panorama of the upper hemisphere instead of into the screen.
 * The camera never leaves a 1 km map under a layer 1–3 km up, so parallax is negligible and one panorama serves the
 * view, the reflections and the lens glare. A full panorama is marched in tiles over about a second while the two
 * previous ones are cross-faded, and each lookup is advected by the wind since its panorama was started: the picture
 * is far denser than a per-frame march could afford, never ghosts when the camera whips round, and moves smoothly.
 * Channels: R light scattered from the sun per unit irradiance, G share of ambient light, B mean distance, A transmittance.
 */
import { budget } from '@/core/budget'
import * as THREE from 'three'
import { hdrTarget, IGN_GLSL, Pass } from './fullscreen'
import { look } from './weather'

const MAX_DIST = 52000
/** Horizontal half-extent of the ground area covered by the cloud shadow map. */
export const SHADOW_EXTENT = 1700

const NOISE_FRAG = /* glsl */ `
precision highp float; precision highp int;
in vec2 vUv; out vec4 o;
uniform float uZ; uniform bool uDetail;
uvec3 pcg(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
vec3 h3(ivec3 c, int f, uint s) { c = ((c % f) + f) % f; return vec3(pcg(uvec3(c) + s)) / 4294967295.0; }
float worley(vec3 p, int f, uint s) {
  p *= float(f); ivec3 id = ivec3(floor(p)); vec3 q = fract(p); float m = 9.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    ivec3 g = ivec3(x, y, z); vec3 r = vec3(g) + h3(id + g, f, s) - q; m = min(m, dot(r, r));
  }
  return 1.0 - clamp(sqrt(m), 0.0, 1.0);
}
float perlin(vec3 p, int f, uint s) {
  p *= float(f); ivec3 id = ivec3(floor(p)); vec3 q = fract(p), u = q * q * q * (q * (q * 6.0 - 15.0) + 10.0); float r = 0.0;
  for (int k = 0; k < 8; k++) {
    ivec3 g = ivec3(k & 1, (k >> 1) & 1, k >> 2); vec3 w = mix(1.0 - u, u, vec3(g));
    r += w.x * w.y * w.z * dot(normalize(h3(id + g, f, s) * 2.0 - 1.0), q - vec3(g));
  }
  return r;
}
void main() {
  vec3 p = vec3(vUv, uZ);
  if (uDetail) {
    float a = worley(p, 3, 11u), b = worley(p, 6, 12u), c = worley(p, 12, 13u);
    o = vec4(a * 0.625 + b * 0.25 + c * 0.125, 0.0, 0.0, 1.0); return;
  }
  float pf = 0.0, amp = 0.55; int f = 4;
  for (int i = 0; i < 6; i++) { pf += amp * perlin(p, f, uint(i)); amp *= 0.55; f *= 2; }
  pf = clamp(pf * 1.25 + 0.5, 0.0, 1.0);
  float w4 = worley(p, 4, 21u), w8 = worley(p, 8, 22u), w16 = worley(p, 16, 23u), w32 = worley(p, 32, 24u);
  float wf = w4 * 0.625 + w8 * 0.25 + w16 * 0.125;
  // Perlin gives the connected masses, inverted Worley the billows
  float pw = clamp(wf + (1.0 - wf) * pf, 0.0, 1.0);
  o = vec4(pw, w8 * 0.625 + w16 * 0.25 + w32 * 0.125, pf, wf);
}`

/** Density field shared by the panorama and the shadow map. Positions in metres, y above ground. */
const FIELD_GLSL = /* glsl */ `
uniform sampler3D uShape, uDetail;
uniform vec4 uLayer;   // base, depth, cover, type
uniform vec2 uDrift;   // metres the field has moved
uniform float uSigma;  // extinction at full density, 1/m
float remap(float v, float a, float b, float c, float d) { return c + clamp((v - a) / (b - a), 0.0, 1.0) * (d - c); }
float coverAt(vec2 w) {
  float a = textureLod(uShape, vec3(w / 21000.0, 0.13), 0.0).b, b = textureLod(uShape, vec3(w / 7300.0, 0.61), 0.0).b;
  float n = (a - 0.5) * 1.1 + (b - 0.5) * 0.8;
  // small covers keep big blue gaps, full cover has none
  return clamp(uLayer.z * 1.18 - 0.09 + n * mix(1.15, 0.45, uLayer.z), 0.0, 1.0);
}
/** Closed decks sag and thin: 0 where the base hangs low and dark, 1 where it lifts. */
float reliefAt(vec2 w) {
  float a = textureLod(uShape, vec3(w / 9100.0, 0.37), 0.0).b, b = textureLod(uShape, vec3(w / 3300.0, 0.81), 0.0).b, c = textureLod(uShape, vec3(w.yx / 1500.0, 0.07), 0.0).a;
  return smoothstep(0.34, 0.68, a * 0.45 + b * 0.38 + c * 0.17);
}
float profile(float h, float type) {
  float top = mix(0.42, 1.0, type);
  return smoothstep(0.0, mix(0.12, 0.07, type), h) * (1.0 - smoothstep(top * mix(0.55, 0.3, type), top, h));
}
float density(vec3 p, float h, float cover, float detail) {
  vec3 q = vec3(p.xz + uDrift + vec2(240.0, 90.0) * h, p.y).xzy;
  vec4 n = textureLod(uShape, q / 5200.0, 0.0);
  float b = remap(n.r, 0.35 - 0.3 * n.g, 1.0, 0.0, 1.0) * profile(h, uLayer.w);
  float d = remap(b, 1.0 - cover, 1.0, 0.0, 1.0) * cover;
  if (d <= 0.0) return 0.0;
  if (detail > 0.0) {
    float e = textureLod(uDetail, q / 780.0 + vec3(0.0, h * 0.2, 0.0), 0.0).r;
    // wispy at the base, billowy above
    float m = mix(1.0 - e, e, clamp(h * 6.0, 0.0, 1.0));
    d = remap(d, m * 0.46 * detail * (1.0 - 0.6 * d), 1.0, 0.0, 1.0);
  }
  // crisp boundaries: real cumulus goes from nothing to opaque within metres
  return smoothstep(0.0, mix(0.7, 0.32, uLayer.w), d) * mix(0.6, 1.3, h);
}`

const PANO_GLSL = /* glsl */ `
vec2 panoUv(vec3 d) { return vec2(atan(d.z, d.x) / 6.2831853 + 0.5, pow(clamp(asin(clamp(d.y, 0.0, 1.0)) / 1.5707963, 0.0, 1.0), 0.8)); }
vec3 panoDir(vec2 uv) { float el = pow(uv.y, 1.25) * 1.5707963, az = (uv.x - 0.5) * 6.2831853; return vec3(cos(az) * cos(el), sin(el), sin(az) * cos(el)); }`

const MARCH_FRAG = /* glsl */ `
precision highp float; precision highp sampler2D; precision highp sampler3D;
in vec2 vUv; out vec4 o;
uniform vec3 uLight; uniform float uCirrus, uFrame, uKeep; uniform vec2 uCirrusDrift, uShift; uniform sampler2D uPrev;
${FIELD_GLSL}
${PANO_GLSL}
${IGN_GLSL}
const float R = 6371000.0;
float shell(float s, float h) { return (2.0 * R * h + h * h) / (R * s + sqrt(R * R * s * s + 2.0 * R * h + h * h)); }
float heightAt(float t, vec3 d) { return t * d.y + t * t * (1.0 - d.y * d.y) / (2.0 * R); }
float hg(float c, float g) { float g2 = g * g; return 0.0795775 * (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * c, 1.5); }
float phase(float c, float k) { return mix(hg(c, 0.78 * k), hg(c, -0.22 * k), 0.36) + 0.06 * k * hg(c, 0.965); }
float toLight(vec3 p, float h, float cover) {
  float od = 0.0, step = uLayer.y * 0.05, t = 0.0;
  for (int i = 0; i < 6; i++) {
    float mid = t + step * 0.5; vec3 q = p + uLight * mid; float y = h + uLight.y * mid / uLayer.y;
    if (y > 1.0 || y < 0.0) break;
    od += density(q, y, cover, i < 2 ? 0.6 : 0.0) * step;
    t += step; step *= 1.75;
  }
  return od * uSigma;
}
void main() {
  vec3 d = panoDir(vUv);
  float s = max(d.y, 0.0), t0 = shell(s, uLayer.x), t1 = min(shell(s, uLayer.x + uLayer.y), float(${MAX_DIST}));
  float ca = dot(d, uLight), sun = 0.0, amb = 0.0, T = 1.0, dist = 0.0, wsum = 0.0;
  // multiple scattering as three octaves of ever weaker, wider, less extinguished light
  vec3 ph = vec3(phase(ca, 1.0), phase(ca, 0.5) * 1.05, phase(ca, 0.2) * 0.95);
  if (t0 < t1) {
    float n = mix(72.0, 52.0, s), dt = (t1 - t0) / n, t = t0 + dt * ign(gl_FragCoord.xy, uFrame), far = 0.0;
    float detail = 1.0 - smoothstep(9000.0, 26000.0, t0), deck = smoothstep(0.7, 0.95, uLayer.z);
    for (float i = 0.0; i < n; i += 1.0, t += dt) {
      float h = (heightAt(t, d) - uLayer.x) / uLayer.y;
      if (h < 0.0 || h > 1.0) continue;
      vec3 p = vec3(d.x * t, h * uLayer.y, d.z * t);
      float cover = coverAt(p.xz + uDrift);
      if (cover <= 0.01) continue;
      float relief = 0.0;
      if (deck > 0.0) { relief = reliefAt(p.xz + uDrift); h -= relief * 0.3 * deck; if (h <= 0.0) continue; }
      float rho = density(p, h, cover, detail);
      if (rho <= 0.002) continue;
      float od = toLight(p, h, cover), sig = rho * uSigma;
      float e = dot(ph, exp(-od * vec3(1.0, 0.32, 0.09)));
      // light needs some depth before it scatters back: dark creases facing the sun, bright rims against it
      e *= mix(1.0 - 0.7 * exp(-(od * 0.6 + rho * 5.0)), 1.0, smoothstep(-0.1, 0.9, ca));
      // sky light has to come down through the deck too; depth towards the sun stands in for depth overhead
      float a = mix(0.42, 1.0, pow(h, 0.6)) * (0.45 + 0.55 * exp(-rho * 1.4)) * (0.28 + 0.72 * exp(-od * 0.045));
      a *= mix(1.0, mix(0.42, 1.5, relief), deck);
      float seg = exp(-sig * dt), w = T * (1.0 - seg);
      sun += w * e; amb += w * a; dist += w * t; wsum += w; T *= seg;
      if (T < 0.012) { T = 0.0; break; }
    }
  }
  dist = wsum > 0.0 ? dist / wsum : float(${MAX_DIST});
  if (uCirrus > 0.0 && T > 0.02) {
    float t = shell(s, 8600.0); vec2 w = (d.xz * t + uCirrusDrift) / 1000.0;
    w = mat2(0.82, 0.57, -0.57, 0.82) * w;
    w.y += 5.0 * (textureLod(uShape, vec3(w / 97.0, 0.3), 0.0).b - 0.5);
    float veil = textureLod(uShape, vec3(w.x / 71.0, w.y / 37.0, 0.21), 0.0).b, fib = textureLod(uShape, vec3(w.x / 41.0, w.y / 6.1, 0.55), 0.0).b, fine = textureLod(uShape, vec3(w.x / 17.0, w.y / 2.3, 0.85), 0.0).b;
    float c = smoothstep(0.78 - 0.4 * uCirrus, 1.15, veil + (fib - 0.5) * 0.55 + (fine - 0.5) * 0.3);
    float od = c * 0.5 * min(1.0 / max(s, 0.12), 3.0) * (1.0 - smoothstep(60000.0, 160000.0, t)), a = 1.0 - exp(-od);
    sun += T * a * (hg(ca, 0.7) * 0.9 + 0.045); amb += T * a * 0.55; dist = mix(dist, 30000.0, T * a); T *= 1.0 - a;
  }
  o = vec4(sun, amb, dist / float(${MAX_DIST}), T);
  if (uKeep > 0.0) {
    // average with the panorama before it, moved to where the wind has carried it
    vec2 q = d.xz + uShift * max(d.y, 0.0) / uLayer.x;
    vec4 p = textureLod(uPrev, panoUv(normalize(vec3(q.x, d.y, q.y))), 0.0);
    o = mix(o, p, uKeep);
  }
}`

const SHADOW_FRAG = /* glsl */ `
precision highp float; precision highp sampler2D; precision highp sampler3D;
in vec2 vUv; out vec4 o;
uniform vec3 uLight;
${FIELD_GLSL}
void main() {
  vec2 g = (vUv - 0.5) * ${(2 * SHADOW_EXTENT).toFixed(1)};
  float od = 0.0, y = max(uLight.y, 0.12);
  for (int i = 0; i < 9; i++) {
    float h = (float(i) + 0.5) / 9.0; vec3 p = vec3(0.0, h * uLayer.y, 0.0); p.xz = g + uLight.xz / y * (uLayer.x + p.y);
    od += density(p, h, coverAt(p.xz + uDrift), 0.0);
  }
  od *= uSigma * uLayer.y / 9.0 / y;
  // forward scattering fills thin cloud, so it shades less than its optical depth says
  o = vec4(0.06 + 0.94 * exp(-od * 0.42), 0.0, 0.0, 1.0);
}`

/** Looks the current sky's clouds up along a direction. Needs uCloudA/B, uCloudMix (blend, base height), uCloudShift. */
export const CLOUD_LOOKUP_GLSL = /* glsl */ `
uniform sampler2D uCloudA, uCloudB; uniform vec2 uCloudMix; uniform vec4 uCloudShift;
${PANO_GLSL}
vec4 cloudTap(sampler2D m, vec3 d, vec2 shift) {
  vec2 q = d.xz + shift * max(d.y, 0.0) / uCloudMix.y;
  vec2 uv = panoUv(normalize(vec3(q.x, d.y, q.y)));
  // Catmull-Rom in five taps: keeps edges when a small field of view magnifies the texels
  vec2 t = 1.0 / vec2(textureSize(m, 0)), p = uv / t, c = floor(p - 0.5) + 0.5, f = p - c, f2 = f * f, f3 = f2 * f;
  vec2 w0 = -0.5 * f3 + f2 - 0.5 * f, w1 = 1.5 * f3 - 2.5 * f2 + 1.0, w3 = 0.5 * f3 - 0.5 * f2, w2 = 1.0 - w0 - w1 - w3, w12 = w1 + w2;
  vec2 t0 = (c - 1.0) * t, t3 = (c + 2.0) * t, t12 = (c + w2 / w12) * t;
  vec4 r = textureLod(m, vec2(t12.x, t0.y), 0.0) * (w12.x * w0.y) + textureLod(m, vec2(t0.x, t12.y), 0.0) * (w0.x * w12.y) + textureLod(m, t12, 0.0) * (w12.x * w12.y)
         + textureLod(m, vec2(t3.x, t12.y), 0.0) * (w3.x * w12.y) + textureLod(m, vec2(t12.x, t3.y), 0.0) * (w12.x * w3.y);
  r /= w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return vec4(max(r.rgb, 0.0), clamp(r.a, 0.0, 1.0));
}
vec4 clouds(vec3 d) { return mix(cloudTap(uCloudA, d, uCloudShift.xy), cloudTap(uCloudB, d, uCloudShift.zw), uCloudMix.x); }`

const COLS = 12, ROWS = 4, TILES = COLS * ROWS
const DETAIL = 32

export class Clouds {
  /** for the dome shader */
  readonly lookup = {
    uCloudA: { value: null as THREE.Texture | null }, uCloudB: { value: null as THREE.Texture | null },
    uCloudMix: { value: new THREE.Vector2(0, 1400) }, uCloudShift: { value: new THREE.Vector4() },
  }
  readonly shadow: THREE.WebGLRenderTarget
  /** how far the clouds have moved since the shadow map was drawn */
  readonly shadowDrift = new THREE.Vector2()
  private readonly shadowFrom = new THREE.Vector2()
  /** true once a first panorama is on screen */
  ready = false
  private readonly shape: THREE.WebGL3DRenderTarget
  private readonly detail: THREE.WebGL3DRenderTarget
  private readonly noise = new Pass(NOISE_FRAG, { uZ: { value: 0 }, uDetail: { value: false } })
  private readonly march
  private readonly shade
  private readonly pano: { rt: THREE.WebGLRenderTarget; drift: THREE.Vector2 }[]
  /** texels a side of the noise the clouds are carved from */
  private readonly size3 = budget().cloudNoise
  private slice = 0
  private tile = 0
  private cycle = 0
  private back = 0
  private frame = 0
  private burst = 2
  private readonly drift = new THREE.Vector2()
  private readonly cirrus = new THREE.Vector2()
  private readonly lastLight = new THREE.Vector3()
  private lastCover = -1
  private lastDensity = -1
  /** cover of the newest finished panorama; reflections re-render when it moves on */
  shownCover = -1

  constructor(size: number) {
    const vol = (n: number, format: THREE.PixelFormat) => {
      const rt = new THREE.WebGL3DRenderTarget(n, n, n, { type: THREE.UnsignedByteType, format, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false })
      rt.texture.wrapS = rt.texture.wrapT = rt.texture.wrapR = THREE.RepeatWrapping
      return rt
    }
    this.shape = vol(this.size3, THREE.RGBAFormat); this.detail = vol(DETAIL, THREE.RGBAFormat)
    // Each user gets its own field parameters: a panorama keeps the ones it started with until its last tile.
    const field = () => ({
      uShape: { value: this.shape.texture }, uDetail: { value: this.detail.texture }, uLight: { value: new THREE.Vector3(0, 1, 0) },
      uLayer: { value: new THREE.Vector4() }, uDrift: { value: new THREE.Vector2() }, uSigma: { value: 0.02 },
    })
    this.pano = [0, 1, 2].map(() => {
      const rt = hdrTarget(size, size / 4, { wrapS: THREE.RepeatWrapping })
      return { rt, drift: new THREE.Vector2() }
    })
    this.march = new Pass(MARCH_FRAG, {
      ...field(), uCirrus: { value: 0 }, uFrame: { value: 0 }, uKeep: { value: 0 },
      uCirrusDrift: { value: new THREE.Vector2() }, uShift: { value: new THREE.Vector2() }, uPrev: { value: null as THREE.Texture | null },
    })
    this.shadow = hdrTarget(256, 256, { type: THREE.UnsignedByteType })
    this.shade = new Pass(SHADOW_FRAG, field())
    this.march.material.name = 'cloudMarch'; this.shade.material.name = 'cloudShadow'; this.noise.material.name = 'cloudNoise'
  }

  get noiseTexture(): THREE.Texture { return this.shape.texture }
  /** Forget the running panorama and march a fresh one quickly, e.g. after a jump in time or weather. */
  refresh() { this.tile = 0; this.burst = 2 }

  update(gl: THREE.WebGLRenderer, dt: number, light: THREE.Vector3) {
    if (this.slice < this.size3) { this.buildNoise(gl); return }
    // a jump cut in the weather cannot wait for the next panorama
    if (this.tile > 0 && Math.abs(look.cover - this.lastCover) + Math.abs(look.cloudDensity - this.lastDensity) * 0.3 > 0.12) this.refresh()
    // high winds follow the surface wind's heading, without its gusts
    const v = 5 + look.wind * 1.7
    this.drift.x -= 0.86 * v * dt; this.drift.y -= 0.5 * v * dt
    this.cirrus.x -= 21 * dt; this.cirrus.y -= 9 * dt

    if (this.tile === 0) this.begin(light)
    const n = this.burst > 0 ? budget().cloudTiles : 1
    this.drawTiles(gl, n)
    if (this.tile >= TILES) this.finish()

    if (this.frame++ % 3 === 0) {
      this.setField(this.shade.u, light)
      this.shadowFrom.copy(this.drift)
      this.shade.render(gl, this.shadow)
    }
    this.shadowDrift.copy(this.drift).sub(this.shadowFrom)

    const a = this.pano[(this.back + 1) % 3], b = this.pano[(this.back + 2) % 3], s = this.lookup.uCloudShift.value
    this.lookup.uCloudA.value = a.rt.texture; this.lookup.uCloudB.value = b.rt.texture
    this.lookup.uCloudMix.value.x = this.burst > 0 ? 1 : this.tile / TILES
    s.set(this.drift.x - a.drift.x, this.drift.y - a.drift.y, this.drift.x - b.drift.x, this.drift.y - b.drift.y)
  }

  private buildNoise(gl: THREE.WebGLRenderer) {
    for (let k = 0; k < budget().cloudSlices && this.slice < this.size3; k++, this.slice++) {
      this.noise.u.uDetail.value = false; this.noise.u.uZ.value = (this.slice + 0.5) / this.size3
      this.noise.render(gl, this.shape, this.slice)
      if (this.slice < DETAIL) {
        this.noise.u.uDetail.value = true; this.noise.u.uZ.value = (this.slice + 0.5) / DETAIL
        this.noise.render(gl, this.detail, this.slice)
      }
    }
  }
  private setField(u: { uLayer: { value: THREE.Vector4 }; uSigma: { value: number }; uDrift: { value: THREE.Vector2 }; uLight: { value: THREE.Vector3 } }, light: THREE.Vector3) {
    u.uLayer.value.set(look.cloudBase, look.cloudDepth, look.cover, look.cloudType)
    u.uSigma.value = 0.034 * look.cloudDensity
    u.uDrift.value.copy(this.drift)
    u.uLight.value.copy(light)
  }
  private begin(light: THREE.Vector3) {
    const u = this.march.u, prev = this.pano[(this.back + 2) % 3]
    this.setField(u, light)
    this.lookup.uCloudMix.value.y = look.cloudBase
    u.uCirrus.value = look.cirrus; u.uCirrusDrift.value.copy(this.cirrus); u.uFrame.value = this.cycle
    // Only average with the past while light and cover are steady, or the sky would lag behind the weather.
    const steady = this.cycle > 1 && this.burst === 0 && this.lastLight.dot(light) > 0.99995 && Math.abs(this.lastCover - look.cover) < 0.004
    u.uKeep.value = steady ? 0.6 : 0
    u.uPrev.value = prev.rt.texture
    this.pano[this.back].drift.copy(this.drift)
    u.uShift.value.copy(this.drift).sub(prev.drift)
    this.lastLight.copy(light); this.lastCover = look.cover; this.lastDensity = look.cloudDensity
  }
  private drawTiles(gl: THREE.WebGLRenderer, n: number) {
    const rt = this.pano[this.back].rt, w = rt.width / COLS, h = rt.height / ROWS
    rt.scissorTest = true
    for (let k = 0; k < n && this.tile < TILES; k++, this.tile++) {
      const x = this.tile % COLS, y = Math.floor(this.tile / COLS), x0 = Math.floor(x * w), y0 = Math.floor(y * h)
      rt.scissor.set(x0, y0, Math.ceil((x + 1) * w) - x0, Math.ceil((y + 1) * h) - y0)
      this.march.render(gl, rt)
    }
    rt.scissorTest = false
  }
  private finish() {
    this.back = (this.back + 1) % 3
    this.tile = 0; this.cycle++; this.shownCover = this.lastCover
    if (this.burst > 0) this.burst--
    this.ready = true
  }
  dispose() {
    this.shape.dispose(); this.detail.dispose(); this.shadow.dispose()
    for (const p of this.pano) p.rt.dispose()
    this.noise.dispose(); this.march.dispose(); this.shade.dispose()
  }
}
