/** Sky, weather and light bench. ?w=<preset>&t=<hour>&dyn=1&paused=1&q=<quality> */
import { useMemo } from 'react'
import * as THREE from 'three'
import { useGame } from '@/core/store'
import type { Quality, WeatherPreset } from '@/core/types'
import { runtime } from '@/core/runtime'
import { PostFX } from '@/sky/PostFX'
import { SkySystem } from '@/sky/SkySystem'
import { Handles } from './skyHandles'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search)
useGame.setState({
  weather: (q.get('w') ?? 'clear') as WeatherPreset, timeOfDay: Number(q.get('t') ?? 16.5), quality: (q.get('q') ?? 'high') as Quality, dynamicWeather: q.has('dyn'),
})
/** A street of grey boxes at city scale, a chrome and a grey sphere, white and black cards, lamps on both sides. */
export default function SkyBench() {
  const boxes = useMemo(() => {
    const out: { p: [number, number, number]; s: [number, number, number]; c: string }[] = []
    for (let i = 0; i < 9; i++) for (const sx of [-1, 1]) {
      const h = 12 + ((i * 37 + (sx > 0 ? 17 : 0)) % 41)
      out.push({ p: [sx * 26, h / 2, -20 - i * 30], s: [22, h, 24], c: ['#b9b2a4', '#8f9499', '#a58b77', '#c9c6be'][(i + (sx > 0 ? 1 : 0)) % 4] })
    }
    return out
  }, [])
  useMemo(() => {
    runtime.props = []
    for (let i = 0; i < 14; i++) for (const sx of [-1, 1]) {
      const a = sx > 0 ? -Math.PI / 2 : Math.PI / 2
      runtime.props.push({ id: runtime.props.length, kind: 'lamp', moved: false, x: sx * 9, y: 0, z: 20 - i * 22, qx: 0, qy: Math.sin(a / 2), qz: 0, qw: Math.cos(a / 2) })
    }
  }, [])
  return (
    <Stage cam={[3.2, 1.6, 9, -1.4, 2.6, -8]} settle={Number(q.get('settle') ?? 100)}>
      <SkySystem />
      <Handles />
      <mesh rotation-x={-Math.PI / 2} receiveShadow><planeGeometry args={[1000, 1000]} /><meshStandardMaterial color="#5d5e5c" roughness={q.has('wet') ? 0.18 : 0.9} /></mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.01, -120]} receiveShadow><planeGeometry args={[14, 320]} /><meshStandardMaterial color="#33343a" roughness={q.has('wet') ? 0.08 : 0.85} /></mesh>
      <mesh position={[-2.6, 1, 0]} castShadow receiveShadow><sphereGeometry args={[1, 64, 32]} /><meshStandardMaterial color="#ffffff" metalness={1} roughness={0.03} /></mesh>
      <mesh position={[0, 1, 0]} castShadow receiveShadow><sphereGeometry args={[1, 64, 32]} /><meshStandardMaterial color="#808080" roughness={0.9} /></mesh>
      <mesh position={[2.6, 0.7, -1]} rotation-y={0.5} castShadow receiveShadow><boxGeometry args={[1.4, 1.4, 1.4]} /><meshPhysicalMaterial color="#c8230a" roughness={0.35} clearcoat={1} clearcoatRoughness={0.05} /></mesh>
      <mesh position={[4.6, 0.6, -3]} castShadow receiveShadow><boxGeometry args={[1.2, 1.2, 0.1]} /><meshStandardMaterial color="#f2f2f2" roughness={0.9} /></mesh>
      {boxes.map((b, i) => <mesh key={i} position={b.p} castShadow receiveShadow><boxGeometry args={b.s} /><meshStandardMaterial color={b.c} roughness={0.85} side={THREE.FrontSide} /></mesh>)}
      {runtime.props.map((p) => (
        <group key={p.id} position={[p.x, 0, p.z]} quaternion={[p.qx, p.qy, p.qz, p.qw]}>
          <mesh position={[0, 3.8, 0]} castShadow><cylinderGeometry args={[0.07, 0.1, 7.6]} /><meshStandardMaterial color="#444" metalness={0.8} roughness={0.5} /></mesh>
          <mesh position={[0, 7.6, 0.9]} castShadow><boxGeometry args={[0.25, 0.1, 1.9]} /><meshStandardMaterial color="#555" /></mesh>
        </group>
      ))}
      <PostFX />
    </Stage>
  )
}
