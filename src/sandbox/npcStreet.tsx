import { useEffect, useMemo, useState } from 'react'
import { BufferAttribute, PlaneGeometry } from 'three'
import { useThree } from '@react-three/fiber'
import { Vehicles } from '@/cars/Vehicles'
import { registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { GameMode } from '@/core/types'
import { DamageSystem } from '@/damage/DamageSystem'
import { Npcs } from '@/npc/Npcs'
import { newSample, projectedLat } from '@/npc/path'
import { WALK_LINKS } from '@/npc/peds/graph'
import { pedWalkers } from '@/npc/peds/walkerFeed'
import { physics } from '@/physics/index'
import { PhysicsSystem } from '@/physics/PhysicsSystem'
import { PostFX } from '@/sky/PostFX'
import { SkySystem } from '@/sky/SkySystem'
import { World } from '@/world/World'
import { roadSDF, surfaceHeight } from '@/world/layout'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search)
/** The real city with people and traffic but no race, UI or camera rig. ?mode=race ?player=x,z,yaw,speed ?weather=rain ?density= */
function Session() {
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    // __cam(x, y, z, tx, ty, tz) from --eval or --steps
    Object.assign(window, { __cam: (x: number, y: number, z: number, tx: number, ty: number, tz: number) => { camera.position.set(x, y, z); camera.lookAt(tx, ty, tz); runtime.camera.position.copy(camera.position); camera.getWorldDirection(runtime.camera.forward) },
      // __charge(speed): aim the player along the pavement at the best-placed group of walkers and watch from across them
      __charge: (speed: number) => {
        const w = pedWalkers
        let best = -1, bn = 0, l = WALK_LINKS[0], at = 0
        for (let i = 0; i < w.count; i++) for (const k of WALK_LINKS) {
          if (k.kind !== 'side' || k.len < 90) continue
          const s = k.path.project(w.x[i], w.z[i])
          if (Math.abs(projectedLat()) > 1.4 || s < 45 || s > k.len - 25) continue
          let n = 0; for (let j = 0; j < w.count; j++) if (Math.hypot(w.x[j] - w.x[i], w.z[j] - w.z[i]) < 7) n++
          if (n > bn) { bn = n; best = i; l = k; at = s }
        }
        if (best < 0) return 'nobody'
        const a = l.path.at(at - speed * 1.7, newSample()), b = l.path.at(at, newSample()), v = l.wall
        physics.teleport('player', { x: a.x, z: a.z, yaw: Math.atan2(b.x - a.x, b.z - a.z) }, speed)
        const x = b.x + b.tz * v * 7.5 + b.tx * 5, z = b.z - b.tx * v * 7.5 + b.tz * 5;(window as unknown as { __cam: (...n: number[]) => void }).__cam(x, 2.1, z, b.x, 0.9, b.z)
        return `${bn} people near ${b.x.toFixed(0)}, ${b.z.toFixed(0)}`
      } })
  }, [camera])
  useEffect(() => {
    const mode = (q.get('mode') ?? 'freeroam') as GameMode, p = q.get('player')?.split(',').map(Number)
    useGame.setState({ mode, phase: mode === 'race' ? 'racing' : 'roaming', trafficDensity: Number(q.get('density') ?? 0.8), quality: 'high' })
    physics.setRaceBarriers(mode === 'race')
    if (p) { physics.spawnVehicle({ id: 'player', carId: 'meridian', kind: 'player', x: p[0], z: p[1], yaw: p[2], speed: p[3] ?? 0, paint: '#ff5a00' }); runtime.playerId = 'player' }
    // ?hold=1 keeps it at its starting speed, straight ahead
    if (p && q.get('hold')) return registerSystem('ai', () => physics.setControls('player', { throttle: 0.55 }))
  }, [])
  return null
}
/** Time spent in this owner's systems, smoothed, in window.__npcMs. */
function Meter() {
  useEffect(() => {
    const ms = { traffic: 0, people: 0, draw: 0, max: 0 }; Object.assign(window, { __npcMs: ms })
    let t = 0, sum = 0
    const from = () => { t = performance.now() }, to = (k: 'traffic' | 'people' | 'draw') => () => { const d = performance.now() - t; sum += d; ms[k] += (d - ms[k]) * 0.02; if (k === 'draw') { ms.max = Math.max(ms.max * 0.995, sum); sum = 0 } }
    const off = [registerSystem('ai', from, 9.9), registerSystem('ai', to('traffic'), 10.1), registerSystem('npc', from, 9.9), registerSystem('npc', to('people'), 20.1), registerSystem('world', from, 19.9), registerSystem('world', to('draw'), 21.1)]
    return () => off.forEach((f) => f())
  }, [])
  return null
}
/** ?world=0: flat colours in the shape of the street plan, for when only the people matter. */
function Ground() {
  const mesh = useMemo(() => {
    const N = 640, g = new PlaneGeometry(960, 960, N, N).rotateX(-Math.PI / 2), p = g.getAttribute('position'), c = new Float32Array(p.count * 3)
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), d = roadSDF(x, z); p.setY(i, surfaceHeight(x, z)); const v = d < 0 ? 0.09 : d < 4.5 ? 0.42 : 0.3; c.set([v, v, d < 0 ? v * 1.05 : v * 0.95], i * 3) }
    g.setAttribute('color', new BufferAttribute(c, 3)); g.computeVertexNormals()
    return g
  }, [])
  return <mesh geometry={mesh} receiveShadow><meshStandardMaterial vertexColors roughness={0.9} /></mesh>
}
export default function NpcStreet() {
  const [ready, set] = useState(false)
  useEffect(() => { const w = q.get('weather'); if (w) useGame.setState({ weather: w as 'rain' }); void physics.init().then(() => set(true)) }, [])
  const bare = q.get('world') === '0'
  return (<Stage plain={bare} cam={[92, 2.2, 104, 110, 1.2, 60]} settle={150}>{bare ? <Ground /> : <><SkySystem /><World /></>}{ready && (<><PhysicsSystem /><Session /><Vehicles /><DamageSystem /><Npcs /><Meter /></>)}{!bare && <PostFX />}</Stage>)
}
