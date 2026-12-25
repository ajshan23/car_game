/** One triangle that covers the screen, and a way to run a shader over a target with it. */
import * as THREE from 'three'

const geometry = new THREE.BufferGeometry()
geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity)
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
const VERT = `in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`

export type Uniforms = Record<string, THREE.IUniform>
export class Pass<U extends Uniforms = Uniforms> {
  readonly material: THREE.RawShaderMaterial
  private readonly mesh: THREE.Mesh
  constructor(fragmentShader: string, readonly u: U, opts: THREE.ShaderMaterialParameters = {}) {
    this.material = new THREE.RawShaderMaterial({
      vertexShader: VERT, fragmentShader, uniforms: u, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...opts,
    })
    this.mesh = new THREE.Mesh(geometry, this.material)
    this.mesh.frustumCulled = false
  }
  render(gl: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, layer = 0) {
    gl.setRenderTarget(target, layer)
    const auto = gl.autoClear
    gl.autoClear = false
    gl.render(this.mesh, camera)
    gl.autoClear = auto
  }
  dispose() { this.material.dispose() }
}

export function hdrTarget(w: number, h: number, opts: THREE.RenderTargetOptions = {}) {
  return new THREE.WebGLRenderTarget(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h)), {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.NoColorSpace, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, stencilBuffer: false, generateMipmaps: false, ...opts,
  })
}
/** Cheap per-pixel dither that a temporal filter can average: interleaved gradient noise shifted every frame. */
export const IGN_GLSL = /* glsl */ `
float ign(vec2 p, float frame) { p += 5.588238 * mod(frame, 64.0); return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`
