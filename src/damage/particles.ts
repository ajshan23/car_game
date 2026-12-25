import * as THREE from 'three'
import { noiseTexture } from '@/cars/textures'
import { clock } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { fogUniforms } from '@/sky/chunks'
import { light } from '@/sky/lighting'
import { overlay, OVERLAY_DEPTH_GLSL } from '@/sky/overlay'

export const enum Fx { Smoke, Spark, Flame, Chip, Spray }
const STRIDE = 20

/**
 * Pooled particles whose motion is solved in the vertex shader from their birth state: position under drag, wind and gravity is a
 * closed formula, so the CPU touches a particle once, when it is born. The oldest one makes room when the pool is full.
 * They are drawn over the resolved picture with the scene depth at hand, so smoke fades softly into whatever it drifts through.
 */
export class ParticlePool {
  private readonly data: Float32Array
  private readonly buffer: THREE.InstancedInterleavedBuffer
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly over: THREE.Mesh
  private readonly plain: THREE.Mesh
  private readonly uniforms
  private head = 0
  private lo = Infinity
  private hi = -1
  private aliveUntil = 0
  /** drawn empty for the first frames so its shader is compiled long before the first crash */
  private warm = 8

  constructor(readonly capacity: number, scene: THREE.Scene) {
    this.data = new Float32Array(capacity * STRIDE)
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE); this.buffer.setUsage(THREE.DynamicDrawUsage)
    const g = this.geo
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3])
    for (let i = 0; i < 5; i++) g.setAttribute(`p${i}`, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4))
    g.instanceCount = capacity
    this.uniforms = {
      uNow: { value: 0 }, uWind: { value: new THREE.Vector3() }, uSun: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() }, uSky: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
      uNoise: { value: noiseTexture() }, ...overlay.uniforms,
    }
    const mesh = (depth: boolean) => {
      const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
        uniforms: this.uniforms, vertexShader: VERT, fragmentShader: (depth ? '#define SOFT\n' + OVERLAY_DEPTH_GLSL : '') + FRAG,
        transparent: true, depthWrite: false, depthTest: !depth, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      }))
      m.frustumCulled = false; m.renderOrder = 20; m.visible = false
      return m
    }
    this.over = mesh(true); this.plain = mesh(false)
    overlay.scene.add(this.over); scene.add(this.plain)
  }

  /** drag 1/s, gravity m/s² (positive falls), spin rad/s or streak length for sparks, ground = height to land on */
  spawn(kind: Fx, x: number, y: number, z: number, vx: number, vy: number, vz: number, size0: number, size1: number, life: number, r: number, g: number, b: number, a: number, ground: number, drag: number, gravity: number, spin = 0) {
    const i = this.head, o = i * STRIDE, d = this.data, now = clock.time
    this.head = (i + 1) % this.capacity
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = now
    d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = life
    d[o + 8] = size0; d[o + 9] = size1; d[o + 10] = kind; d[o + 11] = Math.random()
    d[o + 12] = r; d[o + 13] = g; d[o + 14] = b; d[o + 15] = a
    d[o + 16] = ground; d[o + 17] = Math.max(0.05, drag); d[o + 18] = gravity; d[o + 19] = spin
    this.lo = Math.min(this.lo, i); this.hi = Math.max(this.hi, i)
    this.aliveUntil = Math.max(this.aliveUntil, now + life)
  }

  update() {
    const u = this.uniforms, e = runtime.env
    if (this.hi >= 0) { this.buffer.addUpdateRange(this.lo * STRIDE, (this.hi - this.lo + 1) * STRIDE); this.buffer.needsUpdate = true; this.lo = Infinity; this.hi = -1 }
    const on = clock.time < this.aliveUntil || this.warm-- > 0, soft = !!overlay.uniforms.uDepth.value
    this.over.visible = on; this.plain.visible = on && !soft
    if (!on) return
    u.uNow.value = clock.time; u.uWind.value.set(e.windX, 0, e.windZ); u.uSun.value.copy(e.sunDir)
    if (fogUniforms.uAtmAmb.value.w === 1) {
      // the sky rig is running: smoke is lit by the same sun and sky as the street
      const k = light.key, a = light.ambient, bounce = 0.25 * Math.max(0, light.keyDir.y) / Math.PI
      u.uSun.value.copy(light.keyDir); u.uSunCol.value.copy(k).multiplyScalar(1 / Math.PI); u.uSky.value.copy(a).multiplyScalar(1 + e.flash)
      u.uGround.value.setRGB(a.r * 0.3 + k.r * bounce, a.g * 0.3 + k.g * bounce, a.b * 0.3 + k.b * bounce)
      return
    }
    const day = 1 - e.night, sun = e.sunIntensity * Math.max(0, Math.min(1, e.sunDir.y * 6 + 0.2)) * (1 - e.cloud * 0.7)
    u.uSunCol.value.setRGB(e.sunColor[0], e.sunColor[1], e.sunColor[2]).multiplyScalar(sun / Math.PI)
    const sky = 0.03 + 0.75 * day + e.flash * 2
    u.uSky.value.setRGB(0.78, 0.88, 1).multiplyScalar(sky); u.uGround.value.setRGB(0.42, 0.4, 0.38).multiplyScalar(sky * 0.8)
  }
  clear() { this.data.fill(0); this.lo = 0; this.hi = this.capacity - 1; this.aliveUntil = 0 }
  dispose() { this.over.removeFromParent(); this.plain.removeFromParent(); this.geo.dispose(); (this.over.material as THREE.Material).dispose(); (this.plain.material as THREE.Material).dispose() }
}

const VERT = /* glsl */ `
attribute vec4 p0, p1, p2, p3, p4;
uniform float uNow; uniform vec3 uWind; uniform vec3 uSun;
varying vec2 vQ; varying vec4 vCol; varying float vAge, vKind, vSeed, vRadius, vHeight; varying vec3 vSunV, vUpV;
void main() {
  float t = uNow - p0.w, life = p1.w, age = t / max( life, 1e-4 ); int kind = int( p2.z + 0.5 );
  if ( life <= 0.0 || t < 0.0 || age >= 1.0 ) { gl_Position = vec4( 0.0, 0.0, -2.0, 1.0 ); return; }
  float k = p4.y, e = ( 1.0 - exp( -k * t ) ) / k;
  // smoke is carried by the wind, sparks and stones hardly
  vec3 w = uWind * ( kind == ${Fx.Spark} || kind == ${Fx.Chip} ? 0.05 : 0.75 );
  vec3 vel = ( p1.xyz - w ) * exp( -k * t ) + w - vec3( 0.0, p4.z * e, 0.0 );
  vec3 p = p0.xyz + ( p1.xyz - w ) * e + w * t - vec3( 0.0, p4.z * ( t - e ) / k, 0.0 );
  float size = mix( p2.x, p2.y, kind == ${Fx.Smoke} || kind == ${Fx.Spray} ? 1.0 - pow( 1.0 - age, 2.4 ) : age ), floorY = p4.x + ( kind == ${Fx.Chip} || kind == ${Fx.Spark} ? 0.015 : 0.0 );
  if ( p.y < floorY && ( kind == ${Fx.Spark} || kind == ${Fx.Chip} ) ) { float d = floorY - p.y; p.y = floorY + 0.28 * d * exp( -d * 1.6 ); vel.y = abs( vel.y ) * 0.25; }
  vec4 mv = viewMatrix * vec4( p, 1.0 );
  float a = p2.w * 6.2832 + p4.w * t; vec2 c = position.xy;
  if ( kind == ${Fx.Spark} ) {
    // a spark is a streak: as long as the distance it covers in one exposure
    vec3 vv = ( viewMatrix * vec4( vel, 0.0 ) ).xyz; vec2 dir = normalize( vv.xy + vec2( 1e-5 ) ); float len = max( size, length( vv.xy ) * p4.w ), wide = max( size, -mv.z * 0.0007 );
    mv.xy += dir * c.x * len + vec2( -dir.y, dir.x ) * c.y * wide;
  } else {
    float ca = cos( a ), sa = sin( a ); mat2 rot = mat2( ca, sa, -sa, ca );
    if ( kind == ${Fx.Chip} ) c.y *= 0.35 + 0.65 * abs( sin( a * 1.7 ) );
    mv.xy += rot * c * size;
  }
  vQ = c; if ( kind == ${Fx.Spark} ) vQ = position.xy;
  vCol = p3; vAge = age; vKind = p2.z; vSeed = p2.w; vRadius = size;
  vHeight = ( inverse( viewMatrix ) * mv ).y - p4.x;
  vSunV = ( viewMatrix * vec4( uSun, 0.0 ) ).xyz; vUpV = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
  gl_Position = projectionMatrix * mv;
}`
const FRAG = /* glsl */ `
uniform sampler2D uNoise; uniform vec3 uSunCol, uSky, uGround;
varying vec2 vQ; varying vec4 vCol; varying float vAge, vKind, vSeed, vRadius, vHeight; varying vec3 vSunV, vUpV;
void main() {
  int kind = int( vKind + 0.5 ); float r = length( vQ ), view = 1.0 / gl_FragCoord.w, soft = 1.0;
  #ifdef SOFT
  float gap = clearance(); if ( gap < 0.0 ) discard;
  soft = smoothstep( 0.0, max( vRadius * 0.7, 0.02 ), gap );
  #endif
  if ( kind == ${Fx.Spark} ) {
    float core = exp( -vQ.y * vQ.y * 5.0 ) * smoothstep( 1.0, 0.2, abs( vQ.x ) ), heat = 1.0 - vAge;
    // white-hot steel cooling through orange to red
    vec3 c = mix( vec3( 1.0, 0.12, 0.01 ), vec3( 1.0, 0.72, 0.36 ), heat * heat ) * vCol.rgb * ( 0.15 + heat * heat ) * vCol.a;
    gl_FragColor = vec4( c * core, 0.0 ); return;
  }
  if ( kind == ${Fx.Chip} ) {
    vec2 cq = abs( vQ * vec2( 1.0, 0.75 + vSeed * 0.6 ) ); if ( cq.x + cq.y * 0.6 > 0.95 || cq.y > 0.8 || vQ.x * 0.7 + vQ.y > 0.75 ) discard;
    float fade = smoothstep( 1.0, 0.85, vAge ); gl_FragColor = vec4( vCol.rgb * ( uSky * 0.6 + uSunCol * 0.6 ) * fade, fade ); return;
  }
  if ( r > 1.0 ) discard;
  vec2 uv = vQ * 0.21 + vec2( vSeed * 7.3, vSeed * 3.1 );
  float n = texture2D( uNoise, uv + vec2( 0.0, vAge * 0.09 ) ).r, f = texture2D( uNoise, uv * 2.7 - vec2( 0.0, vAge * 0.16 ) ).r;
  float body = 1.0 - r * r, d = body * ( 0.4 + 0.9 * n ) + ( f - 0.5 ) * 0.7 * ( 0.4 + r );
  // thin out right in front of the lens: a puff the camera sits in must not blank the picture
  float close = smoothstep( 0.25, 1.1, view ) * mix( 0.12, 1.0, smoothstep( vRadius * 0.8, vRadius * 2.6 + 1.0, view ) );
  if ( kind == ${Fx.Flame} ) {
    float h = smoothstep( 0.12 + vAge * 0.55, 1.0 + vAge * 0.2, d ) * pow( 1.0 - vAge, 1.3 ) * soft * close;
    vec3 c = mix( vec3( 1.0, 0.16, 0.012 ), vec3( 1.0, 0.62, 0.2 ), h * ( 1.0 - vAge ) ) * vCol.rgb; gl_FragColor = vec4( c * h * vCol.a, h * 0.25 ); return;
  }
  float a = smoothstep( 0.12 + vAge * 0.45, 0.85 + vAge * 0.2, d ) * vCol.a * smoothstep( 0.0, 0.08, vAge ) * pow( 1.0 - vAge, 1.4 ) * soft * close * smoothstep( -0.02, min( 0.3, vRadius * 0.5 ), vHeight );
  if ( a < 0.003 ) discard;
  // lit as a lumpy ball: the noise gradient tilts the normal, thin edges let the sun through
  vec2 g = vec2( texture2D( uNoise, uv + vec2( 0.02, 0.0 ) ).r, texture2D( uNoise, uv + vec2( 0.0, 0.02 ) ).r ) - texture2D( uNoise, uv ).r;
  vec3 N = normalize( vec3( vQ * 0.9 - g * 5.0, sqrt( max( 0.0, 1.0 - r * r ) ) + 0.25 ) );
  float lam = dot( N, vSunV ), wrap = max( 0.0, ( lam + 0.55 ) / 1.55 ), through = pow( max( 0.0, -vSunV.z ), 5.0 ) * ( 1.0 - body * 0.7 );
  vec3 c = vCol.rgb * ( mix( uGround, uSky, 0.5 + 0.5 * dot( N, vUpV ) ) * 0.75 + uSunCol * ( wrap * 1.35 + through * 1.6 ) );
  gl_FragColor = vec4( c * a, a );
}`
