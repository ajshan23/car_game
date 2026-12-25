import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { type PerspectiveCamera, Vector3 } from 'three'
import { cinema } from '@/cinematic/cinema'
import { cancelCrash, crashMoment, crashSide, updateCrash } from '@/cinematic/crash'
import { FINISH, GRID } from '@/cinematic/shots'
import { driveStage, heroCar } from '@/cinematic/stage'
import { events } from '@/core/events'
import { clock, registerSystem } from '@/core/loop'
import { clamp, smoothstep } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { CameraMode, Phase, VehicleState } from '@/core/types'
import { arena } from '@/world/layout'
import { aftermath, snapAftermath } from './aftermath'
import { chase, snapChase } from './chase'
import { attachFree, free, snapFree } from './free'
import { onboard, snapOnboard } from './onboard'
import { orbit, resetOrbit } from './orbit'
import { createPose, type Pose } from './pose'
import { addTrauma, applyShake, resetShake } from './shake'
import { resetTrackside, trackside } from './trackside'
import { reducedMotion, view } from './view'

/** How much of the road and impact shake each view gets. */
const SHAKE: Record<CameraMode, number> = { chase: 1, chaseFar: 0.55, hood: 1, cockpit: 0.7, cinematic: 0.35, orbit: 0, free: 0 }
const DRIVING: ReadonlySet<Phase> = new Set<Phase>(['grid', 'racing', 'roaming', 'finished'])

const pose = createPose(), from = createPose(), last = new Vector3()
let mode: CameraMode | '' = '', carId = '', phase: Phase | '' = '', wasBack = false
let blend = 0, blendFor = 0, slow = 0, cut = true, shake = 0, lastReal = 0

const isChase = (m: string) => m === 'chase' || m === 'chaseFar'
function snap(m: CameraMode, car: VehicleState) {
  if (isChase(m)) snapChase(car, m === 'chaseFar')
  else if (m === 'cockpit' || m === 'hood') snapOnboard(car, m === 'cockpit')
  else if (m === 'cinematic') resetTrackside()
  else if (m === 'free') snapFree(pose)
}

function onPhase(next: Phase) {
  if (next === 'grid') { resetShake(); if (!reducedMotion()) cinema.play(GRID) }
  // the finish shot stands at the line of the circuit
  else if (next === 'finished') { if (!arena.highway) { resetTrackside(); cinema.play(FINISH) } }
  else if (next === 'roaming' || next === 'racing') { if (cinema.active) cinema.stop(); if (phase !== 'grid') { mode = ''; resetShake() } }
  else if (next === 'garage') resetOrbit()
  phase = next
}

/** Writes this frame's view into `pose`; leaves it untouched when nothing owns the camera. */
function compose(dt: number, real: number) {
  const g = useGame.getState(), driving = DRIVING.has(g.phase)
  cut = false; shake = 0; view.focus = 0
  if (g.phase !== phase) onPhase(g.phase)
  if (cinema.active) {
    const shot = cinema.update(pose, driving ? dt : clock.paused ? 0 : real)
    cut = cinema.takeCut()
    if (shot) {
      shake = shot.shake ?? 0
      if (!cinema.active && cinema.settle > 0) { blend = blendFor = cinema.settle; from.pos.copy(pose.pos); from.quat.copy(pose.quat); from.fov = pose.fov; mode = '' }
      if (cinema.active || driving) return
    }
  }
  if (g.phase === 'garage') {
    const car = heroCar()
    if (!car) return
    cut = mode !== 'orbit'; mode = 'orbit'
    orbit(pose, car, real)
    view.focus = pose.pos.distanceTo(car.position)
    return
  }
  const car = runtime.player
  if (!car || !driving) return
  const m = g.phase === 'finished' ? (arena.highway ? 'orbit' : 'cinematic') : g.cameraMode === 'orbit' ? 'chase' : g.cameraMode
  if (m !== mode || carId !== car.id) {
    // near and far chase share their springs, so switching between them glides instead of cutting
    if (m === 'orbit') cut = !snapAftermath(pose, car)
    else if (!(isChase(m) && isChase(mode) && carId === car.id)) { snap(m, car); cut = blend <= 0 }
    mode = m; carId = car.id
  }
  if (view.lookBack !== wasBack) { cut = true; wasBack = view.lookBack }
  if (isChase(m)) chase(pose, car, m === 'chaseFar', view.lookBack, dt, slow * 0.75 * crashSide(), slow * 1.7)
  else if (m === 'cockpit' || m === 'hood') onboard(pose, car, m === 'cockpit', view.lookBack, dt)
  else if (m === 'cinematic') { trackside(pose, car, dt); view.focus = pose.pos.distanceTo(car.position) }
  else if (m === 'orbit') { shake = aftermath(pose, car, dt); view.focus = pose.pos.distanceTo(car.position); return }
  else free(pose, real)
  shake = SHAKE[m]
}

export function CameraRig() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const freeCam = useGame((s) => s.cameraMode === 'free')
  useEffect(() => (freeCam ? attachFree() : undefined), [freeCam])
  useEffect(() => {
    // The canvas starts with a sensible view; keep it until something takes over.
    pose.pos.copy(camera.position); pose.quat.copy(camera.quaternion); pose.fov = camera.fov
    last.copy(camera.position); lastReal = clock.real
    const offs = [
      registerSystem('ai', () => driveStage(clock.real), 50),
      registerSystem('camera', (dt) => {
        const real = clock.real - lastReal
        lastReal = clock.real
        slow = clock.paused ? slow : updateCrash()
        compose(dt, real)
        if (blend > 0) {
          blend = Math.max(0, blend - (clock.paused ? 0 : real))
          const k = smoothstep(0, 1, blend / blendFor)
          pose.pos.lerp(from.pos, k); pose.quat.slerp(from.quat, k); pose.fov += (from.fov - pose.fov) * k
        }
        camera.position.copy(pose.pos); camera.quaternion.copy(pose.quat)
        if (shake > 0 && !clock.paused) {
          const px = pose.pos.x, py = pose.pos.y, pz = pose.pos.z
          applyShake(pose, DRIVING.has(useGame.getState().phase) ? runtime.player : undefined, dt, reducedMotion() ? shake * 0.2 : shake)
          camera.position.copy(pose.pos); camera.quaternion.copy(pose.quat)
          pose.pos.set(px, py, pz)
        }
        if (Math.abs(camera.fov - pose.fov) > 0.01 || camera.near !== pose.near) { camera.fov = pose.fov; camera.near = pose.near; camera.updateProjectionMatrix() }
        camera.updateMatrixWorld()
        const c = runtime.camera
        c.position.copy(camera.position)
        camera.getWorldDirection(c.forward)
        // A cut is not motion: without this the audio would hear a doppler sweep across the map.
        if (cut || real <= 0 || clock.paused) c.velocity.set(0, 0, 0)
        else c.velocity.subVectors(camera.position, last).divideScalar(real)
        last.copy(camera.position)
      }),
      events.on('collision', (e) => {
        const car = runtime.player
        if (!car || e.vehicleId !== car.id) return
        const deltaV = e.impulse / car.spec.mass
        addTrauma(clamp(deltaV / 9, 0, 0.95) + (e.tangential > 6 && deltaV > 0.15 ? 0.04 : 0))
        if (phase === 'racing' || phase === 'roaming') crashMoment(deltaV, e.nx * car.velocity.z - e.nz * car.velocity.x > 0 ? 1 : -1)
      }),
      events.on('camera:shake', (e) => addTrauma(e.amount)),
      events.on('vehicle:reset', (e) => { if (e.vehicleId === runtime.playerId) { mode = ''; cancelCrash() } }),
      events.on('session:start', () => { cancelCrash(); mode = ''; blend = 0; view.lookBack = false }),
      events.on('session:end', () => { cancelCrash(); mode = ''; blend = 0 }),
    ]
    return () => offs.forEach((off) => off())
  }, [camera])
  return null
}
