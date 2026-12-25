import { useThree } from '@react-three/fiber'
import type * as THREE from 'three'
import { useGame } from '@/core/store'
import type { WeatherPreset } from '@/core/types'
import { runtime } from '@/core/runtime'
import { registerSystem } from '@/core/loop'
import { physics } from '@/physics/index'
import { look, setWeather } from '@/sky/weather'

/** window.__cam(x,y,z, tx,ty,tz, fov) and window.__look(preset, hour) let one page load serve many shots. */
export function Handles() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera, gl = useThree((s) => s.gl), advance = useThree((s) => s.advance), scene = useThree((s) => s.scene)
  Object.assign(window, {
    __sky: look, __scene: scene, __gl: gl,
    __cam: (x: number, y: number, z: number, tx: number, ty: number, tz: number, fov = 50) => {
      camera.position.set(x, y, z); camera.lookAt(tx, ty, tz); camera.fov = fov; camera.updateProjectionMatrix()
      runtime.camera.position.copy(camera.position); camera.getWorldDirection(runtime.camera.forward)
    },
    /** Drive the player's car off at full throttle with the camera strapped behind it. */
    __chase: (steer = 0, back = 5.6, up = 1.7, side = 0) => {
      registerSystem('camera', () => {
        const p = runtime.player
        if (!p) return
        physics.setControls(p.id, { throttle: 1, steer, brake: 0, handbrake: 0 })
        camera.position.set(side, up, -back).applyQuaternion(p.quaternion).add(p.position)
        camera.lookAt(p.position.x, p.position.y + 1, p.position.z)
        runtime.camera.position.copy(camera.position); camera.getWorldDirection(runtime.camera.forward)
      })
    },
    __look: (w: WeatherPreset, t = 16.5) => { useGame.setState({ timeOfDay: t }); setWeather(w, 0) },
    /**
     * Milliseconds each kind of gl.render costs: every call is repeated on the spot with the GPU drained before and after.
     * Timer queries are no use here, Metal reports wall time per command buffer. Best of several frames, since the machine is shared.
     */
    __prof: (frames = 6, repeat = 10) => {
      const real = gl.render.bind(gl), c = gl.getContext(), px = new Uint8Array(4), pf = new Float32Array(4), best: Record<string, number> = {}
      // only a read of the very target that was drawn to makes the driver wait for it
      const drain = () => {
        const rt = gl.getRenderTarget(); gl.setRenderTarget(rt, gl.getActiveCubeFace(), gl.getActiveMipmapLevel())
        if (rt && rt.texture.type !== 1009) c.readPixels(0, 0, 1, 1, c.RGBA, c.FLOAT, pf); else c.readPixels(0, 0, 1, 1, c.RGBA, c.UNSIGNED_BYTE, px)
      }
      for (let f = 0; f < frames; f++) {
        const sum: Record<string, number> = {}
        gl.render = (s, cam) => {
          const m = (s as THREE.Mesh).material as THREE.Material | undefined, k = m ? m.name || 'n8ao' : (s as THREE.Scene).environment ? 'scene' : `scene:${s.children[0]?.name || s.children.length}`
          drain(); const a = performance.now()
          for (let i = 0; i < repeat; i++) real(s, cam)
          drain(); sum[k] = (sum[k] ?? 0) + (performance.now() - a) / repeat
        }
        advance(performance.now(), true)
        for (const k in sum) best[k] = Math.min(best[k] ?? 1e9, sum[k])
      }
      gl.render = real
      const total = Object.values(best).reduce((a, b) => a + b, 0)
      return Object.fromEntries([['total', total] as const, ...Object.entries(best).sort((a, b) => b[1] - a[1])].map(([k, v]) => [k, +v.toFixed(3)]))
    },
    /** Median milliseconds a frame takes with the GPU flushed after each, so it is an upper bound on the GPU's work. */
    __bench: (n = 40) => {
      const c = gl.getContext(), px = new Uint8Array(4), t: number[] = []
      for (let i = 0; i < n; i++) { const a = performance.now(); advance(a, true); c.readPixels(0, 0, 1, 1, c.RGBA, c.UNSIGNED_BYTE, px); t.push(performance.now() - a) }
      t.sort((a, b) => a - b)
      return { median: +t[n >> 1].toFixed(2), p10: +t[Math.floor(n / 10)].toFixed(2), worst: t.slice(-4).map((v) => +v.toFixed(1)) }
    },
  })
  return null
}

/** Not a bench of its own. */
export default function None() { return null }
