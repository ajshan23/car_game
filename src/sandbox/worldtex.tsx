import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { loadTextureSet, type TextureSetName } from '@/core/assets'
import { Stage } from './Stage'
/** Flat view of texture sets: ?sets=a,b&kind=map|emissiveMap */
const q = new URLSearchParams(location.search), names = (q.get('sets') ?? 'facade_glass,facade_office').split(',') as TextureSetName[], kind = (q.get('kind') ?? 'map') as 'map'
function Card({ name, x }: { name: TextureSetName; x: number }) {
  const [t, set] = useState<THREE.Texture | null>(null)
  useEffect(() => { loadTextureSet(name, '2k').then((s) => set(s[kind])) }, [name])
  return t && <mesh position={[x, 0, 0]}><planeGeometry args={[1, 1]} /><meshBasicMaterial map={t} toneMapped={false} /></mesh>
}
export default function WorldTex() { return <Stage cam={[0, 0, 1.32, 0, 0, 0]}>{names.map((n, i) => <Card key={n} name={n} x={(i - (names.length - 1) / 2) * 1.02} />)}</Stage> }
