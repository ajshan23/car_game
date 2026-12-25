/**
 * The frame from scene to screen: HDR scene → ambient occlusion → temporal AA → motion or lens blur →
 * rain overlay → bloom, sun shafts, eye adaptation → grade and film curve.
 */
import { view } from '@/camera/view'
import { N8AOPass } from 'n8ao'
import * as THREE from 'three'
import { clamp, damp, smoothstep } from '@/core/rng'
import { clock } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { Quality, VehicleState } from '@/core/types'
import { hdrTarget, Pass } from '../fullscreen'
import { light } from '../lighting'
import { overlay } from '../overlay'
import { look } from '../weather'
import { FINAL_FRAG } from './final'
import { COPY_FRAG, DOF_FRAG, DOF_SMOOTH_FRAG, DOWN_FRAG, EXPOSURE_FRAG, FOCUS_FRAG, LENS_FRAG, MAX_BOXES, MOTION_FRAG, RAYS_FRAG, TAA_FRAG, UP_FRAG, VELOCITY_FRAG } from './shaders'
import { highwayHeight } from '@/world/highway/layout'
import { arena } from '@/world/layout'

interface Tier { taa: boolean; msaa: number; ao: null | { samples: number; denoise: number; half: boolean }; bloomLevels: number; rays: boolean; motion: boolean }
const TIERS: Record<Quality, Tier> = {
  low: { taa: false, msaa: 2, ao: null, bloomLevels: 4, rays: false, motion: false },
  medium: { taa: true, msaa: 0, ao: { samples: 8, denoise: 4, half: true }, bloomLevels: 5, rays: true, motion: true },
  high: { taa: true, msaa: 0, ao: { samples: 16, denoise: 8, half: true }, bloomLevels: 6, rays: true, motion: true },
  ultra: { taa: true, msaa: 0, ao: { samples: 24, denoise: 8, half: false }, bloomLevels: 7, rays: true, motion: true },
}
const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b) } return r }
const JITTER = Array.from({ length: 16 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5] as const)
const tex = (t: THREE.Texture | null = null) => ({ value: t })
const num = (v = 0) => ({ value: v })
const m4 = () => ({ value: new THREE.Matrix4() })
const v2 = () => ({ value: new THREE.Vector2() })

interface Box { id: string; now: THREE.Matrix4; was: THREE.Matrix4; seen: number }

export class Pipeline {
  private readonly tier: Tier
  private readonly w: number
  private readonly h: number
  private readonly scene: THREE.WebGLRenderTarget
  private readonly ao: N8AOPass | null = null
  private readonly lit: THREE.WebGLRenderTarget
  private readonly velocityRT: THREE.WebGLRenderTarget
  private readonly history: THREE.WebGLRenderTarget[] = []
  private readonly work: THREE.WebGLRenderTarget
  private readonly bloom: THREE.WebGLRenderTarget[] = []
  private readonly bloomUp: THREE.WebGLRenderTarget[] = []
  private readonly raysRT: THREE.WebGLRenderTarget[] = []
  private readonly exposure: THREE.WebGLRenderTarget[]
  private readonly focus: THREE.WebGLRenderTarget[]
  private readonly lensRT: THREE.WebGLRenderTarget
  private readonly nf = v2()
  private readonly depth: { value: THREE.Texture }
  private readonly velocity; private readonly taa; private readonly motion; private readonly dof; private readonly dofSmooth; private readonly focusPass
  private readonly down; private readonly up; private readonly expo; private readonly rays; private readonly lens; private readonly copy; private readonly final
  private readonly passes: Pass<any>[]
  private frame = 0
  private flip = 0
  private reset = true
  private readonly vp = new THREE.Matrix4()
  private readonly prevVP = new THREE.Matrix4()
  private readonly proj = new THREE.Matrix4()
  private readonly prevEye = new THREE.Vector3()
  private readonly boxes: Box[] = Array.from({ length: MAX_BOXES }, () => ({ id: '', now: new THREE.Matrix4(), was: new THREE.Matrix4(), seen: -1 }))
  private aberration = 0
  private lensK = 0
  private raysK = 0
  private dofK = 0
  private lensTime = 0

  constructor(private readonly gl: THREE.WebGLRenderer, w: number, h: number, quality: Quality) {
    const t = (this.tier = TIERS[quality])
    this.w = w = Math.max(16, Math.floor(w)); this.h = h = Math.max(16, Math.floor(h))
    const texel = new THREE.Vector2(1 / w, 1 / h)
    this.scene = hdrTarget(w, h, { depthBuffer: true, samples: t.msaa })
    this.scene.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType)
    this.scene.depthTexture.minFilter = this.scene.depthTexture.magFilter = THREE.NearestFilter
    this.depth = { value: this.scene.depthTexture }
    this.lit = t.ao ? hdrTarget(w, h) : this.scene
    this.velocityRT = hdrTarget(w, h, { format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
    if (t.taa) this.history.push(hdrTarget(w, h), hdrTarget(w, h))
    this.work = hdrTarget(w, h)
    for (let i = 0, bw = w / 2, bh = h / 2; i < t.bloomLevels && bh >= 4; i++, bw /= 2, bh /= 2) { this.bloom.push(hdrTarget(bw, bh, { type: THREE.HalfFloatType })); this.bloomUp.push(hdrTarget(bw, bh)) }
    if (t.rays) this.raysRT.push(hdrTarget(w / 4, h / 4), hdrTarget(w / 4, h / 4))
    const one = () => hdrTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
    this.exposure = [one(), one()]; this.focus = [one(), one()]
    this.lensRT = hdrTarget(w / 2, h / 2, { type: THREE.UnsignedByteType })

    this.velocity = new Pass(VELOCITY_FRAG, {
      uDepth: this.depth, uInvVP: m4(), uVP: { value: this.vp }, uPrevVP: { value: this.prevVP }, uEye: { value: new THREE.Vector3() }, uBoxes: num(),
      uBoxInv: { value: this.boxes.map(() => new THREE.Matrix4()) }, uBoxPrev: { value: this.boxes.map(() => new THREE.Matrix4()) },
      uBoxMin: { value: this.boxes.map(() => new THREE.Vector3()) }, uBoxMax: { value: this.boxes.map(() => new THREE.Vector3()) },
    })
    this.taa = new Pass(TAA_FRAG, { uColor: tex(), uHistory: tex(), uVelocity: tex(this.velocityRT.texture), uDepth: this.depth, uTexel: { value: texel }, uJitter: v2(), uReset: num(1) })
    this.motion = new Pass(MOTION_FRAG, { uColor: tex(), uVelocity: tex(this.velocityRT.texture), uDepth: this.depth, uTexel: { value: texel }, uAmount: num(), uFrame: num(), uNF: this.nf })
    this.dof = new Pass(DOF_FRAG, { uColor: tex(), uDepth: this.depth, uFocus: tex(), uTexel: { value: texel }, uAperture: num(), uMaxR: num(), uDeep: num(), uNF: this.nf, uFrame: num() })
    this.dofSmooth = new Pass(DOF_SMOOTH_FRAG, { uColor: tex(), uTexel: { value: texel } })
    this.focusPass = new Pass(FOCUS_FRAG, { uDepth: this.depth, uPrev: tex(), uNF: this.nf, uRate: num(1), uTarget: num() })
    this.down = new Pass(DOWN_FRAG, { uColor: tex(), uTexel: v2(), uFirst: num() })
    this.up = new Pass(UP_FRAG, { uColor: tex(), uBase: tex(), uTexel: v2(), uSpread: num(0.5) })
    this.expo = new Pass(EXPOSURE_FRAG, { uColor: tex(), uPrev: tex(), uDt: num(), uMin: num(0.4), uMax: num(6) })
    this.rays = new Pass(RAYS_FRAG, { uColor: tex(), uDepth: this.depth, uSun: v2(), uStep: num(), uMask: num(), uAspect: num(w / h), uFrame: num() })
    this.lens = new Pass(LENS_FRAG, { uTime: num(), uAmount: num(), uAspect: num(w / h) })
    this.copy = new Pass(COPY_FRAG, { uColor: tex() })
    this.final = new Pass(FINAL_FRAG, {
      uColor: tex(), uBloom: tex(this.bloomUp[0].texture), uRays: tex(this.raysRT[0]?.texture ?? null), uExposure: tex(), uDepth: this.depth, uLens: tex(this.lensRT.texture), uTexel: { value: texel },
      uBloomK: num(), uRaysK: num(), uBias: num(1), uSat: num(1), uContrast: num(1), uWarm: num(), uVignette: num(0.42), uAberration: num(), uSharpen: num(t.taa ? 0.12 : 0), uFrame: num(), uTime: num(),
      uLensK: num(), uHeat: num(), uAspect: num(w / h), uHorizonY: num(0.5), uNight: num(),
    })
    const named = { velocity: this.velocity, taa: this.taa, motion: this.motion, dof: this.dof, dofSmooth: this.dofSmooth, focus: this.focusPass, bloomDown: this.down, bloomUp: this.up, exposure: this.expo, rays: this.rays, lens: this.lens, copy: this.copy, final: this.final }
    this.passes = Object.values(named)
    // names show up in GPU captures and in the sky bench's profiler
    for (const [k, p] of Object.entries(named)) p.material.name = k

    if (t.ao) {
      this.ao = new N8AOPass(new THREE.Scene(), new THREE.PerspectiveCamera(), w, h)
      this.ao.beautyRenderTarget.dispose()
      this.ao.autoDetectTransparency = false
      const c = this.ao.configuration
      c.transparencyAware = false; c.autoRenderBeauty = false; c.gammaCorrection = false
      c.halfRes = t.ao.half; c.aoSamples = t.ao.samples; c.denoiseSamples = t.ao.denoise; c.denoiseRadius = 10; c.denoiseIterations = 2
      c.aoRadius = 1.9; c.distanceFalloff = 0.7; c.intensity = 2.1
      // Occluded light is not black: it has bounced off something, mostly warm ground.
      c.color = new THREE.Color(0.035, 0.03, 0.026)
      this.ao.beautyRenderTarget = this.scene
    }
  }

  get target() { return this.scene }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number) {
    const gl = this.gl, t = this.tier, e = runtime.env, g = useGame.getState(), real = Math.max(dt, 1e-3)
    this.frame++
    gl.info.autoReset = false
    gl.info.reset()
    camera.updateMatrixWorld()
    this.proj.copy(camera.projectionMatrix)
    this.nf.value.set(camera.near, 1 - camera.near / camera.far)

    /* a cut in the picture invalidates everything remembered about it */
    const moved = this.prevEye.distanceTo(camera.position)
    if (moved > 6 + 140 * real) this.reset = true
    this.prevEye.copy(camera.position)

    this.vp.multiplyMatrices(this.proj, camera.matrixWorldInverse)
    if (this.reset) this.prevVP.copy(this.vp)

    /* scene, offset by a fraction of a pixel that temporal AA integrates */
    const j = JITTER[this.frame % JITTER.length]
    if (t.taa) {
      camera.projectionMatrix.elements[8] -= (2 * j[0]) / this.w
      camera.projectionMatrix.elements[9] -= (2 * j[1]) / this.h
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    }
    this.velocity.u.uInvVP.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse)
    this.velocity.u.uEye.value.copy(camera.position)
    gl.setRenderTarget(this.scene)
    gl.render(scene, camera)
    // three resolves the samples but never says that they are done with; a phone would write them all out to memory
    if (t.msaa) { const c = gl.getContext() as WebGL2RenderingContext; c.invalidateFramebuffer(c.DRAW_FRAMEBUFFER, [c.COLOR_ATTACHMENT0, c.DEPTH_ATTACHMENT]) }

    if (this.ao) {
      this.ao.scene = scene; this.ao.camera = camera
      this.ao.render(gl, this.lit, null)
    }
    camera.projectionMatrix.copy(this.proj)
    camera.projectionMatrixInverse.copy(this.proj).invert()

    let colour = this.lit
    const speed = Math.abs(runtime.player?.speed ?? 0)
    const motion = t.motion && g.motionBlur && !clock.paused
    if (t.taa || motion) { this.trackVehicles(camera); this.velocity.render(gl, this.velocityRT) }
    if (t.taa) {
      const out = this.history[this.flip], u = this.taa.u
      u.uColor.value = colour.texture; u.uHistory.value = this.history[1 - this.flip].texture
      u.uJitter.value.set(j[0], j[1]); u.uReset.value = this.reset ? 1 : 0
      this.taa.render(gl, out)
      colour = out
    }

    /* one of the two blurs, then whatever is drawn on top; history itself stays clean */
    const film = g.phase === 'garage' || g.phase === 'intro' || g.phase === 'menu' || (g.cameraMode === 'cinematic' && g.phase !== 'boot') || g.phase === 'finished'
    this.dofK = this.reset ? +film : damp(this.dofK, film ? 1 : 0, 3, real)
    if (this.dofK > 0.02 && t.taa) {
      const close = g.phase === 'garage'
      this.focusPass.u.uPrev.value = this.focus[1 - this.flip].texture; this.focusPass.u.uRate.value = this.reset ? 1 : 1 - Math.exp(-4 * real); this.focusPass.u.uTarget.value = view.focus
      this.focusPass.render(gl, this.focus[this.flip])
      const u = this.dof.u
      u.uColor.value = colour.texture; u.uFocus.value = this.focus[this.flip].texture; u.uFrame.value = this.frame % 64
      u.uDeep.value = view.focus > 0 ? 2.6 : 0.4
      u.uMaxR.value = (this.h / 900) * (close ? 11 : 8) * this.dofK
      // blur disc of a fast lens grows with focal length squared; in pixels at infinity
      u.uAperture.value = (this.h / 900) * (close ? 15 : 7) * this.dofK * clamp((50 / camera.fov) ** 1.5, 0.5, 4)
      // the lit frame has been resolved into the history by now, so its target is free to use
      const spare = this.lit !== this.scene
      this.dof.render(gl, spare ? this.lit : this.work)
      if (spare) { this.dofSmooth.u.uColor.value = this.lit.texture; this.dofSmooth.render(gl, this.work) }
      colour = this.work
    } else if (motion && !this.reset) {
      const u = this.motion.u
      u.uColor.value = colour.texture; u.uFrame.value = this.frame % 64
      u.uAmount.value = 0.62 * clamp(1 / 60 / real, 0.25, 1.5) * (0.35 + 0.65 * smoothstep(6, 45, speed))
      this.motion.render(gl, this.work)
      colour = this.work
    }
    if (overlay.active) {
      if (colour !== this.work) { this.copy.u.uColor.value = colour.texture; this.copy.render(gl, this.work); colour = this.work }
      overlay.uniforms.uDepth.value = this.depth.value; overlay.uniforms.uRes.value.set(this.w, this.h); overlay.uniforms.uNF.value.copy(this.nf.value)
      const auto = gl.autoClear
      gl.autoClear = false
      gl.setRenderTarget(this.work)
      gl.render(overlay.scene, camera)
      gl.autoClear = auto
    }

    this.renderBloom(colour.texture)
    this.renderExposure(real)
    this.renderRays(colour.texture, camera, real)
    this.renderLens(g.cameraMode, g.phase, speed, clock.dt)

    const u = this.final.u
    u.uColor.value = colour.texture
    u.uExposure.value = this.exposure[this.flip].texture
    u.uBloomK.value = 0.035 + 0.03 * e.night + 0.035 * e.rain + 0.05 * clamp(look.fog / 0.011, 0, 1) + 0.02 * e.flash
    u.uRaysK.value = this.raysK
    u.uBias.value = 2.25 * 2 ** look.exposure
    u.uSat.value = look.saturation; u.uContrast.value = look.contrast; u.uWarm.value = look.warmth
    this.aberration = damp(this.aberration, smoothstep(45, 95, speed), 2, real)
    u.uAberration.value = this.aberration * 0.0045
    u.uLensK.value = this.lensK
    // only a road the sun has baked shimmers, and only seen along its surface
    const hot = smoothstep(26, 31, e.temperature) * (1 - e.wetness) * smoothstep(0.35, 0.7, e.sunDir.y) * (1 - e.night) * light.openness
    u.uHeat.value = hot * smoothstep(12, 3, camera.position.y - (arena.highway ? highwayHeight(camera.position.x, camera.position.z) : 0))
    camera.getWorldDirection(v3)
    u.uHorizonY.value = 0.5 - (Math.tan(Math.asin(clamp(v3.y, -0.99, 0.99))) / Math.tan((camera.fov * Math.PI) / 360)) * 0.5
    u.uTime.value = clock.time % 600; u.uFrame.value = this.frame % 64; u.uNight.value = e.night
    this.final.render(gl, null)

    this.prevVP.copy(this.vp)
    this.flip = 1 - this.flip
    this.reset = false
  }

  /** Nearest vehicles with their pose now and a frame ago, for object motion. */
  private trackVehicles(camera: THREE.Camera) {
    const u = this.velocity.u
    let n = 0
    for (const v of runtime.vehicles.values()) {
      if (n === MAX_BOXES) break
      if (v.id !== runtime.playerId && v.position.distanceToSquared(camera.position) > 80 * 80) continue
      const b = this.boxOf(v.id)
      if (!b) continue
      b.was.copy(b.now)
      b.now.compose(v.position, v.quaternion, ONE)
      if (b.seen !== this.frame - 1) b.was.copy(b.now)
      b.seen = this.frame
      const d = v.spec.dims, front = d.wheelbase / 2 + d.frontOverhang
      u.uBoxInv.value[n].copy(b.now).invert(); u.uBoxPrev.value[n].copy(b.was)
      u.uBoxMin.value[n].set(-d.width / 2 - 0.12, 0.045, front - d.length - 0.12); u.uBoxMax.value[n].set(d.width / 2 + 0.12, d.height + 0.25, front + 0.12)
      n++
    }
    u.uBoxes.value = n
  }
  private boxOf(id: VehicleState['id']): Box | null {
    let free: Box | null = null
    for (const b of this.boxes) { if (b.id === id) return b; if (b.seen < this.frame - 1) free ??= b }
    if (free) { free.id = id; free.seen = -2 }
    return free
  }
  private renderBloom(src: THREE.Texture) {
    const d = this.down.u, u = this.up.u, n = this.bloom.length
    let prev = src, pw = this.w, ph = this.h
    for (let i = 0; i < n; i++) {
      const rt = this.bloom[i]
      d.uColor.value = prev; d.uTexel.value.set(1 / pw, 1 / ph); d.uFirst.value = i === 0 ? 1 : 0
      this.down.render(this.gl, rt)
      prev = rt.texture; pw = rt.width; ph = rt.height
    }
    u.uSpread.value = 0.62
    for (let i = n - 2; i >= 0; i--) {
      const from = i === n - 2 ? this.bloom[n - 1] : this.bloomUp[i + 1]
      u.uColor.value = from.texture; u.uBase.value = this.bloom[i].texture; u.uTexel.value.set(1 / from.width, 1 / from.height)
      this.up.render(this.gl, this.bloomUp[i])
    }
  }
  private renderExposure(real: number) {
    const u = this.expo.u
    u.uColor.value = this.bloom[Math.min(3, this.bloom.length - 1)].texture
    u.uPrev.value = this.exposure[1 - this.flip].texture
    // the first frames settle at once, before anyone is watching
    u.uDt.value = this.frame < 40 || this.reset ? 1e3 : real
    u.uMin.value = 0.32; u.uMax.value = 6.5
    this.expo.render(this.gl, this.exposure[this.flip])
  }
  private renderRays(src: THREE.Texture, camera: THREE.PerspectiveCamera, real: number) {
    if (!this.raysRT.length) return
    v3.copy(light.keyDir).multiplyScalar(1000).add(camera.position)
    camera.getWorldDirection(fwd)
    const facing = fwd.dot(light.keyDir)
    v3.project(camera)
    const off = Math.max(Math.abs(v3.x), Math.abs(v3.y))
    const lum = Math.max(light.key.r, light.key.g, light.key.b)
    const want = facing > 0.15 ? smoothstep(2.1, 0.9, off) * smoothstep(0.02, 1.2, lum) * (0.1 + 220 * look.haze) * (0.25 + 0.75 * light.openness) : 0
    this.raysK = damp(this.raysK, clamp(want, 0, 0.32), 5, real)
    if (this.raysK < 0.004) { this.raysK = 0; return }
    const u = this.rays.u, [a, b] = this.raysRT
    u.uSun.value.set(v3.x * 0.5 + 0.5, v3.y * 0.5 + 0.5); u.uFrame.value = this.frame % 64
    u.uColor.value = src; u.uMask.value = 1; this.rays.render(this.gl, a)
    u.uMask.value = 0
    u.uColor.value = a.texture; u.uStep.value = 0.75; this.rays.render(this.gl, b)
    u.uColor.value = b.texture; u.uStep.value = 0.16; this.rays.render(this.gl, a)
  }
  private renderLens(mode: string, phase: string, speed: number, dt: number) {
    const outside = (mode === 'chase' || mode === 'chaseFar' || mode === 'hood') && (phase === 'racing' || phase === 'roaming' || phase === 'grid')
    this.lensK = damp(this.lensK, outside ? smoothstep(0.1, 0.8, runtime.env.rain) : 0, outside ? 0.5 : 8, Math.max(dt, 1e-3))
    if (this.lensK < 0.01) { this.lensK = 0; return }
    // airflow drives the runners; integrating keeps them from jumping when speed changes
    this.lensTime += dt * (1 + speed * 0.03)
    const u = this.lens.u
    u.uTime.value = this.lensTime; u.uAmount.value = runtime.env.rain;
    this.lens.render(this.gl, this.lensRT)
  }
  dispose() {
    this.gl.info.autoReset = true
    for (const p of this.passes) p.dispose()
    for (const r of [this.scene, this.lit, this.velocityRT, ...this.history, this.work, ...this.bloom, ...this.bloomUp, ...this.raysRT, ...this.exposure, ...this.focus, this.lensRT]) r?.dispose()
    // the pass has no dispose of its own
    const ao = this.ao
    if (ao) {
      for (const r of [ao.writeTargetInternal, ao.readTargetInternal, ao.accumulationRenderTarget, ao.depthDownsampleTarget, ao.bluenoise, ao.depthMipAtlas]) r?.dispose()
      for (const q of [ao.effectShaderQuad, ao.poissonBlurQuad, ao.effectCompositerQuad, ao.depthDownsampleQuad, ao.accumulationQuad, ao.copyQuad]) q?.material.dispose()
    }
  }
}
const ONE = new THREE.Vector3(1, 1, 1), v3 = new THREE.Vector3(), fwd = new THREE.Vector3()
