/** Crash bench: ?car=&paint=. Drive it from --eval / --steps with __hit(dir, kmh, at, opts), __cam(...), __move(kmh), __repair(). */
import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'
import { visuals } from '@/cars/CarVisual'
import { Vehicles } from '@/cars/Vehicles'
import { events, type CollisionEvent } from '@/core/events'
import { registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import type { CarId, SurfaceType, VehicleKind } from '@/core/types'
import { DamageSystem } from '@/damage/DamageSystem'
import { ToneMap } from './carfx'
import { BenchSky, fakeVehicle } from './carfxKit'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search)
type Dir = 'front' | 'rear' | 'left' | 'right' | 'roof'
// the bench stands on the straight in front of the pits, where the ground is flat
function Rig() {
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    const v = fakeVehicle('player', (q.get('car') ?? 'meridian') as CarId, (q.get('kind') ?? 'player') as VehicleKind, 0, 0, 0, q.get('paint') ? `#${q.get('paint')}` : undefined)
    runtime.vehicles.set('player', v); runtime.playerId = 'player'
    const s = v.spec.dims, zf = s.wheelbase / 2 + s.frontOverhang, zr = zf - s.length, w = s.width / 2
    let slip = 0, surface: SurfaceType = 'asphalt', times: number[] = [], last = 0
    const off = registerSystem('post', (dt) => {
      const now = performance.now(); if (last) times.push(now - last); last = now; if (times.length > 600) times = times.slice(-600)
      v.position.addScaledVector(v.velocity, dt); v.speed = v.velocity.length()
      v.wheels.forEach((x, i) => { const r = x.hubY; x.omega = (v.speed + (i > 1 ? slip * 9 : 0)) / r; x.spin += x.omega * dt; x.slip = slip; x.surface = surface; x.cx = v.position.x + (i % 2 ? -1 : 1) * s.trackF / 2; x.cz = v.position.z + (i < 2 ? 1 : -1) * s.wheelbase / 2; x.steer = v.damage.toe[i]; x.camber = v.damage.camber[i] })
    })
    const hit = (dir: Dir, kmh: number, at = 0, o: Partial<CollisionEvent> & { slide?: number } = {}) => {
      const u = kmh / 3.6, y = 0.5, b = { front: [at, y, zf, 0, 0, -1], rear: [at, y, zr, 0, 0, 1], left: [w, y, at, -1, 0, 0], right: [-w, y, at, 1, 0, 0], roof: [at, s.height, 0, 0, -1, 0] }[dir], J = v.spec.mass * u * 1.08
      events.emit('collision', { vehicleId: 'player', other: 'static', otherMaterial: 'concrete', x: v.position.x + b[0], y: b[1], z: v.position.z + b[2], nx: b[3], ny: b[4], nz: b[5], impulse: J, closing: u, tangential: 0, tx: dir === 'left' || dir === 'right' ? 0 : 1, ty: 0, tz: dir === 'left' || dir === 'right' ? -1 : 0, energy: (J * u) / 2, ...o })
    }
    Object.assign(window, {
      __hit: hit, __car: v, __vis: visuals, __env: runtime.env, THREE,
      __cam: (x: number, y: number, z: number, a: number, b: number, c: number) => { camera.position.set(x, y, z); camera.lookAt(a, b, c); runtime.camera.position.copy(camera.position) },
      __move: (kmh: number) => { v.velocity.set(0, 0, kmh / 3.6) }, __slip: (k: number, on: SurfaceType = 'asphalt') => { slip = k; surface = on },
      __repair: () => (window as any).__damage.repair('player'), __times: () => { const t = [...times].sort((a, b) => b - a); times = []; return { n: t.length, worst: t.slice(0, 4).map((x) => +x.toFixed(1)) } },
    })
    return () => { off(); runtime.vehicles.clear() }
  }, [camera])
  return null
}
export default function CarFxCrash() { return <Stage cam={[-3.2, 1.5, 4.8, 0, 0.5, 0.4]} settle={90}><ToneMap /><BenchSky overcast={!!q.get('overcast')} night={!!q.get('night')} /><Vehicles /><DamageSystem /><Rig /></Stage> }
