"""
Tiny analytic ray caster for the rooms behind facade windows. The viewer stands in the street, so each window is seen
from one fixed eye point: ceilings and lamps show on upper floors, shelves and counters at street level.
Room frame: x across, y up from the floor, z into the building; the window plane is z = 0.
"""
import numpy as np
from lib import F, TAU, mix, rgb, smooth, to_linear


def lin(c):
    return to_linear(rgb(c) if isinstance(c, str) else np.asarray(c, F))


class Room:
    def __init__(s, x0, x1, height, depth, walls='#cfcac0', floor='#7d6a55', ceiling='#e6e4de', back=None):
        s.x0, s.x1, s.h, s.d = x0, x1, height, depth
        s.walls, s.floor, s.ceiling = lin(walls), lin(floor), lin(ceiling)
        s.back = lin(back) if back is not None else s.walls
        s.boxes, s.cards, s.lights, s.panels = [], [], [], []
        s.back_fn, s.ceil_fn = None, None
        s.ambient = np.array([0.05, 0.05, 0.05], F)

    def box(s, x0, x1, y0, y1, z0, z1, colour, glow=None, fn=None):
        s.boxes.append((x0, x1, y0, y1, z0, z1, lin(colour), None if glow is None else lin(glow), fn))

    def card(s, z, fn):
        """A flat cut-out at depth z: fn(x, y) -> (coverage, colour linear, glow linear or None)."""
        s.cards.append((z, fn))

    def light(s, x, y, z, colour, power):
        s.lights.append((x, y, z, lin(colour) * power))

    def panel(s, x0, x1, z0, z1, colour, power):
        """Rectangular fitting flush in the ceiling; also lights the room."""
        s.panels.append((x0, x1, z0, z1, lin(colour) * power))
        s.lights.append(((x0 + x1) / 2, s.h - 0.05, (z0 + z1) / 2, lin(colour) * power * 1.5))

    def trace(s, X, Y, eye, lights_on=True, day=0.0):
        """Radiance (linear) seen through window points X (1, w), Y (h, 1) from eye = (x, y, distance)."""
        kx, ky = (X - eye[0]) / eye[2], (Y - eye[1]) / eye[2]
        shape = np.broadcast_shapes(X.shape, Y.shape)
        with np.errstate(divide='ignore', invalid='ignore'):
            zx = np.where(kx > 0, (s.x1 - X) / kx, np.where(kx < 0, (s.x0 - X) / kx, 1e9))
            zy = np.where(ky > 0, (s.h - Y) / ky, np.where(ky < 0, -Y / ky, 1e9))
        zx, zy = np.broadcast_to(np.maximum(zx, 0), shape), np.broadcast_to(np.maximum(zy, 0), shape)
        z = np.minimum(np.minimum(zx, zy), s.d).astype(F)
        px, py = X + kx * z, Y + ky * z
        col, glow, nrm = np.empty((*shape, 3), F), np.zeros((*shape, 3), F), np.zeros((*shape, 3), F)
        side, vert = (zx <= zy) & (zx < s.d), (zy < zx) & (zy < s.d)
        back = ~(side | vert)
        up = np.broadcast_to(ky > 0, shape)
        col[side], col[back] = s.walls, s.back
        col[vert & up], col[vert & ~up] = s.ceiling, s.floor
        if s.back_fn is not None:
            c = s.back_fn(px, py)
            col[back] = c[back]
        if s.ceil_fn is not None:
            c = s.ceil_fn(px, z)
            m = vert & up
            col[m] = c[m]
        nrm[side, 0] = np.where(np.broadcast_to(kx > 0, shape)[side], -1, 1)
        nrm[vert & up, 1], nrm[vert & ~up, 1], nrm[back, 2] = -1, 1, -1
        # distance to the second-nearest room surface: corners get a soft contact shade
        gaps = np.sort(np.stack([px - s.x0, s.x1 - px, py, s.h - py, s.d - z]), 0)
        crease = gaps[1]
        if lights_on:
            for x0, x1, z0, z1, c in s.panels:
                m = vert & up & (px > x0) & (px < x1) & (z > z0) & (z < z1)
                glow[m] = c
        for x0, x1, y0, y1, z0, z1, c, g, fn in s.boxes:
            with np.errstate(divide='ignore', invalid='ignore'):
                ax, bx = (x0 - X) / kx, (x1 - X) / kx
                ay, by = (y0 - Y) / ky, (y1 - Y) / ky
            ex, lx = np.minimum(ax, bx), np.maximum(ax, bx)
            ey, ly = np.minimum(ay, by), np.maximum(ay, by)
            near = np.maximum(np.maximum(ex, ey), z0)
            far = np.minimum(np.minimum(lx, ly), z1)
            m = (near < far) & (near < z)
            if not m.any():
                continue
            nr = np.where(near == z0, 2, np.where(np.broadcast_to(ex, shape) >= np.broadcast_to(ey, shape), 0, 1))
            z = np.where(m, near, z)
            px, py = np.where(m, X + kx * z, px), np.where(m, Y + ky * z, py)
            col[m] = fn(px, py, z)[m] if fn else c
            glow[m] = g if (g is not None and lights_on) else 0
            v = np.zeros((*shape, 3), F)
            v[..., 2] = np.where(nr == 2, -1, 0)
            v[..., 0] = np.where(nr == 0, -np.sign(kx), 0)
            v[..., 1] = np.where(nr == 1, -np.sign(ky), 0)
            nrm[m] = v[m]
        for zc, fn in s.cards:
            a, c, g = fn(X + kx * zc, Y + ky * zc)
            a = np.where(zc < z, a, 0)[..., None]
            col[:] = col * (1 - a) + c * a
            glow[:] = glow * (1 - a) + (g * a if g is not None and lights_on else 0)
            nrm[:] = nrm * (1 - a) + np.array([0, 0.3, -0.95], F) * a
            z = np.where(a[..., 0] > 0.5, zc, z)
            px, py = np.where(a[..., 0] > 0.5, X + kx * zc, px), np.where(a[..., 0] > 0.5, Y + ky * zc, py)
        irr = np.zeros((*shape, 3), F)
        if lights_on:
            irr += s.ambient
            for x, y, zz, c in s.lights:
                dx, dy, dz = x - px, y - py, zz - z
                r2 = dx * dx + dy * dy + dz * dz
                cos = (dx * nrm[..., 0] + dy * nrm[..., 1] + dz * nrm[..., 2]) / np.sqrt(r2 + 1e-6)
                # wrap term stands in for the bounce light that fills real rooms
                irr += (np.maximum(cos, 0) * 0.75 + 0.25)[..., None] / (r2 + 0.55)[..., None] * c
        if day:
            # daylight enters through the window and dies off with depth
            irr += (day / (1 + (z / 1.6) ** 2))[..., None] * np.array([0.92, 0.98, 1.05], F)
        shade = 0.55 + 0.45 * smooth(0.0, 0.35, crease)
        return col * irr * shade[..., None] + glow


def shelf_wall(seed, y0, y1, pitch, item, base, tones, fill=0.92, frame='#4a3a2c'):
    """Back wall of shelving with rows of small goods: books, tins, boxes. Returns fn(x, y) -> linear colour."""
    r = np.random.default_rng(seed)
    n = 4096
    tones = np.array([lin(t) for t in tones], F)
    widths = r.uniform(item[0], item[1], n)
    edges = np.cumsum(widths)
    cols = tones[r.integers(0, len(tones), n)] * r.uniform(0.6, 1.15, (n, 1)).astype(F)
    tall = r.uniform(0.55, 0.92, n).astype(F)
    here = r.random(n) < fill
    fr, bs = lin(frame), lin(base)

    def fn(x, y):
        row = np.floor((y - y0) / pitch)
        v = (y - y0) / pitch - row
        u = (x + row * 7.31) % (edges[-1] - 1) + 0.5
        k = np.clip(np.searchsorted(edges, u.ravel()).reshape(u.shape), 0, n - 1)
        a = (u - (edges[k] - widths[k])) / widths[k]
        c = np.where((here[k] & (v < tall[k] * 0.93 + 0.07) & (a > 0.04) & (a < 0.96))[..., None],
                     cols[k] * (0.75 + 0.35 * np.sin(np.clip(a, 0, 1) * np.pi))[..., None], bs * 0.55)
        # shelf board, uprights, and a label strip on alternate goods
        c = np.where((v < 0.07)[..., None], fr, c)
        post = np.abs(((x + 50) / 0.9) % 1 - 0.5) > 0.482
        c = np.where(post[..., None], fr * 0.8, c)
        inside = (y > y0) & (y < y1)
        return np.where(inside[..., None], c, bs).astype(F)
    return fn


def soft(c):
    """Shoulder for lamp-lit rooms: bright ceilings keep their gradients instead of clipping to flat white."""
    return 1 - np.exp(-1.35 * np.maximum(c, 0))


def tiled_ceiling(colour):
    c = lin(colour)

    def fn(x, z):
        gx, gz = np.abs((x / 0.6) % 1 - 0.5), np.abs((z / 0.6) % 1 - 0.5)
        k = 1 - 0.28 * smooth(0.482, 0.492, np.maximum(gx, gz))
        return (c * k[..., None]).astype(F)
    return fn


def near(px, py, x0, x1, y0, y1):
    """Sub-window of the sample grid around a small shape; px is (1, w), py is (h, 1), both ascending."""
    ax, ay = np.ravel(px), np.ravel(py)
    i, j = np.searchsorted(ax, (x0, x1)), np.searchsorted(ay, (y0, y1))
    sl = (slice(j[0], j[1]), slice(i[0], i[1]))
    return sl, ax[None, sl[1]], ay[sl[0], None]


def leaves(cov, c, px, py, x, y, ang, length, width, cols, curl=0.0):
    """Paint pointed leaves growing from (x, y), later ones on top."""
    for j in range(len(ang)):
        dx, dy, L = np.sin(ang[j]), np.cos(ang[j]), length[j]
        x0, y0 = x[j], y[j]
        reach = L * (1 + abs(curl))
        sl, qx, qy = near(px, py, x0 - reach, x0 + reach, y0 - reach, y0 + reach)
        u, v = qx - x0, qy - y0
        t = np.clip((u * dx + v * dy) / L, 0, 1)
        s = np.abs(u * dy - v * dx - curl * L * ang[j] * t * t)
        m = (t > 0) & (t < 1) & (s < width[j] * np.sin(t * np.pi) ** 0.7)
        c[sl][m] = (cols[j] * (1.12 - 0.45 * s / width[j] - 0.25 * (s < width[j] * 0.08))[..., None])[m]
        cov[sl][m] = 1


def plant(x, y0, size, seed, pot='#6b6a66', tones=('#3d5a34', '#4f6f3f', '#5f7f48', '#2f4a2c')):
    """Potted plant cut-out: arching leaves over a tapered pot."""
    r = np.random.default_rng([seed, 8])
    n = 34
    ang = r.uniform(-1.25, 1.25, n)
    ln, wd = size * r.uniform(0.40, 0.75, n), size * r.uniform(0.045, 0.085, n)
    cols = np.array([lin(t) for t in tones])[r.integers(0, len(tones), n)] * r.uniform(0.6, 1.2, (n, 1))
    p = lin(pot)

    def fn(px, py):
        shape = np.broadcast_shapes(np.shape(px), np.shape(py))
        cov, c = np.zeros(shape, F), np.zeros((*shape, 3), F)
        u, v = np.broadcast_to(px - x, shape), np.broadcast_to(py - y0 - size * 0.3, shape)
        m = (v < 0) & (v > -size * 0.3) & (np.abs(u) < size * (0.15 + 0.12 * v / size))
        cov[m], c[m] = 1, p
        leaves(cov, c, px, py, np.full(n, x), np.full(n, y0 + size * 0.28), ang, ln, wd, cols, 0.22)
        return cov, c, None
    return fn


def bunch(cx, y0, wd, ht, seed, blooms, greens=('#4f7440', '#6b8a45', '#3f5f38')):
    """Zinc bucket of cut flowers: a fan of leaves with five-petalled heads on top."""
    g = np.random.default_rng(seed)
    n, k = 46, 34
    gc = np.array([lin(t) for t in greens])[g.integers(0, len(greens), n)] * g.uniform(0.55, 1.15, (n, 1))
    bc = np.array([lin(t) for t in blooms])[g.integers(0, len(blooms), k)] * g.uniform(0.75, 1.15, (k, 1))
    lx, la, ll = cx + g.normal(0, wd * 0.16, n), g.normal(0, 0.55, n), ht * g.uniform(0.35, 0.95, n)
    fa = g.normal(0, 0.42, k)
    fh = ht * np.sqrt(g.uniform(0.15, 1.0, k))
    fx, fy, fr, fo = cx + np.sin(fa) * fh * 0.9, y0 + np.cos(fa) * fh, g.uniform(0.022, 0.046, k), g.random(k) * TAU
    zinc = lin('#8f9698')

    def fn(px, py):
        shape = np.broadcast_shapes(np.shape(px), np.shape(py))
        cov, c = np.zeros(shape, F), np.zeros((*shape, 3), F)
        u, v = np.broadcast_to(px - cx, shape), np.broadcast_to(py - y0, shape)
        hw = 0.105 + 0.05 * (v + 0.28) / 0.28
        m = (np.abs(u) < hw) & (v < 0) & (v > -0.28)
        c[m] = (zinc * (0.62 + 0.45 * np.cos(np.clip(u / hw, -1, 1) * 1.3 + 0.4) - 0.2 * (np.abs(v + 0.05) < 0.006))[..., None])[m]
        cov[m] = 1
        leaves(cov, c, px, py, lx, np.full(n, y0 - 0.01), la, ll, ll * 0.09, gc)
        for j in np.argsort(-fy):
            sl, qx, qy = near(px, py, fx[j] - fr[j], fx[j] + fr[j], fy[j] - fr[j], fy[j] + fr[j])
            du, dv = qx - fx[j], qy - fy[j]
            rho, th = np.hypot(du, dv) / fr[j], np.arctan2(dv, du)
            petal = 0.72 + 0.28 * np.abs(np.cos(2.5 * th + fo[j]))
            m = rho < petal
            c[sl][m] = (bc[j] * (0.62 + 0.55 * rho / petal - 0.28 * (rho < 0.22) + 0.10 * np.cos(5 * th + 2 * fo[j]))[..., None])[m]
            cov[sl][m] = 1
        return cov, c, None
    return fn


def person(x, y0, h, top, legs, skin='#a57f66', hair='#2c221d', dim=0.55, edge=0.006, dress=False):
    """
    Standing figure as a cut-out with rounded shading. People are kept dim and soft (a passer-by should register a
    presence, not a drawing); shop mannequins use dim=1.
    """
    t, l, s, hr = (lin(v) * dim for v in (top, legs, skin, hair))
    # half width of the clothed trunk against height, both as fractions of the figure's height
    hv = np.array([0.40, 0.44, 0.50, 0.58, 0.64, 0.72, 0.785, 0.81, 0.83])
    hw = np.array([0.098, 0.094, 0.090, 0.076, 0.076, 0.090, 0.104, 0.084, 0.030])
    if dress:
        hv, hw = np.array([0.24, *hv[2:]]), np.array([0.135, *hw[2:]])

    def cap(px, py, ax, ay, bx, by, ra, rb):
        dx, dy = bx - ax, by - ay
        k = np.clip(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1)
        return np.hypot(px - ax - k * dx, py - ay - k * dy) - mix(ra, rb, k)

    def fn(px, py):
        u, v = (px - x) / h, (py - y0) / h
        shape = np.broadcast_shapes(np.shape(u), np.shape(v))
        u, v = np.broadcast_to(u, shape), np.broadcast_to(v, shape)
        leg = np.minimum(cap(u, v, -0.046, 0.46, -0.052, 0.035, 0.046, 0.026), cap(u, v, 0.046, 0.46, 0.058, 0.035, 0.046, 0.026))
        foot = np.minimum(np.hypot(u + 0.056, (v - 0.015) * 1.8), np.hypot(u - 0.062, (v - 0.015) * 1.8)) - 0.030
        w = np.interp(v, hv, hw).astype(F)
        trunk = np.maximum(np.abs(u) - w, np.maximum(hv[0] - v, v - hv[-1]))
        arm = np.minimum(np.minimum(cap(u, v, -0.098, 0.785, -0.128, 0.62, 0.028, 0.023), cap(u, v, -0.128, 0.62, -0.120, 0.47, 0.023, 0.018)),
                         np.minimum(cap(u, v, 0.098, 0.785, 0.130, 0.62, 0.028, 0.023), cap(u, v, 0.130, 0.62, 0.112, 0.48, 0.023, 0.018)))
        hand = np.minimum(np.hypot(u + 0.119, v - 0.452), np.hypot(u - 0.110, v - 0.462)) - 0.019
        head = np.hypot(u, (v - 0.930) * 0.80) - 0.043
        neck = cap(u, v, 0, 0.80, 0, 0.90, 0.026, 0.022)
        hairm = np.maximum(np.hypot(u, (v - 0.942) * 0.82) - 0.049, 0.938 - v - 0.3 * np.abs(u))
        c = np.broadcast_to(l, (*shape, 3)).copy()
        c *= (0.70 + 0.30 * np.cos(np.clip((np.abs(u) - 0.05) / 0.045, -1, 1) * 1.4))[..., None]
        fold = 1 + 0.05 * np.sin(u * 160 + v * 60) * (v < 0.62)
        round_ = (0.62 + 0.38 * np.cos(np.clip(u / w, -1, 1) * 1.35 + 0.25)) * fold
        d = np.minimum(leg, foot)
        for dd, cc in ((foot, l * 0.5), (hand, s), (arm, t * 0.82), (neck, s * 0.8), (trunk, None), (head, s), (hairm, hr)):
            m = dd < 0
            c[m] = (t * round_[..., None])[m] if cc is None else cc
            d = np.minimum(d, dd)
        return smooth(edge, -edge, d), c, None
    return fn
