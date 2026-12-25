/**
 * Where rain lands. In the city two top-down height maps: the bare ground, tabulated from the layout, and whatever shelters it,
 * photographed from above. The highway is too long for maps, but simple enough for a formula: the strip of road round the camera
 * with its slope, bend, ditches and the nearest bridge, handed over anew every frame.
 */
import * as THREE from 'three'
import { clock } from '@/core/loop'
import { useGame } from '@/core/store'
import { OVERPASSES, deltaH, highwayAt, highwayGrade, highwayHeight, highwayHere, highwayPoint, highwayPos, highwayY, onHighway } from '@/world/highway/layout'
import { scenery } from '@/world/highway/live'
import { DECK_LAT, deckHalf, deckTop } from '@/world/highway/plan'
import { LAKE, SEA_LEVEL, SEA_Z, arena, surfaceHeight } from '@/world/layout'

const N = 384, HALF = 512
/** Range of the shelter camera, metres above and below zero. */
const TOP = 160, BOTTOM = -10

export const groundUniforms = {
  uGroundMap: { value: null as THREE.Texture | null },
  uShelter: { value: null as THREE.Texture | null },
  uShelterOn: { value: 0 },
  /** foot of the camera on the highway's centreline: x, z, height; w = 1 while the highway is the live map */
  uWayAt: { value: new THREE.Vector4() },
  /** unit tangent there, climb and curvature */
  uWayDir: { value: new THREE.Vector4() },
  /** how much higher than the ditch the country is on the left and right, SIDE metres out; and how fast the climb changes, 1/m */
  uWaySide: { value: new THREE.Vector3() },
  /** nearest bridge: metres ahead, its skew as a slope, half width, height of its deck above uWayAt */
  uWayDeck: { value: new THREE.Vector4() },
}
const SIDE = 60, here = highwayHere(), at = highwayPoint(), xz = { x: 0, z: 0 }
/** Height of the country beside the road above the bottom of the ditch. */
const rise = (s: number, lat: number) => { highwayPos(s, lat, xz); return highwayHeight(xz.x, xz.z) - highwayY(s) + 0.9 }
export const GROUND_GLSL = /* glsl */ `
uniform sampler2D uGroundMap, uShelter; uniform float uShelterOn;
uniform vec4 uWayAt, uWayDir, uWayDeck; uniform vec3 uWaySide;
/** Metres ahead of the camera's foot on the road, and to the right of the centreline. */
vec2 wayPos(vec2 xz) { vec2 q = xz - uWayAt.xy; float s = dot(q, uWayDir.xy); return vec2(s, dot(q, vec2(-uWayDir.y, uWayDir.x)) - 0.5 * uWayDir.w * s * s); }
float wayHeight(vec2 w) {
  float d = abs(w.y);
  return uWayAt.z + (uWayDir.z + 0.5 * uWaySide.z * w.x) * w.x - 0.9 * smoothstep(17.6, 22.0, d) + (w.y < 0.0 ? uWaySide.x : uWaySide.y) * smoothstep(24.0, ${SIDE.toFixed(1)}, d);
}
vec2 groundUv(vec2 xz) { return xz * ${(1 / (2 * HALF)).toFixed(8)} + 0.5; }
float groundAt(vec2 xz) { if (uWayAt.w > 0.5) return wayHeight(wayPos(xz)); return textureLod(uGroundMap, groundUv(xz), 0.0).r; }
/** Height rain lands at. Only things taller than a van count, so parked cars in the picture do no harm. */
float landingAt(vec2 xz) {
  if (uWayAt.w > 0.5) { vec2 w = wayPos(xz); return abs(w.y) < ${DECK_LAT.toFixed(1)} && abs(w.x - uWayDeck.x - w.y * uWayDeck.y) < uWayDeck.z ? uWayAt.z + uWayDeck.w : wayHeight(w); }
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
  update(gl: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.Vector3, dt: number, raining: boolean) {
    groundUniforms.uWayAt.value.w = arena.highway ? 1 : 0
    // the city's maps are left as they are, finished or not: every height asked for now would be the highway's
    if (arena.highway) { this.strip(eye); return }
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
    if (!raining || this.done || scenery.highway || this.age < 1 || gl.info.memory.geometries === this.geometries) return
    this.geometries = gl.info.memory.geometries; this.age = 0
    // whatever keeps the rain off stands still: one look after everything has loaded is enough
    this.done = useGame.getState().progress >= 1 && clock.time > 20
    const { overrideMaterial } = scene, auto = gl.shadowMap.autoUpdate
    scene.overrideMaterial = this.material; gl.shadowMap.autoUpdate = false
    gl.setRenderTarget(this.rt); gl.clear(); gl.render(scene, this.cam); gl.setRenderTarget(null)
    scene.overrideMaterial = overrideMaterial; gl.shadowMap.autoUpdate = auto
    groundUniforms.uShelterOn.value = 1
  }
  private strip(eye: THREE.Vector3) {
    const u = groundUniforms, { s } = onHighway(eye.x, eye.z, here), y = highwayY(s)
    highwayAt(s, at)
    u.uWayAt.value.set(at.x, at.z, y, 1); u.uWayDir.value.set(at.tx, at.tz, highwayGrade(s), at.k)
    u.uWaySide.value.set(rise(s, -SIDE), rise(s, SIDE), (highwayGrade(s + 20) - highwayGrade(s - 20)) / 40)
    let o = OVERPASSES[0]
    for (const b of OVERPASSES) if (Math.abs(deltaH(s, b.s)) < Math.abs(deltaH(s, o.s))) o = b
    u.uWayDeck.value.set(deltaH(s, o.s), Math.tan(o.skew), deckHalf(o), deckTop(o) - y)
  }
  dispose() { this.map.dispose(); this.rt.dispose(); this.material.dispose(); groundUniforms.uShelterOn.value = 0 }
}
