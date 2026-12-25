import { writeFileSync } from 'node:fs'
import * as L from '../src/world/layout.ts'
// top-down SVG of the map for eyeballing
const o: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-500 -500 1000 1000" width="1100" height="1100"><rect x="-500" y="-500" width="1000" height="1000" fill="#6d8f5a"/>`]
for (let z = -500; z < 500; z += 5) for (let x = -500; x < 500; x += 5) { const t = L.surfaceType(x + 2.5, z + 2.5); const h = L.terrainHeight(x + 2.5, z + 2.5); const c: any = { asphalt: '#3c3f45', sidewalk: '#b9b6ae', paved: '#d6d2c8', kerb: '#d33', gravel: '#a08f70', water: '#3b77a8', grass: `hsl(95 30% ${32 + h * 2}%)` }; o.push(`<rect x="${x}" y="${z}" width="5.2" height="5.2" fill="${c[t]}"/>`) }
for (const b of L.BLOCKS) o.push(`<rect x="${b.x0}" y="${b.z0}" width="${b.x1 - b.x0}" height="${b.z1 - b.z0}" fill="none" stroke="#fff" stroke-dasharray="4"/><text x="${b.x0 + 5}" y="${b.z0 + 14}" font-size="11">${b.id} ${b.district}</text>`)
o.push(`<path d="M${L.CIRCUIT.map((p) => `${p.x.toFixed(1)} ${p.z.toFixed(1)}`).join('L')}Z" fill="none" stroke="#ffd400" stroke-width="2"/>`)
const seg = (b: L.Barrier, c: string) => { const dx = Math.sin(b.yaw) * b.length / 2, dz = Math.cos(b.yaw) * b.length / 2; return `<line x1="${b.x - dx}" y1="${b.z - dz}" x2="${b.x + dx}" y2="${b.z + dz}" stroke="${c}" stroke-width="2"/>` }
for (const b of L.RACE_BARRIERS) o.push(seg(b, '#ff2bd6')); for (const b of L.GUARDRAILS) o.push(seg(b, '#fff'))
for (const s of L.STANDS) { for (const r of [0, s.rows - 1]) { const a = L.seatPosition(s, r, 0), b = L.seatPosition(s, r, L.seatsPerRow(s) - 1); o.push(`<line x1="${a[0]}" y1="${a[2]}" x2="${b[0]}" y2="${b[2]}" stroke="${r ? '#309' : '#0cf'}" stroke-width="2"/>`) } }
for (const n of L.INTERSECTIONS) o.push(`<circle cx="${n.x}" cy="${n.z}" r="4" fill="${n.signal ? '#0f0' : '#f80'}"/>`)
for (const g of L.GRID_SLOTS) o.push(`<circle cx="${g.x}" cy="${g.z}" r="1.6" fill="#f00"/>`)
for (let i = 0; i < L.CIRCUIT.length; i += 50) o.push(`<text x="${L.CIRCUIT[i].x + 3}" y="${L.CIRCUIT[i].z}" font-size="9" fill="#fff">${Math.round(L.CIRCUIT[i].s)}</text>`)
o.push('</svg>'); writeFileSync(process.argv[2] ?? 'shots/layout.svg', o.join(''))
let mg = 0, mw = 99, dup = 0; const C = L.CIRCUIT
for (let i = 0; i < C.length; i++) { const q = C[(i + 1) % C.length], p = C[i]; mg = Math.max(mg, Math.abs(q.y - p.y) / L.CIRCUIT_STEP); mw = Math.min(mw, p.wl, p.wr); if (Math.hypot(q.x - p.x, q.z - p.z) > 2.1) dup++ }
let t = performance.now(), acc = 0; for (let i = 0; i < 2e5; i++) acc += L.sampleSurface(Math.sin(i) * 480, Math.cos(i * 1.7) * 480).height
console.log({ length: L.CIRCUIT_LENGTH.toFixed(1), maxGrade: mg.toFixed(3), minHalfWidth: mw, gaps: dup, edges: L.ROAD_EDGES.length, nodes: L.INTERSECTIONS.length, raceBarriers: L.RACE_BARRIERS.length, rails: L.GUARDRAILS.length, stands: L.STANDS.length, seats: L.STANDS.reduce((a, s) => a + s.rows * L.seatsPerRow(s), 0), nsPerSample: ((performance.now() - t) * 1e6 / 2e5).toFixed(0), start: L.circuitAt(0) })
for (const e of L.ROAD_EDGES) if (e.length > 200) console.log('long edge', e)
