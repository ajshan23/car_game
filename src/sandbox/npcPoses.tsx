import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import type { PerspectiveCamera } from 'three'
import { clock, registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { usePeople } from '@/npc/people/assets'
import { PedView, pedColors } from '@/npc/peds/PedView'
import { PedSim, type Ped } from '@/npc/peds/sim'
import { cycleLength, type Gesture } from '@/npc/peds/pose'
import { mulberry32 } from '@/core/rng'
import { createWalkers } from '@/npc/walkers'
import { Stage } from './Stage'

const q = new URLSearchParams(location.search)
const GESTURES: Gesture[] = ['none', 'phoneCall', 'phoneRead', 'film', 'talkA', 'talkB', 'folded', 'pockets', 'shake', 'fist', 'hands', 'gasp', 'brace', 'clap', 'cheer', 'wave']
/** ?set=gestures | gait | fall : a contact sheet of the pedestrian poses. ?rain=1 */
function Sheet() {
  const people = usePeople(), camera = useThree((s) => s.camera) as PerspectiveCamera
  const view = useMemo(() => (people ? new PedView(people, 128) : null), [people])
  useEffect(() => {
    if (!view) return
    const sim = new PedSim(128, createWalkers(128), { emit: () => {} }, pedColors), set = q.get('set') ?? 'gestures', rnd = mulberry32(4)
    const make = (i: number, x: number, z: number, o: Partial<Ped>) => sim.peds.push({ ...blank(), i, variant: i % 6, seed: rnd(), colors: pedColors(rnd), x, z, ...o })
    if (set === 'gestures') GESTURES.forEach((g, i) => make(i, ((i % 8) - 3.5) * -1.1, i < 8 ? 0 : -2.2, { gesture: g }))
    if (set === 'gait') [0, 0.8, 1.4, 2, 3, 5.4, -1.6].forEach((v, r) => { for (let k = 0; k < 6; k++) make(r * 6 + k, r * 2.2 - 6.5, k * 1.6 - 4, { speed: v, phase: k / 6, yaw: Math.PI / 2 }) })
    if (set === 'fall') for (let k = 0; k < 9; k++) make(k, (4 - k) * 1.7, 0, k < 3 ? { gesture: 'dive', tilt: [0.4, 1, 1.5][k], lift: [0.9, 0.7, 0.2][k], air: 1 } : k < 5 ? { gesture: 'limp', tilt: 1.2, tiltX: -1, lift: 0.8, air: 1 } : { gesture: k < 7 ? 'push' : 'limp', ...rise((k - 4) / 5) })
    if (set === 'sit') for (let k = 0; k < 6; k++) make(k, (2.5 - k) * 0.9, 0, { gesture: k % 2 ? 'lap' : 'phoneRead', sit: 1 })
    const rain = Number(q.get('rain') ?? 0); runtime.env.rain = rain; runtime.env.wetness = rain
    const walk = q.get('walk') === '1'
    const off = registerSystem('world', () => {
      sim.time = clock.time
      for (const p of sim.peds) { p.umbrella = rain > 0 && p.i % 2 === 0; if (walk) p.phase += (Math.abs(p.speed) * clock.dt) / cycleLength(p.speed) }
      view.update(sim, clock.dt, camera, 40)
    })
    return () => { off(); view.dispose() }
  }, [view, camera])
  return view ? <primitive object={view.group} /> : null
}
const rise = (u: number) => { const s = (a: number, b: number) => { const t = Math.min(1, Math.max(0, (u - a) / (b - a))); return t * t * (3 - 2 * t) }; return { tilt: 1.52 * (1 - s(0.05, 0.75)), lift: 0.17 + 0.95 * s(0.15, 1) } }
const blank = (): Ped => ({ i: 0, variant: 0, seed: 0, scale: 1, colors: [0, 0, 0, 0], x: 0, y: 0, z: 0, yaw: 0, speed: 0, turn: 0, vx: 0, vy: 0, vz: 0, mode: 'idle', t: 0, until: 0, link: null, dir: 1, s: 0, lat: 0, pace: 1, fx: 0, fy: 0, fz: 0, focus: 0, gesture: 'none', umbrella: false, hasUmbrella: false, onPhone: false, alarm: 0, escX: 0, escZ: 0, closest: 9, scareSpeed: 0, screamCd: 0, avoidX: 0, avoidZ: 0, phase: 0, tilt: 0, tiltX: 1, tiltZ: 0, lift: 0, air: 0, hunch: 0, sit: 0, seat: -1, group: 0, plan: -1, waitYaw: 0, s2: 0, joints: new Float32Array(14) })
export default function NpcPoses() {
  return <Stage plain cam={[0, 1.7, 7, 0, 0.9, -1]} settle={90}><Sheet /><mesh receiveShadow rotation-x={-Math.PI / 2}><planeGeometry args={[60, 60]} /><meshStandardMaterial color="#77797b" /></mesh></Stage>
}
