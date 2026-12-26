import * as THREE from 'three'
import { sharedUniforms } from '@/core/shared'
import { runtime } from '@/core/runtime'
import { smoothstep } from '@/core/rng'
import type { VehicleState } from '@/core/types'
import { arena, surfaceHeight } from '@/world/layout'
import type { CarVisual } from './CarVisual'
import { P } from './parts'

/**
 * Light that leaves the car. The player gets one real spot light with a low-beam pattern, on weak machines not even that; everyone else gets a pool painted on the
 * road, a faint shaft in rain and fog, and flares, all instanced: three draw calls for the whole street.
 */
const MAX_POOLS = 64, MAX_FLARES = 420

/** Low beam: flat cut-off, kinked up towards the kerb, two hot spots. One canvas per combination of working lamps. */
function beamTexture(left: boolean, right: boolean): THREE.CanvasTexture {
  const N = 256, c = document.createElement('canvas'); c.width = c.height = N
  const x = c.getContext('2d')!, img = x.createImageData(N, N)
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = (i / (N - 1)) * 2 - 1, v = (j / (N - 1)) * 2 - 1
    const cut = 0.015 - Math.max(0, u) * 0.16, below = smoothstep(cut - 0.02, cut + 0.05, v)
    const spot = (cx: number) => Math.exp(-(((u - cx) / 0.3) ** 2) - ((v - 0.12) / 0.13) ** 2) + 0.36 * Math.exp(-(((u - cx * 1.6) / 0.62) ** 2) - ((v - 0.3) / 0.34) ** 2)
    const s = below * ((left ? spot(-0.13) : 0) + (right ? spot(0.13) : 0)) * smoothstep(1, 0.8, Math.hypot(u, v)), o = (j * N + i) * 4
    img.data[o] = Math.min(255, s * 200); img.data[o + 1] = Math.min(255, s * 196); img.data[o + 2] = Math.min(255, s * 184); img.data[o + 3] = 255
  }
  x.putImageData(img, 0, 0)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace
  return t
}

const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3(), _m = new THREE.Matrix4(), _c = new THREE.Color()

export class CarLamps {
  readonly spot = new THREE.SpotLight('#fff1dc', 0, 95, 0.62, 0.35, 1.5)
  private readonly beams = [null, beamTexture(true, false), beamTexture(false, true), beamTexture(true, true)]
  private readonly pools: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly shafts: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  private readonly flares: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly shadow: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private np = 0; private nf = 0; private ns = 0

  /** @param beam give the player a real light; without one it gets a painted pool like everybody else */
  constructor(private readonly root: THREE.Group, private readonly beam: boolean) {
    // in the scene from the start: adding a light later would recompile every material
    this.spot.map = this.beams[3]; this.spot.castShadow = false
    if (beam) root.add(this.spot, this.spot.target)
    const add = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } as const
    const inst = <G extends THREE.BufferGeometry>(g: G, m: THREE.ShaderMaterial, n: number, order: number) => {
      const i = new THREE.InstancedMesh(g, m, n); i.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3)
      i.instanceMatrix.setUsage(THREE.DynamicDrawUsage); i.instanceColor.setUsage(THREE.DynamicDrawUsage); i.frustumCulled = false; i.renderOrder = order; i.count = 0; root.add(i); return i
    }
    const vert = 'varying vec2 vQ; varying vec3 vC; varying float vZ; void main() { vQ = uv * 2.0 - 1.0; vC = instanceColor; vec4 mv = modelViewMatrix * instanceMatrix * vec4( position, 1.0 ); vZ = -mv.z; gl_Position = projectionMatrix * mv; }'
    this.pools = inst(new THREE.PlaneGeometry(1, 1, 1, 6).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      ...add, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, vertexShader: vert,
      // two overlapping lobes that start at the bumper and run out down the road; vC.r scales, vC.g / vC.b switch the left / right lamp
      fragmentShader: `varying vec2 vQ; varying vec3 vC; varying float vZ; void main() { float d = vQ.y * -0.5 + 0.5; float w = 0.1 + d * 0.62, a = vQ.x + 0.13, b = vQ.x - 0.13;
        float s = vC.g * exp( -a * a / ( w * w ) ) + vC.b * exp( -b * b / ( w * w ) ); s *= smoothstep( 0.0, 0.1, d ) * exp( -d * 3.4 ) * smoothstep( 1.0, 0.55, d ) * smoothstep( 1.0, 0.7, abs( vQ.x ) );
        gl_FragColor = vec4( vec3( 1.0, 0.93, 0.82 ) * s * vC.r * smoothstep( 260.0, 160.0, vZ ), 1.0 ); }`,
    }), MAX_POOLS, 1)
    const cone = new THREE.CylinderGeometry(0.06, 1, 1, 12, 1, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2)
    this.shafts = inst(cone, new THREE.ShaderMaterial({
      ...add, side: THREE.DoubleSide, uniforms: { uRain: sharedUniforms.uRain },
      vertexShader: 'varying float vD, vE; varying vec3 vC; void main() { vD = position.z; vC = instanceColor; vec4 mv = modelViewMatrix * instanceMatrix * vec4( position, 1.0 ); vec3 n = normalize( ( modelViewMatrix * instanceMatrix * vec4( normal, 0.0 ) ).xyz ); vE = abs( dot( n, normalize( mv.xyz ) ) ); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying float vD, vE; varying vec3 vC; void main() { gl_FragColor = vec4( vC * pow( vE, 2.2 ) * exp( -vD * 3.2 ) * smoothstep( 1.0, 0.7, vD ), 1.0 ); }',
    }), MAX_POOLS * 2, 4)
    this.flares = inst(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      ...add, vertexShader: `varying vec2 vQ; varying vec3 vC; void main() { vQ = uv * 2.0 - 1.0; vC = instanceColor; vec4 mv = modelViewMatrix * vec4( instanceMatrix[3].xyz, 1.0 ); float s = instanceMatrix[0][0]; s = max( s, -mv.z * 0.0045 );
        mv.xyz *= 1.0 - 0.18 / max( length( mv.xyz ), 0.5 ); mv.xy += position.xy * s; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: 'varying vec2 vQ; varying vec3 vC; void main() { float r = length( vQ ); if ( r > 1.0 ) discard; float g = exp( -r * r * 9.0 ) + 0.07 * ( 1.0 - r ) * ( 1.0 - r ); gl_FragColor = vec4( vC * g, 1.0 ); }',
    }), MAX_FLARES, 5)
    this.shadow = inst(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, vertexShader: vert,
      // occlusion under the floor: strongest between the wheels, gone a hand's width outside the body
      fragmentShader: 'varying vec2 vQ; varying vec3 vC; varying float vZ; void main() { vec2 q = abs( vQ ); float d = length( max( q - vec2( 0.62, 0.74 ), 0.0 ) / vec2( 0.38, 0.26 ) ); gl_FragColor = vec4( 0.0, 0.0, 0.0, vC.r * smoothstep( 1.0, 0.0, d ) * smoothstep( 220.0, 120.0, vZ ) ); }',
    }), MAX_POOLS, 0)
  }
  begin() { this.np = this.nf = this.ns = 0 }

  private flare(vis: CarVisual, part: number, glow: number, r: number, g: number, b: number, size: number, dir: number, cam: THREE.Vector3) {
    if (glow < 0.4 || this.nf >= MAX_FLARES || vis.hidden[part] || vis.uniforms.uPart.value[part * 4 + 2] > 0.5) return
    const at = vis.asset.glare[part], n = dir > 0 && size > 0.6 ? Math.min(1, at.length) : vis.group.position.distanceToSquared(cam) < 1600 ? at.length : Math.min(1, at.length)
    size *= n > 1 ? 0.62 : 1
    for (let i = 0; i < n && this.nf < MAX_FLARES; i++) {
      _v.copy(at[i]).applyMatrix4(vis.group.matrixWorld)
      // lamps throw their light forwards: a flare only blinds you from in front
      _u.copy(cam).sub(_v); const l = _u.length(), face = Math.max(0, (_u.dot(_f) * dir) / l)
      if (face < 0.05) return
      const k = (glow * Math.pow(face, dir > 0 && size > 0.6 ? 2.5 : 1.2)) / Math.sqrt(n)
      _m.makeScale(size, size, size).setPosition(_v); this.flares.setMatrixAt(this.nf, _m); this.flares.setColorAt(this.nf++, _c.setRGB(r * k, g * k, b * k))
    }
  }

  add(v: VehicleState, vis: CarVisual, dist: number, player: boolean) {
    if (dist > 300) return
    vis.group.updateMatrixWorld()
    const env = runtime.env, a = vis.asset, p = vis.pose, cam = runtime.camera.position, y = surfaceHeight(v.position.x, v.position.z), lift = v.position.y - y
    _f.set(0, 0, 1).applyQuaternion(v.quaternion)
    const brk = vis.uniforms.uPart.value, okL = brk[P.Light_Head_L * 4 + 2] < 0.5 ? 1 : 0, okR = brk[P.Light_Head_R * 4 + 2] < 0.5 ? 1 : 0, dark = 0.12 + 0.88 * env.night
    // The streets are level enough for flat quads. On the highway's hills one end of them would be under the road, so there they follow the car.
    const climb = arena.highway ? THREE.MathUtils.clamp(_f.y, -0.08, 0.08) : 0
    if (this.ns < MAX_POOLS && lift < 1.2 && dist < 220) {
      _m.makeBasis(_u.set(_f.z, 0, -_f.x).normalize().multiplyScalar((a.max.x - a.min.x) * 1.02), _v.set(0, 1, 0), _c3.set(_f.x, 0, _f.z).normalize().setY(climb).multiplyScalar((a.max.z - a.min.z) * 0.98))
      _m.setPosition(v.position.x + _f.x * (a.max.z + a.min.z) / 2, v.position.y + 0.016 - Math.max(0, lift), v.position.z + _f.z * (a.max.z + a.min.z) / 2)
      this.shadow.setMatrixAt(this.ns, _m); this.shadow.setColorAt(this.ns++, _c.setRGB(0.34 * (1 - lift / 1.2) * (v.upsideDown ? 0.6 : 1), 0, 0))
    }
    const on = p.head / 15
    if (player && this.beam) {
      this.spot.map = this.beams[okL + okR * 2] ?? this.beams[3]
      this.spot.intensity = on > 0.3 && okL + okR ? 520 * on : 0
      this.spot.position.set(0, a.max.y * 0.56, a.max.z - 0.25).applyMatrix4(vis.group.matrixWorld)
      this.spot.target.position.set(0, a.max.y * 0.56 - 1.35, a.max.z + 24).applyMatrix4(vis.group.matrixWorld)
    } else if (on > 0.3 && okL + okR && this.np < MAX_POOLS && lift < 1 && dist < 260) {
      const len = 24, w = 11, ahead = a.max.z + len / 2
      const cx = v.position.x + _f.x * ahead, cz = v.position.z + _f.z * ahead, cy = surfaceHeight(cx, cz)
      _m.makeBasis(_u.set(_f.z, 0, -_f.x).normalize().multiplyScalar(w), _v.set(0, 1, 0), _c3.set(_f.x, 0, _f.z).normalize().setY(arena.highway ? (cy - y) / ahead : 0).multiplyScalar(len))
      _m.setPosition(cx, cy + 0.03, cz)
      // seen from inside, with the car right behind the camera, a pool at full strength would white out the whole picture
      const inside = player ? 0 : smoothstep(-2, 6, _u.copy(cam).sub(v.position).dot(_f)) * smoothstep(48, 26, dist)
      this.pools.setMatrixAt(this.np, _m); this.pools.setColorAt(this.np++, _c.setRGB((player ? 0.3 : 0.5) * on * dark * (1 - 0.35 * env.wetness) * (1 - 0.78 * inside), okL, okR))
    }
    if (dist > 230) return
    const haze = 0.4 + env.fog + env.rain * 0.6, h = p.head * 0.36 * dark
    this.flare(vis, P.Light_Head_L, h, 1, 0.94, 0.85, 0.95 * haze + 0.3, 1, cam); this.flare(vis, P.Light_Head_R, h, 1, 0.94, 0.85, 0.95 * haze + 0.3, 1, cam)
    const t = (p.tail * 0.5 + p.brake) * 0.16 * dark; this.flare(vis, P.Light_Tail_L, t, 1, 0.05, 0.03, 0.42, -1, cam); this.flare(vis, P.Light_Tail_R, t, 1, 0.05, 0.03, 0.42, -1, cam)
    const s = 0.42 * dark
    this.flare(vis, P.Light_Indicator_FL, p.indL * s, 1, 0.42, 0.04, 0.4, 1, cam); this.flare(vis, P.Light_Indicator_FR, p.indR * s, 1, 0.42, 0.04, 0.4, 1, cam)
    this.flare(vis, P.Light_Indicator_RL, p.indL * s, 1, 0.42, 0.04, 0.4, -1, cam); this.flare(vis, P.Light_Indicator_RR, p.indR * s, 1, 0.42, 0.04, 0.4, -1, cam)
  }
  /** Visible beams only where there is something in the air to scatter them. */
  shaft(vis: CarVisual) {
    const env = runtime.env, k = env.night * (env.fog * 0.9 + env.rain * 0.5) * (vis.pose.head / 15)
    if (k < 0.12) return
    for (const part of [P.Light_Head_L, P.Light_Head_R]) {
      if (this.shafts.count >= MAX_POOLS * 2 || vis.uniforms.uPart.value[part * 4 + 2] > 0.5 || vis.hidden[part]) continue
      const q = vis.asset.parts[part]; if (!q.present) continue
      _m.makeRotationX(0.045).scale(_v.set(1.7, 1.1, 13)).setPosition((q.min.x + q.max.x) / 2, (q.min.y + q.max.y) / 2, q.max.z).premultiply(vis.group.matrixWorld)
      this.shafts.setMatrixAt(this.shafts.count, _m); this.shafts.setColorAt(this.shafts.count++, _c.setRGB(0.3 * k, 0.28 * k, 0.25 * k))
    }
  }
  resetShafts() { this.shafts.count = 0 }
  end(hasPlayer: boolean) {
    if (!hasPlayer) this.spot.intensity = 0
    this.pools.count = this.np; this.flares.count = this.nf; this.shadow.count = this.ns
    for (const m of [this.pools, this.flares, this.shadow, this.shafts]) { m.visible = m.count > 0; if (m.count) { m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true } }
  }
  dispose() {
    for (const m of [this.pools, this.flares, this.shadow, this.shafts]) { m.removeFromParent(); m.geometry.dispose(); m.material.dispose(); m.dispose() }
    this.beams.forEach((b) => b?.dispose()); this.spot.dispose(); this.root.remove(this.spot, this.spot.target)
  }
}
const _c3 = new THREE.Vector3()
