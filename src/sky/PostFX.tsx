import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { tracked } from '@/core/assets'
import { clock } from '@/core/loop'
import { useGame } from '@/core/store'
import { physics } from '@/physics/index'
import { Pipeline } from './post/pipeline'

/** Renders the scene and everything that happens to the picture afterwards. Takes rendering over from R3F. */
export function PostFX({ wait = false }: { /** behind a loading screen: draw nothing until everything is in and its shaders are compiled */ wait?: boolean }) {
  const gl = useThree((s) => s.gl), size = useThree((s) => s.size), dpr = useThree((s) => s.viewport.dpr)
  const quality = useGame((s) => s.quality)
  const ref = useRef<Pipeline | null>(null), warm = useRef<'cold' | 'busy' | 'ready'>(wait ? 'cold' : 'ready'), quiet = useRef(0), idle = useRef(0)
  useEffect(() => {
    // the new one first: programs still in use are shared instead of being compiled again
    const old = ref.current
    ref.current = new Pipeline(gl, size.width * dpr, size.height * dpr, quality)
    old?.dispose()
  }, [gl, size.width, size.height, dpr, quality])
  useEffect(() => () => { ref.current?.dispose(); ref.current = null }, [gl])
  // a positive priority hands the frame to us; it runs after the game loop has moved everything
  useFrame(({ scene, camera }, dt) => {
    if (warm.current !== 'ready') {
      quiet.current = useGame.getState().progress >= 1 && physics.ready ? quiet.current + dt : 0
      if (warm.current === 'cold' && quiet.current > 0.35 && ref.current) {
        warm.current = 'busy'
        // all programs at once, in parallel where the driver can; drawing first would compile them one by one, some of them twice
        gl.setRenderTarget(ref.current.target)
        void tracked(gl.compileAsync(scene, camera)).catch(() => undefined).then(() => { warm.current = 'ready' })
        gl.setRenderTarget(null)
      }
      return
    }
    // behind the pause menu only the weather setting can change the picture: save the battery
    if (clock.paused && idle.current++ % 4) return
    if (ref.current) ref.current.render(scene, camera as THREE.PerspectiveCamera, Math.min(dt, 0.1))
    else { gl.setRenderTarget(null); gl.render(scene, camera) }
  }, 1)
  return null
}
