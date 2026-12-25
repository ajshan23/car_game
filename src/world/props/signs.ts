import * as THREE from 'three'
import { dropCanvas } from '@/core/assets'

export const SIGN_CELLS = 8
/** 4 × 4 atlas of road signs, the first eight cells used. */
export function signAtlas(): THREE.Texture {
  const S = 1024, q = S / 4, c = document.createElement('canvas'); c.width = c.height = S
  const g = c.getContext('2d')!
  const F = '"Archivo Variable", Arial, sans-serif', disc = (r: number, col: string) => { g.fillStyle = col; g.beginPath(); g.arc(128, 128, r, 0, 7); g.fill() }
  const text = (t: string, x: number, y: number, px: number, col: string, w = 800) => { g.font = `${w} ${px}px ${F}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = col; g.fillText(t, x, y) }
  const tri = (col: string, k: number) => { g.fillStyle = col; g.beginPath(); g.moveTo(128, 128 - 118 * k); g.lineTo(128 + 122 * k, 128 + 92 * k); g.lineTo(128 - 122 * k, 128 + 92 * k); g.closePath(); g.lineJoin = 'round'; g.lineWidth = 14 * k; g.strokeStyle = col; g.fill(); g.stroke() }
  const walker = (x: number, y: number, k: number, col: string) => { g.strokeStyle = g.fillStyle = col; g.lineWidth = 9 * k; g.lineCap = 'round'; g.beginPath(); g.arc(x, y - 44 * k, 9 * k, 0, 7); g.fill(); g.beginPath(); g.moveTo(x, y - 30 * k); g.lineTo(x - 2 * k, y); g.lineTo(x - 18 * k, y + 34 * k); g.moveTo(x - 2 * k, y); g.lineTo(x + 16 * k, y + 34 * k); g.moveTo(x - 20 * k, y - 6 * k); g.lineTo(x, y - 24 * k); g.lineTo(x + 20 * k, y - 4 * k); g.stroke() }
  const cells: (() => void)[] = [
    () => { disc(122, '#e9e7e2'); disc(118, '#b3121d'); disc(92, '#eceae4'); text('50', 128, 134, 112, '#16171a') },
    () => { g.fillStyle = '#e9e7e2'; g.fillRect(8, 8, 240, 240); g.fillStyle = '#14509b'; g.fillRect(14, 14, 228, 228); g.fillStyle = '#eceae4'; g.beginPath(); g.moveTo(128, 34); g.lineTo(226, 206); g.lineTo(30, 206); g.fill(); walker(128, 158, 1.1, '#16171a'); for (let i = 0; i < 5; i++) { g.fillStyle = '#16171a'; g.fillRect(62 + i * 28, 196, 16, 8) } },
    () => { disc(122, '#e9e7e2'); disc(118, '#b3121d'); g.fillStyle = '#eceae4'; g.fillRect(44, 108, 168, 40) },
    () => { g.save(); g.translate(128, 128); g.rotate(Math.PI / 4); g.fillStyle = '#e9e7e2'; g.fillRect(-84, -84, 168, 168); g.fillStyle = '#16171a'; g.fillRect(-78, -78, 156, 156); g.fillStyle = '#eceae4'; g.fillRect(-72, -72, 144, 144); g.fillStyle = '#e8a900'; g.fillRect(-52, -52, 104, 104); g.restore() },
    () => { tri('#e9e7e2', 1); tri('#b3121d', 0.96); tri('#eceae4', 0.66); g.strokeStyle = '#16171a'; g.lineWidth = 15; g.lineCap = 'round'; g.beginPath(); g.moveTo(108, 194); g.bezierCurveTo(108, 140, 152, 160, 142, 104); g.stroke() },
    () => { disc(122, '#e9e7e2'); disc(118, '#b3121d'); disc(94, '#14509b'); g.strokeStyle = '#b3121d'; g.lineWidth = 24; g.beginPath(); g.moveTo(58, 58); g.lineTo(198, 198); g.moveTo(198, 58); g.lineTo(58, 198); g.stroke() },
    () => { g.fillStyle = '#e9e7e2'; g.fillRect(4, 40, 248, 176); g.fillStyle = '#0d5c3c'; g.fillRect(9, 45, 238, 166); text('HARBOUR', 146, 78, 32, '#eceae4', 700); text('OLD TOWN', 146, 128, 32, '#eceae4', 700); text('PARKWAY', 146, 178, 32, '#eceae4', 700); g.strokeStyle = '#eceae4'; g.lineWidth = 7; g.lineCap = 'butt'; for (const [y, a] of [[78, 0], [128, -1.571], [178, 1.571]] as const) { g.save(); g.translate(40, y); g.rotate(a); g.beginPath(); g.moveTo(0, 14); g.lineTo(0, -12); g.moveTo(-9, -3); g.lineTo(0, -13); g.lineTo(9, -3); g.stroke(); g.restore() } },
    () => { g.fillStyle = '#e9e7e2'; g.fillRect(8, 8, 240, 240); g.fillStyle = '#14509b'; g.fillRect(14, 14, 228, 228); text('P', 128, 138, 190, '#eceae4') },
  ]
  cells.forEach((f, i) => { g.save(); g.translate((i % 4) * q, Math.floor(i / 4) * q); f(); g.restore() })
  const t = dropCanvas(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 8; t.minFilter = THREE.LinearMipmapLinearFilter
  return t
}
