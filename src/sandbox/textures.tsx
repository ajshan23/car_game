/**
 * Texture bench. ?view=grid (every set on a slab and a sphere) | street (facades around an asphalt road) | wall | floor
 * &set=brick,stone picks sets for wall/floor, &res=2k|4k, &night=1 turns the sun off and the windows on.
 * window.__tex lists what the GPU actually received.
 */
import { useThree } from '@react-three/fiber'
import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { Sky } from 'three/examples/jsm/objects/Sky.js'
import { loadTextureSet, type TextureSet, type TextureSetName } from '@/core/assets'
import { useGame } from '@/core/store'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search)
const ALL: TextureSetName[] = ['asphalt', 'sidewalk', 'concrete', 'grass', 'gravel', 'brick', 'stucco', 'stone', 'metal_panel', 'roof', 'bark', 'facade_glass', 'facade_office', 'facade_resi', 'facade_shop']
const view = q.get('view') ?? 'grid', night = q.get('night') === '1', res = (q.get('res') ?? '2k') as '2k' | '4k'
const picked = (q.get('set')?.split(',') as TextureSetName[] | undefined) ?? ALL
const metresV = (n: TextureSetName, s: TextureSet) => (n === 'facade_shop' ? 4.5 : s.metres)
type Sets = Partial<Record<TextureSetName, TextureSet>>

function material(s: TextureSet) {
  return new THREE.MeshStandardMaterial({
    map: s.map, normalMap: s.normalMap, roughnessMap: s.ormMap, metalnessMap: s.ormMap, aoMap: s.ormMap,
    roughness: 1, metalness: 1, emissiveMap: s.emissiveMap, emissive: s.emissiveMap ? '#ffffff' : '#000000', emissiveIntensity: night ? 1.6 : 0.15,
  })
}
/** Plane or box face with UVs in metres, so a texture always shows at its real size. */
function Slab({ name, s, w, h, ...props }: { name: TextureSetName; s: TextureSet; w: number; h: number; position?: [number, number, number]; rotation?: [number, number, number] }) {
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / s.metres, uv.getY(i) * h / metresV(name, s))
    return g
  }, [w, h, s, name])
  return <mesh geometry={geo} material={useMemo(() => material(s), [s])} receiveShadow castShadow {...props} />
}
function Ball({ s, position }: { s: TextureSet; position: [number, number, number] }) {
  const geo = useMemo(() => {
    const g = new THREE.SphereGeometry(0.8, 96, 64), uv = g.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 5 / s.metres, uv.getY(i) * 2.5 / s.metres)
    return g
  }, [s])
  return <mesh geometry={geo} material={useMemo(() => material(s), [s])} position={position} castShadow />
}
function Environment() {
  const { gl, scene } = useThree()
  useEffect(() => {
    const sky = new Sky(), pm = new THREE.PMREMGenerator(gl), sc = new THREE.Scene()
    sky.scale.setScalar(1000)
    const u = sky.material.uniforms
    u.turbidity.value = 4; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.004; u.sunPosition.value.set(1, 0.55, 0.7)
    sc.add(sky)
    const rt = pm.fromScene(sc)
    scene.environment = rt.texture
    scene.environmentIntensity = night ? 0.004 : 0.22
    scene.traverse((o) => { if (o instanceof THREE.HemisphereLight) o.intensity = night ? 0.03 : 0.2; else if (o instanceof THREE.DirectionalLight) o.intensity = night ? 0 : 3.4 })
    scene.background = night ? new THREE.Color('#05070c') : rt.texture
    return () => { rt.dispose(); pm.dispose() }
  }, [gl, scene])
  return null
}
function Bench() {
  const [sets, setSets] = useState<Sets | null>(null)
  useEffect(() => {
    useGame.setState({ textureRes: res })
    const names = view === 'street' ? ALL : picked
    Promise.all(names.map((n) => loadTextureSet(n, res).then((s) => [n, s] as const))).then((l) => {
      const info = (t: THREE.Texture | null) => t && `${(t.image as { width: number }).width}px f${t.format} mips${t.mipmaps?.length} ${t.colorSpace || 'linear'}`
      ;(window as unknown as Record<string, unknown>).__tex = Object.fromEntries(l.map(([n, s]) => [n, [info(s.map), info(s.normalMap), info(s.ormMap), info(s.emissiveMap)]]))
      setSets(Object.fromEntries(l))
    })
  }, [])
  if (!sets) return null
  const S = (n: TextureSetName) => sets[n]!
  if (view === 'street') {
    return (<>
      <Slab name="asphalt" s={S('asphalt')} w={14} h={200} rotation={[-Math.PI / 2, 0, 0]} />
      {[-1, 1].map((k) => <group key={k}>
        <Slab name="sidewalk" s={S('sidewalk')} w={5} h={200} position={[k * 9.5, 0.14, 0]} rotation={[-Math.PI / 2, 0, 0]} />
        <Slab name="concrete" s={S('concrete')} w={200} h={0.14} position={[k * 7, 0.07, 0]} rotation={[0, -k * Math.PI / 2, 0]} />
        {(k < 0 ? ['facade_resi', 'facade_office', 'facade_glass'] as const : ['facade_office', 'facade_glass', 'facade_resi'] as const).map((n, i) => {
          const m = S(n).metres * 2, z = 60 - i * 30
          return <group key={n}>
            <Slab name="facade_shop" s={S('facade_shop')} w={28} h={4.5} position={[k * 12, 2.39, z]} rotation={[0, -k * Math.PI / 2, 0]} />
            <Slab name={n} s={S(n)} w={28} h={m} position={[k * 12, 4.64 + m / 2, z]} rotation={[0, -k * Math.PI / 2, 0]} />
          </group>
        })}
      </group>)}
    </>)
  }
  if (view === 'floor') return <>{picked.map((n, i) => <Slab key={n} name={n} s={S(n)} w={60 / picked.length} h={80} position={[(i - (picked.length - 1) / 2) * 60 / picked.length, 0, 0]} rotation={[-Math.PI / 2, 0, 0]} />)}</>
  if (view === 'wall') {
    // slabs of one and a half tiles side by side, whatever their size
    const w = picked.map((n) => S(n).metres * 1.5), total = w.reduce((a, b) => a + b + 0.3, 0)
    return <>{picked.map((n, i) => <Slab key={n} name={n} s={S(n)} w={w[i]} h={metresV(n, S(n)) * 1.5} position={[w.slice(0, i).reduce((a, b) => a + b + 0.3, 0) + w[i] / 2 - total / 2, metresV(n, S(n)) * 0.75, 0]} />)}</>
  }
  return <>{picked.map((n, i) => {
    const x = (i % 5 - 2) * 4.4, z = (Math.floor(i / 5) - 1) * 4.6
    return <group key={n}><Slab name={n} s={S(n)} w={4} h={4} position={[x, 0, z]} rotation={[-Math.PI / 2, 0, 0]} /><Ball s={S(n)} position={[x, 0.85, z]} /></group>
  })}</>
}
export default function Textures() {
  return <Stage plain cam={view === 'street' ? [2.5, 1.6, 76, -3, 9, 20] : view === 'wall' ? [0, 3, 16, 0, 5, 0] : view === 'floor' ? [0, 1.3, 30, 0, 0, 12] : [0, 12, 11, 0, 0, 0.6]}><Environment /><Bench /></Stage>
}
