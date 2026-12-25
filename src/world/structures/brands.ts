import * as THREE from 'three'
import { dropCanvas } from '@/core/assets'
import { patch } from '../kit/shader'

/** Invented sponsors, 8:1 panels, two columns of eight. */
export const BRANDS = 16
const LIST: [string, string, string, string][] = [ // text, background, foreground, accent
  ['APEX CITY GRAND PRIX', '#0d1017', '#f2efe8', '#ff4d12'], ['VOLTARA', '#e9e6df', '#10233f', '#19a6d8'], ['KESTREL TYRES', '#f3c21b', '#15151a', '#15151a'], ['ORIN FUEL', '#b51f22', '#f6f0e4', '#f3c21b'],
  ['HALDEN', '#10233f', '#f2efe8', '#7fc4e8'], ['PYRA ENERGY', '#14161b', '#ff7a1a', '#ffd23f'], ['MERIDIAN', '#ff5a14', '#fff6ea', '#14161b'], ['FULGOR', '#f2efe8', '#a01522', '#a01522'],
  ['STAHL', '#2b2f36', '#dfe3e8', '#9fd12c'], ['NORVANE', '#101012', '#f2efe8', '#c9a86a'], ['LUMEN & SONS', '#0f5a4a', '#f2efe8', '#f0c75e'], ['AQUILON AIR', '#dfe9ef', '#0c4a78', '#e2452c'],
  ['CAFFE TORVI', '#1f4a38', '#eadfb8', '#d8b45a'], ['ZEPHYR RADIO 98.4', '#4a1f6b', '#f5e9ff', '#ff5fa2'], ['TESSERA BANK', '#f2efe8', '#23262d', '#1f8a5b'], ['OSTRO MARINE', '#0b2d4d', '#e9f2f7', '#38b6a5'],
]
let atlas: THREE.Texture | null = null
export function brandAtlas(): THREE.Texture {
  if (atlas) return atlas
  const W = 2048, H = 1024, w = W / 2, h = H / 8, c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d')!
  LIST.forEach(([t, bg, fg, ac], i) => {
    const x = (i % 2) * w, y = Math.floor(i / 2) * h; g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fillStyle = bg; g.fillRect(x, y, w, h); g.translate(x, y); g.fillStyle = ac
    const s = i % 5
    if (s === 0) { g.beginPath(); for (const o of [0, 46]) { g.moveTo(40 + o, 98); g.lineTo(74 + o, 30); g.lineTo(98 + o, 30); g.lineTo(64 + o, 98) } g.fill() } else if (s === 1) { g.beginPath(); g.arc(82, 64, 34, 0, 7); g.fill(); g.fillStyle = bg; g.beginPath(); g.arc(94, 56, 26, 0, 7); g.fill() } else if (s === 2) { for (let k = 0; k < 3; k++) g.fillRect(44, 34 + k * 24, 78 - k * 20, 12) } else if (s === 3) { g.beginPath(); g.moveTo(82, 24); g.lineTo(120, 64); g.lineTo(82, 104); g.lineTo(44, 64); g.fill(); g.fillStyle = bg; g.beginPath(); g.moveTo(82, 46); g.lineTo(99, 64); g.lineTo(82, 82); g.lineTo(65, 64); g.fill() } else { g.lineWidth = 13; g.strokeStyle = ac; g.beginPath(); g.arc(82, 64, 28, 0.6, 5.6); g.stroke() }
    g.fillStyle = fg; g.textBaseline = 'middle'; g.textAlign = 'center'; let px = 84; const font = () => (g.font = `${i % 3 === 1 ? '600' : '800'} ${px}px "Archivo Variable", "Helvetica Neue", Arial, sans-serif`); font(); while (g.measureText(t).width > w - 210 && px > 30) { px -= 3; font() } g.fillText(t, w / 2 + 62, h / 2 + 4)
    g.restore()
  })
  atlas = dropCanvas(new THREE.CanvasTexture(c)); atlas.colorSpace = THREE.SRGBColorSpace; atlas.flipY = false; atlas.anisotropy = 16; atlas.minFilter = THREE.LinearMipmapLinearFilter
  return atlas
}
/** uv rectangle of a brand panel: [u0, v0 (bottom), u1, v1 (top)]. */
export const brandUv = (i: number): [number, number, number, number] => { const k = ((i % BRANDS) + BRANDS) % BRANDS, x = (k % 2) / 2, y = Math.floor(k / 2) / 8, e = 0.0015; return [x + e, y + 1 / 8 - e, x + 0.5 - e, y + e] }
let mat: THREE.MeshStandardMaterial | null = null
/** Printed panels, lightly floodlit at night. Vertex colour tints; alpha = how much light falls on it after dark. */
export function brandMaterial(): THREE.MeshStandardMaterial {
  return (mat ??= patch(new THREE.MeshStandardMaterial({ map: brandAtlas(), vertexColors: true, roughness: 0.5 }), {
    key: 'brand', color: 'float flood = vColor.a; diffuseColor.a = 1.;',
    surface: 'float gr_ = texture2D(uNoise, wpos.xz * .21 + wpos.y * .3).g; diffuseColor.rgb *= .8 + .25 * gr_; roughnessFactor = mix(roughnessFactor, .18, uWetness * .7); totalEmissiveRadiance = diffuseColor.rgb * flood * .55 * smoothstep(.2, .55, uNight);',
  }))
}
