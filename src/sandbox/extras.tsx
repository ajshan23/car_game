/**
 * Bench for the civilian vehicles: /sandbox.html?s=extras shows all ten GLBs in the game's own materials, heroes in front, _lod1 behind,
 * with a table that checks each file against the node contract and src/cars/specs.ts. The same data is in window.__extras.
 *   &car=bus   one vehicle, hero and LOD side by side      &table=0  picture only       &box=1  draw the box the spec asks for
 *   __cam(x, y, z, tx, ty, tz, fov) moves the camera from --steps
 *   &night=1   lamps on   &brake=1   &ind=1   &paint=1f3a5f   &speed=20 (rad/s at the wheels)
 */
import { useEffect, useState } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { loadCar } from '@/cars/carAsset'
import { CarVisual } from '@/cars/CarVisual'
import { LAMPS } from '@/cars/parts'
import { TRAFFIC_CARS, TRAFFIC_IDS } from '@/cars/specs'
import { loadModel } from '@/core/assets'
import { registerSystem } from '@/core/loop'
import type { TrafficCarId } from '@/core/types'
import { ToneMap } from './carfx'
import { BenchSky } from './carfxKit'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search)
const ids = q.get('car') ? [q.get('car') as TrafficCarId] : TRAFFIC_IDS
const WHEELS = ['FL', 'FR', 'RL', 'RR'] as const
const REQUIRED = [
  'Body', 'Roof', 'Bumper_F', 'Bumper_R', 'Door_L', 'Door_R', 'Mirror_L', 'Mirror_R', 'Interior', 'SteeringWheel', 'Glass_Windshield', 'Glass_Rear', 'Glass_Side_L', 'Glass_Side_R', ...LAMPS,
  ...WHEELS.flatMap((w) => [`Wheel_${w}`, `Caliper_${w}`]), 'Cam_Cockpit', 'Cam_Hood', 'Exhaust_L', 'Exhaust_R',
]
/** what each file may weigh, hero and LOD */
const BUDGET = (id: TrafficCarId): [number, number] => (id === 'bus' ? [18000, 4000] : [15000, 3000])
/** the taxi's roof sign stands on top of the height in the spec */
const ON_TOP: Partial<Record<TrafficCarId, number>> = { taxi: 0.13 }

interface Report { file: string; triangles: number; size: number[]; off: number[]; wheel: number; problems: string[] }

function check(root: THREE.Object3D, id: TrafficCarId, lod: boolean): Report {
  const s = TRAFFIC_CARS[id], d = s.dims, problems: string[] = [], box = new THREE.Box3(), v = new THREE.Vector3()
  let triangles = 0, wheel = 0
  root.updateMatrixWorld(true)
  for (const n of REQUIRED) if (!root.getObjectByName(n)) problems.push(`missing ${n}`)
  root.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const p = m.geometry.attributes.position, mat = (m.material as THREE.Material).name
    triangles += (m.geometry.index?.count ?? p.count) / 3
    let part: THREE.Object3D = m; while (part.parent && part.parent !== root) part = part.parent
    if (!m.geometry.attributes.normal || !m.geometry.attributes.uv) problems.push(`${part.name}: no normals or uvs`)
    for (let i = 0; i < p.count; i++) if (![p.getX(i), p.getY(i), p.getZ(i)].every(Number.isFinite)) { problems.push(`${part.name}: bad vertex`); break }
    // a lamp material elsewhere would never light up, and glare is placed on every vertex that carries one
    if (/^Light(Head|Tail|Brake|Reverse|Indicator)$/.test(mat) && !part.name.startsWith('Light_')) problems.push(`${mat} on ${part.name}`)
    if (!part.name.startsWith('Mirror')) for (let i = 0; i < p.count; i++) box.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld))
  })
  WHEELS.forEach((w, i) => {
    const want = new THREE.Vector3(((i < 2 ? d.trackF : d.trackR) / 2) * (i % 2 ? -1 : 1), i < 2 ? s.wheels.radiusF : s.wheels.radiusR, (i < 2 ? 1 : -1) * (d.wheelbase / 2))
    for (const n of [`Wheel_${w}`, `Caliper_${w}`]) wheel = Math.max(wheel, root.getObjectByName(n)?.getWorldPosition(v).distanceTo(want) ?? 9)
  })
  if (wheel > 1e-3) problems.push(`hub ${(wheel * 1000).toFixed(1)} mm off`)
  const size = box.getSize(new THREE.Vector3()), front = d.wheelbase / 2 + d.frontOverhang
  const off = [size.z - d.length, size.x - d.width, box.max.y - d.height - (ON_TOP[id] ?? 0), box.max.z - front].map((e) => Math.round(e * 1000))
  off.forEach((e, i) => { if (Math.abs(e) > 30) problems.push(`${['length', 'width', 'height', 'nose'][i]} ${e} mm off`) })
  const limit = BUDGET(id)[lod ? 1 : 0]
  if (triangles > limit) problems.push(`${triangles} triangles, limit ${limit}`)
  return { file: `${id}${lod ? '_lod1' : ''}`, triangles, size: [size.z, size.x, size.y].map((n) => +n.toFixed(3)), off, wheel: +(wheel * 1000).toFixed(2), problems }
}

/** Heroes stand in a row along x, each with its LOD behind it (or beside it when only one vehicle is shown). */
const spot = (i: number, lod: boolean): [number, number] => (ids.length === 1 ? [lod ? -2.6 : 2.6, 0] : [(i - (ids.length - 1) / 2) * 4, lod ? -14 : 0])

function Cars({ onReport }: { onReport: (r: Report[]) => void }) {
  const scene = useThree((s) => s.scene), camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  useEffect(() => {
    Object.assign(window, { __cam: (x: number, y: number, z: number, a: number, b: number, c: number, fov = 40) => { camera.position.set(x, y, z); camera.fov = fov; camera.updateProjectionMatrix(); camera.lookAt(a, b, c) } })
  }, [camera])
  useEffect(() => {
    let gone = false
    const made: CarVisual[] = [], extra: THREE.LineSegments[] = [], num = (k: string) => Number(q.get(k) ?? 0), night = !!q.get('night')
    void Promise.all(ids.map(async (id, i) => {
      const [asset, hero, lod] = await Promise.all([loadCar(id), loadModel(`/models/${id}.glb`), loadModel(`/models/${id}_lod1.glb`)])
      if (gone) return []
      for (const far of [false, true]) {
        const vis = new CarVisual(asset, `extras-${id}-${far}`, q.get('paint') ? `#${q.get('paint')}` : TRAFFIC_CARS[id].paints[0].color, { rain: false })
        vis.setLod(far ? 'lod1' : 'hero'); const [x, z] = spot(i, far); vis.group.position.set(x, 0, z); scene.add(vis.group); made.push(vis)
        const p = vis.pose; p.head = night ? 15 : 1.4; p.tail = night ? 1.7 : 0.12; p.brake = q.get('brake') ? 5 : 0; p.indL = p.indR = q.get('ind') ? 6 : 0; p.reverse = q.get('reverse') ? 5 : 0; p.dirt = 0.25
        if (q.get('box')) {
          const d = TRAFFIC_CARS[id].dims, g = new THREE.EdgesGeometry(new THREE.BoxGeometry(d.width, d.height, d.length)), l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#ff3b6b' }))
          l.position.set(x, d.height / 2, z + d.wheelbase / 2 + d.frontOverhang - d.length / 2); scene.add(l); extra.push(l)
        }
      }
      return [check(hero.scene, id, false), check(lod.scene, id, true)]
    })).then((r) => { if (!gone) { const all = r.flat(); (window as unknown as { __extras: Report[] }).__extras = all; onReport(all) } })
    const off = registerSystem('world', (dt) => {
      const speed = num('speed'), spin = made.length ? ((made[0].pose.spin[0] + speed * dt) % (Math.PI * 2)) : 0
      for (const v of made) { v.pose.spin = [spin, spin, spin, spin]; v.pose.omega = [speed, speed, speed, speed]; v.update() }
    }, 5)
    return () => { gone = true; off(); made.forEach((v) => v.dispose()); extra.forEach((l) => { l.removeFromParent(); l.geometry.dispose(); (l.material as THREE.Material).dispose() }) }
  }, [scene, onReport])
  return null
}

const cell: React.CSSProperties = { padding: '3px 10px', textAlign: 'right' }
function Table({ rows }: { rows: Report[] }) {
  return (
    <table style={{ position: 'fixed', left: 16, top: 16, font: '12px ui-monospace, monospace', color: '#e8ecf1', background: 'rgba(12,15,20,.82)', borderCollapse: 'collapse', borderRadius: 6 }}>
      <thead><tr style={{ color: '#8fa0b3' }}>{['file', 'triangles', 'L × W × H, m', 'off spec L W H nose, mm', 'hubs, mm', 'contract'].map((h, i) => <th key={h} style={{ ...cell, textAlign: i ? 'right' : 'left', fontWeight: 500 }}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.file}>
          <td style={{ ...cell, textAlign: 'left' }}>{r.file}.glb</td><td style={cell}>{r.triangles.toLocaleString('en')}</td><td style={cell}>{r.size.map((n) => n.toFixed(3)).join(' × ')}</td>
          <td style={cell}>{r.off.join('  ')}</td><td style={cell}>{r.wheel}</td><td style={{ ...cell, color: r.problems.length ? '#ff7a6b' : '#7fd58d' }}>{r.problems.join('; ') || 'ok'}</td>
        </tr>
      ))}</tbody>
    </table>
  )
}

export default function Extras() {
  const [rows, setRows] = useState<Report[]>([])
  return (
    <>
      <Stage cam={ids.length === 1 ? [7, 2.4, 10, 0, 1, 0] : [11, 5.2, 14.5, 0.5, 0.6, -4]} settle={90}><ToneMap /><BenchSky night={!!q.get('night')} overcast={!!q.get('overcast')} /><Cars onReport={setRows} /></Stage>
      {q.get('table') !== '0' && rows.length > 0 && <Table rows={rows} />}
    </>
  )
}
