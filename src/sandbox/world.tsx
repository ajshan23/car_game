import { Suspense, lazy } from 'react'
import { runtime } from '@/core/runtime'
import { surfaceHeight } from '@/world/layout'
import { PROPS } from '@/world/placements'
import { World } from '@/world/World'
import { useThree } from '@react-three/fiber'
import { Stage } from './Stage'
/** ?sky=1 uses the real sky and post chain, otherwise neutral light. Loaded on demand because the sky module patches three's shader chunks. */
// physics fills this in the game; the sky's lamps read it
if (!runtime.props.length) runtime.props = PROPS.map((p) => ({ id: p.id, kind: p.kind, moved: false, x: p.x, y: surfaceHeight(p.x, p.z), z: p.z, qx: 0, qy: Math.sin(p.yaw / 2), qz: 0, qw: Math.cos(p.yaw / 2) }))
const sky = new URLSearchParams(location.search).get('sky') === '1'
const Sky = lazy(() => import('@/sky/SkySystem').then((m) => ({ default: m.SkySystem })))
const Post = lazy(() => import('@/sky/PostFX').then((m) => ({ default: m.PostFX })))
/** window.__cam([x,y,z,tx,ty,tz], fov?) moves the camera, so one page load can visit many places */
function Tour() {
  const camera = useThree((s) => s.camera) as import('three').PerspectiveCamera, gl = useThree((s) => s.gl), scene = useThree((s) => s.scene)
  Object.defineProperty(window, '__world', { configurable: true, get: () => scene.getObjectByName('world') })
  Object.assign(window, {
    __cam: (c: number[], fov = 50) => { camera.position.set(c[0], c[1], c[2]); camera.lookAt(c[3], c[4], c[5]); camera.fov = fov; camera.updateProjectionMatrix(); runtime.camera.position.copy(camera.position); camera.getWorldDirection(runtime.camera.forward) },
    __weather: (p: string) => import('@/sky/weather').then((m) => m.setWeather(p as 'clear', 0)), __gl: gl, __apexScene: scene, __apexCam: camera,
  })
  return null
}
export default function WorldBench() {
  return <Stage plain={!sky} settle={40} cam={[20, 40, 440, 60, 0, 300]}><Tour />{sky && <Suspense fallback={null}><Sky /></Suspense>}<World />{sky && <Suspense fallback={null}><Post /></Suspense>}</Stage>
}
