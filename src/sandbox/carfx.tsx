/** Beauty bench: ?car=&paint=&night=1&wet=1&speed=&lod=&row=1 (a row of all cars) */
import { useEffect } from 'react'
import * as THREE from 'three'
import { visuals } from '@/cars/CarVisual'
import { CARS } from '@/cars/specs'
import { Vehicles } from '@/cars/Vehicles'
import { registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import type { CarId } from '@/core/types'
import { DamageSystem } from '@/damage/DamageSystem'
import { BenchSky, fakeVehicle } from './carfxKit'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search), num = (k: string, d: number) => Number(q.get(k) ?? d)
function Cars() {
  useEffect(() => {
    if (q.get('row')) (Object.keys(CARS) as CarId[]).forEach((c, i) => runtime.vehicles.set(c, fakeVehicle(c, c, i < 3 ? 'rival' : 'traffic', (i - 3.5) * 3.4, 0, 0)))
    else runtime.vehicles.set('player', fakeVehicle('player', (q.get('car') ?? 'meridian') as CarId, 'player', 0, 0, num('yaw', 0), q.get('paint') ? `#${q.get('paint')}` : undefined))
    runtime.playerId = 'player'
    runtime.env.wetness = runtime.env.rain = num('wet', 0)
    const speed = num('speed', 0), steer = num('steer', 0)
    const off = registerSystem('post', (dt) => {
      for (const v of runtime.vehicles.values()) {
        v.speed = speed; v.steerAngle = steer; v.controls.brake = num('brake', 0); v.controls.indicator = num('ind', 0) as 0
        v.wheels.forEach((w, i) => { w.omega = speed / w.hubY; w.spin += w.omega * dt; w.steer = i < 2 ? steer : 0; w.brakeTemp = num('temp', 40) })
      }
      for (const vis of visuals.values()) if (q.get('dirt')) vis.pose.dirt = num('dirt', 0)
    })
    Object.assign(window, { __cars: visuals, THREE })
    return () => { off(); runtime.vehicles.clear() }
  }, [])
  return null
}
export default function CarFx() {
  return <Stage cam={[-3.2, 1.5, 4.6, 0, 0.5, 0]} settle={90}><ToneMap /><BenchSky night={!!q.get('night')} overcast={!!q.get('overcast')} /><Vehicles /><DamageSystem /><Cars /></Stage>
}
import { useThree } from '@react-three/fiber'
/** Benches have no PostFX, so tone-map on the renderer. */
export function ToneMap() { const gl = useThree((s) => s.gl); gl.toneMapping = THREE.AgXToneMapping; gl.toneMappingExposure = 1; return null }
