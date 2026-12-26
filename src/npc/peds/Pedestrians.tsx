import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import type { PerspectiveCamera } from 'three'
import { events } from '@/core/events'
import { clock, registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { tier } from '@/core/tier'
import type { GameMode, Quality } from '@/core/types'
import { onTheHighway } from '../highway/live'
import { usePeople } from '../people/assets'
import { onScreen } from '../view'
import { PedView, pedColors } from './PedView'
import { PedSim, type PedWorld } from './sim'
import { MAX_PEDS, pedWalkers } from './walkerFeed'

const view = { x: 0, z: 0, visible: onScreen }

export function Pedestrians() {
  const people = usePeople()
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const away = useGame(onTheHighway)
  const drawn = useMemo(() => (people ? new PedView(people, MAX_PEDS) : null), [people])
  useEffect(() => () => drawn?.dispose(), [drawn])
  useEffect(() => {
    if (!drawn || away) return
    const sim = new PedSim(MAX_PEDS, pedWalkers, { emit: (k, e) => events.emit(k, e) }, pedColors, (Math.random() * 1e9) | 0)
    const world: PedWorld = { vehicles: runtime.vehicles, playerId: '', env: runtime.env, mode: 'race', props: runtime.props }
    let mode: GameMode | null = null
    const off = [
      registerSystem('npc', (dt, time) => {
        const g = useGame.getState(), now: GameMode = g.phase === 'roaming' ? 'freeroam' : 'race'
        if (now !== mode) { mode = now; sim.clear() }
        world.mode = now; world.playerId = runtime.playerId; world.props = runtime.props
        const p = runtime.player, c = runtime.camera
        // a little ahead of the player, where they will be seen
        view.x = p ? p.position.x + p.velocity.x * 1.5 : c.position.x + c.forward.x * 30
        view.z = p ? p.position.z + p.velocity.z * 1.5 : c.position.z + c.forward.z * 30
        sim.update(dt, time, tier(g.quality).peds[0], view, world)
      }, 10),
      registerSystem('world', () => drawn.update(sim, clock.dt, camera, tier(useGame.getState().quality).peds[1]), 21),
      events.on('collision', (e) => sim.onCollision(e, runtime.vehicles)),
      events.on('prop:hit', (e) => sim.knockedOver(e.id)),
      events.on('session:end', () => sim.clear()),
    ]
    return () => { off.forEach((f) => f()); sim.clear() }
  }, [drawn, camera, away])
  return drawn && !away ? <primitive object={drawn.group} /> : null
}
