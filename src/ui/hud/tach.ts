import { clamp } from '@/core/rng'
import type { VehicleState } from '@/core/types'
import { FACE, INK, fonts, type Surface } from './canvas'

/**
 * The rev counter. The red zone is painted as a race-track kerb: the blocks light one by one as the needle comes near and
 * the whole kerb flashes at the limiter, so you see "you are running out of road" without reading a number.
 */
const RAD = Math.PI / 180, A0 = 140 * RAD, SWEEP = 260 * RAD
const TICK_OUT = 0.885, KERB_IN = 0.905, KERB_OUT = 0.985
const angle = (rpm: number, max: number) => A0 + SWEEP * clamp(rpm / max, 0, 1.01)
export const dialMax = (limiter: number) => Math.ceil((limiter + 250) / 1000) * 1000
/** On a phone the dial is as wide as a thumbnail: fewer and thicker marks, no figures. */
const tiny = (R: number) => R < 88
const blockOf = (R: number) => (tiny(R) ? 250 : 125)

interface Face { canvas: HTMLCanvasElement; max: number; redline: number; size: number; fonts: number }
let face: Face | null = null

function paintFace(size: number, dpr: number, max: number, redline: number): HTMLCanvasElement {
  if (face && face.max === max && face.redline === redline && face.size === size * dpr && face.fonts === fonts.version) return face.canvas
  const canvas = face?.canvas ?? document.createElement('canvas')
  canvas.width = canvas.height = Math.round(size * dpr)
  const c = canvas.getContext('2d')!, R = size / 2, small = tiny(R)
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  c.clearRect(0, 0, size, size)
  c.translate(R, R)
  c.fillStyle = 'rgba(12,14,16,.84)'
  c.beginPath(); c.arc(0, 0, R * 0.995, 0, Math.PI * 2); c.fill()
  c.lineCap = 'butt'
  for (let rpm = 0; rpm <= max; rpm += small ? 500 : 100) {
    const major = rpm % 1000 === 0, half = rpm % 500 === 0
    const a = angle(rpm, max), r0 = major ? 0.775 : half ? 0.815 : 0.85
    c.strokeStyle = rpm >= redline ? INK.kerb : major ? INK.chalk : INK.grit
    c.globalAlpha = major ? 1 : half ? 0.8 : 0.42
    c.lineWidth = R * (major ? 0.016 : half ? 0.011 : 0.007) * (small ? 2 : 1)
    c.beginPath(); c.moveTo(Math.cos(a) * R * r0, Math.sin(a) * R * r0); c.lineTo(Math.cos(a) * R * TICK_OUT, Math.sin(a) * R * TICK_OUT); c.stroke()
  }
  c.globalAlpha = 1
  c.textAlign = 'center'; c.textBaseline = 'middle'
  c.font = `650 ${R * 0.125}px ${FACE}`
  for (let k = 0; !small && k * 1000 <= max; k++) {
    const a = angle(k * 1000, max)
    c.fillStyle = k * 1000 >= redline ? INK.flare : INK.chalk
    c.fillText(String(k), Math.cos(a) * R * 0.665, Math.sin(a) * R * 0.665 + R * 0.008)
  }
  kerb(c, R, max, redline, -1, false)
  face = { canvas, max, redline, size: size * dpr, fonts: fonts.version }
  return canvas
}

/** Blocks up to `lit` glow; the rest is worn paint. */
function kerb(c: CanvasRenderingContext2D, R: number, max: number, redline: number, lit: number, flash: boolean) {
  const block = blockOf(R), start = Math.floor(redline / block) * block, inner = tiny(R) ? 0.85 : KERB_IN
  for (let i = 0, rpm = start; rpm < max; i++, rpm += block) {
    const on = i < lit
    if (lit >= 0 && !on) break
    const a = angle(rpm, max) + 0.004, b = angle(Math.min(max, rpm + block), max) - 0.004
    c.globalAlpha = lit < 0 ? 0.42 : 1
    c.fillStyle = flash ? INK.chalk : i % 2 ? INK.chalk : lit < 0 ? INK.kerb : INK.flare
    c.beginPath(); c.arc(0, 0, R * KERB_OUT, a, b); c.arc(0, 0, R * inner, b, a, true); c.fill()
  }
  c.globalAlpha = 1
}

function needle(c: CanvasRenderingContext2D, R: number, a: number) {
  const bold = tiny(R) ? 2 : 1, near = R * 0.02 * bold, far = R * 0.007 * bold
  c.save(); c.rotate(a)
  c.fillStyle = INK.sodium
  c.beginPath(); c.moveTo(R * 0.44, -near); c.lineTo(R * 0.93, -far); c.lineTo(R * 0.93, far); c.lineTo(R * 0.44, near); c.fill()
  c.restore()
}
/** A small gauge inside the dial, growing upwards from the bottom on either side of the gear. */
function sideArc(c: CanvasRenderingContext2D, R: number, left: boolean, v: number, ink: string) {
  const from = left ? 152 * RAD : 28 * RAD, to = left ? 212 * RAD : -32 * RAD
  c.lineWidth = R * (tiny(R) ? 0.055 : 0.034)
  c.strokeStyle = INK.seam
  c.beginPath(); c.arc(0, 0, R * 0.5, from, to, !left); c.stroke()
  if (v > 0.01) { c.strokeStyle = ink; c.beginPath(); c.arc(0, 0, R * 0.5, from, from + (to - from) * clamp(v, 0, 1), !left); c.stroke() }
}

let shown = 0
export interface TachRead { shift: 0 | 1 | 2 }
/** 0 nothing, 1 the lamp warms up, 2 change up now */
export function shiftState(v: VehicleState): 0 | 1 | 2 {
  const top = v.gear >= v.spec.gearbox.ratios.length
  if (v.limiter || (v.rpm > v.spec.engine.redline * 0.985 && !top)) return 2
  return v.rpm > v.spec.engine.redline * 0.93 && !top ? 1 : 0
}
export function drawTach(s: Surface, v: VehicleState, dt: number, time: number) {
  const { ctx: c, w, dpr } = s, R = w / 2, e = v.spec.engine, max = dialMax(e.limiter)
  // hidden, or not laid out yet
  if (w < 1) return
  shown += (v.rpm - shown) * (1 - Math.exp(-38 * dt))
  c.drawImage(paintFace(w, dpr, max, e.redline), 0, 0, w, w)
  c.translate(R, R)
  const a = angle(shown, max), bold = tiny(R) ? 2 : 1, state = shiftState(v), blink = state === 2 && Math.floor(time * 16) % 2 === 0
  // the travelled part of the scale brightens behind the needle
  c.strokeStyle = 'rgba(240,237,228,.9)'; c.lineWidth = R * 0.012 * bold
  c.beginPath(); c.arc(0, 0, R * TICK_OUT, A0, a); c.stroke()
  const blocks = Math.ceil((max - e.redline) / blockOf(R)) + 1, near = (shown - e.redline * 0.86) / (e.redline * 0.985 - e.redline * 0.86)
  if (near > 0) kerb(c, R, max, e.redline, state === 2 ? blocks : Math.floor(clamp(near, 0, 1) * blocks), blink)
  if (e.turboLag > 0) sideArc(c, R, true, v.boost, INK.chalk)
  sideArc(c, R, false, v.controls.clutch, INK.chalk)
  // shift light: a sodium lamp that warms before it is time and turns red when it is
  c.beginPath(); c.arc(0, -R * 0.47, R * 0.052 * bold, 0, Math.PI * 2)
  c.fillStyle = state === 2 ? (blink ? INK.chalk : INK.flare) : state === 1 ? INK.sodium : INK.seam
  c.fill()
  needle(c, R, a)
}

/** Loading: the same dial, driven by progress. The needle rests on the kerb when it is done. */
export function drawSweep(s: Surface, p: number) {
  const { ctx: c, w, dpr } = s, R = w / 2, max = 9000, red = 8000
  // not laid out yet
  if (w < 1) return
  c.drawImage(paintFace(w, dpr, max, red), 0, 0, w, w)
  c.translate(R, R)
  const a = angle(red * p, max)
  c.strokeStyle = 'rgba(240,237,228,.9)'; c.lineWidth = R * 0.012
  c.beginPath(); c.arc(0, 0, R * TICK_OUT, A0, a); c.stroke()
  if (p > 0.985) kerb(c, R, max, red, 99, false)
  needle(c, R, a)
}
