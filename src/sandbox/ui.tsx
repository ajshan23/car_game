/**
 * Every overlay screen over a still backdrop with invented live data.
 *   ?s=ui&v=race|roam|damage|warn|count|results|pause|menu|garage|settings:<section>|loading|title
 */
import { useEffect, useState } from 'react'
import { Vector3 } from 'three'
import { tick, registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { SuperCarId, VehicleKind } from '@/core/types'
import { boot, useUi } from '@/ui/flow'
import { Overlay } from '@/ui/Overlay'
import { zones } from '@/ui/hud/gauges'
import { fakeCar, rideCircuit } from './fakeCar'

const up = new Vector3(0, 1, 0)
const place = (id: string, carId: SuperCarId, kind: VehicleKind, s: number, lane = 0) => { const v = fakeCar(id, carId, kind, '#ff5a00'); rideCircuit(v, s, 52, lane); return v }
const view = new URLSearchParams(location.search).get('v') ?? 'race'
const [name, section] = view.split(':')

function setUp() {
  const g = useGame.getState(), DRIVERS = ['Kaja Lindqvist', 'Ivo Marchetti', 'You', 'Dara Okonjo', 'Mateo Quiroga', 'Hollis Grey']
  const me = place('player', g.carId, 'player', 1290)
  runtime.playerId = 'player'
  const S = [1322, 1306, 1290, 1262, 1210, 1120]
  runtime.race.entries = DRIVERS.map((n, i) => {
    const id = n === 'You' ? 'player' : `rival-${i}`
    if (id !== 'player') place(id, i % 2 ? 'stahl' : 'fulgor', 'rival', S[i], i % 2 ? 2 : -2)
    const done = name === 'results' && i < 5
    return { id, name: n, carId: i === 2 ? 'meridian' : i % 2 ? 'stahl' : 'fulgor', lap: 2, s: S[i], progress: 0, position: i + 1, finished: done, lastLap: 84.312 + i * 0.41, bestLap: 83.9 + ((i * 7) % 4) * 0.33, totalTime: 254.12 + i * 2.713, gap: i * 1.31 + (i > 3 ? 2.4 : 0), penalty: i === 4 ? 5 : 0 }
  })
  Object.assign(runtime.race, { laps: 3, countdown: -1, time: 121, lapTime: 36.4, sector: 1, wrongWay: name === 'warn' })
  const phase = { race: 'racing', damage: 'racing', warn: 'racing', shift: 'racing', count: 'grid', results: 'finished', pause: 'racing', roam: 'roaming', menu: 'menu', settings: 'menu', garage: 'garage', loading: 'boot', title: 'intro' }[name] as any
  g.set({ phase, mode: name === 'roam' ? 'freeroam' : 'race', paused: name === 'pause' })
  if (name === 'count') runtime.race.countdown = 2
  if (name === 'title') useUi.setState({ title: true })
  if (name === 'loading') boot.progress = section === 'done' ? 1 : 0.62
  if (section === 'done') useUi.setState({ ready: true })
  if (name === 'settings') useUi.setState({ settings: true })
  if (name === 'shift') { me.rpm = 8080; me.gear = 3 } else if (name === 'race') me.rpm = 6900
  if (name === 'roam') { me.position.set(-40, 0, 170); me.quaternion.setFromAxisAngle(up, Math.PI + 0.04); me.speed = 17; me.rpm = 3100; me.gear = 3; me.controls.throttle = 0.3; me.latG = 0.1; me.longG = 0.1; me.boost = 0.2; me.tcActive = false }
  if (name === 'damage' || name === 'warn') {
    Object.assign(me.damage, { engine: 0.72, radiator: 0.31, aero: 0.55, body: 0.6, detached: ['Bumper_F'], blown: [false, true, false, false], toe: [0, 0.12, 0, 0] })
  }
  Object.assign(me, name === 'roam' ? {} : { latG: 1.1, longG: 0.5, controls: { ...me.controls, throttle: 1 }, tcActive: true })
  return me
}

export default function UiBench() {
  const [me] = useState(setUp)
  useEffect(() => {
    if (name === 'damage' || name === 'warn') zones.set([0.8, 0.2, 1, 0, 0.5, 0, 0.1, 0])
    let last = performance.now(), n = 0, raf = 0
    const wobble = registerSystem('post', (_, t) => {
      if (!['race', 'damage', 'warn'].includes(name)) return
      me.controls.throttle = Math.max(0, Math.min(1, Math.sin(t * 1.7) * 2)); me.controls.brake = Math.max(0, -Math.sin(t * 1.7) * 0.9 - 0.2); me.controls.clutch = Math.sin(t * 1.7 + 0.4) > 0.96 ? 1 : 0
      me.latG = 1.2 * Math.sin(t * 0.8); me.longG = 0.9 * Math.sin(t * 1.7)
    })
    // five seconds of history before the first picture, so traces and trails are filled
    for (let i = 0; i < 150; i++) tick(1 / 30)
    const loop = (now: number) => { tick((now - last) / 1000); last = now; if (++n === 20) (window as any).__ready = true; raf = requestAnimationFrame(loop) }
    raf = requestAnimationFrame(loop)
    Object.assign(window, { __tick: tick })
    if (section && name === 'settings') setTimeout(() => (document.querySelectorAll('.tab') as NodeListOf<HTMLElement>).forEach((t) => t.textContent === section && t.focus()), 100)
    if (section === 'light') document.body.dataset.sky = 'light'
    return () => { wobble(); cancelAnimationFrame(raf) }
  }, [me])
  // a stand-in for the street: bright sky over dark road, the worst case for legibility
  return <div style={{ position: 'fixed', inset: 0, background: 'linear-gradient(#a9c0d3 0, #d9dcd6 46%, #6f7672 47%, #3f4448 60%, #2f3337 100%)' }}><Overlay /></div>
}
