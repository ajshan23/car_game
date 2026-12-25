import * as THREE from 'three'
import { mulberry32 } from '@/core/rng'

/** Leaf card atlas, 2 × 2 cells: broad leaves, birch leaves, pine branch, palm frond. Cards grow from the bottom middle of a cell upwards. */
export const LEAF_CELL = { plane: [0, 0], birch: [1, 0], pine: [0, 1], palm: [1, 1] } as const
const S = 1024, Q = S / 2

type Draw = (g: CanvasRenderingContext2D, colour: (k: number) => string) => void
const leafShape = (g: CanvasRenderingContext2D, x: number, y: number, a: number, l: number, w: number, lobed: boolean) => {
  g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(0, 0)
  if (lobed) { g.bezierCurveTo(w * 0.7, -l * 0.05, w * 0.95, -l * 0.28, w * 0.62, -l * 0.4); g.lineTo(w * 0.82, -l * 0.66); g.lineTo(w * 0.34, -l * 0.66); g.lineTo(0, -l); g.lineTo(-w * 0.34, -l * 0.66); g.lineTo(-w * 0.82, -l * 0.66); g.lineTo(-w * 0.62, -l * 0.4); g.bezierCurveTo(-w * 0.95, -l * 0.28, -w * 0.7, -l * 0.05, 0, 0) }
  else { g.bezierCurveTo(w, -l * 0.25, w * 0.6, -l * 0.8, 0, -l); g.bezierCurveTo(-w * 0.6, -l * 0.8, -w, -l * 0.25, 0, 0) }
  g.fill(); g.restore()
}
function cluster(seed: number, n: number, size: number, lobed: boolean): Draw {
  return (g, col) => {
    const r = mulberry32(seed); g.lineCap = 'round'
    const tips: [number, number, number][] = []
    for (let b = 0; b < 9; b++) { // twigs fan out from the stem
      const a = (b - 4) * 0.29 + (r() - 0.5) * 0.2, len = Q * (0.5 + r() * 0.34); g.strokeStyle = col(-1); g.lineWidth = 5; g.beginPath(); let x = Q / 2, y = Q - 8; g.moveTo(x, y)
      for (let i = 1; i <= 7; i++) { const c = a + (i / 7) * a * 0.55; x += Math.sin(c) * (len / 7); y -= Math.cos(c) * (len / 7); g.lineTo(x, y); if (i > 1) tips.push([x, y, c]) } g.stroke()
    }
    for (let i = 0; i < n; i++) { const t = tips[Math.floor(r() * tips.length)], a = t[2] + (r() - 0.5) * 2.4, l = size * (0.7 + r() * 0.6), x = t[0] + (r() - 0.5) * 26, y = t[1] + (r() - 0.5) * 26; g.fillStyle = col(r() * 0.55 + (i / n) * 0.45); leafShape(g, Math.max(l, Math.min(Q - l, x)), Math.max(l * 1.1, y), a, l, l * (lobed ? 0.62 : 0.36), lobed) }
  }
}
const pineBranch: Draw = (g, col) => {
  const r = mulberry32(5); g.lineCap = 'round'
  const spray = (x0: number, y0: number, a: number, len: number, w: number) => {
    const n = Math.round(len / 5)
    for (let i = 0; i < n; i++) { const t = i / n, x = x0 + Math.sin(a) * len * t, y = y0 - Math.cos(a) * len * t, l = w * (1.05 - t * 0.55) * (0.75 + r() * 0.5); for (const s of [-1, 1]) { const b = a + s * (0.75 + r() * 0.45); g.strokeStyle = col(r()); g.lineWidth = 2.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(b) * l, y - Math.cos(b) * l); g.stroke() } }
    g.strokeStyle = col(-1); g.lineWidth = 4; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + Math.sin(a) * len, y0 - Math.cos(a) * len); g.stroke()
  }
  for (let i = 0; i < 15; i++) { const y = Q - 40 - i * 29, l = (Q * 0.43) * (1 - i / 17) * (0.8 + r() * 0.35); for (const s of [-1, 1]) spray(Q / 2, y, s * (1.02 + r() * 0.16), l, 25) }
  spray(Q / 2, Q - 6, 0, Q - 34, 24)
}
const palmFrond: Draw = (g, col) => {
  const r = mulberry32(8); g.lineCap = 'round'
  for (let i = 0; i < 62; i++) { const t = i / 62, y = Q - 30 - t * (Q - 60), l = Q * 0.45 * Math.sin(Math.min(1, t * 1.5 + 0.22) * 1.5) * (1 - t * 0.62) ; for (const s of [-1, 1]) { const a = s * (1.05 - t * 0.55) + (r() - 0.5) * 0.12; g.fillStyle = col(r()); g.save(); g.translate(Q / 2, y); g.rotate(a); g.beginPath(); g.moveTo(-5, 0); g.quadraticCurveTo(7, -l * 0.5, 0, -l); g.quadraticCurveTo(-7, -l * 0.5, -5, 0); g.fill(); g.restore() } }
  g.strokeStyle = col(-1); g.lineWidth = 9; g.beginPath(); g.moveTo(Q / 2, Q); g.lineTo(Q / 2, 26); g.stroke()
}
const PALETTE: Record<string, { lo: number[]; hi: number[]; twig: number[] }> = {
  plane: { lo: [38, 62, 20], hi: [104, 130, 48], twig: [70, 58, 40] }, birch: { lo: [66, 92, 30], hi: [148, 164, 70], twig: [92, 78, 58] },
  pine: { lo: [26, 48, 30], hi: [78, 104, 58], twig: [72, 54, 36] }, palm: { lo: [44, 74, 26], hi: [120, 140, 62], twig: [130, 124, 70] },
}
let tex: THREE.DataTexture | null = null
/** Colour and coverage are drawn apart, so transparent texels keep leaf colour and mips never pick up dark fringes. */
export function leafTexture(): THREE.DataTexture {
  if (tex) return tex
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c.getContext('2d', { willReadFrequently: true })! }
  const rgb = mk(), cov = mk(); cov.fillStyle = '#000'; cov.fillRect(0, 0, S, S)
  const jobs: [keyof typeof LEAF_CELL, Draw][] = [['plane', cluster(3, 190, 46, true)], ['birch', cluster(4, 330, 27, false)], ['pine', pineBranch], ['palm', palmFrond]]
  for (const [k, d] of jobs) {
    const p = PALETTE[k], [cx, cy] = LEAF_CELL[k], mix = (t: number) => (t < 0 ? `rgb(${p.twig})` : `rgb(${p.lo.map((v, i) => Math.round(v + (p.hi[i] - v) * t))})`)
    for (const [g, col] of [[rgb, mix], [cov, () => '#fff']] as const) { g.save(); g.translate(cx * Q, cy * Q); g.beginPath(); g.rect(0, 0, Q, Q); g.clip(); if (g === rgb) { g.fillStyle = mix(0.35); g.fillRect(0, 0, Q, Q) } d(g, col); g.restore() }
  }
  const a = rgb.getImageData(0, 0, S, S).data, b = cov.getImageData(0, 0, S, S).data
  let cur = new Uint8Array(S * S * 4); for (let i = 0; i < S * S; i++) { cur[i * 4] = a[i * 4]; cur[i * 4 + 1] = a[i * 4 + 1]; cur[i * 4 + 2] = a[i * 4 + 2]; cur[i * 4 + 3] = b[i * 4] }
  const share = (d: Uint8Array, k: number) => { let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] * k > 102) n++; return n / (d.length / 4) }
  const want = share(cur, 1), mips: { data: Uint8Array; width: number; height: number }[] = [{ data: cur, width: S, height: S }]
  for (let s = S / 2; s >= 1; s /= 2) { // box filter, then scale alpha so each level covers as much as the first
    const n = new Uint8Array(s * s * 4), w = s * 2
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) for (let c = 0; c < 4; c++) { const o = (y * 2 * w + x * 2) * 4 + c; n[(y * s + x) * 4 + c] = (cur[o] + cur[o + 4] + cur[o + w * 4] + cur[o + w * 4 + 4]) >> 2 }
    let lo = 0.5, hi = 4; for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; if (share(n, m) < want) lo = m; else hi = m }
    const out = n.slice(); for (let i = 3; i < out.length; i += 4) out[i] = Math.min(255, out[i] * hi)
    mips.push({ data: out, width: s, height: s }); cur = n
  }
  tex = new THREE.DataTexture(mips[0].data, S, S, THREE.RGBAFormat); tex.mipmaps = mips as unknown as THREE.DataTexture['mipmaps']; tex.generateMipmaps = false
  tex.colorSpace = THREE.SRGBColorSpace; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.anisotropy = 4; tex.needsUpdate = true
  tex.onUpdate = () => { for (const m of mips) m.data = new Uint8Array(0) }
  return tex
}
