import { Canvas, useFrame } from '@react-three/fiber'
import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { AudioSystem } from '@/audio/AudioSystem'
import { CameraRig } from '@/camera/CameraRig'
import { Vehicles } from '@/cars/Vehicles'
import { useLoaders } from '@/core/assets'
import { clock, tick } from '@/core/loop'
import { useResolution } from '@/core/resolution'
import { useGame } from '@/core/store'
import { DamageSystem } from '@/damage/DamageSystem'
import { InputSystem } from '@/input/InputSystem'
import { Npcs } from '@/npc/Npcs'
import { PhysicsSystem } from '@/physics/PhysicsSystem'
import { physics } from '@/physics/index'
import { RaceSystem } from '@/race/RaceSystem'
import { PostFX } from '@/sky/PostFX'
import { SkySystem } from '@/sky/SkySystem'
import { problem } from '@/ui/problem'
import { World } from '@/world/World'

export function GameLoop() {
  const paused = useGame((s) => s.paused)
  useEffect(() => { clock.paused = paused }, [paused])
  // priority below 0 runs before everything else and leaves rendering to R3F / the composer
  useFrame((_, dt) => tick(dt), -100)
  return null
}
function Loaders({ children }: { children: React.ReactNode }) { useLoaders(); return <>{children}</> }

export const GL_PROPS = { antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: true } as const

export function Game() {
  const quality = useGame((s) => s.quality)
  const [ready, setReady] = useState(false)
  useEffect(() => { physics.init().then(() => setReady(true), (e) => problem('physics', e)) }, [])
  const { dpr, Governor } = useResolution(quality)
  return (
    <Canvas
      shadows={quality !== 'low' && 'percentage'} dpr={dpr}
      // every new size rebuilds the picture's buffers, so wait until the edge stops moving
      resize={{ debounce: { resize: 160, scroll: 50 } }}
      camera={{ fov: 55, near: 0.1, far: 4000, position: [40, 60, 470] }}
      gl={{ ...GL_PROPS, toneMapping: THREE.NoToneMapping }}
      onCreated={({ camera }) => camera.lookAt(0, 0, 200)}
    >
      <Loaders>
        <GameLoop />
        <InputSystem />
        <SkySystem />
        <World />
        {ready && (<><PhysicsSystem /><RaceSystem /><Vehicles /><DamageSystem /><Npcs /></>)}
        <CameraRig />
        <AudioSystem />
        <PostFX wait />
        <Governor />
      </Loaders>
    </Canvas>
  )
}
