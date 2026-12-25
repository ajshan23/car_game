import { describe, expect, it } from 'vitest'
import {
  EDGE_IN, EDGE_OUT, GANTRIES, HIGHWAY_LENGTH, LAMP_ARM, LAMP_COUNT, LAMP_STEP, OVERPASSES, PAVED, RAIL, highwayAt, highwayHeight, highwayHere, highwayPos, highwayY, lampS, onHighway, wrapH,
} from '../src/world/highway/layout'
import {
  CHUNKS, CHUNK_L, DASH, DECK_LAT, LAND_LAT, POST_STEP, TREE_CLEAR, deckAlong, deckHalf, deckTop, farms, gantryS, lampDeck, lampPhase, plantings, pylons, sideRoad, sideRoadDist, signSpots, skyAt, turbines,
} from '../src/world/highway/plan'
import { LAND_R, countryPiece, folded, join, makeCountry, makeRows, roadPiece, rounded, sideBanks, sidePaving, sweep, type Country, type Piece } from '../src/world/highway/strips'
import { MEDIAN, MEDIAN_RUN, beam, bridges, lampPost, marker, pylon, railPost, rotor, signage, turbineTower } from '../src/world/highway/models'

const here = highwayHere(), xz = { x: 0, z: 0 }
const finite = (p: Piece) => { for (const a of [p.pos, p.nrm, p.road, p.uv, p.extra]) if (a) for (const v of a) if (!Number.isFinite(v)) return false; const n = p.pos.length / 3; for (const i of p.index) if (i >= n) return false; return p.index.length > 0 && p.index.length % 3 === 0 }
/** smallest y of any triangle's normal, for things that must face the sky; slivers without an area are left out */
function flattest(p: Piece) {
  let w = 1
  for (let i = 0; i < p.index.length; i += 3) {
    const [a, b, c] = [p.index[i] * 3, p.index[i + 1] * 3, p.index[i + 2] * 3], P = p.pos, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz); if (l > 1e-4) w = Math.min(w, ny / l)
  }
  return w
}
/** every edge that belongs to one triangle only, as pairs of points; triangles folded onto a line, as in the very middle, hold nothing */
function border(p: Piece) {
  const key = (i: number) => `${p.pos[i * 3]},${p.pos[i * 3 + 1]},${p.pos[i * 3 + 2]}`, n = new Map<string, number>()
  for (let i = 0; i < p.index.length; i += 3) {
    const t = [key(p.index[i]), key(p.index[i + 1]), key(p.index[i + 2])]; if (new Set(t).size < 3) continue
    for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], e = a < b ? `${a}|${b}` : `${b}|${a}`; n.set(e, (n.get(e) ?? 0) + 1) }
  }
  return [...n].filter(([, c]) => c === 1).map(([e]) => e)
}

for (const [name, per, plain] of [['full', 40, false], ['light', 28, true]] as const) describe(`highway ground, ${name}`, () => {
  const rows = makeRows(per), t0 = performance.now(), outside = makeCountry(rows, 1, plain), inside = makeCountry(rows, -1, plain), took = performance.now() - t0
  const near = plain ? 10 : 20, pieces = (c: Country, far: number) => [...Array.from({ length: near }, (_, i) => countryPiece(c, 0, c.beside, i, near)), ...Array.from({ length: far }, (_, i) => countryPiece(c, c.beside, c.loops.length - 1, i, far))]
  const road = Array.from({ length: CHUNKS }, (_, i) => roadPiece(rows, i * per, (i + 1) * per)), land = [...pieces(outside, plain ? 5 : 10), ...pieces(inside, 5)]
  const ground = (s: number, lat: number) => (lat < 0 ? inside : outside).height(s, lat)

  it('lies on the drivable surface', () => {
    for (const p of road) {
      expect(finite(p)).toBe(true); expect(flattest(p)).toBeGreaterThan(0.99)
      for (let i = 0; i < p.pos.length; i += 3) expect(Math.abs(p.pos[i + 1] - highwayHeight(p.pos[i], p.pos[i + 2]))).toBeLessThan(0.02)
      // and between its points, where the ribbon cuts across the bends and crests
      for (let i = 0; i < p.index.length; i += 3) { const at = (o: number) => (p.pos[p.index[i] * 3 + o] + p.pos[p.index[i + 1] * 3 + o] + p.pos[p.index[i + 2] * 3 + o]) / 3; expect(Math.abs(at(1) - highwayHeight(at(0), at(2)))).toBeLessThan(0.02) }
    }
  })
  it('has paint where the lanes are: figures along the road fit the map and stay small', () => {
    road.forEach((p, c) => {
      for (let v = 0; v < p.pos.length / 3; v++) {
        onHighway(p.pos[v * 3], p.pos[v * 3 + 2], here)
        const s = c * CHUNK_L + p.road[v * 4], d = Math.abs(((s - here.s + HIGHWAY_LENGTH * 1.5) % HIGHWAY_LENGTH) - HIGHWAY_LENGTH / 2)
        expect(d).toBeLessThan(0.05); expect(p.road[v * 4 + 1]).toBeCloseTo(here.lat, 1); expect(p.road[v * 4]).toBeLessThan(CHUNK_L + 0.01)
        // running lamp number: whole at a lamp, whatever number it started from
        const f = p.road[v * 4 + 2] - lampPhase(s); expect(Math.abs(f - Math.round(f))).toBeLessThan(1e-3); expect(p.road[v * 4 + 2]).toBeLessThan(CHUNK_L / LAMP_STEP + 1.01)
      }
    })
    expect(CHUNK_L / DASH).toBeCloseTo(Math.round(CHUNK_L / DASH), 6); expect(CHUNK_L / POST_STEP).toBeCloseTo(Math.round(CHUNK_L / POST_STEP), 6)
  })
  it('never lets the country rise over the paving, and follows the ground beside it', () => {
    for (const p of land) {
      expect(finite(p)).toBe(true); expect(flattest(p)).toBeGreaterThan(0.3)
      for (let v = 0; v < p.pos.length / 3; v++) {
        const x = p.pos[v * 3], y = p.pos[v * 3 + 1], z = p.pos[v * 3 + 2]
        expect(Math.abs(y - highwayHeight(x, z))).toBeLessThan(0.02)
        const { s, lat } = onHighway(x, z, here); if (Math.abs(lat) < PAVED + 0.02) { expect(Math.abs(lat)).toBeGreaterThan(PAVED - 0.02); expect(y).toBeLessThan(highwayY(s) + 0.005) }
      }
    }
    for (let k = 0; k < 3000; k++) { const s = (k * 97.3) % HIGHWAY_LENGTH, lat = ((k * 13.7) % 480) - 240; highwayPos(s, lat, xz); expect(Math.abs(ground(s, lat) - highwayHeight(xz.x, xz.z))).toBeLessThan(plain ? 1.9 : 0.9) }
  })
  it('is one sheet without holes from the middle to the mountains', () => {
    const open = new Set<string>(); for (const p of [...road, ...land]) for (const e of border(p)) if (!open.delete(e)) open.add(e)
    // what is left open is the outer rim
    for (const e of open) for (const q of e.split('|')) { const [x, , z] = q.split(',').map(Number); expect(Math.hypot(x, z)).toBeGreaterThan(LAND_R - 5) }
    expect(open.size).toBe(outside.loops.at(-1)!.n)
    // and that rim is above the eyes of anybody on the road
    for (const y of outside.loops.at(-1)!.y) expect(y).toBeGreaterThan(52)
  })
  it('stays within its budget', () => {
    const tris = (l: Piece[]) => l.reduce((a, p) => a + p.index.length / 3, 0), wall = tris([sweep(rows, 0, rows.n, folded(MEDIAN))]), rail = 2 * tris([sweep(rows, 0, rows.n, rounded(beam(1, plain)))])
    const all = tris(road) + tris(land) + wall + rail
    expect(all).toBeLessThan(plain ? 110_000 : 220_000); expect(took).toBeLessThan(400)
    for (const p of [...road, ...land]) expect(p.index instanceof Uint16Array).toBe(true)
  })
  it('carries the side roads over the highway and down to the country', () => {
    const roads = OVERPASSES.map((o) => sideRoad(o, ground))
    for (const r of roads) {
      expect(finite(sidePaving(r, 0))).toBe(true); expect(finite(sideBanks(r))).toBe(true); expect(flattest(sidePaving(r, 0))).toBeGreaterThan(0.95); expect(flattest(sideBanks(r))).toBeGreaterThan(0.3)
      for (const q of r.rows) {
        const p = onHighway(q.x, q.z, here)
        if (Math.abs(p.lat) < RAIL) { expect(q.y - highwayY(p.s)).toBeGreaterThan(r.o.clear); expect(Math.abs(deckAlong(r.o, p.s, p.lat))).toBeLessThan(0.6) } else expect(q.y).toBeGreaterThan(ground(p.s, p.lat) + 0.2)
      }
      for (let i = 1; i < r.rows.length; i++) expect(Math.abs((r.rows[i].y - r.rows[i - 1].y) / (r.rows[i].q - r.rows[i - 1].q))).toBeLessThan(0.3)
    }
    const all = join(roads.map(sidePaving)); expect(finite(all)).toBe(true)
  })
  it('plants trees clear of the rails, the side roads and each other', () => {
    const roads = OVERPASSES.map((o) => sideRoad(o, ground)), n = plain ? 1600 : 5200, busy = farms(roads, ground).map((f) => ({ x: f.x, z: f.z, r: 34 })), t1 = performance.now(), trees = plantings(n, ground, roads, busy)
    expect(performance.now() - t1).toBeLessThan(400); expect(trees.length).toBe(n)
    let close = 0
    for (const t of trees) {
      const { s, lat } = onHighway(t.x, t.z, here), d = Math.abs(lat); expect(d).toBeGreaterThan(RAIL + TREE_CLEAR - 0.05); if (d < 90) close++
      expect(sideRoadDist(roads, t.x, t.z)).toBeGreaterThan(24.9); for (const b of busy) expect(Math.hypot(b.x - t.x, b.z - t.z)).toBeGreaterThan(33.9)
      expect(Number.isFinite(t.y + t.scale + t.yaw)).toBe(true); expect(Math.abs(t.y - (d < LAND_LAT ? ground(s, lat) : highwayHeight(t.x, t.z)))).toBeLessThan(2.1)
    }
    expect(close / n).toBeGreaterThan(0.3)
  })
})

describe('highway furniture', () => {
  it('keeps lamps out of the decks and sign bridges out of the lamps', () => {
    let hung = 0
    for (let i = 0; i < LAMP_COUNT; i++) if (lampDeck(i)) hung++; else for (const o of OVERPASSES) expect(Math.abs(deckAlong(o, lampS(i), 0))).toBeGreaterThan(deckHalf(o) + 0.5)
    expect(hung).toBeLessThan(OVERPASSES.length + 1)
    for (const g of GANTRIES) for (let i = 0; i < LAMP_COUNT; i++) expect(Math.abs(((gantryS(g) - lampS(i) + HIGHWAY_LENGTH * 1.5) % HIGHWAY_LENGTH) - HIGHWAY_LENGTH / 2)).toBeGreaterThan(1.5)
  })
  it('darkens the road only near a deck', () => {
    for (const o of OVERPASSES) { expect(skyAt(o.s, 0)).toBeLessThan(0.3); expect(skyAt(wrapH(o.s + 60), 5)).toBe(1); expect(skyAt(o.s, DECK_LAT + 10)).toBe(1); expect(deckTop(o)).toBeGreaterThan(highwayY(o.s) + o.clear) }
  })
  it('puts signs beside the road, and chevrons on the outside of bends', () => {
    const spots = signSpots(); expect(spots.length).toBeGreaterThan(50); expect(new Set(spots.map((s) => s.board)).size).toBe(7)
    for (const o of spots) { expect(Math.abs(o.lat)).toBeGreaterThan(RAIL + 0.5); expect(o.s).toBeGreaterThanOrEqual(0); expect(o.s).toBeLessThan(HIGHWAY_LENGTH); if (o.board === 'chevron') expect(Math.sign(o.lat)).toBe(-Math.sign(highwayAt(o.s).k)) }
  })
  it('stands landmarks on the ground and off the road', () => {
    expect(turbines().length).toBe(9)
    for (const t of [...turbines(), ...pylons()]) { expect(Math.abs(onHighway(t.x, t.z, here).lat)).toBeGreaterThan(60); expect(t.y).toBeCloseTo(highwayHeight(t.x, t.z), 1) }
  })
  it('builds every model without a hole in its numbers', () => {
    const rows = makeRows(28), a = makeCountry(rows, 1, true), b = makeCountry(rows, -1, true), land = (s: number, lat: number) => (lat < 0 ? b : a).height(s, lat), over = bridges(OVERPASSES.map((o) => sideRoad(o, land))), s = signage(signSpots(), land), l = lampPost(0), k = marker()
    for (const [m, most] of [[over.concrete, 3000], [over.steel, 6000], [over.glow, 60], [s.steel, 14000], [s.print, 400], [l.body, 500], [l.glow, 4], [lampPost(1).body, 110], [k.body, 40], [k.glow, 4], [railPost(0), 40], [railPost(1), 10], [rotor(), 120], [turbineTower(), 200], [pylon(true), 400], [pylon(false), 700]] as const) {
      const g = m.build(); expect(m.empty).toBe(false); expect(m.count / 3).toBeLessThanOrEqual(most)
      for (const n of ['position', 'normal', 'uv']) for (const v of g.getAttribute(n).array) if (!Number.isFinite(v)) throw new Error(`${n} is not a number`)
    }
    expect(MEDIAN_RUN).toBeGreaterThan(1.8); expect(EDGE_IN).toBeLessThan(LAMP_ARM); expect(EDGE_OUT).toBeLessThan(PAVED)
  })
})
