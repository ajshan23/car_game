/**
 * Camera and opening on a bare map with invented cars: no physics, sky or world needed.
 *   ?s=uicam&m=<camera mode>&at=<arc length>&v=<m/s>   a car riding the circuit
 *   ?s=uicam&seq=intro|backdrop|grid|finish|garage&t=<seconds>[&ui=1]   a shot list, run up to t
 */
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { CameraRig } from '@/camera/CameraRig'
import { Vehicles } from '@/cars/Vehicles'
import { cinema } from '@/cinematic/cinema'
import { BACKDROP, HERO_POSE, INTRO } from '@/cinematic/shots'
import { clock, registerSystem, tick } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { CameraMode } from '@/core/types'
import { Overlay } from '@/ui/Overlay'
import { useUi } from '@/ui/flow'
import { CIRCUIT_LENGTH, GRID_SLOTS, MAP_HALF, STANDS, roadSDF, surfaceHeight } from '@/world/layout'
import { BUILDINGS } from '@/world/placements'
import { fakeCar, rideCircuit } from './fakeCar'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search), seq = q.get('seq'), at = Number(q.get('at') ?? 1300), speed = Number(q.get('v') ?? 55), until = Number(q.get('t') ?? 2)

function Ground() {
  const geo = useMemo(() => {
    const n = 500, g = new THREE.PlaneGeometry(MAP_HALF * 2, MAP_HALF * 2, n, n).rotateX(-Math.PI / 2), p = g.attributes.position, c = new Float32Array(p.count * 3)
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), d = roadSDF(x, z)
      p.setY(i, surfaceHeight(x, z)); const k = d < 0 ? [0.055, 0.058, 0.062] : z > 446 ? [0.05, 0.12, 0.17] : z < -80 ? [0.1, 0.16, 0.06] : [0.3, 0.29, 0.27]
      c.set(k, i * 3)
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.computeVertexNormals()
    return g
  }, [])
  const boxes = useMemo(() => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.6 }), BUILDINGS.length + STANDS.length), o = new THREE.Object3D(), col = new THREE.Color()
    BUILDINGS.forEach((b, i) => { o.position.set(b.x, b.h / 2, b.z); o.rotation.y = b.yaw; o.scale.set(b.w, b.h, b.d); o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, col.setHSL(0.6, 0.08, 0.3 + (i % 5) * 0.06)) })
    STANDS.forEach((s, i) => { o.position.set(s.x - Math.sin(s.yaw) * s.rows * 0.42, 3.5, s.z - Math.cos(s.yaw) * s.rows * 0.42); o.rotation.y = s.yaw; o.scale.set(s.length, 7, s.rows * 0.85); o.updateMatrix(); m.setMatrixAt(BUILDINGS.length + i, o.matrix); m.setColorAt(BUILDINGS.length + i, col.set('#8f2a22')) })
    m.frustumCulled = false
    return m
  }, [])
  return <><mesh geometry={geo}><meshStandardMaterial vertexColors roughness={0.9} /></mesh><primitive object={boxes} /></>
}

function Script() {
  useEffect(() => {
    const g = useGame.getState()
    let s = at
    const riders: [ReturnType<typeof fakeCar>, number, number, number][] = []
    const put = (id: string, car: 'meridian' | 'fulgor' | 'stahl', kind: 'player' | 'rival', paint: string, where: number, v: number, lane: number) => { const c = fakeCar(id, car, kind, paint); riders.push([c, where, v, lane]); return c }
    const ride = (dt: number) => { for (const r of riders) { r[1] += r[2] * dt; rideCircuit(r[0], r[1], r[2], r[3]) } }
    const off = registerSystem('post', ride)
    if (seq === 'intro' || seq === 'backdrop' || seq === 'garage') {
      const h = fakeCar('show-hero', g.carId, 'rival', g.paint)
      h.position.set(HERO_POSE.x, 0, HERO_POSE.z); h.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), HERO_POSE.yaw); h.rpm = 900; h.gear = 0
      const lap = put('show-lap', 'stahl', 'rival', '#e5001c', 1905, 26, 3)
      g.set({ phase: seq === 'garage' ? 'garage' : seq === 'intro' ? 'intro' : 'menu' })
      if (seq === 'intro') cinema.play(INTRO, { onCue: (c) => { if (c === 'title') useUi.setState({ title: true }); if (c === 'lapper:straight') { const r = riders.find((x) => x[0] === lap)!; r[1] = CIRCUIT_LENGTH - 158; r[2] = 60 } } })
      if (seq === 'backdrop') cinema.play(BACKDROP)
    } else if (seq === 'grid') {
      GRID_SLOTS.slice(0, 6).forEach((p, i) => { const c = fakeCar(i === 5 ? 'player' : `rival-${i}`, i % 2 ? 'stahl' : 'fulgor', i === 5 ? 'player' : 'rival', ['#eef0ee', '#c00512', '#1f6fb5', '#ffc400', '#00873e', '#ff5a00'][i]); c.position.set(p.x, 0, p.z); c.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw) })
      runtime.playerId = 'player'; g.set({ phase: 'grid' })
    } else {
      put('player', g.carId, 'player', g.paint, seq === 'finish' ? -20 : s, speed, 0); runtime.playerId = 'player'
      put('rival-0', 'stahl', 'rival', '#e5001c', (seq === 'finish' ? -20 : s) + 22, speed, 2.5)
      g.set({ phase: seq === 'finish' ? 'finished' : 'racing', cameraMode: (q.get('m') ?? 'chase') as CameraMode })
    }
    // run to the requested moment, then hold it for the picture; __to(t) runs on to a later one
    let now = 0
    const to = (t: number) => { clock.paused = false; for (; now < t; now += 1 / 60) tick(1 / 60); clock.paused = true }
    to(until)
    Object.assign(window, { __to: to })
    const timer = setTimeout(() => { (window as unknown as { __ready: boolean }).__ready = true }, 2500)
    return () => { clearTimeout(timer); off() }
  }, [])
  return null
}
export default function UiCam() {
  return <><Stage plain settle={1e9}><Ground /><Vehicles /><CameraRig /><Script /></Stage>{q.get('ui') && <Overlay />}</>
}
