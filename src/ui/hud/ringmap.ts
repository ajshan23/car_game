import { runtime } from '@/core/runtime'
import { EDGE_IN, EDGE_OUT, HIGHWAY_LENGTH, LANES, OVERPASSES, PAVED, deltaH, highwayAt, highwayHere, highwayPoint, highwayPos, onHighway } from '@/world/highway/layout'
import { INK, type Surface } from './canvas'
import { arrow, closePorthole, dot, headingOf, openPorthole } from './minimap'

/**
 * The highway's map: the next stretch of road, turning with the car, and the whole ring small in the corner. A road 30 m wide is a
 * thread at this scale, so it is drawn several times as wide as it is long; that is what makes the lanes, and who is in them, legible.
 */
const STEP = 12, BEHIND = 13, N = BEHIND + 25
const x = new Float32Array(N), z = new Float32Array(N), tx = new Float32Array(N), tz = new Float32Array(N)
const RING = 120, ringX = new Float32Array(RING), ringZ = new Float32Array(RING)
let reach = 0
const p = highwayPoint(), here = highwayHere(), me = highwayHere(), at = { x: 0, z: 0 }
for (let i = 0; i < RING; i++) { highwayAt((i / RING) * HIGHWAY_LENGTH, p); ringX[i] = p.x; ringZ[i] = p.z; reach = Math.max(reach, Math.hypot(p.x, p.z)) }

/** Between the lanes of either carriageway. */
const MARKS = [(LANES[0] + LANES[1]) / 2, (LANES[1] + LANES[2]) / 2]
const DASH = [5, 7], SOLID: number[] = []

function line(c: CanvasRenderingContext2D, lat: number) {
  c.beginPath()
  for (let i = 0; i < N; i++) { const px = x[i] - tz[i] * lat, pz = z[i] + tx[i] * lat; i ? c.lineTo(px, pz) : c.moveTo(px, pz) }
  c.stroke()
}

export function drawRingMap(s: Surface) {
  const car = runtime.player
  if (!car) return
  const { ctx: c, w, h, u } = s, small = w < 150, k = (w / 420) * (small ? 1.5 : 1), wide = small ? 3 : 2.4, heading = headingOf(car)
  onHighway(car.position.x, car.position.z, me)
  // starting on a whole step keeps the dashes still on the road
  const from = (Math.floor(me.s / STEP) - BEHIND) * STEP
  for (let i = 0; i < N; i++) { highwayAt(from + i * STEP, p); x[i] = p.x; z[i] = p.z; tx[i] = p.tx; tz[i] = p.tz }
  highwayPos(me.s, me.lat * wide, at)
  const mx = at.x, mz = at.z

  openPorthole(s, k, mx, mz, heading)
  c.lineJoin = 'round'; c.lineCap = 'butt'
  c.strokeStyle = 'rgba(12,14,16,.9)'; c.lineWidth = PAVED * 2 * wide + 5 / k; line(c, 0)
  c.lineWidth = (EDGE_OUT - EDGE_IN) * wide
  const middle = ((EDGE_IN + EDGE_OUT) / 2) * wide
  c.strokeStyle = '#3a4045'; line(c, -middle); c.strokeStyle = '#565c60'; line(c, middle)
  c.strokeStyle = 'rgba(240,237,228,.42)'; c.lineWidth = 1 / k; c.setLineDash(DASH)
  for (const m of MARKS) { line(c, m * wide); line(c, -m * wide) }
  c.setLineDash(SOLID)
  for (const o of OVERPASSES) {
    if (Math.abs(deltaH(me.s, o.s)) > STEP * N) continue
    highwayPos(o.s, -30 * wide, at); c.beginPath(); c.moveTo(at.x, at.z); highwayPos(o.s, 30 * wide, at); c.lineTo(at.x, at.z)
    c.lineWidth = o.hw * 2; c.strokeStyle = '#7d8385'; c.stroke()
  }
  // the ones to pass are bright; what comes the other way is behind concrete and only tells where the road goes
  runtime.vehicles.forEach((v) => {
    if (v === car) return
    onHighway(v.position.x, v.position.z, here)
    if (Math.abs(deltaH(me.s, here.s)) > STEP * N) return
    highwayPos(here.s, here.lat * wide, at); dot(c, at.x, at.z, Math.max(2.1, 2.5 * u) / k, here.lat > 0 ? INK.chalk : INK.cold)
  })
  arrow(c, mx, mz, heading, Math.max(5, 5.8 * u) / k)
  closePorthole(s)

  // north up, over the edge of the window where there is no road to hide
  const r = w * 0.18, q = (r * 0.76) / reach, cx = w - r - 1, cy = h - r - 1
  c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fillStyle = 'rgba(12,14,16,.94)'; c.fill(); c.lineWidth = 1.5 * u; c.strokeStyle = INK.seam; c.stroke()
  c.beginPath()
  for (let i = 0; i < RING; i++) i ? c.lineTo(cx + ringX[i] * q, cy + ringZ[i] * q) : c.moveTo(cx + ringX[0] * q, cy + ringZ[0] * q)
  c.closePath(); c.lineWidth = Math.max(1.2, 1.8 * u); c.strokeStyle = INK.grit; c.stroke()
  dot(c, cx + car.position.x * q, cy + car.position.z * q, Math.max(2.4, 3.4 * u), INK.sodium)
}
