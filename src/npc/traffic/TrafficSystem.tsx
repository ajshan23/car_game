import { useEffect } from 'react'
import { budget } from '@/core/budget'
import { events } from '@/core/events'
import { registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { physics } from '@/physics/index'
import { pedWalkers } from '../peds/walkerFeed'
import { onScreen } from '../view'
import { MAX_TRAFFIC, TrafficSim, type TrafficView } from './sim'

const view: TrafficView = { x: 0, z: 0, visible: onScreen }

/** Do people drive with their lights on? Off again only when it is clearly brighter, so nobody flickers at dusk. */
export function lightsOn(were: boolean) { const e = runtime.env; return were ? e.night > 0.25 || e.rain > 0.2 || e.fog > 0.4 : e.night > 0.35 || e.rain > 0.3 || e.fog > 0.5 }

/** Civilian traffic in free roam. Everything it decides goes through `physics`; `carfx` draws the cars. */
export function TrafficSystem() {
  useEffect(() => {
    const sim = new TrafficSim(physics, runtime.vehicles, {
      horn: (d) => events.emit('npc:horn', { x: d.car.position.x, y: 1, z: d.car.position.z, vehicleId: d.id }),
    }, (Math.random() * 1e9) | 0)
    let lights = false, lightsT = 0
    const off = [
      registerSystem('ai', (dt, time) => {
        const g = useGame.getState()
        if (g.phase !== 'roaming' || g.mode !== 'freeroam') { if (sim.drivers.length) sim.clear(); return }
        const p = runtime.player
        view.x = p ? p.position.x : runtime.camera.position.x
        view.z = p ? p.position.z : runtime.camera.position.z
        sim.update(dt, time, g.trafficDensity * MAX_TRAFFIC * budget().traffic, view, p, pedWalkers, runtime.env.wetness)
        if ((lightsT -= dt) <= 0) {
          lightsT = 1
          lights = lightsOn(lights)
          for (const d of sim.drivers) if (d.car.controls.headlights !== lights) physics.setControls(d.id, { headlights: lights })
        }
      }, 10),
      events.on('collision', (e) => sim.onCollision(e)),
      events.on('session:start', () => sim.forget()),
      events.on('session:end', () => sim.clear()),
    ]
    return () => { off.forEach((f) => f()); sim.clear() }
  }, [])
  return null
}
