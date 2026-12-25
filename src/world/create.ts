import * as THREE from 'three'
import { budget } from '@/core/budget'
import { registerSystem } from '@/core/loop'
import { useGame } from '@/core/store'
import type { Phase } from '@/core/types'
import { createCity } from './city/index'
import { createGrass } from './grass'
import { createGround } from './ground/index'
import { createHighway } from './highway/index'
import { scenery } from './highway/live'
import { setDetail, setPace, updateFrustum } from './kit/lod'
import { arena } from './layout'
import { createProps } from './props/index'
import { createReflection } from './reflection'
import { createBarriers } from './structures/barriers'
import { createCivic } from './structures/civic'
import { createRaceday } from './structures/raceday'
import { createStands } from './structures/stands'
import { createTrees } from './trees/index'
import { createWater } from './water/index'

export interface WorldContext { gl: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; root: THREE.Group }
/** A piece of the world: static objects plus an optional per-frame update. */
export interface Part { group: THREE.Object3D; update?(camera: THREE.Vector3, dt: number, time: number): void; dispose(): void }

const DRIVING: ReadonlySet<Phase> = new Set<Phase>(['roaming', 'finished'])
const DETAIL = { low: 0.55, medium: 0.8, high: 1, ultra: 1.4 }

/** From one side of the ring the mountains behind the other are further away than the city's picture reaches. */
const HIGHWAY_FAR = 6200

/**
 * Builds the city, one part per frame, ground first, so the page keeps painting its loading screen meanwhile. The highway takes its
 * place while a session is driven there: it is built on the way in and gone after the way out, so a phone never holds two highways,
 * and the city, which would take seconds to build again, only stands by without being drawn or updated.
 */
export function createWorld(ctx: WorldContext): { dispose(): void } {
  const parts: Part[] = [], hidden: THREE.Object3D[] = [], city = new THREE.Group(); city.name = 'city-map'; ctx.root.add(city)
  const add = <T extends Part>(p: T): T => { parts.push(p); city.add(p.group); return p }
  // the mirror image leaves out what it could never show: the ground itself and knee-high things
  const mirror = createReflection(ctx.gl, ctx.scene, ctx.camera, hidden)
  const steps = [
    () => hidden.push(add(createGround()).group), () => add(createCity()), () => hidden.push(...add(createProps()).small), () => add(createTrees(ctx.gl)),
    () => { add(createBarriers()); add(createStands()) }, () => add(createRaceday()), () => add(createCivic()), () => { hidden.push(add(createWater()).group); if (budget().grass) hidden.push(add(createGrass()).group) },
  ]
  let next = 0, frame = 0
  const build = () => { steps[next++](); if (next < steps.length) frame = requestAnimationFrame(build) }
  build()
  let way: ReturnType<typeof createHighway> | null = null, far = 0
  const enter = () => {
    way = createHighway(); ctx.root.add(way.group); hidden.push(way.flat); city.visible = false; scenery.highway = true
    far = ctx.camera.far; ctx.camera.far = HIGHWAY_FAR; ctx.camera.updateProjectionMatrix()
  }
  const leave = () => {
    if (!way) return
    hidden.splice(hidden.indexOf(way.flat), 1); ctx.root.remove(way.group); way.dispose(); way = null; city.visible = true; scenery.highway = scenery.complete = false
    ctx.camera.far = far; ctx.camera.updateProjectionMatrix()
  }
  // before the sky's turn, which looks at whatever is standing there. A restart is a few frames without a session: keep what is built
  const swap = registerSystem('world', () => {
    if (arena.highway) { if (!way) enter() } else if (way) { const g = useGame.getState(); if (g.mode !== 'highway' || !DRIVING.has(g.phase)) leave() }
  }, -60)
  const off = registerSystem('world', (dt, t) => {
    updateFrustum(ctx.camera); setDetail(DETAIL[useGame.getState().quality]); setPace(useGame.getState().quality === 'low' ? 2 : 1)
    if (way) { way.update!(ctx.camera.position, dt, t); scenery.complete = way.complete() }
    else for (let i = 0; i < parts.length; i++) parts[i].update?.(ctx.camera.position, dt, t)
    mirror.update(dt)
  })
  return { dispose() { cancelAnimationFrame(frame); swap(); off(); leave(); mirror.dispose(); ctx.root.remove(city); for (const p of parts) p.dispose() } }
}
