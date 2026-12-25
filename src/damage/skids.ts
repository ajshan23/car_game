import * as THREE from 'three'
import { noiseTexture } from '@/cars/textures'
import { clock } from '@/core/loop'
import { sharedUniforms } from '@/core/shared'
import type { SurfaceType } from '@/core/types'

const MAX = 4096, STEP = 0.28, LIFE = 90
interface Track { x: number; y: number; z: number; sx: number; sz: number; k: number; on: boolean }

/** Tyre marks: one instanced ribbon for every wheel in the game. Neighbouring segments share their edge, so curves have no gaps. */
export class SkidMarks {
  private readonly a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4)
  private readonly b = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4)
  private readonly s = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4)
  private readonly t = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4)
  private readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshLambertMaterial>
  private readonly now = { value: 0 }
  private readonly tracks = new Map<string, Track[]>()
  private head = 0
  private lo = Infinity
  private hi = -1
  private used = 0

  constructor(scene: THREE.Scene) {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 0, 1, -1, 0, 1]), 3)); g.setIndex([0, 3, 1, 1, 3, 2])
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3))
    const all = { iA: this.a, iB: this.b, iS: this.s, iT: this.t }
    for (const [n, v] of Object.entries(all)) { v.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, v) }
    g.instanceCount = 0
    const m = new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uSkidNow: this.now, uSkidNoise: { value: noiseTexture() }, uWetness: sharedUniforms.uWetness })
      sh.vertexShader = 'attribute vec4 iA, iB, iS, iT; uniform float uSkidNow; varying vec4 vSkid; varying vec2 vSkidUv;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
        float e = position.z; vec4 end = mix( iA, iB, e ); vec2 sd = mix( iS.xy, iS.zw, e );
        vec3 transformed = end.xyz + vec3( sd.x, 0.0, sd.y ) * position.x;
        float old = clamp( ( uSkidNow - iT.x ) / ${LIFE.toFixed(1)}, 0.0, 1.0 );
        vSkid = vec4( end.w * ( 1.0 - old * old ), iT.y, iT.z, 0.0 ); vSkidUv = vec2( position.x, iT.w + e * ${STEP.toFixed(2)} );`)
      sh.fragmentShader = 'uniform sampler2D uSkidNoise; uniform float uWetness; varying vec4 vSkid; varying vec2 vSkidUv;\n' + sh.fragmentShader.replace('#include <color_fragment>', `
        vec3 grime = texture2D( uSkidNoise, vec2( vSkidUv.x * 0.09 + vSkid.z, vSkidUv.y * 0.35 ) ).rga; float ribs = 0.72 + 0.28 * smoothstep( 0.1, 0.35, abs( fract( vSkidUv.x * 2.0 + 0.25 ) - 0.5 ) );
        float edge = smoothstep( 1.0, 0.78, abs( vSkidUv.x ) );
        float sa = vSkid.x * edge * ribs * ( 0.45 + 0.9 * grime.r ) * ( 0.75 + 0.5 * grime.g );
        diffuseColor = vSkid.y < 0.5 ? vec4( vec3( 0.012 ), sa * ( 1.0 - 0.45 * uWetness ) ) : vSkid.y < 1.5 ? vec4( 0.05, 0.036, 0.022, sa ) : vec4( 0.11, 0.09, 0.07, sa * 0.8 );`)
    }
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1; this.mesh.receiveShadow = true; this.mesh.name = 'skid-marks'
    scene.add(this.mesh)
  }

  /** One wheel, once a frame. strength 0 lifts the pen. sx, sz: unit axle direction on the ground. */
  wheel(id: string, i: number, x: number, y: number, z: number, sx: number, sz: number, half: number, strength: number, surface: SurfaceType) {
    let set = this.tracks.get(id)
    if (!set) this.tracks.set(id, (set = Array.from({ length: 4 }, () => ({ x: 0, y: 0, z: 0, sx: 0, sz: 0, k: 0, on: false }))))
    const p = set[i]
    if (strength <= 0.02) { p.on = false; return }
    const d = Math.hypot(x - p.x, z - p.z)
    if (!p.on || d > 4) { p.x = x; p.y = y; p.z = z; p.sx = sx * half; p.sz = sz * half; p.k = 0; p.on = true; return }
    if (d < STEP) return
    const n = this.head, kind = surface === 'grass' ? 1 : surface === 'gravel' || surface === 'sand' ? 2 : 0, k = Math.min(0.92, strength)
    this.a.setXYZW(n, p.x, p.y + 0.012, p.z, p.k); this.b.setXYZW(n, x, y + 0.012, z, k)
    this.s.setXYZW(n, p.sx, p.sz, sx * half, sz * half); this.t.setXYZW(n, clock.time, kind, (i * 0.23 + id.length * 0.17) % 1, (n * STEP) % 64)
    this.head = (n + 1) % MAX; this.used = Math.min(MAX, Math.max(this.used, n + 1)); this.lo = Math.min(this.lo, n); this.hi = Math.max(this.hi, n)
    p.x = x; p.y = y; p.z = z; p.sx = sx * half; p.sz = sz * half; p.k = k
  }
  update() {
    this.now.value = clock.time
    if (this.hi < 0) return
    for (const v of [this.a, this.b, this.s, this.t]) { v.addUpdateRange(this.lo * 4, (this.hi - this.lo + 1) * 4); v.needsUpdate = true }
    this.mesh.geometry.instanceCount = this.used; this.lo = Infinity; this.hi = -1
  }
  forget(id: string) { this.tracks.delete(id) }
  clear() { this.used = this.head = 0; this.mesh.geometry.instanceCount = 0; this.tracks.clear() }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose() }
}
