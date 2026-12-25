/** Two top-down height maps: the bare ground, tabulated from the layout, and whatever shelters it, photographed from above. */
import * as THREE from 'three'
import { clock } from '@/core/loop'
import { useGame } from '@/core/store'
import { LAKE, SEA_LEVEL, SEA_Z, surfaceHeight } from '@/world/layout'

const N = 384, HALF = 512
/** Range of the shelter camera, metres above and below zero. */
const TOP = 160, BOTTOM = -10

export const groundUniforms = {
  uGroundMap: { value: null as THREE.Texture | null },
  uShelter: { value: null as THREE.Texture | null },
  uShelterOn: { value: 0 },
}
export const GROUND_GLSL = /* glsl */ `
uniform sampler2D uGroundMap, uShelter; uniform float uShelterOn;
vec2 groundUv(vec2 xz) { return xz * ${(1 / (2 * HALF)).toFixed(8)} + 0.5; }
float groundAt(vec2 xz) { return textureLod(uGroundMap, groundUv(xz), 0.0).r; }
/** Height rain lands at. Only things taller than a van count, so parked cars in the picture do no harm. */
float landingAt(vec2 xz) {
  float g = groundAt(xz); if (uShelterOn < 0.5) return g;
  float r = ${TOP.toFixed(1)} - textureLod(uShelter, groundUv(xz), 0.0).r * ${(TOP - BOTTOM).toFixed(1)};
  return r > g + 2.7 ? r : g;
}`

export class Ground {
  private readonly data = new Uint16Array(N * N)
  private readonly map: THREE.DataTexture
  private readonly rt: THREE.WebGLRenderTarget
  private readonly cam = new THREE.OrthographicCamera(-HALF, HALF, -HALF, HALF, 0, TOP - BOTTOM)
  private readonly material = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide })
  private row = 0
  private age = 0
  private geometries = -1
  private done = false
  constructor(size: number) {
    this.map = new THREE.DataTexture(this.data, N, N, THREE.RedFormat, THREE.HalfFloatType)
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter
    this.map.needsUpdate = true
    this.rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true })
    this.rt.depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType)
    this.cam.position.set(0, TOP, 0); this.cam.rotation.set(-Math.PI / 2, 0, 0); this.cam.updateMatrixWorld()
    groundUniforms.uGroundMap.value = this.map; groundUniforms.uShelter.value = this.rt.depthTexture
  }
  update(gl: THREE.WebGLRenderer, scene: THREE.Scene, dt: number, raining: boolean) {
    if (this.row < N) {
      // a few rows a frame: the layout functions are exact, not free
      for (let k = 0; k < 6 && this.row < N; k++, this.row++) for (let i = 0; i < N; i++) {
        const x = ((i + 0.5) / N) * 2 * HALF - HALF, z = ((this.row + 0.5) / N) * 2 * HALF - HALF
        const lake = ((x - LAKE.x) / LAKE.rx) ** 2 + ((z - LAKE.z) / LAKE.rz) ** 2 < 1.6
        const h = Math.max(surfaceHeight(x, z), lake ? LAKE.level : z > SEA_Z ? SEA_LEVEL : -20)
        this.data[this.row * N + i] = THREE.DataUtils.toHalfFloat(h)
      }
      if (this.row === N) this.map.needsUpdate = true
    }
    this.age += dt
    if (!raining || this.done || this.age < 1 || gl.info.memory.geometries === this.geometries) return
    this.geometries = gl.info.memory.geometries; this.age = 0
    // whatever keeps the rain off stands still: one look after everything has loaded is enough
    this.done = useGame.getState().progress >= 1 && clock.time > 20
    const { overrideMaterial } = scene, auto = gl.shadowMap.autoUpdate
    scene.overrideMaterial = this.material; gl.shadowMap.autoUpdate = false
    gl.setRenderTarget(this.rt); gl.clear(); gl.render(scene, this.cam); gl.setRenderTarget(null)
    scene.overrideMaterial = overrideMaterial; gl.shadowMap.autoUpdate = auto
    groundUniforms.uShelterOn.value = 1
  }
  dispose() { this.map.dispose(); this.rt.dispose(); this.material.dispose(); groundUniforms.uShelterOn.value = 0 }
}
