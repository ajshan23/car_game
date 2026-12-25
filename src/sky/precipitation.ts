/** Rain, its splashes, drifting fog banks and blown leaves. All motion happens in vertex shaders inside a box that wraps around the camera. */
import * as THREE from 'three'
import { damp, smoothstep } from '@/core/rng'
import { runtime } from '@/core/runtime'
import type { Quality } from '@/core/types'
import { LAMP_HEIGHT, LAMP_STEP } from '@/world/highway/layout'
import { WAY_POOL, wayLamp } from '@/world/highway/light'
import { FOG_GLSL, fogUniforms, surfaceUniforms } from './chunks'
import { GROUND_GLSL, groundUniforms } from './ground'
import { light } from './lighting'
import { overlay, OVERLAY_DEPTH_GLSL } from './overlay'
import { look } from './weather'

const HASH = /* glsl */ `
vec3 h3(uint n) { uvec3 v = uvec3(n, n * 16807u + 7u, n * 48271u + 13u); v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return vec3(v) / 4294967295.0; }`
const LAMP = /* glsl */ `
uniform sampler2D uLampField; uniform vec4 uLampFieldP;
${WAY_POOL}
vec3 lampGlow(vec3 p) {
  if (uWayAt.w > 0.5) { vec2 w = wayPos(p.xz); return uWayLamp.rgb * wayPool(uWayLamp.w + w.x / ${LAMP_STEP.toFixed(4)}, w.y) * smoothstep(${(LAMP_HEIGHT + 2).toFixed(1)}, ${(LAMP_HEIGHT - 3).toFixed(1)}, p.y - uWayAt.z); }
  return uLampFieldP.rgb * textureLod(uLampField, p.xz * uLampFieldP.w + 0.5, 0.0).r * smoothstep(12.0, 5.0, p.y);
}`

const quad = (n: number) => {
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3))
  g.setIndex([0, 1, 2, 0, 2, 3])
  g.instanceCount = n
  return g
}
const shared = {
  uFall: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() }, uCamVel: { value: new THREE.Vector3() }, uClock: { value: 0 }, uRain: { value: 0 },
  uAmbient: { value: new THREE.Color() }, uKey: { value: new THREE.Color() }, uPixel: { value: 0.001 }, uAhead: { value: new THREE.Vector3() },
  /** world to player car, and its half size; rain keeps out of the cabin */
  uCar: { value: new THREE.Matrix4() }, uCarHalf: { value: new THREE.Vector3() },
}
function overlayMesh(count: number, vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.NormalBlending) {
  const m = new THREE.Mesh(quad(count), new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader, fragmentShader, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending,
    uniforms: { ...shared, ...overlay.uniforms, ...groundUniforms, uLampField: surfaceUniforms.uLampField, uLampFieldP: surfaceUniforms.uLampFieldP, uWayLamp: wayLamp, ...fogUniforms, ...uniforms },
  }))
  m.frustumCulled = false
  return m
}

const STREAK_VERT = /* glsl */ `
uniform vec3 uFall, uVel, uCamVel, uAhead, uCarHalf, uBox; uniform mat4 uCar; uniform float uPixel, uRain, uWidth, uShutter;
out vec2 vQ; out float vA; out vec3 vGlow;
${HASH}
${GROUND_GLSL}
${LAMP}
void main() {
  uint id = uint(gl_InstanceID); vec3 r = h3(id), q = h3(id + 90001u);
  float f = mix(0.86, 1.16, q.x);
  vec3 c = cameraPosition + uAhead, p = r * uBox + uFall * f;
  p = c + mod(p - c + uBox * 0.5, uBox) - uBox * 0.5;
  // a drop draws the line it travels, relative to a camera that is itself moving, while the shutter is open
  vec3 rel = (uVel * f - uCamVel) * uShutter; float len = length(rel); rel *= min(len, 2.4) / max(len, 1e-4);
  vec3 a = p, view = a - cameraPosition; float d = length(view);
  vec3 local = (uCar * vec4(p, 1.0)).xyz;
  bool cabin = all(lessThan(abs(local - vec3(0.0, uCarHalf.y, 0.0)), uCarHalf));
  float land = landingAt(p.xz);
  if (q.y > uRain || cabin || p.y < land || d < 0.35) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 side = normalize(cross(rel, view)); float w = uWidth * mix(0.7, 1.4, q.z), px = d * uPixel;
  vA = min(w / px, 1.0) * smoothstep(0.6, 2.4, d) * (1.0 - smoothstep(uBox.x * 0.36, uBox.x * 0.5, d));
  vec3 wp = a + rel * position.y + side * position.x * 2.0 * max(w, px);
  vQ = position.xy; vGlow = lampGlow(p);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`
const STREAK_FRAG = /* glsl */ `
in vec2 vQ; in float vA; in vec3 vGlow; layout(location = 0) out vec4 o;
uniform vec3 uAmbient, uKey; uniform float uOpacity;
${OVERLAY_DEPTH_GLSL}
void main() {
  if (clearance() < 0.0) discard;
  float a = vA * uOpacity * (1.0 - abs(vQ.x) * 2.0) * smoothstep(0.0, 0.25, vQ.y) * smoothstep(1.0, 0.6, vQ.y);
  // a drop is a tiny fisheye lens: it shows the sky upside down, plus sparks of nearby lamps
  o = vec4(uAmbient * 1.5 + uKey * 0.08 + vGlow * 1.3, a);
}`
const SPLASH_VERT = /* glsl */ `
uniform float uClock, uRain, uPixel; uniform vec3 uAhead; out vec2 vQ; out vec3 vGlow; flat out vec2 vL; flat out float vN;
${HASH}
${GROUND_GLSL}
${LAMP}
void main() {
  uint id = uint(gl_InstanceID); vec3 q = h3(id + 5000u);
  float rate = mix(3.2, 5.0, q.x), t = uClock * rate + q.y * 17.0, n = floor(t), life = t - n;
  vec3 r = h3(id * 131u + uint(n) * 7919u);
  // denser near the camera, where single splashes can be seen
  float ang = r.x * 6.2831853, rad = 26.0 * pow(r.y, 0.72);
  vec2 xz = cameraPosition.xz + uAhead.xz * 0.7 + vec2(cos(ang), sin(ang)) * rad;
  vec3 p = vec3(xz.x, landingAt(xz) + 0.004, xz.y); float d = distance(p, cameraPosition);
  if (q.z > uRain || d < 0.6) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float s = mix(0.04, 0.09, r.z);
  vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
  vec3 wp = p + right * position.x * 2.0 * s + vec3(0.0, position.y * s * 1.25, 0.0);
  vN = r.z * 13.0; vQ = vec2(position.x * 2.0, position.y); vL = vec2(life, min(1.0, s * 0.5 / (d * uPixel))); vGlow = lampGlow(p);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`
const SPLASH_FRAG = /* glsl */ `
in vec2 vQ; in vec3 vGlow; flat in vec2 vL; flat in float vN; layout(location = 0) out vec4 o; uniform vec3 uAmbient, uKey;
${OVERLAY_DEPTH_GLSL}
void main() {
  if (clearance() < -0.05) discard;
  float t = vL.x, x = abs(vQ.x), y = vQ.y;
  // a puff of spray that spreads as it fades, beads flung out of it; soft, because it lasts only a few frames
  float g = 0.2 + 0.5 * sqrt(t), puff = exp(-x * x / (g * g) * 2.6) * exp(-y * (3.4 + 5.0 * t)) * smoothstep(0.0, 0.05, y + 0.02);
  float s1 = vN * 6.2831, r = g; vec2 b = vec2(vQ.x - r * 1.25 * sin(s1), y - (0.25 + 1.5 * t - 1.9 * t * t)), b2 = vec2(vQ.x + r * 0.9 * sin(s1 + 1.0), y - (0.2 + 2.1 * t - 2.4 * t * t)), b3 = vec2(vQ.x - r * 0.5 * sin(s1 + 2.6), y - (0.15 + 2.6 * t - 2.8 * t * t));
  float bead = smoothstep(0.13, 0.0, length(b)) + smoothstep(0.11, 0.0, length(b2)) + smoothstep(0.10, 0.0, length(b3));
  float a = (puff * 0.75 + bead * 0.8) * (1.0 - t * t) * vL.y;
  o = vec4(uAmbient * 1.25 + uKey * 0.1 + vGlow, clamp(a, 0.0, 1.0) * 0.3);
}`
const BANK_VERT = /* glsl */ `
uniform vec3 uDrift; uniform float uBanks; out vec2 vQ; out vec3 vP; flat out vec3 vR; out float vW;
${HASH}
${GROUND_GLSL}
void main() {
  uint id = uint(gl_InstanceID); vec3 r = h3(id + 77u), q = h3(id + 1077u); const float B = 190.0;
  vec2 c = cameraPosition.xz, xz = r.xy * B + uDrift.xz * mix(0.7, 1.3, q.x); xz = c + mod(xz - c + B * 0.5, B) - B * 0.5;
  vec3 p = vec3(xz.x, groundAt(xz) - 0.6, xz.y); float w = mix(26.0, 52.0, q.y), h = mix(4.0, 9.0, q.z);
  vec3 to = p - cameraPosition; to.y = 0.0; float d = length(to); vec3 right = normalize(vec3(-to.z, 0.0, to.x));
  p += right * position.x * w + vec3(0.0, position.y * h, 0.0);
  vQ = vec2(position.x * 2.0, position.y); vP = p; vR = vec3(r.z * 40.0, w, h); vW = smoothstep(4.0, 22.0, d) * (1.0 - smoothstep(B * 0.36, B * 0.5, d));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`
const BANK_FRAG = /* glsl */ `
precision highp sampler3D;
in vec2 vQ; in vec3 vP; flat in vec3 vR; in float vW; layout(location = 0) out vec4 o; uniform float uBanks, uClock; uniform sampler3D uNoise;
uniform vec4 uAtmAmb, uAtmSun, uAtmDir, uAtmDen, uAtmBank;
${FOG_GLSL}
${OVERLAY_DEPTH_GLSL}
void main() {
  vec3 q = vec3(vQ.x * vR.y * 0.5, vQ.y * vR.z, uClock * 0.25 + vR.x);
  float n = textureLod(uNoise, q * vec3(0.012, 0.03, 0.012), 0.0).b * 0.62 + textureLod(uNoise, q * vec3(0.04, 0.085, 0.03) + 0.3, 0.0).b * 0.38;
  float shape = (1.0 - vQ.x * vQ.x) * smoothstep(1.0, 0.15, vQ.y + 0.35 * (1.0 - n));
  float a = smoothstep(0.42, 0.8, n) * shape * vW * clamp(clearance() * 0.16, 0.0, 1.0);
  vec3 dir = normalize(vP - cameraPosition);
  o = vec4(atmInscatter(dir) * 1.06, a * uBanks);
}`

const LEAVES = 170
/** Leaves are lit, shadow-receiving geometry in the main scene; only their vertices are special. */
function makeLeaves(u: Record<string, THREE.IUniform>) {
  const g = new THREE.InstancedBufferGeometry()
  // two triangles folded along the midrib, pointed at both ends
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, -1, 0.42, 0.14, -0.1, 0, 0, 1, -0.42, 0.14, -0.1]), 3))
  g.setIndex([0, 1, 2, 0, 2, 3])
  g.computeVertexNormals()
  g.instanceCount = LEAVES
  const m = new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, groundUniforms)
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      uniform vec3 uBlown; uniform float uClock, uLeaves; varying vec3 vLeaf;
      ${HASH}
      ${GROUND_GLSL}
      vec3 leafAt; mat3 leafRot; float leafSize;
      void leaf() {
        uint id = uint(gl_InstanceID); vec3 r = h3(id + 300u), q = h3(id + 8300u); const vec3 B = vec3(56.0, 10.0, 56.0);
        float t = uClock, ph = q.x * 6.28;
        vec3 p = r * B + vec3(uBlown.x, 0.0, uBlown.z) * mix(0.5, 1.1, q.y) + vec3(sin(t * 1.1 + ph), 0.0, cos(t * 0.8 + ph * 2.0)) * 0.7;
        p.xz = cameraPosition.xz + mod(p.xz - cameraPosition.xz + B.xz * 0.5, B.xz) - B.xz * 0.5;
        float y = mod(r.y * B.y - uBlown.y * mix(0.7, 1.3, q.z) + 0.5 * sin(t * 1.7 + ph), B.y) - 3.0, down = step(y, 0.0);
        p.y = groundAt(p.xz) + max(y, 0.0) + 0.025;
        // tumbling in the air, skittering flat along the ground
        vec3 a = vec3(t * mix(1.5, 4.0, q.x) + ph, t * mix(0.8, 2.6, q.y), ph) * (1.0 - down * vec3(0.97, 0.6, 0.0)) ;
        a.x = mix(a.x, 0.25 * sin(t * 5.0 + ph), down);
        vec3 c = cos(a), s = sin(a);
        leafRot = mat3(1, 0, 0, 0, c.x, s.x, 0, -s.x, c.x) * mat3(c.y, 0, -s.y, 0, 1, 0, s.y, 0, c.y);
        leafSize = mix(0.035, 0.075, r.z) * step(h3(id + 555u).x, uLeaves); leafAt = p;
        vLeaf = mix(mix(vec3(0.42, 0.19, 0.035), vec3(0.50, 0.32, 0.05), q.y), vec3(0.17, 0.19, 0.04), step(0.72, q.z));
      }`)
      .replace('#include <beginnormal_vertex>', 'leaf(); vec3 objectNormal = leafRot * normal;')
      .replace('#include <begin_vertex>', 'vec3 transformed = leafRot * (position * leafSize) + leafAt;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLeaf;').replace('#include <color_fragment>', 'diffuseColor.rgb = vLeaf;')
  }
  const mesh = new THREE.Mesh(g, m)
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  return mesh
}

const COUNTS: Record<Quality, [near: number, far: number, splash: number, banks: number]> = { low: [4000, 1500, 400, 0], medium: [8000, 4000, 1200, 14], high: [15000, 9000, 2400, 30], ultra: [22000, 14000, 3600, 40] }

export class Precipitation {
  readonly leaves: THREE.Mesh
  private readonly near: THREE.Mesh
  private readonly far: THREE.Mesh
  private readonly splash: THREE.Mesh
  private readonly banks: THREE.Mesh
  private readonly blown = { uBlown: { value: new THREE.Vector3() }, uClock: shared.uClock, uLeaves: { value: 0 } }
  private readonly bank = { uDrift: { value: new THREE.Vector3() }, uBanks: { value: 0 } }
  private readonly prev = new THREE.Vector3()
  private first = true
  constructor(quality: Quality, noise: THREE.Texture) {
    const [n, f, s, b] = COUNTS[quality]
    this.near = overlayMesh(n, STREAK_VERT, STREAK_FRAG, { uBox: { value: new THREE.Vector3(30, 15, 30) }, uWidth: { value: 0.0022 }, uShutter: { value: 1 / 40 }, uOpacity: { value: 0.72 } })
    this.far = overlayMesh(f, STREAK_VERT, STREAK_FRAG, { uBox: { value: new THREE.Vector3(110, 40, 110) }, uWidth: { value: 0.016 }, uShutter: { value: 1 / 15 }, uOpacity: { value: 0.26 } })
    this.splash = overlayMesh(s, SPLASH_VERT, SPLASH_FRAG, {})
    this.banks = overlayMesh(b, BANK_VERT, BANK_FRAG, { ...this.bank, uNoise: { value: noise } })
    this.banks.renderOrder = 0; this.far.renderOrder = 1; this.splash.renderOrder = 2; this.near.renderOrder = 3
    overlay.scene.add(this.banks, this.far, this.splash, this.near)
    this.leaves = makeLeaves(this.blown)
  }
  update(camera: THREE.PerspectiveCamera, dt: number, pixel: number) {
    const e = runtime.env, u = shared
    if (dt > 0) {
      u.uCamVel.value.subVectors(camera.position, this.prev).divideScalar(dt)
      // a cut is not a movement
      if (this.first || u.uCamVel.value.lengthSq() > 150 * 150) u.uCamVel.value.set(0, 0, 0)
    }
    this.prev.copy(camera.position); this.first = false
    u.uClock.value = (u.uClock.value + dt) % 3600
    u.uRain.value = e.rain; u.uPixel.value = pixel
    u.uVel.value.set(e.windX * 0.75, -8.6, e.windZ * 0.75)
    u.uFall.value.addScaledVector(u.uVel.value, dt)
    camera.getWorldDirection(u.uAhead.value).multiplyScalar(9); u.uAhead.value.y *= 0.4
    u.uAmbient.value.copy(light.ambient); u.uKey.value.copy(light.key)
    const f = 1 + e.flash * 6
    u.uAmbient.value.multiplyScalar(f)
    const p = runtime.player
    if (p) {
      u.uCar.value.compose(p.position, p.quaternion, ONE).invert()
      const d = p.spec.dims
      u.uCarHalf.value.set(d.width / 2 + 0.05, d.height / 2 + 0.06, d.length / 2 + 0.1)
    } else u.uCarHalf.value.set(0, 0, 0)
    this.near.visible = this.far.visible = this.splash.visible = e.rain > 0.01

    const bank = smoothstep(0.0015, 0.009, look.fog)
    this.bank.uBanks.value = bank * 0.8
    this.bank.uDrift.value.x += e.windX * 0.7 * dt; this.bank.uDrift.value.z += e.windZ * 0.7 * dt
    this.banks.visible = bank > 0.01 && (this.banks.geometry as THREE.InstancedBufferGeometry).instanceCount > 0

    const b = this.blown.uBlown.value, w = Math.hypot(e.windX, e.windZ)
    b.x += e.windX * 0.8 * dt; b.z += e.windZ * 0.8 * dt; b.y += (0.7 + 0.12 * w * Math.max(0, Math.sin(u.uClock.value * 0.7))) * dt
    this.blown.uLeaves.value = damp(this.blown.uLeaves.value, look.leaves * smoothstep(0.5, 6, w) * (1 - 0.7 * e.rain), 0.4, dt)
    this.leaves.visible = this.blown.uLeaves.value > 0.01
  }
  dispose() {
    for (const m of [this.near, this.far, this.splash, this.banks]) { overlay.scene.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose() }
    this.leaves.geometry.dispose(); (this.leaves.material as THREE.Material).dispose()
  }
}
const ONE = new THREE.Vector3(1, 1, 1)
