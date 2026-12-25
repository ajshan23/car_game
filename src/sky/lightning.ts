/** Lightning: branching channels, the strobing return strokes, and the light they throw on cloud and street. */
import * as THREE from 'three'
import { events } from '@/core/events'
import { clamp } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { overlay, OVERLAY_DEPTH_GLSL } from './overlay'
import { look } from './weather'

const MAX_SEG = 420

const VERT = /* glsl */ `
in vec3 aFrom, aTo; in vec2 aPower; uniform float uPixel; out vec2 vQ; flat out float vP;
void main() {
  vec3 p = mix(aFrom, aTo, position.y), view = p - cameraPosition; float d = length(view), w = max(aPower.x * 9.0, d * uPixel * (3.0 + 8.0 * aPower.x));
  vec3 side = normalize(cross(aTo - aFrom, view));
  vQ = vec2(position.x * 2.0, position.y); vP = aPower.x;
  gl_Position = projectionMatrix * viewMatrix * vec4(p + side * position.x * w * 2.0, 1.0);
}`
const FRAG = /* glsl */ `
in vec2 vQ; flat in float vP; uniform float uLevel; layout(location = 0) out vec4 o;
${OVERLAY_DEPTH_GLSL}
void main() {
  // the clear sky test: buildings and hills hide a channel, sky at the far plane does not
  float gap = clearance(), sky = step(0.9999, texture(uDepth, gl_FragCoord.xy / uRes).r);
  if (gap < 0.0 && sky < 0.5) discard;
  float x = abs(vQ.x), core = smoothstep(0.24, 0.08, x), halo = exp(-x * x * 7.0) * (1.0 - x);
  o = vec4((vec3(0.85, 0.9, 1.0) * core * 46.0 + vec3(0.42, 0.5, 1.0) * halo * 3.2) * uLevel * vP, 0.0);
}`

export class Lightning {
  /** towards the strike, w = brightness of the clouds around it */
  readonly bolt = new THREE.Vector4(0, 0, 1, 0)
  private readonly mesh: THREE.Mesh
  private readonly from = new Float32Array(MAX_SEG * 3)
  private readonly to = new Float32Array(MAX_SEG * 3)
  private readonly power = new Float32Array(MAX_SEG * 2)
  private readonly level = { value: 0 }
  private n = 0
  private wait = 3
  private age = 99
  private strength = 0
  private readonly strokes = new Float32Array(4)
  private visibleBolt = false
  constructor(pixel: THREE.IUniform) {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    g.setAttribute('aFrom', new THREE.InstancedBufferAttribute(this.from, 3).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('aTo', new THREE.InstancedBufferAttribute(this.to, 3).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('aPower', new THREE.InstancedBufferAttribute(this.power, 2).setUsage(THREE.DynamicDrawUsage))
    g.instanceCount = 0
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...overlay.uniforms, uPixel: pixel, uLevel: this.level },
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }))
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = -1
    overlay.scene.add(this.mesh)
  }
  update(camera: THREE.Camera, dt: number) {
    if (look.lightning > 0.05) {
      this.wait -= (dt * look.lightning) / 60
      if (this.wait <= 0) { this.wait = -Math.log(1 - Math.random() * 0.98); this.strike(camera) }
    }
    const e = runtime.env
    if (this.age > 1.6) { if (e.flash !== 0) { e.flash = 0; this.bolt.w = 0; this.mesh.visible = false } return }
    this.age += dt
    // each return stroke jumps up and decays; the channel itself glows between them
    let f = 0
    for (let i = 0; i < 4; i++) { const t = this.age - this.strokes[i]; if (t >= 0) f = Math.max(f, Math.exp(-t * 13) * (1 - 0.16 * i)) }
    e.flash = clamp(f * this.strength, 0, 1)
    this.bolt.w = f * (0.35 + 0.65 * this.strength) * 2.6
    this.level.value = Math.max(f, Math.exp(-this.age * 4) * 0.12)
    this.mesh.visible = this.visibleBolt && this.age < 0.9
  }
  /** Somewhere around the map, more often than not where the camera is looking. */
  strike(camera: THREE.Camera, distance = 380 + 2900 * Math.random() ** 1.3) {
    camera.getWorldDirection(dir)
    const a = Math.atan2(dir.z, dir.x) + (Math.random() < 0.6 ? (Math.random() - 0.5) * 1.3 : Math.random() * 6.283)
    const x = camera.position.x + Math.cos(a) * distance, z = camera.position.z + Math.sin(a) * distance
    this.strength = clamp(1.15 - distance / 3600, 0.22, 1)
    this.visibleBolt = Math.random() < 0.72
    this.n = 0
    if (this.visibleBolt) {
      const top = look.cloudBase + 120
      this.channel(x + (Math.random() - 0.5) * 420, top, z + (Math.random() - 0.5) * 420, x, 0, z, 1, 0)
      const g = this.mesh.geometry as THREE.InstancedBufferGeometry
      g.instanceCount = this.n
      g.attributes.aFrom.needsUpdate = g.attributes.aTo.needsUpdate = g.attributes.aPower.needsUpdate = true
    }
    this.strokes[0] = 0
    for (let i = 1; i < 4; i++) this.strokes[i] = Math.random() < 0.75 ? this.strokes[i - 1] + 0.05 + Math.random() * 0.16 : 1e9
    this.age = 0
    this.bolt.set(Math.cos(a) * 0.94, 0.34, Math.sin(a) * 0.94, 0)
    events.emit('lightning', { distance, intensity: this.strength })
  }
  /** A crooked line of segments; side branches leave it downwards, thinner each time. */
  private channel(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, power: number, depth: number) {
    const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0), steps = clamp(Math.round(len / (depth ? 26 : 17)), 5, depth ? 22 : 90)
    let px = x0, py = y0, pz = z0, ox = 0, oz = 0
    for (let i = 1; i <= steps && this.n < MAX_SEG; i++) {
      const t = i / steps, pin = Math.sin(Math.PI * Math.min(1, t * (depth ? 0.5 : 1)))
      // two scales of wander: slow drift and sharp kinks
      ox = ox * 0.86 + (Math.random() - 0.5) * len * 0.055; oz = oz * 0.86 + (Math.random() - 0.5) * len * 0.055
      const kx = (Math.random() - 0.5) * len * 0.018, kz = (Math.random() - 0.5) * len * 0.018
      const x = x0 + (x1 - x0) * t + (ox + kx) * (0.35 + 0.65 * pin), y = y0 + (y1 - y0) * t, z = z0 + (z1 - z0) * t + (oz + kz) * (0.35 + 0.65 * pin)
      const o = this.n * 3, w = power * (depth ? 1 - 0.85 * t : 1)
      this.from[o] = px; this.from[o + 1] = py; this.from[o + 2] = pz; this.to[o] = x; this.to[o + 1] = y; this.to[o + 2] = z
      this.power[this.n * 2] = w
      this.n++
      if (depth < 3 && t < 0.86 && Math.random() < (depth ? 0.1 : 0.15)) {
        const r = len * (0.12 + 0.3 * Math.random()) * (1 - t * 0.5), a = Math.random() * 6.283
        this.channel(x, y, z, x + Math.cos(a) * r * 0.75, y - r * (0.5 + 0.5 * Math.random()), z + Math.sin(a) * r * 0.75, w * (0.28 + 0.25 * Math.random()), depth + 1)
      }
      px = x; py = y; pz = z
    }
  }
  dispose() { overlay.scene.remove(this.mesh); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); runtime.env.flash = 0 }
}
const dir = new THREE.Vector3()
