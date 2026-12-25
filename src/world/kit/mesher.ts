import * as THREE from 'three'

/** Growable indexed mesh with metre-scaled uvs, vertex colour and one free float per vertex. Everything static is merged through this. */
/** Once drawn, the graphics card has its own copy, and nobody reads the one in the page again. */
export function release(g: THREE.BufferGeometry): THREE.BufferGeometry {
  // three works the bounds out when it first sorts the object, which can be after the upload
  if (!g.boundingSphere) g.computeBoundingSphere()
  if (typeof document !== 'undefined') for (const a of [...Object.values(g.attributes), g.index]) (a as THREE.BufferAttribute | null)?.onUpload(function (this: THREE.BufferAttribute) { (this as { array: unknown }).array = null })
  return g
}
export class Mesher {
  private p = new Float32Array(3 << 12); private n = new Float32Array(3 << 12); private t = new Float32Array(2 << 12); private c = new Uint8Array(4 << 12)
  private idx = new Uint32Array(6 << 12)
  verts = 0; count = 0
  private ox = 0; private oy = 0; private oz = 0; private cs = 1; private sn = 0
  private r = 255; private g = 255; private b = 255; private a = 255

  /** Local frame for everything that follows: translation plus yaw about +Y. */
  frame(x = 0, y = 0, z = 0, yaw = 0) { this.ox = x; this.oy = y; this.oz = z; this.cs = Math.cos(yaw); this.sn = Math.sin(yaw); return this }
  /** Linear 0..1 colour multiplied with the texture; `extra` lands in the colour's alpha for the shader to use. */
  tint(r: number, g = r, b = r, extra = 1) { this.r = Math.round(Math.min(1, r) * 255); this.g = Math.round(Math.min(1, g) * 255); this.b = Math.round(Math.min(1, b) * 255); this.a = Math.round(Math.min(1, Math.max(0, extra)) * 255); return this }
  color(c: THREE.Color, k = 1, extra = 1) { return this.tint(c.r * k, c.g * k, c.b * k, extra) }

  private grow(v: number, i: number) {
    if ((this.verts + v) * 3 > this.p.length) {
      const n = Math.max(this.p.length * 2, (this.verts + v) * 3)
      const f = (o: Float32Array, k: number) => { const q = new Float32Array((n / 3) * k); q.set(o); return q }
      this.p = f(this.p, 3); this.n = f(this.n, 3); this.t = f(this.t, 2)
      const q = new Uint8Array((n / 3) * 4); q.set(this.c); this.c = q
    }
    if (this.count + i > this.idx.length) { const q = new Uint32Array(Math.max(this.idx.length * 2, this.count + i)); q.set(this.idx); this.idx = q }
  }
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    this.grow(1, 0)
    const i = this.verts++, { cs, sn } = this
    this.p[i * 3] = this.ox + x * cs + z * sn; this.p[i * 3 + 1] = this.oy + y; this.p[i * 3 + 2] = this.oz - x * sn + z * cs
    this.n[i * 3] = nx * cs + nz * sn; this.n[i * 3 + 1] = ny; this.n[i * 3 + 2] = -nx * sn + nz * cs
    this.t[i * 2] = u; this.t[i * 2 + 1] = v
    this.c[i * 4] = this.r; this.c[i * 4 + 1] = this.g; this.c[i * 4 + 2] = this.b; this.c[i * 4 + 3] = this.a
    return i
  }
  face(a: number, b: number, c: number) { this.grow(0, 3); this.idx[this.count++] = a; this.idx[this.count++] = b; this.idx[this.count++] = c }
  /** Counter-clockwise corners seen from outside. uv runs (u0,v0) at a to (u1,v1) at c. */
  quad(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, u0 = 0, v0 = 0, u1 = 1, v1 = 1) {
    let nx = (by - ay) * (dz - az) - (bz - az) * (dy - ay), ny = (bz - az) * (dx - ax) - (bx - ax) * (dz - az), nz = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l
    const a = this.vert(ax, ay, az, nx, ny, nz, u0, v0), b = this.vert(bx, by, bz, nx, ny, nz, u1, v0), c = this.vert(cx, cy, cz, nx, ny, nz, u1, v1), d = this.vert(dx, dy, dz, nx, ny, nz, u0, v1)
    this.face(a, b, c); this.face(a, c, d)
  }
  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, uv: [number, number, number, number, number, number]) {
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l
    this.face(this.vert(ax, ay, az, nx, ny, nz, uv[0], uv[1]), this.vert(bx, by, bz, nx, ny, nz, uv[2], uv[3]), this.vert(cx, cy, cz, nx, ny, nz, uv[4], uv[5]))
  }
  /** Box from corner to corner, uv in metres. `skip`: any of 't' top, 'b' bottom, 'f' +Z, 'k' -Z, 'r' +X, 'l' -X. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip = 'b') {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0
    if (!skip.includes('f')) this.quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, x0, y0, x0 + w, y0 + h)
    if (!skip.includes('k')) this.quad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, x0, y0, x0 + w, y0 + h)
    if (!skip.includes('r')) this.quad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, z0, y0, z0 + d, y0 + h)
    if (!skip.includes('l')) this.quad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, z0, y0, z0 + d, y0 + h)
    if (!skip.includes('t')) this.quad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, x0, z0, x0 + w, z0 + d)
    if (!skip.includes('b')) this.quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, x0, z0, x0 + w, z0 + d)
  }
  /** Upright frustum. Smooth sides, optional caps. */
  cyl(x: number, z: number, y0: number, y1: number, r0: number, r1 = r0, seg = 10, cap: '' | 't' | 'tb' = 't') {
    const sl = (r0 - r1) / Math.max(1e-6, Math.hypot(y1 - y0, r0 - r1)), base = this.verts
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = Math.sqrt(1 - sl * sl)
      this.vert(x + c * r0, y0, z + s * r0, c * k, sl, s * k, (i / seg) * r0 * 6.283, y0); this.vert(x + c * r1, y1, z + s * r1, c * k, sl, s * k, (i / seg) * r0 * 6.283, y1)
    }
    for (let i = 0; i < seg; i++) { const q = base + i * 2; this.face(q, q + 1, q + 3); this.face(q, q + 3, q + 2) }
    const lid = (y: number, r: number, up: number) => {
      const m = this.vert(x, y, z, 0, up, 0, x, z), b = this.verts
      for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2; this.vert(x + Math.cos(a) * r, y, z + Math.sin(a) * r, 0, up, 0, x + Math.cos(a) * r, z + Math.sin(a) * r) }
      for (let i = 0; i < seg; i++) up > 0 ? this.face(m, b + i + 1, b + i) : this.face(m, b + i, b + i + 1)
    }
    if (cap.includes('t') && r1 > 0) lid(y1, r1, 1)
    if (cap.includes('b')) lid(y0, r0, -1)
  }
  /** Round bar between two points. */
  bar(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, seg = 6, r1 = r) {
    let dx = bx - ax, dy = by - ay, dz = bz - az
    const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l
    const hx = Math.abs(dy) < 0.9 ? 0 : 1, hy = Math.abs(dy) < 0.9 ? 1 : 0
    let ux = hy * dz, uy = -hx * dz, uz = hx * dy - hy * dx; const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul
    const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux, base = this.verts
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), nx = ux * c + vx * s, ny = uy * c + vy * s, nz = uz * c + vz * s
      this.vert(ax + nx * r, ay + ny * r, az + nz * r, nx, ny, nz, i / seg * r * 6.283, 0); this.vert(bx + nx * r1, by + ny * r1, bz + nz * r1, nx, ny, nz, i / seg * r * 6.283, l)
    }
    for (let i = 0; i < seg; i++) { const q = base + i * 2; this.face(q, q + 3, q + 1); this.face(q, q + 2, q + 3) }
  }
  get empty() { return this.count === 0 }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(this.p.slice(0, this.verts * 3), 3))
    g.setAttribute('normal', new THREE.BufferAttribute(this.n.slice(0, this.verts * 3), 3))
    g.setAttribute('uv', new THREE.BufferAttribute(this.t.slice(0, this.verts * 2), 2))
    g.setAttribute('color', new THREE.BufferAttribute(this.c.slice(0, this.verts * 4), 4, true))
    g.setIndex(new THREE.BufferAttribute(this.verts < 65536 ? new Uint16Array(this.idx.subarray(0, this.count)) : this.idx.slice(0, this.count), 1))
    g.computeBoundingSphere(); g.computeBoundingBox()
    return release(g)
  }
}
