/** The real city under the real sky, with one car. ?w=<preset>&t=<hour>&q=<quality>&car=x,z,yaw[,speed]&bare=1 (no world) */
import { useEffect, useState } from 'react'
import { useGame } from '@/core/store'
import type { Quality, WeatherPreset } from '@/core/types'
import { Vehicles } from '@/cars/Vehicles'
import { PhysicsSystem } from '@/physics/PhysicsSystem'
import { physics } from '@/physics/index'
import { runtime } from '@/core/runtime'
import { PostFX } from '@/sky/PostFX'
import { SkySystem } from '@/sky/SkySystem'
import { World } from '@/world/World'
import { Stage } from './Stage'
import { Handles } from './skyHandles'

const q = new URLSearchParams(location.search)
useGame.setState({
  weather: (q.get('w') ?? 'clear') as WeatherPreset, timeOfDay: Number(q.get('t') ?? 16.5), quality: (q.get('q') ?? 'high') as Quality, textureRes: '2k', phase: 'roaming', cameraMode: 'chase',
})
export default function SkyWorldBench() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    physics.init().then(() => {
      const [x, z, yaw, speed] = (q.get('car') ?? '40,386.5,1.5708').split(',').map(Number)
      physics.spawnVehicle({ id: 'me', carId: 'meridian', kind: 'player', paint: '#ff5a00', x, z, yaw, speed: speed || 0 })
      runtime.playerId = 'me'
      setReady(true)
    })
  }, [])
  return (
    <Stage cam={[32, 2, 387.5, 60, 1.2, 385]} settle={Number(q.get('settle') ?? 90)}>
      <SkySystem />
      <Handles />
      {!q.has('bare') && <World />}
      {ready && (<><PhysicsSystem /><Vehicles /></>)}
      <PostFX />
    </Stage>
  )
}
