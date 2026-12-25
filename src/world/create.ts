import * as THREE from 'three'
import { budget } from '@/core/budget'
import { registerSystem } from '@/core/loop'
import { useGame } from '@/core/store'
import { createCity } from './city/index'
import { createGrass } from './grass'
import { createGround } from './ground/index'
import { setDetail, setPace, updateFrustum } from './kit/lod'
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

const DETAIL = { low: 0.55, medium: 0.8, high: 1, ultra: 1.4 }

/** Builds one part per frame, ground first, so the page keeps painting its loading screen meanwhile. */
export function createWorld(ctx: WorldContext): { dispose(): void } {
  const parts: Part[] = [], hidden: THREE.Object3D[] = []
  const add = <T extends Part>(p: T): T => { parts.push(p); ctx.root.add(p.group); return p }
  // the mirror image leaves out what it could never show: the ground itself and knee-high things
  const mirror = createReflection(ctx.gl, ctx.scene, ctx.camera, hidden)
  const steps = [
    () => hidden.push(add(createGround()).group), () => add(createCity()), () => hidden.push(...add(createProps()).small), () => add(createTrees(ctx.gl)),
    () => { add(createBarriers()); add(createStands()) }, () => add(createRaceday()), () => add(createCivic()), () => { hidden.push(add(createWater()).group); if (budget().grass) hidden.push(add(createGrass()).group) },
  ]
  let next = 0, frame = 0
  const build = () => { steps[next++](); if (next < steps.length) frame = requestAnimationFrame(build) }
  build()
  const off = registerSystem('world', (dt, t) => {
    updateFrustum(ctx.camera); setDetail(DETAIL[useGame.getState().quality]); setPace(useGame.getState().quality === 'low' ? 2 : 1)
    for (let i = 0; i < parts.length; i++) parts[i].update?.(ctx.camera.position, dt, t)
    mirror.update(dt)
  })
  return { dispose() { cancelAnimationFrame(frame); off(); mirror.dispose(); for (const p of parts) { ctx.root.remove(p.group); p.dispose() } } }
}
