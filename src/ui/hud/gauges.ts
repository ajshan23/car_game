import { clamp } from '@/core/rng'
import type { DamageState, VehicleState } from '@/core/types'
import { INK, MONO, type Surface } from './canvas'

/* ───────── pedal traces: the last few seconds, as on a data logger ───────── */
const N = 200, SPAN = 4, STEP = SPAN / N
const thr = new Float32Array(N), brk = new Float32Array(N), clu = new Float32Array(N)
let head = 0, due = 0
export function resetTraces() { thr.fill(0); brk.fill(0); clu.fill(0) }
export function drawTraces(s: Surface, v: VehicleState, dt: number) {
  due += dt
  while (due >= STEP) { due -= STEP; head = (head + 1) % N; thr[head] = v.controls.throttle; brk[head] = v.controls.brake; clu[head] = v.controls.clutch }
  const { ctx: c, w, h, u: px } = s, pad = 3 * px, H = h - pad * 2
  c.strokeStyle = INK.seam; c.lineWidth = px
  c.beginPath(); c.moveTo(0, h - pad + 0.5); c.lineTo(w, h - pad + 0.5); c.moveTo(0, pad + 0.5); c.lineTo(w, pad + 0.5); c.stroke()
  const line = (a: Float32Array, ink: string, lw: number) => {
    c.strokeStyle = ink; c.lineWidth = lw; c.lineJoin = 'round'
    c.beginPath()
    for (let i = 0; i < N; i++) { const x = (i / (N - 1)) * w, y = pad + H * (1 - a[(head + 1 + i) % N]); i ? c.lineTo(x, y) : c.moveTo(x, y) }
    c.stroke()
  }
  line(clu, INK.grit, 1.4 * px); line(thr, INK.go, 2 * px); line(brk, INK.flare, 2 * px)
}

/* ───────── g-meter: where the driver is being pushed ───────── */
const trail = new Float32Array(48)
let th = 0, gx = 0, gy = 0
export function drawG(s: Surface, v: VehicleState, dt: number) {
  const k = 1 - Math.exp(-12 * dt)
  gx += (v.latG - gx) * k; gy += (v.longG - gy) * k
  if (dt > 0) { th = (th + 2) % 48; trail[th] = gx; trail[th + 1] = gy }
  const { ctx: c, w, h, u: k1 } = s, R = Math.min(w, h) / 2 - 2 * k1, u = R / 2
  c.translate(w / 2, h / 2)
  c.fillStyle = 'rgba(12,14,16,.78)'; c.beginPath(); c.arc(0, 0, R + 1.5 * k1, 0, 7); c.fill()
  c.strokeStyle = '#555c61'; c.lineWidth = 1.25 * k1
  c.beginPath(); c.arc(0, 0, R, 0, 7); c.moveTo(u, 0); c.arc(0, 0, u, 0, 7); c.moveTo(-R, 0); c.lineTo(R, 0); c.moveTo(0, -R); c.lineTo(0, R); c.stroke()
  const px = (g: number) => clamp(g, -2, 2) * u
  c.strokeStyle = 'rgba(240,237,228,.4)'; c.lineWidth = 1.5 * k1
  c.beginPath()
  for (let i = 2; i <= 48; i += 2) { const j = (th + i) % 48; i === 2 ? c.moveTo(px(trail[j]), px(trail[j + 1])) : c.lineTo(px(trail[j]), px(trail[j + 1])) }
  c.stroke()
  c.fillStyle = INK.sodium
  c.beginPath(); c.arc(px(gx), px(gy), Math.max(3, R * 0.11), 0, 7); c.fill()
}
export const totalG = () => Math.hypot(gx, gy)

/* ───────── damage: the car from above ───────── */
/** Damage per zone, 0..1: front, front left/right, side left/right, rear left/right, rear. Fed by collisions. */
export const zones = new Float32Array(8)
export function hitZone(v: VehicleState, lx: number, lz: number, energy: number) {
  const d = v.spec.dims, x = lx / (d.width / 2), z = lz / (d.length / 2)
  const i = z > 0.55 ? (Math.abs(x) < 0.45 ? 0 : x > 0 ? 1 : 2) : z < -0.55 ? (Math.abs(x) < 0.45 ? 7 : x > 0 ? 5 : 6) : x > 0 ? 3 : 4
  // 100 kJ, about 40 km/h into a wall, writes a corner off
  zones[i] = Math.min(1, zones[i] + energy / 100000)
}
const tint = (bad: number) => (bad < 0.04 ? 'rgba(240,237,228,.5)' : bad < 0.35 ? INK.sodium : INK.flare)
/** Tyres work between about 70 and 105 °C. */
export const tyreInk = (t: number) => (t < 55 ? INK.cold : t < 108 ? INK.chalk : t < 128 ? INK.sodium : INK.flare)

const lost = (d: DamageState, name: string) => { for (let i = 0; i < d.detached.length; i++) if (d.detached[i].startsWith(name)) return true; return false }
/** Nose up. Left of the car is left on screen. */
export function drawDamage(s: Surface, v: VehicleState) {
  const { ctx: c, w, h, u } = s, d = v.damage, W = h * 0.2, H = h / 2 - 2
  c.translate(w / 2, h / 2)
  c.lineJoin = 'round'
  const part = (bad: number, gone: boolean, pts: number[]) => {
    c.beginPath()
    for (let i = 0; i < pts.length; i += 2) i ? c.lineTo(pts[i] * W, pts[i + 1] * H) : c.moveTo(pts[0] * W, pts[1] * H)
    c.closePath()
    if (gone) { c.strokeStyle = INK.flare; c.lineWidth = 1.2 * u; c.setLineDash(DASH); c.stroke(); c.setLineDash(SOLID); return }
    c.fillStyle = tint(bad); c.fill()
  }
  const worn = (1 - d.body) * 0.5
  const b = lost(d, 'Bumper_F'), r = lost(d, 'Bumper_R')
  part(Math.max(zones[1], worn * 0.2), b, [-0.42, -0.97, -0.72, -0.9, -0.9, -0.72, -0.42, -0.76])
  part(Math.max(zones[0], worn * 0.2), b, [-0.38, -0.98, 0.38, -0.98, 0.38, -0.77, -0.38, -0.77])
  part(Math.max(zones[2], worn * 0.2), b, [0.42, -0.97, 0.72, -0.9, 0.9, -0.72, 0.42, -0.76])
  part(Math.max(zones[0], zones[1], zones[2]) * 0.6, lost(d, 'Hood'), [-0.56, -0.72, 0.56, -0.72, 0.62, -0.33, -0.62, -0.33])
  part(zones[3], lost(d, 'Door_L'), [-0.95, -0.3, -0.7, -0.26, -0.7, 0.24, -0.98, 0.3])
  part(zones[4], lost(d, 'Door_R'), [0.95, -0.3, 0.7, -0.26, 0.7, 0.24, 0.98, 0.3])
  part(worn * 0.6, false, [-0.6, -0.27, 0.6, -0.27, 0.56, 0.24, -0.56, 0.24])
  part(Math.max(zones[5], zones[6], zones[7]) * 0.5, false, [-0.64, 0.3, 0.64, 0.3, 0.66, 0.74, -0.66, 0.74])
  part(Math.max(zones[5], worn * 0.2), r, [-0.42, 0.79, -0.9, 0.76, -0.82, 0.95, -0.42, 0.98])
  part(Math.max(zones[7], worn * 0.2), r, [-0.38, 0.79, 0.38, 0.79, 0.38, 0.99, -0.38, 0.99])
  part(Math.max(zones[6], worn * 0.2), r, [0.42, 0.79, 0.9, 0.76, 0.82, 0.95, 0.42, 0.98])
  for (let i = 0; i < 4; i++) {
    const x = (i % 2 ? 1.14 : -1.14) * W, y = (i < 2 ? -0.56 : 0.56) * H, tw = W * 0.24, th2 = H * 0.17
    c.save(); c.translate(x, y); c.rotate((i < 2 ? -v.steerAngle * 0.6 : 0) + d.toe[i] * 2)
    if (d.wheelOff[i]) { c.strokeStyle = INK.flare; c.lineWidth = 1.2 * u; c.setLineDash(DASH); c.strokeRect(-tw, -th2, tw * 2, th2 * 2); c.setLineDash(SOLID) }
    else { c.fillStyle = d.blown[i] ? INK.flare : tyreInk(v.wheels[i].tyreTemp); c.fillRect(-tw, -th2, tw * 2, th2 * 2) }
    c.restore()
    // below this height the figures would be too small to read; the colour of the tyre says it too
    if (d.wheelOff[i] || h < 100) continue
    c.font = tempFont(h); c.textAlign = i % 2 ? 'left' : 'right'; c.textBaseline = 'middle'
    c.lineWidth = 3 * u; c.strokeStyle = 'rgba(12,14,16,.75)'; c.fillStyle = INK.chalk
    const label = DEGREES[Math.max(0, Math.min(300, Math.round(v.wheels[i].tyreTemp)))], tx = x + (i % 2 ? 1 : -1) * tw * 1.9
    c.strokeText(label, tx, y); c.fillText(label, tx, y)
  }
}
const DEGREES = Array.from({ length: 301 }, (_, t) => `${t}°`)
let fontFor = 0, font = ''
const tempFont = (h: number) => { if (h !== fontFor) { fontFor = h; font = `400 ${Math.max(10, h * 0.083).toFixed(1)}px ${MONO}` } return font }
const DASH = [3, 2.5], SOLID: number[] = []
