/**
 * Plastic deformation of a car's vertices. Pure typed-array maths, run in a worker and in tests.
 *
 * A dent is not a radial dimple: the struck side is pressed flat against the obstacle, the structure behind it is compressed over
 * the length of its crumple zone, and the sheet metal buckles into folds along its own normal. The passenger cell barely moves.
 */
export interface Dent {
  x: number; y: number; z: number
  nx: number; ny: number; nz: number
  /** metres of crush at the contact, metres across */
  depth: number; radius: number
  /** 0 front, 1 rear, 2 left, 3 right, 4 roof, 5 floor */
  zone: number
  seed: number
}
export interface Shape { length: number; width: number; height: number; wheelbase: number; front: number }

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const ss = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

function hash(x: number, y: number, z: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177)) | 0
  h = Math.imul(h ^ (h >>> 13), 1103515245)
  return (((h ^ (h >>> 16)) >>> 0) / 4294967296) * 2 - 1
}
/** smooth value noise in [-1, 1] */
function noise(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z)
  let fx = x - ix, fy = y - iy, fz = z - iz
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz)
  const a = hash(ix, iy, iz), b = hash(ix + 1, iy, iz), c = hash(ix, iy + 1, iz), d = hash(ix + 1, iy + 1, iz)
  const e = hash(ix, iy, iz + 1), f = hash(ix + 1, iy, iz + 1), g = hash(ix, iy + 1, iz + 1), h = hash(ix + 1, iy + 1, iz + 1)
  const p = a + (b - a) * fx, q = c + (d - c) * fx, r = e + (f - e) * fx, s = g + (h - g) * fx
  const u = p + (q - p) * fy, v = r + (s - r) * fy
  return u + (v - u) * fz
}

/** length of the crumple zone behind each face */
const CRUMPLE = [1.2, 1.0, 0.5, 0.5, 0.42, 0.2]

/** 0 rigid cell .. 1 soft skin, by where the metal sits on the car and where the blow comes from */
export function softness(s: Shape, zone: number, x: number, y: number, z: number): number {
  const ax = s.wheelbase / 2
  // cell runs from the firewall to the rear bulkhead
  const cell = ss(ax * 0.98, ax * 0.55, z) * ss(-ax * 0.95, -ax * 0.5, z)
  if (zone < 2) return 1 - 0.9 * cell
  if (zone < 4) {
    const sill = 1 - 0.62 * ss(s.height * 0.27, s.height * 0.17, y), rail = 1 - 0.55 * ss(s.height * 0.72, s.height * 0.9, y)
    // the pillars at both ends of the door hold, the skin between them gives
    const pillar = 1 - 0.4 * Math.exp(-(((z - ax * 0.45) / 0.14) ** 2)) - 0.4 * Math.exp(-(((z + ax * 0.5) / 0.14) ** 2))
    return sill * rail * pillar
  }
  return zone === 4 ? 0.35 + 0.65 * ss(s.height * 0.45, s.height * 0.75, y) : 0.4
}

const out = new Float64Array(4)
/** Displacement of the point p with skin normal m, written to `out`; out[3] is how badly the metal is creased, 0..1. */
function field(d: Dent, s: Shape, fold: number, px: number, py: number, pz: number, mx: number, my: number, mz: number): void {
  const rx = px - d.x, ry = py - d.y, rz = pz - d.z
  const u = rx * d.nx + ry * d.ny + rz * d.nz
  const qx = rx - d.nx * u, qy = ry - d.ny * u, qz = rz - d.nz * u, r = Math.sqrt(qx * qx + qy * qy + qz * qz)
  const L = CRUMPLE[d.zone], R = d.radius
  if (r > R * 1.55 || u > L + 0.1) { out[0] = out[1] = out[2] = out[3] = 0; return }
  // mirrored crashes must crumple into mirrored folds
  const side = d.x < 0 ? -1 : 1, nx = px * side, sd = d.seed
  // the edge of the dent is ragged, not a circle
  const edge = r * (1 + 0.22 * noise(nx * 4.1 + sd, py * 4.1, pz * 4.1))
  const lat = 1 - ss(R * 0.45, R * 1.35, edge), soft = softness(s, d.zone, px, py, pz)
  if (lat <= 0) { out[0] = out[1] = out[2] = out[3] = 0; return }
  const behind = 1 - ss(0, L, Math.max(0, u)), press = Math.max(d.depth * behind, d.depth - Math.max(u, -0.35))
  const push = press * lat * soft
  // buckling: long folds across the direction of compression, plus finer crinkles; strongest mid-zone where the panel is unsupported
  const env = lat * soft * behind * ss(0, 0.16, u + 0.08), amp = d.depth * env
  // wavelengths stay above twice the mesh's edge length; finer creases are the shader's job
  const phase = noise(nx * 1.6 + sd, py * 1.6, pz * 0.8) * 2
  const fine = noise(nx * 5.3 + sd, py * 5.3, pz * 5.3)
  let long = Math.sin(u * 11 + phase) + 0.35 * Math.sin(u * 22 + phase * 2 + nx * 3)
  // a bonnet pinned at its hinges and latch folds up into a tent
  if (d.zone < 2 && my > 0.45) long = long * 0.35 + 2.1 * Math.exp(-(((u - 0.4 - 0.08 * phase) / 0.2) ** 2)) * ss(0.45, 0.8, my)
  const buckle = fold * (amp * (d.zone < 2 ? 0.13 : 0.07) * long + amp * 0.13 * fine)
  // displaced metal has to go somewhere: the flanks bulge outwards
  const bulge = r > 0.02 ? (amp * 0.16 * ss(0, R * 0.7, r)) / r : 0
  out[0] = d.nx * push + mx * buckle + qx * bulge
  out[1] = d.ny * push + my * buckle + qy * bulge * 0.6
  out[2] = d.nz * push + mz * buckle + qz * bulge
  out[3] = clamp((amp / 0.2) * (0.55 + 0.45 * Math.abs(fine)) + (press * lat * soft) / 0.5, 0, 1)
}

export interface Skin { rest: Float32Array; restN: Float32Array; pos: Float32Array; nrm: Float32Array; dmg: Uint8Array }

/** Bend `count` vertices from `start`. `fold` scales the buckling: plastic covers flex where sheet steel creases. Returns false when the dent does not reach them. */
export function deform(k: Skin, start: number, count: number, d: Dent, s: Shape, scale = 1, fold = 1): boolean {
  const { rest, restN, pos, nrm, dmg } = k, EPS = 0.012
  let touched = false
  for (let i = start; i < start + count; i++) {
    const o = i * 3, x = rest[o], y = rest[o + 1], z = rest[o + 2]
    // cheap reject before any noise
    const rx = x - d.x, ry = y - d.y, rz = z - d.z, u = rx * d.nx + ry * d.ny + rz * d.nz
    if (u > CRUMPLE[d.zone] + 0.1 || rx * rx + ry * ry + rz * rz - u * u > d.radius * d.radius * 2.41) continue
    const mx = restN[o], my = restN[o + 1], mz = restN[o + 2]
    field(d, s, fold, x, y, z, mx, my, mz)
    if (out[3] === 0 && out[0] === 0 && out[1] === 0 && out[2] === 0) continue
    touched = true
    const ax = out[0] * scale, ay = out[1] * scale, az = out[2] * scale, crease = out[3] * scale
    // new normal from two displaced tangents: keeps hard edges hard and needs no mesh topology
    const cx = nrm[o], cy = nrm[o + 1], cz = nrm[o + 2]
    let tx: number, ty: number, tz: number
    if (Math.abs(cy) < 0.9) { const l = 1 / Math.hypot(cx, cz); tx = cz * l; ty = 0; tz = -cx * l } else { const l = 1 / Math.hypot(cy, cz); tx = 0; ty = -cz * l; tz = cy * l }
    const bx = cy * tz - cz * ty, by = cz * tx - cx * tz, bz = cx * ty - cy * tx
    field(d, s, fold, x + tx * EPS, y + ty * EPS, z + tz * EPS, mx, my, mz)
    const t1x = tx + (out[0] * scale - ax) / EPS, t1y = ty + (out[1] * scale - ay) / EPS, t1z = tz + (out[2] * scale - az) / EPS
    field(d, s, fold, x + bx * EPS, y + by * EPS, z + bz * EPS, mx, my, mz)
    const t2x = bx + (out[0] * scale - ax) / EPS, t2y = by + (out[1] * scale - ay) / EPS, t2z = bz + (out[2] * scale - az) / EPS
    let wx = t1y * t2z - t1z * t2y, wy = t1z * t2x - t1x * t2z, wz = t1x * t2y - t1y * t2x
    const len = Math.hypot(wx, wy, wz)
    if (len > 1e-6) {
      wx /= len; wy /= len; wz /= len
      // never let a fold turn the skin fully inside out
      if (wx * cx + wy * cy + wz * cz < 0.05) { wx = wx * 0.4 + cx; wy = wy * 0.4 + cy; wz = wz * 0.4 + cz; const q = 1 / Math.hypot(wx, wy, wz); wx *= q; wy *= q; wz *= q }
      nrm[o] = wx; nrm[o + 1] = wy; nrm[o + 2] = wz
    }
    let qx = pos[o] + ax - x, qy = pos[o + 1] + ay - y, qz = pos[o + 2] + az - z
    const lim = 0.07 + 0.85 * softness(s, d.zone, x, y, z) * (d.zone < 2 ? 1 : 0.48), l = Math.hypot(qx, qy, qz)
    if (l > lim) { const f = lim / l; qx *= f; qy *= f; qz *= f }
    pos[o] = x + qx; pos[o + 1] = y + qy; pos[o + 2] = z + qz
    dmg[i * 4] = Math.min(255, dmg[i * 4] + crease * 255)
  }
  return touched
}
