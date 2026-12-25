import { useEffect } from 'react'
import { budget } from '@/core/budget'
import { events } from '@/core/events'
import { registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { physics } from '@/physics/index'
import { highwayPos, highwayY } from '@/world/highway/layout'
import { arena } from '@/world/layout'
import { lightsOn } from '../traffic/TrafficSystem'
import { onScreen } from '../view'
import { HighwaySim } from './sim'

const xz = { x: 0, z: 0 }
/** Aimed at the roof: the barriers are solid up to 1.3 m and would hide every car behind a bend. */
const ROOF = 1.6

/** Civilian traffic on the highway. Exists only while that map is live; everything it decides goes through `physics`. */
export function HighwayTraffic() {
  useEffect(() => {
    const sim = new HighwaySim(physics, {
      horn: (d) => { const p = d.car.position; events.emit('npc:horn', { x: p.x, y: p.y + 1, z: p.z, vehicleId: d.id }) },
      recycled: (d) => events.emit('vehicle:reset', { vehicleId: d.id }),
      hidden: (s, lat) => { highwayPos(s, lat, xz); return !onScreen(xz.x, xz.z, highwayY(s) + ROOF) },
    }, (Math.random() * 1e9) | 0)
    let lights = false, lightsT = 0
    const off = [
      registerSystem('ai', (dt) => {
        const me = runtime.player
        if (!arena.highway || !me) { if (sim.drivers.length) sim.clear(); return }
        sim.update(dt, me, useGame.getState().trafficDensity * budget().traffic, runtime.env.wetness)
        if ((lightsT -= dt) <= 0) { lightsT = 1; lights = lightsOn(lights) }
        // every frame, so that a new car is lit before anybody can see it
        for (const d of sim.drivers) if (d.car.controls.headlights !== lights) physics.setControls(d.id, { headlights: lights })
      }, 10),
      events.on('collision', (e) => sim.onCollision(e)),
      events.on('vehicle:reset', (e) => { const me = runtime.player; if (arena.highway && me && e.vehicleId === me.id) sim.makeRoom(me) }),
      events.on('session:start', () => sim.forget()),
      events.on('session:end', () => sim.clear()),
    ]
    return () => { off.forEach((f) => f()); sim.clear() }
  }, [])
  return null
}
