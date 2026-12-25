import { useEffect } from 'react'
import { registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { STANDS, STAND_BASE, STAND_ROW_DEPTH, STAND_ROW_RISE, circuitAt, terrainHeight } from '@/world/layout'
import { Crowd } from '@/npc/crowd/Crowd'
import type { VehicleState } from '@/core/types'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search)
/** ?rain=1 ?car=s,speed (a ghost car circulating from arc length s) ?mode=freeroam */
function Driver() {
  useEffect(() => registerSystem('env', () => { const r = Number(q.get('rain') ?? 0); runtime.env.rain = r; runtime.env.wetness = r }, 0), [])
  useEffect(() => {
    const c = q.get('car')?.split(',').map(Number)
    if (!c) return
    const p = { x: 0, y: 0, z: 0 }, v = { x: 0, y: 0, z: 0 }
    const car = { id: 'player', kind: 'player', position: p, velocity: v, speed: c[1] } as unknown as VehicleState
    runtime.vehicles.set('player', car); runtime.playerId = 'player'
    let s = c[0]
    return registerSystem('post', (dt) => { s += c[1] * dt; const a = circuitAt(s); p.x = a.x; p.z = a.z; v.x = a.tx * c[1]; v.z = a.tz * c[1] })
  }, [])
  return null
}
function Stands() {
  return (<>{STANDS.map((s) => (
    <group key={s.id} position={[s.x, terrainHeight(s.x, s.z) + STAND_BASE, s.z]} rotation-y={s.yaw}>
      {Array.from({ length: s.rows }, (_, r) => (<group key={r}>
        <mesh receiveShadow position={[0, r * STAND_ROW_RISE - 0.3, -r * STAND_ROW_DEPTH]}><boxGeometry args={[s.length, 0.6, STAND_ROW_DEPTH]} /><meshStandardMaterial color="#8b9096" /></mesh>
        <mesh receiveShadow position={[0, r * STAND_ROW_RISE + 0.4, -r * STAND_ROW_DEPTH - 0.15]}><boxGeometry args={[s.length - 1, 0.05, 0.38]} /><meshStandardMaterial color="#24508a" /></mesh>
      </group>))}
    </group>))}</>)
}
export default function NpcCrowd() {
  return (<Stage plain cam={[46, 3, 392, 46, 3.4, 410]}>
    <Driver /><Stands /><Crowd mode={(q.get('mode') as 'race') ?? 'race'} />
    <mesh receiveShadow rotation-x={-Math.PI / 2}><planeGeometry args={[1000, 1000]} /><meshStandardMaterial color="#5a5c5e" /></mesh>
  </Stage>)
}
