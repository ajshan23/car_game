import { Vector3 } from 'three'
import { touch } from '@/core/device'
import { clock } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { signalColor } from '@/core/signals'
import type { VehicleState } from '@/core/types'
import { CIRCUIT, INTERSECTIONS, LAKE, MAP_HALF, ROADS, SEA_Z, roadAt } from '@/world/layout'
import { INK, type Surface } from './canvas'

/** The whole map painted once: roads from the same centrelines the tyres use. Drawn north up, one unit = one metre. */
const PX = touch ? 1 : 2
let city: HTMLCanvasElement | null = null
function paintCity(): HTMLCanvasElement {
  if (city) return city
  city = document.createElement('canvas')
  city.width = city.height = MAP_HALF * 2 * PX
  const c = city.getContext('2d')!
  c.setTransform(PX, 0, 0, PX, MAP_HALF * PX, MAP_HALF * PX)
  c.fillStyle = 'rgba(64,92,108,.75)'
  c.fillRect(-MAP_HALF, SEA_Z, MAP_HALF * 2, MAP_HALF - SEA_Z)
  c.beginPath(); c.ellipse(LAKE.x, LAKE.z, LAKE.rx, LAKE.rz, 0, 0, 7); c.fill()
  c.lineJoin = 'round'; c.lineCap = 'round'
  for (const casing of [true, false]) for (const r of ROADS) {
    c.beginPath()
    for (let s = 0; s <= r.length; s += 4) { const p = roadAt(r, s); s ? c.lineTo(p.x, p.z) : c.moveTo(p.x, p.z) }
    const e = roadAt(r, r.length); c.lineTo(e.x, e.z)
    c.lineWidth = r.hw * 2 + (casing ? 7 : 0); c.strokeStyle = casing ? 'rgba(12,14,16,.9)' : '#7d8385'; c.stroke()
  }
  return city
}
function circuitPath(c: CanvasRenderingContext2D) {
  c.beginPath()
  for (let i = 0; i < CIRCUIT.length; i += 4) i ? c.lineTo(CIRCUIT[i].x, CIRCUIT[i].z) : c.moveTo(CIRCUIT[0].x, CIRCUIT[0].z)
  c.closePath()
}
const f = new Vector3()
const headingOf = (v: VehicleState) => { f.set(0, 0, 1).applyQuaternion(v.quaternion); return Math.atan2(f.x, f.z) }

function arrow(c: CanvasRenderingContext2D, v: VehicleState, size: number) {
  c.save(); c.translate(v.position.x, v.position.z); c.rotate(-headingOf(v)); c.scale(size, size)
  c.beginPath(); c.moveTo(0, 1.35); c.lineTo(0.85, -0.95); c.lineTo(0, -0.5); c.lineTo(-0.85, -0.95); c.closePath()
  c.lineWidth = 0.5; c.strokeStyle = INK.tar; c.stroke(); c.fillStyle = INK.sodium; c.fill()
  c.restore()
}
const dot = (c: CanvasRenderingContext2D, v: VehicleState, r: number, ink: string) => { c.beginPath(); c.arc(v.position.x, v.position.z, r, 0, 7); c.lineWidth = r * 0.55; c.strokeStyle = INK.tar; c.stroke(); c.fillStyle = ink; c.fill() }

/** Race: the full circuit, north up. */
export function drawCircuitMap(s: Surface) {
  const { ctx: c, w, h } = s, k = Math.min(w / 910, h / 890), u = Math.min(s.u, w / 160)
  c.translate(w / 2, h / 2); c.scale(k, k); c.translate(-7, 25)
  c.lineJoin = 'round'
  circuitPath(c); c.lineWidth = (11 * u) / k; c.strokeStyle = 'rgba(12,14,16,.72)'; c.stroke()
  c.lineWidth = (4 * u) / k; c.strokeStyle = INK.chalk; c.stroke()
  const p = CIRCUIT[0]
  c.lineWidth = (3 * u) / k; c.strokeStyle = INK.flare
  c.beginPath(); c.moveTo(p.x + p.nx * ((9 * u) / k), p.z + p.nz * ((9 * u) / k)); c.lineTo(p.x - p.nx * ((9 * u) / k), p.z - p.nz * ((9 * u) / k)); c.stroke()
  runtime.vehicles.forEach((v) => { if (v.kind === 'rival') dot(c, v, (4.6 * u) / k, INK.flare) })
  const me = runtime.player
  if (me) arrow(c, me, (7.5 * u) / k)
}

/** Free roam: the streets around the car, turning with it. Junction lights are live. */
export function drawCityMap(s: Surface) {
  const me = runtime.player
  if (!me) return
  // a small map shows less of the city, with bigger marks
  const { ctx: c, w, h } = s, zoom = w < 150 ? 1.6 : 1, k = (w / 330) * zoom, R = Math.min(w, h) / 2
  c.save()
  c.beginPath(); c.arc(w / 2, h / 2, R - 1, 0, 7); c.fillStyle = 'rgba(22,25,28,.84)'; c.fill(); c.clip()
  c.translate(w / 2, h * 0.64); c.scale(k, k); c.rotate(headingOf(me) + Math.PI); c.translate(-me.position.x, -me.position.z)
  c.drawImage(paintCity(), -MAP_HALF, -MAP_HALF, MAP_HALF * 2, MAP_HALF * 2)
  for (const n of INTERSECTIONS) {
    if (!n.signal || Math.hypot(n.x - me.position.x, n.z - me.position.z) > 210) continue
    for (const axis of AXES) {
      const col = signalColor(n.id, axis, clock.time)
      c.fillStyle = col === 'green' ? INK.go : col === 'red' ? INK.flare : INK.sodium
      const o = axis === 'ns' ? 0 : 9
      for (const sg of SIDES) { c.beginPath(); c.arc(n.x + sg * o, n.z + sg * (9 - o), 3.2 * zoom, 0, 7); c.fill() }
    }
  }
  runtime.vehicles.forEach((v) => { if (v !== me && Math.abs(v.position.x - me.position.x) < 220 && Math.abs(v.position.z - me.position.z) < 220) dot(c, v, 3.6 * zoom, INK.chalk) })
  arrow(c, me, 7.5 * zoom)
  c.restore()
  c.strokeStyle = INK.seam; c.lineWidth = 1.5 * s.u; c.beginPath(); c.arc(w / 2, h / 2, R - 1, 0, 7); c.stroke()
}
const AXES = ['ns', 'ew'] as const, SIDES = [1, -1] as const
