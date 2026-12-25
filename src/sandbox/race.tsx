/**
 * Race bench: a real race with the world, cars and rules, watched from a helicopter.
 *   ?s=race&follow=player|rival-0&dist=40&height=30&rivals=5&laps=1&line=0&autopilot=1 (autopilot: the player's car drives itself)
 */
import { useThree } from '@react-three/fiber'
import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { SUPERCARS } from '@/cars/specs'
import { Vehicles } from '@/cars/Vehicles'
import { events } from '@/core/events'
import { registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { DamageSystem } from '@/damage/DamageSystem'
import { physics } from '@/physics/index'
import { PhysicsSystem } from '@/physics/PhysicsSystem'
import { racingLine } from '@/race/line'
import { profileSet } from '@/race/profile'
import { RaceSystem } from '@/race/RaceSystem'
import { N, cnx, cnz, cx, cz, heightAt } from '@/race/track'
import { World } from '@/world/World'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search)
const num = (k: string, d: number) => Number(q.get(k) ?? d)

/** The racing line as a ribbon, blue where slow, red where fast. */
function Line() {
  const geo = useMemo(() => {
    const l = racingLine(), v = profileSet(l, SUPERCARS.meridian).profiles[6].v
    const pos: number[] = [], col: number[] = [], c = new THREE.Color()
    for (let i = 0; i <= N; i++) {
      const j = i % N
      for (const w of [0.2, -0.2]) { const x = cx[j] + cnx[j] * (l.e[j] + w), z = cz[j] + cnz[j] * (l.e[j] + w); pos.push(x, heightAt(x, z) + 0.05, z) }
      c.setHSL(0.66 * (1 - Math.min(1, Math.max(0, (v[j] - 17) / 55))), 0.9, 0.5)
      col.push(c.r, c.g, c.b, c.r, c.g, c.b)
    }
    const g = new THREE.BufferGeometry(), idx: number[] = []
    for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3) }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx)
    return g
  }, [])
  return <mesh geometry={geo}><meshBasicMaterial vertexColors side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-4} /></mesh>
}

function Follow() {
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    const look = new THREE.Vector3(), eye = new THREE.Vector3()
    return registerSystem('camera', () => {
      const v = runtime.vehicles.get(q.get('follow') ?? 'player')
      if (!v) return
      eye.set(0, 0, 1).applyQuaternion(v.quaternion).multiplyScalar(-num('dist', 26)).add(v.position); eye.y = v.position.y + num('height', 16)
      camera.position.copy(eye); look.copy(v.position); look.y += 1
      camera.lookAt(look)
      runtime.camera.position.copy(eye); camera.getWorldDirection(runtime.camera.forward)
    })
  }, [camera])
  return null
}

/** Mounted after the systems inside the canvas, so they are listening when the session starts. */
function Start() {
  useEffect(() => {
    useGame.setState({ rivals: num('rivals', 5), laps: num('laps', 1), transmission: 'auto' })
    events.emit('session:start', { mode: 'race', carId: 'meridian', paint: '#ff5a00' })
  }, [])
  return null
}

export default function RaceBench() {
  const [ready, setReady] = useState(false)
  useEffect(() => { physics.init().then(() => setReady(true)) }, [])
  return (
    <Stage plain>
      <World />
      {q.get('line') !== '0' && <Line />}
      {ready && (<><PhysicsSystem /><RaceSystem /><Vehicles /><DamageSystem /><Start /></>)}
      <Follow />
    </Stage>
  )
}
