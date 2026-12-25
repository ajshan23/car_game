import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef, type ReactNode } from 'react'
import * as THREE from 'three'
import { useLoaders } from '@/core/assets'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { GameLoop, GL_PROPS } from '@/Game'

const q = new URLSearchParams(location.search)
const nums = (k: string, d: number[]) => q.get(k)?.split(',').map(Number) ?? d
/** ?cam=x,y,z,tx,ty,tz overrides the bench camera. ?fov= too. */
function Cam({ from }: { from: number[] }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  useEffect(() => {
    const c = nums('cam', from)
    camera.position.set(c[0], c[1], c[2]); camera.lookAt(c[3], c[4], c[5])
    camera.fov = Number(q.get('fov') ?? 50); camera.updateProjectionMatrix()
    runtime.camera.position.copy(camera.position); camera.getWorldDirection(runtime.camera.forward)
  }, [])
  return null
}
function Stats({ settle }: { settle: number }) {
  const t = useRef({ n: 0, last: 0, acc: 0 })
  useFrame(({ gl }) => {
    const s = t.current, now = performance.now()
    if (s.last) s.acc = s.acc * 0.95 + (now - s.last) * 0.05
    s.last = now; s.n++
    ;(window as any).__stats = { fps: Math.round(1000 / (s.acc || 1)), calls: gl.info.render.calls, tris: gl.info.render.triangles, textures: gl.info.memory.textures, geometries: gl.info.memory.geometries }
    if (s.n > settle && useGame.getState().progress >= (useGame.getState().progress > 0 ? 1 : 0)) (window as any).__ready = true
  })
  return null
}
function Loaders({ children }: { children: ReactNode }) { useLoaders(); return <>{children}</> }
/** A ready-made canvas with the game loop running. `plain` adds neutral light and a tone mapper for benches without sky/post. */
export function Stage({ children, cam = [8, 5, 10, 0, 0.5, 0], plain = false, settle = 30 }: { children: ReactNode; cam?: number[]; plain?: boolean; settle?: number }) {
  return (
    <Canvas shadows dpr={1} camera={{ near: 0.05, far: 4000 }} gl={{ ...GL_PROPS, antialias: true, preserveDrawingBuffer: true, toneMapping: plain ? THREE.AgXToneMapping : THREE.NoToneMapping }}>
      <Loaders>
        <GameLoop /><Cam from={cam} /><Stats settle={settle} />
        {plain && (<><color attach="background" args={['#aebfcd']} /><hemisphereLight args={['#dfeaff', '#6b6558', 1.6]} /><directionalLight position={[30, 60, 20]} intensity={3.2} castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-40} shadow-camera-right={40} shadow-camera-top={40} shadow-camera-bottom={-40} /></>)}
        {children}
      </Loaders>
    </Canvas>
  )
}
