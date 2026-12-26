import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'
import { damp } from '@/core/rng'
import { touch } from '@/core/device'
import { clock, registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { tier } from '@/core/tier'
import type { VehicleState } from '@/core/types'
import { CARS, SUPERCAR_IDS, TRAFFIC_IDS } from './specs'
import { loadCar, peekCar } from './carAsset'
import { CarVisual, visuals } from './CarVisual'
import { Cluster } from './cluster'
import { CarLamps } from './lamps'
import { LiveReflections, RearView } from './reflections'
import { view } from '@/camera/view'
import { other } from '@/cinematic/stage'
import { ShaderWarmup } from './warmup'

export { CarModel } from './CarModel'

/** A car keeps its detailed model this much further out than where it got it, m. */
const LINGER = 6

const scratch = { a: new THREE.Vector3() }

/** Fill the render pose from the simulation. */
function readPose(v: VehicleState, vis: CarVisual, dt: number) {
  const p = vis.pose, env = runtime.env, c = v.controls, w = v.wheels
  const hub = p.hubY as number[], steer = p.steer as number[], camber = p.camber as number[], spin = p.spin as number[], omega = p.omega as number[], temp = p.brakeTemp as number[]
  for (let i = 0; i < 4; i++) { hub[i] = w[i].hubY; steer[i] = w[i].steer; camber[i] = w[i].camber; spin[i] = w[i].spin; omega[i] = w[i].omega; temp[i] = w[i].brakeTemp }
  p.steerWheel = v.steerAngle * v.spec.steering.ratio
  const dark = env.night > 0.3 || env.rain > 0.25 || env.fog > 0.55, on = c.headlights || dark, electric = v.engineOn || v.kind !== 'traffic'
  const blink = Math.sin(clock.time * Math.PI * 3) > 0
  // filaments and LEDs both look better with a few milliseconds of rise
  const k = (cur: number, to: number) => damp(cur, electric ? to : 0, 28, dt)
  p.head = k(p.head, on ? 15 : 1.4); p.tail = k(p.tail, on ? 1.7 : 0.12)
  p.brake = k(p.brake, c.brake > 0.03 || (v.fidelity === 'simple' && v.longG < -0.12) ? 5 : 0); p.reverse = k(p.reverse, v.gear < 0 ? 5 : 0)
  p.indL = k(p.indL, c.indicator > 0 && blink ? 6 : 0); p.indR = k(p.indR, (c.indicator < 0 || c.indicator === 2) && blink ? 6 : 0)
  // road film builds with distance, quickly off-road and slowly on tarmac; rain rinses the upper body
  const s = Math.abs(v.speed); let loose = 0
  for (let i = 0; i < 4; i++) if (w[i].onGround && w[i].surface !== 'asphalt' && w[i].surface !== 'kerb' && w[i].surface !== 'sidewalk' && w[i].surface !== 'paved') loose++
  p.dirt = THREE.MathUtils.clamp(p.dirt + dt * s * (0.000012 + loose * 0.00035 + env.wetness * 0.00006) - dt * env.rain * 0.004, 0, 1)
  p.wet = damp(p.wet, Math.max(env.rain, env.wetness * 0.6), 0.6, dt)
  p.airflow = damp(p.airflow, THREE.MathUtils.clamp(s / 28, 0, 1), 2, dt)
  p.soot = v.damage.onFire ? Math.min(1, p.soot + dt * 0.12) : p.soot
}

export function Vehicles() {
  const scene = useThree((s) => s.scene), gl = useThree((s) => s.gl), quality = useGame((s) => s.quality)
  useEffect(() => {
    const t = tier(quality).live
    if (!t) return
    const live = new LiveReflections(t.size, t.far), rear = new RearView()
    let turn = 0
    const off = registerSystem('world', () => {
      const v = visuals.get(runtime.playerId)
      if (!v || !v.group.visible) return
      // in the driver's seat the mirrors and the bodywork take turns, so the extra picture costs nothing
      const seated = useGame.getState().cameraMode === 'cockpit' && !view.lookBack
      if (!seated) rear.off(v)
      if (seated && turn++ % 2 === 0) rear.render(gl, scene, v); else live.render(gl, scene, v)
    }, 90)
    return () => { off(); for (const v of visuals.values()) { v.uniforms.uLiveMix.value = 0; v.uniforms.uLiveCube.value = null; rear.off(v); v.uniforms.uRear.value = null }; live.dispose(); rear.dispose() }
  }, [gl, scene, quality])
  useEffect(() => {
    const root = new THREE.Group(); root.name = 'vehicles'; scene.add(root)
    let beam = tier(useGame.getState().quality).beam, lamps = new CarLamps(root, beam)
    let warm: ShaderWarmup | null = null, gone = false, cluster: { vis: CarVisual; dash: Cluster } | null = null
    // over a phone's connection only the two cars of the opening come first, the third while the menu is up
    const mine = useGame.getState().carId
    for (const id of touch ? [mine, other(mine)] : SUPERCAR_IDS) void loadCar(id).then((a) => { if (!gone) warm ??= new ShaderWarmup(scene, a) })
    // The menu is a good time to fetch the cars of other people, one after the other: a highway full of them starts at a run.
    let fetching = false
    const fetchTraffic = async () => { if (fetching) return; fetching = true; for (const id of [...SUPERCAR_IDS, ...TRAFFIC_IDS]) if (!gone) await loadCar(id).catch(() => undefined) }
    const offPhase = useGame.subscribe((s) => { if (s.phase !== 'boot' && s.phase !== 'intro') void fetchTraffic() })
    const off = registerSystem('world', (dt) => {
      const cam = runtime.camera.position, { detail, beam: want, live } = tier(useGame.getState().quality)
      if (want !== beam) { lamps.dispose(); lamps = new CarLamps(root, (beam = want)) }
      for (const [id, vis] of visuals) if (runtime.vehicles.get(id)?.carId !== vis.asset.id) { vis.dispose(); visuals.delete(id) }
      warm?.tick()
      lamps.begin(); lamps.resetShafts()
      for (const [id, v] of runtime.vehicles) {
        let vis = visuals.get(id)
        if (!vis) {
          const asset = peekCar(v.carId)
          if (!asset) continue
          vis = new CarVisual(asset, id, v.paint || CARS[v.carId].paints[0].color, { rain: v.kind !== 'traffic', live: v.kind === 'player' && live !== null })
          vis.pose.dirt = v.kind === 'traffic' ? 0.25 : 0.04
          visuals.set(id, vis); root.add(vis.group)
        }
        const g = vis.group
        g.position.copy(v.position); g.quaternion.copy(v.quaternion)
        const d = scratch.a.copy(v.position).distanceTo(cam), reach = detail[v.kind === 'traffic' ? 1 : 0]
        if (id !== runtime.playerId) vis.setLod(reach > 0 && d < reach + (vis.lod === 'hero' ? LINGER : 0) ? 'hero' : 'lod1')
        vis.caster.castShadow = d < 120
        readPose(v, vis, dt)
        vis.update()
        lamps.add(v, vis, d, id === runtime.playerId)
        // only the driver can read the instruments
        if (id === runtime.playerId && vis.asset.screen && useGame.getState().cameraMode === 'cockpit') {
          if (cluster?.vis !== vis) { cluster?.dash.dispose(); cluster = { vis, dash: new Cluster(vis.asset.screen) }; vis.uniforms.uScreen.value = cluster.dash.texture }
          cluster.dash.update(v, dt)
        }
        if (d < 110) lamps.shaft(vis)
      }
      lamps.end(visuals.has(runtime.playerId))
    }, 10)
    return () => { gone = true; off(); offPhase(); warm?.dispose(); cluster?.dash.dispose(); lamps.dispose(); for (const v of visuals.values()) v.dispose(); visuals.clear(); root.removeFromParent() }
  }, [scene])
  return null
}
