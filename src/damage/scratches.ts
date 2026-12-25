import * as THREE from 'three'
import { noiseTexture } from '@/cars/textures'
import type { CarAsset } from '@/cars/carAsset'

/**
 * Paint damage lives in a small per-car texture laid out as five box projections (see atlasUv in cars/materials.ts).
 * Scratches are drawn into it on the GPU as strokes in metres. R = down to primer, G = down to metal, B = dirt and rubber picked up.
 */
const RECT = [[0, 0.66, 1, 0.34], [0, 0.44, 1, 0.22], [0, 0.22, 1, 0.22], [0, 0, 0.5, 0.22], [0.5, 0, 0.5, 0.22]] as const
export const enum Region { Top, Left, Right, Front, Rear }
const MAX = 96

export class ScratchPainter {
  private readonly scene = new THREE.Scene()
  private readonly cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4)
  private readonly b = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4)
  private readonly c = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4)
  private readonly rect = { value: new THREE.Vector4() }
  private readonly size = { value: new Float32Array(3) }
  private readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  private n = 0

  constructor(private readonly gl: THREE.WebGLRenderer) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3)); this.geo.setIndex([0, 1, 2, 0, 2, 3])
    this.geo.setAttribute('iA', this.a); this.geo.setAttribute('iB', this.b); this.geo.setAttribute('iC', this.c)
    const m = new THREE.ShaderMaterial({
      uniforms: { uSize: this.size, uNoise: { value: noiseTexture() }, uRect: { value: RECT.map((r) => new THREE.Vector4(...r)) } },
      vertexShader: /* glsl */ `
        attribute vec4 iA, iB, iC; uniform vec4 uRect[5]; uniform float uSize[3];
        varying vec2 vQ, vR; varying vec3 vK; varying float vLen, vSeed, vKind, vW;
        void main() {
          int r = int( iB.x + 0.5 ); vec2 m = r == 0 ? vec2( uSize[2], uSize[0] ) : r < 3 ? vec2( uSize[2], uSize[1] ) : vec2( uSize[0], uSize[1] );
          vec2 d = iA.zw - iA.xy; float l = max( length( d ), 1e-4 ); d /= l; float w = iB.y;
          vec2 p = iA.xy + d * mix( -w, l + w, position.x ) + vec2( -d.y, d.x ) * w * position.y;
          vQ = vec2( mix( -w, l + w, position.x ), position.y * w ); vLen = l; vW = w; vR = p / m; vK = vec3( iB.zw, iC.x ); vSeed = iC.y; vKind = iC.z;
          gl_Position = vec4( ( uRect[ r ].xy + vR * uRect[ r ].zw ) * 2.0 - 1.0, 0.0, 1.0 );
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise; varying vec2 vQ, vR; varying vec3 vK; varying float vLen, vSeed, vKind, vW;
        void main() {
          if ( any( lessThan( vR, vec2( 0.0 ) ) ) || any( greaterThan( vR, vec2( 1.0 ) ) ) ) discard;
          float a;
          if ( vKind < 0.5 ) {
            // bristles: every grain of the wall draws its own line, starting and lifting off at its own moment
            float row = vQ.y * 4.2 + vSeed, n = texture2D( uNoise, vec2( vQ.x * 0.16 + vSeed, row ) ).g, m = texture2D( uNoise, vec2( vSeed * 3.1, row * 1.9 ) ).r;
            float s = smoothstep( -vW, vW * 2.0 + m * vLen * 0.35, vQ.x ) * ( 1.0 - smoothstep( vLen * ( 0.45 + 0.55 * m ), vLen + vW, vQ.x ) );
            a = s * smoothstep( 1.0, 0.55, abs( vQ.y ) / vW ) * smoothstep( 0.44, 0.74, n * 0.75 + m * 0.4 - 0.12 * abs( vQ.y ) / vW );
          } else {
            vec2 q = vec2( vQ.x - vLen * 0.5, vQ.y ) / ( vW + vec2( vLen * 0.5, 0.0 ) ); float n = texture2D( uNoise, vR * 5.0 + vSeed ).r, f = texture2D( uNoise, vR * 19.0 + vSeed ).g;
            a = smoothstep( 1.0, 0.3, length( q ) + ( n - 0.5 ) * 0.9 ) * smoothstep( 0.3, 0.75, f + 0.35 * ( 1.0 - length( q ) ) );
          }
          gl_FragColor = vec4( vK * a, 1.0 );
        }`,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false,
    })
    this.mesh = new THREE.Mesh(this.geo, m); this.mesh.frustumCulled = false; this.scene.add(this.mesh)
    // compile now rather than in the middle of the first crash
    const rt = this.createMap(4); this.geo.instanceCount = 0
    gl.setRenderTarget(rt); gl.render(this.scene, this.cam); gl.setRenderTarget(null); rt.dispose()
  }

  createMap(size: number): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 })
    this.clear(rt)
    return rt
  }
  clear(rt: THREE.WebGLRenderTarget) {
    const old = this.gl.getRenderTarget(), c = this.gl.getClearColor(new THREE.Color()), a = this.gl.getClearAlpha()
    this.gl.setRenderTarget(rt); this.gl.setClearColor(0, 0); this.gl.clear(true, false, false); this.gl.setRenderTarget(old); this.gl.setClearColor(c, a)
  }

  /** Queue a stroke from p to q in car space on one face of the box projection. */
  stroke(asset: CarAsset, region: Region, px: number, py: number, pz: number, qx: number, qy: number, qz: number, width: number, primer: number, metal: number, dirt: number, seed: number, kind: 0 | 1) {
    if (this.n >= MAX) return
    const m = asset.min, i = this.n++
    if (region === Region.Top) this.a.setXYZW(i, pz - m.z, px - m.x, qz - m.z, qx - m.x)
    else if (region === Region.Left || region === Region.Right) this.a.setXYZW(i, pz - m.z, py - m.y, qz - m.z, qy - m.y)
    else this.a.setXYZW(i, px - m.x, py - m.y, qx - m.x, qy - m.y)
    this.b.setXYZW(i, region, width, primer, metal); this.c.setXYZW(i, dirt, seed % 17, kind, 0)
  }
  flush(asset: CarAsset, rt: THREE.WebGLRenderTarget) {
    if (!this.n) return
    const { gl } = this, s = this.size.value, old = gl.getRenderTarget(), auto = gl.autoClear
    s[0] = asset.max.x - asset.min.x; s[1] = asset.max.y - asset.min.y; s[2] = asset.max.z - asset.min.z
    this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true
    this.geo.instanceCount = this.n; this.n = 0
    gl.autoClear = false; gl.setRenderTarget(rt); gl.render(this.scene, this.cam); gl.setRenderTarget(old); gl.autoClear = auto
  }
  dispose() { this.geo.dispose(); this.mesh.material.dispose() }
}
/** Which faces of the box a contact with this inward normal scars, strongest first. */
export function regionsOf(nx: number, ny: number, nz: number, out: Region[]): Region[] {
  out.length = 0
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz), x = nx < 0 ? Region.Left : Region.Right, z = nz < 0 ? Region.Front : Region.Rear
  if (ax > 0.4 && ax >= az) out.push(x)
  if (az > 0.4) out.push(z)
  if (ax > 0.4 && ax < az) out.push(x)
  if (ny < -0.4 && ay > 0.4) out.push(Region.Top)
  return out
}
