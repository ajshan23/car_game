/** Turns the state of the sky into light: the sun with its shadow cascades, reflections and ambient, fog colour, street lamps. */
import * as THREE from 'three'
import { PMREMGenerator } from 'three'
import { budget } from '@/core/budget'
import { clamp, lerp, smoothstep } from '@/core/rng'
import { runtime } from '@/core/runtime'
import type { Quality } from '@/core/types'
import { LAMP_COUNT, LAMP_HEIGHT, highwayAt, highwayHere, highwayPoint, highwayPos, highwayY, lampS, onHighway } from '@/world/highway/layout'
import { LAMP_REACH, wayLamp } from '@/world/highway/light'
import { lampPhase } from '@/world/highway/plan'
import { arena } from '@/world/layout'
import { eyeHeight, MOON_E, MOON_TINT, skyRadiance, SUN_E, transmittance } from './atmosphere'
import { fogUniforms, surfaceUniforms } from './chunks'
import { SHADOW_EXTENT, type Clouds } from './clouds'
import type { DomeUniforms } from './dome'
import { hdrTarget } from './fullscreen'
import { look } from './weather'

/* ───────── sun, moon and what the air makes of them ───────── */
/** Facts about the current light that post-processing and precipitation read. */
export const light = {
  /** irradiance of the key light at the ground */
  key: new THREE.Color(), keyDir: new THREE.Vector3(0, 1, 0),
  /** mean radiance of the visible sky, clouds included */
  ambient: new THREE.Color(),
  sunUp: 1, night: 0, lamps: 0, openness: 1,
}
const t3 = [0, 0, 0], r3 = [0, 0, 0], clear = new THREE.Color(), horizon = new THREE.Color(), glow = new THREE.Color(), deck = new THREE.Color(), c1 = new THREE.Color()

const SAMPLES: [mu: number, cosAz: number, w: number][] = []
for (const mu of [0.12, 0.35, 0.65, 0.92]) for (const ca of [1, 0, -1]) SAMPLES.push([mu, ca, (mu * (ca === 0 ? 2 : 1)) / 4])
const SAMPLE_W = SAMPLES.reduce((a, s) => a + s[2], 0)

/** One light's contribution to the average sky and to the horizon haze. */
function addSky(dir: THREE.Vector3, e: number, tint: readonly number[], mie: number) {
  if (dir.y < -0.32 || e <= 0) return
  const hs = Math.sqrt(1 - dir.y * dir.y)
  for (const [mu, ca, w] of SAMPLES) {
    skyRadiance(eyeHeight, mu, dir.y, mu * dir.y + Math.sqrt(1 - mu * mu) * hs * ca, mie, r3, 10)
    clear.r += (r3[0] * w * e * tint[0]) / SAMPLE_W; clear.g += (r3[1] * w * e * tint[1]) / SAMPLE_W; clear.b += (r3[2] * w * e * tint[2]) / SAMPLE_W
  }
  // horizon colour opposite the sun, and how much brighter it gets towards it
  const mu = 0.045, hz = Math.sqrt(1 - mu * mu)
  skyRadiance(eyeHeight, mu, dir.y, mu * dir.y - hz * hs * 0.45, mie, r3, 16)
  const a0 = r3[0], a1 = r3[1], a2 = r3[2]
  horizon.r += a0 * e * tint[0]; horizon.g += a1 * e * tint[1]; horizon.b += a2 * e * tint[2]
  skyRadiance(eyeHeight, mu, dir.y, mu * dir.y + hz * hs * 0.94, mie, r3, 16)
  glow.r += Math.max(0, r3[0] - a0) * e * tint[0]; glow.g += Math.max(0, r3[1] - a1) * e * tint[1]; glow.b += Math.max(0, r3[2] - a2) * e * tint[2]
}
const HG = 0.72
const hgPeak = (1 - HG * HG) / (1 + HG * HG - 2 * HG * 0.94) ** 1.5
const WHITE = [1, 1, 1] as const
/** Colour of the city's own light on haze and cloud. */
const CITY = new THREE.Color(1, 0.66, 0.38)

/** Twilight spans four decades of brightness, more than eye or camera bridges in a cut. Lift it so dusk keeps its colours. */
export const duskGain = (y: number) => 1 + 11 * smoothstep(0, 0.13, -y)

export function updateAir(sun: THREE.Vector3, moon: THREE.Vector3, u: DomeUniforms) {
  const e = runtime.env
  const night = 1 - smoothstep(-0.165, 0.02, sun.y)
  const moonOn = smoothstep(0.06, 0.13, -sun.y) * smoothstep(-0.02, 0.12, moon.y)
  light.night = night; light.sunUp = smoothstep(-0.02, 0.02, sun.y)

  clear.setRGB(0, 0, 0); horizon.setRGB(0, 0, 0); glow.setRGB(0, 0, 0)
  addSky(sun, SUN_E * duskGain(sun.y), WHITE, look.mie)
  addSky(moon, MOON_E * moonOn, MOON_TINT, look.mie)
  // Low sun through real, dusty air is rosier than the model's clean one, which drifts to green at the horizon.
  const rosy = smoothstep(0.42, 0.1, sun.y) * smoothstep(-0.3, -0.05, sun.y)
  const tr = (u.uSkyTint.value.r = 1 + 0.07 * rosy), tg = (u.uSkyTint.value.g = 1 - 0.055 * rosy), tb = (u.uSkyTint.value.b = 1 + 0.01 * rosy)
  for (const c of [clear, horizon, glow]) { c.r *= tr; c.g *= tg; c.b *= tb }
  // airglow: never quite black
  clear.r += 0.0018 * night; clear.g += 0.0023 * night; clear.b += 0.0036 * night
  horizon.r += 0.0022 * night; horizon.g += 0.0024 * night; horizon.b += 0.0032 * night

  /* key light: the sun, or the moon once the sun is well gone */
  const useMoon = sun.y < -0.05
  const dir = useMoon ? moon : sun
  transmittance(eyeHeight, dir.y, t3)
  const power = useMoon ? MOON_E * moonOn : SUN_E * smoothstep(-0.012, 0.018, dir.y)
  const tint = useMoon ? MOON_TINT : WHITE
  // extra aerosol dims and reddens the direct beam
  const airmass = 1 / Math.max(dir.y + 0.03, 0.05), dust = (look.mie - 1) * 0.006 * airmass
  light.key.setRGB(t3[0] * power * tint[0] * Math.exp(-dust * 0.8), t3[1] * power * tint[1] * Math.exp(-dust), t3[2] * power * tint[2] * Math.exp(-dust * 1.25)).multiplyScalar(look.sun)
  light.keyDir.copy(dir)

  /* clouds see the light from two kilometres up, where the sun sets later and whiter */
  transmittance(2, dir.y, t3)
  const cp = useMoon ? MOON_E * moonOn : SUN_E
  u.uCloudSun.value.set(t3[0] * cp * tint[0], t3[1] * cp * tint[1], t3[2] * cp * tint[2], u.uCloudSun.value.w)
  const sunH = Math.max(dir.y, 0)
  const total = c1.setRGB(t3[0] * cp * tint[0] * sunH + clear.r * Math.PI, t3[1] * cp * tint[1] * sunH + clear.g * Math.PI, t3[2] * cp * tint[2] * sunH + clear.b * Math.PI)
  const thick = 1 / (0.45 + 0.55 * look.cloudDensity ** 1.6)
  deck.copy(total).multiplyScalar((0.5 * thick) / Math.PI)
  const mean = (deck.r + deck.g + deck.b) / 3
  // a closed deck is lit through itself, which evens out its colour
  deck.lerp(c1.setRGB(mean * 0.965, mean, mean * 1.025), 0.7)
  const closed = smoothstep(0.55, 0.97, look.cover)
  u.uCloudAmb.value.set(lerp(clear.r * 1.1, deck.r, closed), lerp(clear.g * 1.1, deck.g, closed), lerp(clear.b * 1.1, deck.b, closed))
  u.uCloudHaze.value = lerp(30000, 9000, clamp((look.haze - 0.00016) / 0.0014, 0, 1))

  /* what the ground gets from above, and the haze in between */
  light.openness = 1 - closed
  light.ambient.copy(clear).lerp(c1.setRGB(deck.r * 0.8, deck.g * 0.8, deck.b * 0.8), closed)
  const wet = clamp(look.fog / 0.011, 0, 1)
  horizon.lerp(c1.setRGB(deck.r * 0.74, deck.g * 0.74, deck.b * 0.74), Math.max(closed, 0))
  // dense fog is lit by the whole sky and the sun it diffuses
  const sunFill = 0.07 * sunH + 0.02
  c1.copy(clear).multiplyScalar(0.8).lerp(deck, closed)
  c1.r += light.key.r * sunFill; c1.g += light.key.g * sunFill; c1.b += light.key.b * sunFill
  // droplets scatter every colour alike
  const grey = (c1.r + c1.g + c1.b) / 3
  c1.lerp(deck.setRGB(grey * 1.0, grey, grey * 1.01), 0.8)
  horizon.lerp(c1, wet)
  const city = night * (0.007 + 0.02 * wet + 0.012 * look.rain)
  horizon.r += CITY.r * city; horizon.g += CITY.g * city; horizon.b += CITY.b * city
  const fl = e.flash * 0.18
  fogUniforms.uAtmAmb.value.set(horizon.r + fl * 0.8, horizon.g + fl * 0.88, horizon.b + fl, 1)
  const lobe = ((1 - closed) * (1 - 0.4 * wet)) / hgPeak
  fogUniforms.uAtmSun.value.set(glow.r * lobe, glow.g * lobe, glow.b * lobe, HG)
  fogUniforms.uAtmDir.value.set(dir.x, dir.y, dir.z, 0)
  fogUniforms.uAtmDen.value.set(look.haze, 1 / look.hazeH, look.fog, 1 / look.fogH)

  const cityGlow = night * (0.006 + 0.014 * look.cover)
  u.uGlow.value.copy(CITY).multiplyScalar(cityGlow)
  const g = 0.16 / Math.PI
  u.uGround.value.setRGB((light.key.r * sunH + light.ambient.r * 3) * g * 1.05, (light.key.g * sunH + light.ambient.g * 3) * g, (light.key.b * sunH + light.ambient.b * 3) * g * 0.92)

  /* publish */
  const peak = Math.max(light.key.r, light.key.g, light.key.b, 1e-5)
  e.sunDir.copy(dir)
  e.sunColor[0] = light.key.r / peak; e.sunColor[1] = light.key.g / peak; e.sunColor[2] = light.key.b / peak
  e.sunIntensity = peak < 1e-4 ? 0 : peak
  e.night = night
  light.lamps = smoothstep(0.35, 0.6, night)
}

/* ───────── shadow cascades ───────── */
interface Cascade { half: number; size: number; ahead: number; every: number; radius: number }
/** Near one follows the car, middle one the street, the last covers the whole map and only moves with the sun; on the highway, now and then with the car. */
const CASCADES: Record<Exclude<Quality, 'low'>, Cascade[]> = {
  medium: [{ half: 26, size: 2048, ahead: 14, every: 1, radius: 1.6 }, { half: 120, size: 2048, ahead: 85, every: 3, radius: 1.3 }, { half: 730, size: 2048, ahead: 0, every: 0, radius: 1.1 }],
  high: [{ half: 24, size: 2048, ahead: 14, every: 1, radius: 1.9 }, { half: 125, size: 3072, ahead: 90, every: 2, radius: 1.3 }, { half: 730, size: 4096, ahead: 0, every: 0, radius: 1.2 }],
  ultra: [{ half: 26, size: 4096, ahead: 14, every: 1, radius: 3 }, { half: 130, size: 4096, ahead: 95, every: 1, radius: 1.6 }, { half: 730, size: 4096, ahead: 0, every: 0, radius: 1.2 }],
}
const LIGHT_DIST = 900
/** On the highway the last cascade reaches from a little behind the car as far ahead as it can, and is drawn again after so many metres. */
const FAR_AHEAD = 380, FAR_STEP = 90
const UP = new THREE.Vector3(0, 1, 0), ax = new THREE.Vector3(), ay = new THREE.Vector3(), centre = new THREE.Vector3(), fwd = new THREE.Vector3()

export class SunLights {
  readonly group = new THREE.Group()
  private readonly lights: THREE.DirectionalLight[]
  private readonly spec: Cascade[]
  private frame = 0
  private readonly farDir = new THREE.Vector3()
  private geometries = -1
  private farAge = 0
  private farX = 0
  private farZ = 0
  constructor(quality: Quality) {
    this.spec = quality === 'low' ? [] : CASCADES[quality]
    this.lights = Array.from({ length: Math.max(1, this.spec.length) }, (_, i) => {
      const l = new THREE.DirectionalLight(0xffffff, 1), s = this.spec[i]
      l.name = `sun${i}`
      if (s) {
        l.castShadow = true
        l.shadow.mapSize.set(s.size, s.size)
        const c = l.shadow.camera
        c.left = c.bottom = -s.half; c.right = c.top = s.half; c.near = 1; c.far = LIGHT_DIST * 2
        const texel = (2 * s.half) / s.size
        l.shadow.normalBias = texel * (s.radius + 1.1)
        l.shadow.bias = -(texel * 0.7 + 0.004) / (LIGHT_DIST * 2)
        l.shadow.radius = s.radius
        l.shadow.autoUpdate = false
      }
      this.group.add(l, l.target)
      return l
    })
  }
  /** Fit the cascades to the camera. Moves in whole shadow texels, so edges stay put while driving. */
  update(camera: THREE.Camera, dt: number, geometries: number) {
    const dir = light.keyDir, peak = Math.max(light.key.r, light.key.g, light.key.b)
    // a light grazing the horizon would stretch shadows without end
    centre.copy(dir)
    if (centre.y < 0.035) { centre.y = 0.035; centre.normalize() }
    const dx = centre.x, dy = centre.y, dz = centre.z
    ax.crossVectors(UP, centre).normalize(); ay.crossVectors(centre, ax)
    camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize()
    this.frame++; this.farAge += dt
    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i], s = this.spec[i]
      l.color.setRGB(light.key.r, light.key.g, light.key.b)
      l.intensity = 1
      if (!s) { l.position.set(dx, dy, dz).multiplyScalar(LIGHT_DIST); l.updateMatrixWorld(); continue }
      let due = s.every > 0 ? (this.frame + i) % s.every === 0 : false
      if (s.every === 0) {
        // static world: redraw when the light has turned or something new has loaded
        const turned = this.farDir.x * dx + this.farDir.y * dy + this.farDir.z * dz < 0.999985
        const x = arena.highway ? camera.position.x + fwd.x * FAR_AHEAD : 0, z = arena.highway ? camera.position.z + fwd.z * FAR_AHEAD : 0
        const left = Math.hypot(x - this.farX, z - this.farZ) > (arena.highway ? FAR_STEP : 0)
        due = left || (turned && this.farAge > 1.5) || (geometries !== this.geometries && this.farAge > 0.4) || this.farAge > 20
        if (due && peak >= 1e-4) { this.farX = x; this.farZ = z }
        if (due) { this.farDir.set(dx, dy, dz); this.farAge = 0; this.geometries = geometries }
      }
      if (peak < 1e-4) due = false
      if (due) {
        const tx = s.every ? camera.position.x + fwd.x * s.ahead : this.farX, tz = s.every ? camera.position.z + fwd.z * s.ahead : this.farZ, ty = arena.highway ? camera.position.y - 4 : s.every ? clamp(camera.position.y - 4, 0, 40) : 0
        const texel = (2 * s.half) / s.size
        const px = Math.round((tx * ax.x + ty * ax.y + tz * ax.z) / texel) * texel, py = Math.round((tx * ay.x + ty * ay.y + tz * ay.z) / texel) * texel
        const pz = tx * dx + ty * dy + tz * dz
        l.target.position.set(ax.x * px + ay.x * py + dx * pz, ax.y * px + ay.y * py + dy * pz, ax.z * px + ay.z * py + dz * pz)
        l.position.set(dx, dy, dz).multiplyScalar(LIGHT_DIST).add(l.target.position)
        l.updateMatrixWorld(); l.target.updateMatrixWorld()
        l.shadow.needsUpdate = true
      }
    }
  }
  dispose() { for (const l of this.lights) l.dispose() }
}

/* ───────── reflections and ambient ───────── */
/** The parts of three's PMREM generator that let its work be spread over frames. three is pinned, so this is stable. */
interface PmremParts {
  _cubeCamera: THREE.CubeCamera; _boxMesh: THREE.Mesh; _sourceTarget: THREE.WebGLCubeRenderTarget
  _ggxMaterial: THREE.ShaderMaterial; _integrationMaterial: THREE.ShaderMaterial
}
const ENV_SIZE = 256, GGX_N = 256, ROUGH_LEVELS = 3

/** Prefiltered sky cube, re-rendered one slice a frame straight into the texture in use. */
export class SkyEnvironment {
  readonly texture: THREE.Texture
  private readonly pmrem: PMREMGenerator
  private readonly target: THREE.WebGLRenderTarget
  private readonly scene = new THREE.Scene()
  private readonly cube: THREE.CubeCamera
  private step = -1
  private readonly steps: [lod: number, face0: number, face1: number][] = [[-1, 0, 6], [0, 0, 6], [1, 0, 1], [1, 1, 2], [1, 2, 3], [1, 3, 4], [1, 4, 5], [1, 5, 6], [2, 0, 3], [2, 3, 6], [3, 0, 6], [4, 0, 6], [5, 0, 6]]
  private readonly last = new Float32Array(12)
  private readonly now = new Float32Array(12)
  /** @param every seconds after which the reflections are renewed although nothing asked for it */
  constructor(private readonly gl: THREE.WebGLRenderer, env: THREE.Mesh, private readonly every = 6) {
    this.scene.add(env)
    this.pmrem = new PMREMGenerator(gl)
    this.target = this.pmrem.fromScene(this.scene, 0, 0.1, 10) as unknown as THREE.WebGLRenderTarget
    this.texture = this.target.texture
    this.cube = new THREE.CubeCamera(0.1, 10, this.parts._sourceTarget)
  }
  private get parts() { return this.pmrem as unknown as PmremParts }
  /** Whether light has changed enough to be worth a new cube. */
  private moved(): boolean {
    const k = light.key, a = light.ambient, d = light.keyDir, l = this.last
    const lum = a.r + a.g + a.b + 1e-4
    const now = this.now
    now[0] = k.r; now[1] = k.g; now[2] = k.b; now[3] = a.r; now[4] = a.g; now[5] = a.b; now[6] = d.x; now[7] = d.y; now[8] = d.z
    now[9] = look.cover; now[10] = look.haze * 300; now[11] = fogUniforms.uAtmAmb.value.y
    let diff = 0
    for (let i = 0; i < 12; i++) diff = Math.max(diff, Math.abs(now[i] - l[i]) / (i < 3 ? k.r + k.g + k.b + 0.05 : i < 6 || i === 11 ? lum : 1.5))
    if (diff < 0.012) return false
    l.set(now)
    return true
  }
  private timer = 0
  private cover = -1
  update(dt: number, shownCover: number) {
    if (this.step < 0) {
      this.timer += dt
      // clouds alone move the reflections too, only far more slowly
      const clouded = Math.abs(shownCover - this.cover) > 0.02
      if (this.timer > 0.4 && (this.moved() || clouded || this.timer > this.every)) { this.step = 0; this.timer = 0; this.cover = shownCover }
      return
    }
    this.run(this.step++)
    if (this.step === this.steps.length) this.step = -1
  }
  /** Everything at once, for a jump in time or weather. */
  flush() {
    this.moved()
    if (budget().chores > 1) { for (let i = 0; i < this.steps.length; i++) this.run(i); this.step = -1 } else this.step = 0
  }
  private run(i: number) {
    const [lod, f0, f1] = this.steps[i], p = this.parts, gl = this.gl
    if (lod < 0) { this.cube.update(gl, this.scene); return }
    const maxLod = 5, rough = 1 - Math.sqrt(1 - lod / maxLod)
    let m: THREE.ShaderMaterial
    if (lod > maxLod - ROUGH_LEVELS) { m = p._integrationMaterial; m.uniforms.sourceLod.value = Math.log2(ENV_SIZE / 16) } else {
      m = p._ggxMaterial
      m.uniforms.lodBias.value = rough > 0 ? Math.log2(ENV_SIZE) + 0.5 * Math.log2(6 / (GGX_N * rough ** 4)) + 0.5 : 0
    }
    m.uniforms.roughness.value = rough
    m.uniforms.envMap.value = p._sourceTarget.texture
    p._boxMesh.material = m
    const size = ENV_SIZE >> lod
    this.target.viewport.set(0, 0, size, size)
    const auto = gl.autoClear
    gl.autoClear = false
    for (let f = f0; f < f1; f++) { gl.setRenderTarget(this.target, f, lod); gl.render(p._boxMesh, p._cubeCamera.children[f] as THREE.Camera) }
    gl.autoClear = auto
    this.target.viewport.set(0, 0, ENV_SIZE, ENV_SIZE)
    gl.setRenderTarget(null)
  }
  dispose() { this.target.dispose(); this.pmrem.dispose() }
}

/* ───────── street lamps ───────── */
const FIELD_HALF = 512, LAMP_H = 7.4, POOL = 8, LAMP_R = 30
const LAMP_COLOR = new THREE.Color(1, 0.74, 0.46)
/** Where a lamp's light leaves it, relative to the foot of the pole: out over the road along local +Z. */
const HEAD_REACH = 1.6
/** Marks a pooled lamp for the shaders: in the city its diffuse light mostly comes from the baked field, on the highway cars need all of it. */
const POOLED = 1.99, POOLED_WAY = 1.997

/**
 * Hundreds of lamps with two instruments: a top-down map of all their pools of light, sampled by every material, and
 * eight real point lights on the nearest ones for highlights and modelling. Lights fade with distance to the camera's
 * focus, so handing one from lamp to lamp never pops.
 *
 * The highway's lamps stand in a row, so there the pools need no map: every surface works them out from its place on the road, see
 * wayPool() in src/world/highway/light.ts. The point lights go to the next eight along the median.
 */
export class Lamps {
  readonly group = new THREE.Group()
  private readonly lights: THREE.PointLight[]
  private readonly field: THREE.WebGLRenderTarget
  private readonly quads: THREE.InstancedMesh
  private readonly cam = new THREE.OrthographicCamera(-FIELD_HALF, FIELD_HALF, -FIELD_HALF, FIELD_HALF, 0, 10)
  private readonly pick = new Int32Array(POOL)
  private readonly dist = new Float32Array(POOL)
  private signature = -1
  private age = 1
  private way = false
  constructor() {
    this.lights = Array.from({ length: POOL }, () => {
      const l = new THREE.PointLight(LAMP_COLOR, 0, LAMP_R, POOLED)
      this.group.add(l)
      return l
    })
    this.field = hdrTarget(1024, 1024, { format: THREE.RedFormat })
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
      vertexShader: 'out vec2 vP; void main() { vP = position.xy * 2.0; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: `in vec2 vP; layout(location = 0) out vec4 o; void main() { float d2 = dot(vP, vP) * ${(LAMP_R * LAMP_R).toFixed(1)}, h2 = ${(LAMP_H * LAMP_H).toFixed(2)};
        float r = min(dot(vP, vP), 1.0); o = vec4(pow(h2 / (h2 + d2), 2.2) * (1.0 - r * r)); }`,
    })
    this.quads = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), m, 1024)
    this.quads.frustumCulled = false
    // looking down with +X right and, by the swapped top and bottom, +Z up the texture: uv = xz / extent
    this.cam.position.set(0, 5, 0); this.cam.rotation.set(-Math.PI / 2, 0, 0); this.cam.updateMatrixWorld()
    surfaceUniforms.uLampField.value = this.field.texture
  }
  update(gl: THREE.WebGLRenderer, camera: THREE.Camera, dt: number) {
    const on = light.lamps, e = 0.66 * on
    if (arena.highway !== this.way) {
      this.way = arena.highway; this.age = 1
      for (const l of this.lights) { l.intensity = 0; l.distance = this.way ? LAMP_REACH : LAMP_R; l.decay = this.way ? POOLED_WAY : POOLED }
      surfaceUniforms.uLampFieldP.value.set(0, 0, 0, 1 / (2 * FIELD_HALF)); wayLamp.value.set(0, 0, 0, 0)
    }
    if (this.way) { this.line(camera, on); return }
    surfaceUniforms.uLampFieldP.value.set(LAMP_COLOR.r * e, LAMP_COLOR.g * e, LAMP_COLOR.b * e, 1 / (2 * FIELD_HALF))
    this.age += dt
    if (this.age > 0.12) { this.age = 0; if (on > 0) { this.bake(gl); this.assign(camera) } }
    if (on <= 0) for (const l of this.lights) l.intensity = 0
  }
  private line(camera: THREE.Camera, on: number) {
    const { s } = onHighway(camera.position.x, camera.position.z, here), e = 0.82 * on
    wayLamp.value.set(LAMP_COLOR.r * e, LAMP_COLOR.g * e, LAMP_COLOR.b * e, lampPhase(s) % 1)
    if (on <= 0) { for (const l of this.lights) l.intensity = 0; return }
    camera.getWorldDirection(fwd); highwayAt(s, road)
    // counted in lamps: the eight around a point some way ahead, each dark by the time it is handed on
    const focus = lampPhase(s + 55 * (fwd.x * road.tx + fwd.z * road.tz)), first = Math.floor(focus) - POOL / 2 + 1
    for (let i = first; i < first + POOL; i++) {
      const l = this.lights[((i % POOL) + POOL) % POOL], at = lampS(((i % LAMP_COUNT) + LAMP_COUNT) % LAMP_COUNT)
      highwayPos(at, 0, spot)
      l.position.set(spot.x, highwayY(at) + LAMP_HEIGHT - 0.2, spot.z)
      l.intensity = 0.66 * LAMP_HEIGHT * LAMP_HEIGHT * on * (1 - smoothstep(POOL / 2 - 1.3, POOL / 2, Math.abs(i - focus)))
      l.updateMatrixWorld()
    }
  }
  private bake(gl: THREE.WebGLRenderer) {
    let sig = 0, n = 0
    for (const p of runtime.props) if (p.kind === 'lamp') { sig += p.moved ? 1021 : 1 }
    if (sig === this.signature) return
    this.signature = sig
    for (const p of runtime.props) if (p.kind === 'lamp' && !p.moved && n < 1024) { headOf(p, head); m4.makeRotationX(-Math.PI / 2).scale(scl).setPosition(head.x, 0, head.z); this.quads.setMatrixAt(n++, m4) }
    this.quads.count = n
    this.quads.instanceMatrix.needsUpdate = true
    gl.setRenderTarget(this.field)
    gl.setClearColor(0, 0)
    gl.clear()
    const auto = gl.autoClear
    gl.autoClear = false
    if (n) gl.render(this.quads, this.cam)
    gl.autoClear = auto
    gl.setRenderTarget(null)
  }
  private assign(camera: THREE.Camera) {
    camera.getWorldDirection(fwd)
    const fx = camera.position.x + fwd.x * 14, fz = camera.position.z + fwd.z * 14
    this.dist.fill(1e9); this.pick.fill(-1)
    const props = runtime.props
    for (let i = 0; i < props.length; i++) {
      const p = props[i]
      if (p.kind !== 'lamp' || p.moved) continue
      let d = (p.x - fx) ** 2 + (p.z - fz) ** 2, k = i
      for (let j = 0; j < POOL; j++) if (d < this.dist[j]) { const od = this.dist[j], ok = this.pick[j]; this.dist[j] = d; this.pick[j] = k; d = od; k = ok }
    }
    // the first lamp left out sets the distance by which the others must have faded
    const edge = Math.min(Math.sqrt(this.dist[POOL - 1]), 90)
    for (let j = 0; j < POOL; j++) {
      const l = this.lights[j], i = this.pick[j]
      if (i < 0) { l.intensity = 0; continue }
      headOf(props[i], head)
      l.position.copy(head)
      l.intensity = 0.55 * LAMP_H * LAMP_H * light.lamps * (1 - smoothstep(edge * 0.6, edge, Math.sqrt(this.dist[j])))
      l.updateMatrixWorld()
    }
  }
  dispose() { this.field.dispose(); this.quads.geometry.dispose(); (this.quads.material as THREE.Material).dispose(); this.quads.dispose(); for (const l of this.lights) l.dispose() }
}
const here = highwayHere(), road = highwayPoint(), spot = { x: 0, z: 0 }
const head = new THREE.Vector3(), m4 = new THREE.Matrix4(), scl = new THREE.Vector3(2 * LAMP_R, 2 * LAMP_R, 1), qt = new THREE.Quaternion()
function headOf(p: { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number }, out: THREE.Vector3) {
  return out.set(0, LAMP_H, HEAD_REACH).applyQuaternion(qt.set(p.qx, p.qy, p.qz, p.qw)).add(ax.set(p.x, p.y, p.z))
}

/** The shadow map is laid out for the city and its hills. The ring reaches further, so there it is drawn this much larger. */
const WAY_CLOUDS = 1.8
/** Hands the cloud shadow map and how far it has drifted to every lit material. */
export function publishCloudShadow(clouds: Clouds) {
  surfaceUniforms.uCloudShadow.value = clouds.shadow.texture
  const k = arena.highway ? WAY_CLOUDS : 1
  surfaceUniforms.uCloudShadowP.value.set(1 / (2 * SHADOW_EXTENT * k), clouds.shadowDrift.x * k, clouds.shadowDrift.y * k, clouds.ready ? 0.96 : 0)
}
