/** Everything that is printed on a plate beside the highway, on one sheet. */
import * as THREE from 'three'
import { dropCanvas } from '@/core/assets'
import type { Mesher } from '../kit/mesher'
import { KM_LABELS, type Board } from './plan'

type Rect = [x: number, y: number, w: number, h: number]
/** The sheet is laid out in these units, whatever its size in pixels. */
const S = 1024
/** Sign bridges: four wide plates for the two left lanes, four narrow ones for the slow lane. */
export const WIDE = 4, NARROW = 4
export const wideRect = (i: number): Rect => [(i % 2) * 512, Math.floor(i / 2) * 192, 512, 192]
export const narrowRect = (i: number): Rect => [(i % 4) * 256, 384, 256, 192]
const cell = (i: number): Rect => [i * 128, 576, 128, 128], place = (i: number): Rect => [i * 256, 896, 256, 128], km = (i: number): Rect => [(i % 8) * 128, 704 + Math.floor(i / 8) * 64, 128, 64]
/** Part of the sheet a small sign shows, and its size on the road in metres. */
export function boardRect(b: Board, n: number): { rect: Rect; w: number; h: number; /** height of its middle above the ground */ y: number } {
  if (b === 'km') return { rect: km(Math.min(KM_LABELS, n) - 1), w: 0.8, h: 0.4, y: 1.25 }
  if (b === 'place') return { rect: place(n % 4), w: 3.6, h: 1.8, y: 2.7 }
  if (b === 'chevron') return { rect: cell(1 + n), w: 0.9, h: 0.9, y: 1.55 }
  return { rect: cell({ speed: 0, deer: 3, bend: 4, rest: 5 }[b]), w: 1.15, h: 1.15, y: 2.45 }
}
/** uv corners of a rectangle: left, bottom, right, top. */
const uvOf = ([x, y, w, h]: Rect): [number, number, number, number] => { const e = 0.8; return [(x + e) / S, (y + h - e) / S, (x + w - e) / S, (y + e) / S] }
/** A printed plate in the current frame of `m`, facing local +Z, its middle at (x, y). */
export function plate(m: Mesher, rect: Rect, x: number, y: number, z: number, w: number, h: number) { const [u0, v0, u1, v1] = uvOf(rect); m.quad(x - w / 2, y - h / 2, z, x + w / 2, y - h / 2, z, x + w / 2, y + h / 2, z, x - w / 2, y + h / 2, z, u0, v0, u1, v1) }

const BLUE = '#14509b', WHITE = '#eceae4', INK = '#16171a', RED = '#b3121d'
const TOWNS: [string, string][][] = [
  [['Apex City', '12'], ['Harbour', '15']], [['Old Town', '8'], ['Airport', '21']], [['North Hills', '17'], ['Stonefield', '34']], [['Apex City', '5'], ['Eastmoor', '9']],
]
const SLOW: [string, string][] = [['Harbour', '3 km'], ['Rest area', '2 km'], ['Millbrook', '1 km'], ['Airport', '6 km']]
const PLACES = ['Millbrook', 'Eastmoor', 'Stonefield', 'North Hills']

export function signSheet(px: number): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = px
  const g = c.getContext('2d')!; g.scale(px / S, px / S); g.textBaseline = 'middle'
  const text = (t: string, x: number, y: number, size: number, col = WHITE, align: CanvasTextAlign = 'left', most = 1e4) => { g.fillStyle = col; g.textAlign = align; let s = size; do g.font = `700 ${s}px "Archivo Variable", "Helvetica Neue", Arial, sans-serif`; while (g.measureText(t).width > most && --s > 10); g.fillText(t, x, y) }
  const board = ([x, y, w, h]: Rect, col = BLUE) => { g.fillStyle = col; g.fillRect(x, y, w, h); g.strokeStyle = WHITE; g.lineWidth = 5; g.beginPath(); g.roundRect(x + 7, y + 7, w - 14, h - 14, 10); g.stroke() }
  const down = (x: number, y: number) => { g.fillStyle = WHITE; g.beginPath(); g.moveTo(x - 7, y - 22); g.lineTo(x + 7, y - 22); g.lineTo(x + 7, y); g.lineTo(x + 22, y); g.lineTo(x, y + 22); g.lineTo(x - 22, y); g.lineTo(x - 7, y); g.fill() }
  const shield = (x: number, y: number) => { g.fillStyle = RED; g.beginPath(); g.roundRect(x, y, 86, 34, 6); g.fill(); text('Ring 1', x + 43, y + 18, 23, WHITE, 'center') }
  TOWNS.forEach((rows, i) => {
    const r = wideRect(i), [x, y] = r; board(r)
    rows.forEach(([t, d], k) => { text(t, x + 30, y + 44 + k * 52, 42, WHITE, 'left', 300); text(d, x + 482, y + 44 + k * 52, 42, WHITE, 'right') })
    // one arrow over the middle of each lane below
    down(x + 128, y + 154); down(x + 376, y + 154); shield(x + 209, y + 138)
  })
  SLOW.forEach(([t, d], i) => { const r = narrowRect(i), [x, y] = r; board(r); text(t, x + 128, y + 44, 40, WHITE, 'center', 218); text(d, x + 128, y + 94, 36, WHITE, 'center'); down(x + 128, y + 154) })

  const mid = (i: number) => { const [x, y] = cell(i); return [x + 64, y + 64] as const }
  const disc = (x: number, y: number, r: number, col: string) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill() }
  const warning = (x: number, y: number) => { for (const [col, k] of [[WHITE, 1], [RED, 0.95], [WHITE, 0.66]] as const) { g.fillStyle = g.strokeStyle = col; g.lineJoin = 'round'; g.lineWidth = 8 * k; g.beginPath(); g.moveTo(x, y - 54 * k); g.lineTo(x + 56 * k, y + 44 * k); g.lineTo(x - 56 * k, y + 44 * k); g.closePath(); g.fill(); g.stroke() } }
  { const [x, y] = mid(0); g.fillStyle = WHITE; g.fillRect(x - 62, y - 62, 124, 124); g.fillStyle = BLUE; g.fillRect(x - 58, y - 58, 116, 116); text('130', x, y + 4, 58, WHITE, 'center') }
  for (const [i, sg] of [[1, -1], [2, 1]]) {
    const [x, y] = mid(i); g.fillStyle = RED; g.fillRect(x - 62, y - 62, 124, 124); g.fillStyle = WHITE; g.beginPath()
    for (const [a, b] of [[-14, -62], [26, -62], [48, 0], [26, 62], [-14, 62], [8, 0]]) g.lineTo(x + sg * (a - 17), y + b)
    g.fill()
  }
  { const [x, y] = mid(3); warning(x, y); g.fillStyle = INK; g.beginPath(); for (const [a, b] of [[-20, 4], [6, 0], [14, -14], [24, -12], [20, -4], [12, 10], [18, 32], [13, 32], [5, 14], [-12, 16], [-24, 32], [-29, 30], [-22, 12]]) g.lineTo(x + a * 0.85, y + 6 + b * 0.85); g.fill(); g.strokeStyle = INK; g.lineWidth = 3; g.beginPath(); g.moveTo(x + 14, y - 6); g.lineTo(x + 8, y - 22); g.moveTo(x + 17, y - 6); g.lineTo(x + 20, y - 22); g.stroke() }
  { const [x, y] = mid(4); warning(x, y); g.strokeStyle = INK; g.lineWidth = 9; g.lineCap = 'round'; g.beginPath(); g.moveTo(x + 12, y + 34); g.bezierCurveTo(x + 14, y + 4, x + 6, y - 2, x - 12, y - 6); g.stroke(); g.fillStyle = INK; g.beginPath(); g.moveTo(x - 24, y - 9); g.lineTo(x - 9, y - 17); g.lineTo(x - 11, y + 4); g.fill() }
  { const [x, y] = mid(5); g.fillStyle = WHITE; g.fillRect(x - 62, y - 62, 124, 124); g.fillStyle = BLUE; g.fillRect(x - 58, y - 58, 116, 116); text('P', x, y - 8, 78, WHITE, 'center'); text('1 km', x, y + 42, 24, WHITE, 'center') }
  // nothing uses the last two cells; plain grey keeps the smaller copies of the sheet clean
  for (const i of [6, 7]) { const [x, y] = mid(i); disc(x, y, 60, '#8a8c8e') }
  for (let i = 0; i < KM_LABELS; i++) { const [x, y, w, h] = km(i); g.fillStyle = BLUE; g.fillRect(x, y, w, h); text(((i + 1) / 2).toFixed(1), x + 64, y + 34, 46, WHITE, 'center') }
  PLACES.forEach((t, i) => { const r = place(i), [x, y] = r; board(r, '#5c3a1e'); text(t, x + 128, y + 66, 42, WHITE, 'center', 214) })

  const t = dropCanvas(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 8; t.minFilter = THREE.LinearMipmapLinearFilter
  return t
}
