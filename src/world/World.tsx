import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { createWorld } from './create'

/** Everything built that stands still. All per-frame work happens in one 'world' system, see create.ts. */
export function World() {
  const { gl, scene, camera } = useThree()
  const root = useMemo(() => { const g = new THREE.Group(); g.name = 'world'; return g }, [])
  useEffect(() => { const w = createWorld({ gl, scene, camera: camera as THREE.PerspectiveCamera, root }); return () => w.dispose() }, [gl, scene, camera, root])
  return <primitive object={root} />
}
