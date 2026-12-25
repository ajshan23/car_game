import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useGame } from '@/core/store'
import { Pipeline } from './post/pipeline'

/** Renders the scene and everything that happens to the picture afterwards. Takes rendering over from R3F. */
export function PostFX() {
  const gl = useThree((s) => s.gl), size = useThree((s) => s.size), dpr = useThree((s) => s.viewport.dpr)
  const quality = useGame((s) => s.quality)
  const ref = useRef<Pipeline | null>(null)
  useEffect(() => {
    const p = (ref.current = new Pipeline(gl, size.width * dpr, size.height * dpr, quality))
    return () => { ref.current = null; p.dispose() }
  }, [gl, size.width, size.height, dpr, quality])
  // a positive priority hands the frame to us; it runs after the game loop has moved everything
  useFrame(({ scene, camera }, dt) => {
    if (ref.current) ref.current.render(scene, camera as THREE.PerspectiveCamera, Math.min(dt, 0.1))
    else { gl.setRenderTarget(null); gl.render(scene, camera) }
  }, 1)
  return null
}
