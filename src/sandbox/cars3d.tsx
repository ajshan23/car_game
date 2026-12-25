/**
 * Bench for the Blender-built cars: /sandbox.html?s=cars3d&car=meridian[&lod=1][&paint=%23ff5a00]
 *   &spin=<deg>  turns every wheel about its local X      &door=<deg> swings both doors up about their hinges
 *   &steer=<deg> turns the steering wheel about local Z   &cockpit=1  looks out of Cam_Cockpit
 *   &all=1       lines up every car                       window.__car holds the contract report
 */
import { useEffect, useState } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { loadModel } from '@/core/assets'
import { SUPERCARS } from '@/cars/specs'
import type { SuperCarId } from '@/core/types'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search)
const deg = (k: string) => (Number(q.get(k) ?? 0) * Math.PI) / 180
const WHEELS = ['FL', 'FR', 'RL', 'RR'] as const

function report(root: THREE.Object3D, id: SuperCarId) {
  const s = SUPERCARS[id], nodes: Record<string, number> = {}, materials = new Set<string>(), problems: string[] = []
  for (const top of root.children) {
    let tris = 0
    top.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      tris += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3
      materials.add((m.material as THREE.Material).name)
      if (!m.geometry.attributes.normal || !m.geometry.attributes.uv) problems.push(`${m.name}: no normals or uvs`)
    })
    nodes[top.name] = tris
  }
  WHEELS.forEach((w, i) => {
    const front = i < 2, want = new THREE.Vector3(((front ? s.dims.trackF : s.dims.trackR) / 2) * (i % 2 ? -1 : 1), front ? s.wheels.radiusF : s.wheels.radiusR, (front ? 1 : -1) * (s.dims.wheelbase / 2))
    for (const n of [`Wheel_${w}`, `Caliper_${w}`]) {
      const o = root.getObjectByName(n)
      if (!o) problems.push(`missing ${n}`)
      else if (o.position.distanceTo(want) > 1e-3) problems.push(`${n} at ${o.position.toArray().map((v) => v.toFixed(3))}, want ${want.toArray().map((v) => v.toFixed(3))}`)
    }
  })
  const box = new THREE.Box3(), part = new THREE.Box3()
  for (const top of root.children) if (!top.name.startsWith('Mirror') && !top.name.startsWith('Cam_')) box.union(part.setFromObject(top, true))
  return { id, triangles: Object.values(nodes).reduce((a, b) => a + b, 0), size: box.getSize(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3)), min: box.min.toArray().map((v) => +v.toFixed(3)), materials: [...materials].sort(), nodes, problems }
}

function Car({ id, x = 0, paint }: { id: SuperCarId; x?: number; paint?: string }) {
  const [root, setRoot] = useState<THREE.Object3D>()
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  useEffect(() => {
    let alive = true
    loadModel(`/models/${id}${q.get('lod') === '1' ? '_lod1' : ''}.glb`).then((g) => {
      if (!alive) return
      const car = g.scene.clone(true)
      ;((window as any).__car ??= {})[id] = report(car, id)
      car.traverse((o) => {
        const m = o as THREE.Mesh
        if (!m.isMesh) return
        const mat = m.material as THREE.MeshStandardMaterial
        m.castShadow = !mat.transparent
        m.receiveShadow = true
        if (mat.name === 'Paint') mat.color.set(paint ?? SUPERCARS[id].paints[0].color)
      })
      for (const w of WHEELS) car.getObjectByName(`Wheel_${w}`)?.rotateX(deg('spin'))
      for (const n of ['Door_L', 'Door_R']) car.getObjectByName(n)?.rotateX(deg('door'))
      car.getObjectByName('SteeringWheel')?.rotateZ(deg('steer'))
      if (q.get('cockpit')) {
        const eye = car.getObjectByName('Cam_Cockpit')!.position
        camera.position.copy(eye); camera.lookAt(eye.x - 0.02, eye.y - 0.16, eye.z + 1); camera.near = 0.02; camera.fov = 62; camera.updateProjectionMatrix()
      }
      setRoot(car)
      setTimeout(() => ((window as any).__ready = true), 400)
    })
    return () => { alive = false }
  }, [])
  return root ? <primitive object={root} position-x={x} /> : null
}

/** Photo studio: strip softboxes baked into an environment map, one shadowed key light and a dark floor. */
function Studio() {
  const { gl, scene } = useThree()
  useEffect(() => {
    const room = new THREE.Scene()
    room.background = new THREE.Color(0.1, 0.105, 0.115)
    const soft = (w: number, h: number, pos: [number, number, number], power: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power), side: THREE.DoubleSide }))
      m.position.set(...pos); m.lookAt(0, 0, 0); room.add(m)
    }
    soft(3, 16, [0, 7, 0], 7); soft(1.6, 14, [6, 5, 0], 5); soft(1.6, 14, [-6, 5, 0], 5)
    soft(12, 1.4, [0, 3, 10], 3); soft(12, 1.4, [0, 3, -10], 3); soft(1, 14, [10, 1.6, 0], 2.5); soft(1, 14, [-10, 1.6, 0], 2.5)
    const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 32), new THREE.MeshBasicMaterial({ color: '#141518' }))
    ground.rotation.x = -Math.PI / 2; ground.position.y = -1; room.add(ground)
    const pm = new THREE.PMREMGenerator(gl), env = pm.fromScene(room, 0.01)
    gl.toneMapping = THREE.ACESFilmicToneMapping
    scene.environment = env.texture; scene.background = new THREE.Color('#1c1e22')
    pm.dispose()
    return () => env.dispose()
  }, [])
  return (
    <>
      <directionalLight position={[4, 9, 5]} intensity={1.6} castShadow shadow-mapSize={[2048, 2048]} shadow-normalBias={0.03} shadow-bias={-0.0004} shadow-camera-left={-5} shadow-camera-right={5} shadow-camera-top={5} shadow-camera-bottom={-5} />
      <mesh rotation-x={-Math.PI / 2} receiveShadow><circleGeometry args={[30, 64]} /><meshStandardMaterial color="#1d1f23" roughness={0.5} /></mesh>
    </>
  )
}

export default function Cars3d() {
  const ids = q.get('all') ? (Object.keys(SUPERCARS) as SuperCarId[]) : [(q.get('car') ?? 'meridian') as SuperCarId]
  return (
    <Stage cam={[3.9, 1.25, 4.9, 0, 0.5, 0.1]}>
      <Studio />
      {ids.map((id, i) => <Car key={id} id={id} x={(i - (ids.length - 1) / 2) * 2.6} paint={q.get('paint') ?? undefined} />)}
    </Stage>
  )
}
