"""
Building blocks for seamlessly tiling procedural textures, numpy only.

Conventions: array row index grows with V (up on a wall), so row 0 is the bottom of the picture. Lengths are metres,
heights too, which keeps slopes physical. Every generator is periodic over the tile. Random layouts depend only on the
seed and the metric size, never on the pixel count, so a 1K draft and the 4K final show the same bricks and stains.
"""
import os
from concurrent.futures import ThreadPoolExecutor
import numpy as np

F = np.float32
THREADS = int(os.environ.get('TEX_THREADS', 4))
POOL = ThreadPoolExecutor(THREADS)
TAU = 2 * np.pi


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t


def sat(x):
    return np.clip(x, 0, 1)


def rgb(*c):
    """'#rrggbb' or 0..255 triple to float sRGB."""
    if len(c) == 1 and isinstance(c[0], str):
        s = c[0].lstrip('#')
        c = [int(s[i:i + 2], 16) for i in (0, 2, 4)]
    return np.array(c, F) / 255


def to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((np.maximum(c, 0) + 0.055) / 1.055) ** 2.4).astype(F)


def to_srgb(c):
    c = np.maximum(c, 0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055).astype(F)


def bands(n, fn, step=128):
    """Run fn(row slice) over all rows on the thread pool; numpy drops the GIL, and small bands stay in cache."""
    list(POOL.map(fn, [slice(k, min(k + step, n)) for k in range(0, n, step)]))


def _fft_rows(a, fn):
    n = a.shape[0]
    out = [None] * ((n + 255) // 256)

    def go(k):
        out[k] = fn(a[k * 256:(k + 1) * 256])
    list(POOL.map(go, range(len(out))))
    return np.concatenate(out)


def rfft2(a):
    s = _fft_rows(a, lambda b: np.fft.rfft(b, axis=1).astype(np.complex64))
    return _fft_rows(s.T, lambda b: np.fft.fft(b, axis=1).astype(np.complex64)).T


def irfft2(s, n):
    """s may hold fewer columns than n//2+1; the missing high frequencies are zero."""
    c = _fft_rows(s.T, lambda b: np.fft.ifft(b, axis=1).astype(np.complex64)).T
    return _fft_rows(c, lambda b: np.fft.irfft(b, n, axis=1).astype(F))


def roll(a, dy, dx):
    return np.roll(a, (dy, dx), (0, 1))


def half(a):
    n, m = a.shape[0] // 2, a.shape[1] // 2
    return a.reshape(n, 2, m, 2, *a.shape[2:]).mean((1, 3), dtype=F)


class Tile:
    def __init__(self, n, metres, metres_v=None):
        self.N, self.M, self.MV = n, metres, metres_v or metres
        self.px, self.py = self.M / n, self.MV / n
        self.x = ((np.arange(n, dtype=F) + 0.5) * self.px)[None, :]
        self.y = ((np.arange(n, dtype=F) + 0.5) * self.py)[:, None]

    # ---------------------------------------------------------------- noise
    def noise(self, seed, lo, hi, beta=1.5, stretch=(1, 1)):
        """
        Gaussian noise, mean 0 and deviation 1, wavelengths lo..hi metres, amplitude falling as f^-beta.
        stretch=(1, 6) makes features six times longer along V.
        """
        n = self.N
        need = 1.7 * max(self.M / (lo * stretch[0]), self.MV / (lo * stretch[1]))
        shells = [s for s in (32, 128, 512, 2048) if s <= n // 2]
        if shells[-1] < n // 2:
            shells.append(n // 2)
        use = []
        for s in shells:
            use.append(s)
            if s >= need:
                break
        k = use[-1]
        c = None
        for i in reversed(range(len(use))):
            s = use[i]
            r = np.random.default_rng([seed, s if s in (32, 128, 512, 2048) else 9999])
            b = r.standard_normal((2 * s, s, 2), F).view(np.complex64)[..., 0]
            if c is None:
                c = b
            else:  # low shells overwrite the centre so they stay identical at every resolution
                c[:s, :s], c[-s:, :s] = b[:s], b[s:]
        ky = np.fft.fftfreq(2 * k, 1 / (2 * k)).astype(F)[:, None] / self.MV * stretch[1]
        kx = np.arange(k, dtype=F)[None, :] / self.M * stretch[0]
        f = np.sqrt(kx * kx + ky * ky)
        f[0, 0] = 1
        q = f * hi
        amp = f ** -beta * (q * q / (1 + q * q)) * np.exp(-(f * lo) ** 2 * 0.7)
        amp[0, 0] = 0
        c = c * amp
        full = np.zeros((n, min(k, n // 2 + 1)), np.complex64)
        full[:k], full[n - k:] = c[:k], c[k:]
        a = irfft2(full, n)
        return a / (a.std() + 1e-12)

    def blur(self, a, sigma):
        s = rfft2(a)
        ky = np.fft.fftfreq(self.N, self.py).astype(F)[:, None]
        kx = np.fft.rfftfreq(self.N, self.px).astype(F)[None, :]
        s = s * np.exp(-2 * np.pi ** 2 * sigma ** 2 * (kx * kx + ky * ky)).astype(F)
        return irfft2(s, self.N)

    # ---------------------------------------------------------------- cells
    def cells(self, seed, size, jitter=0.9, warp=None, size_v=None):
        """
        Voronoi. Returns d (to the seed point), edge (true distance to the cell border), id, dx, dy, n. With size_v the
        metric is stretched along V, so cells become upright lenses rather than bricks cut from round ones.
        """
        n, m = max(1, round(self.M / size)), max(1, round(self.MV / (size_v or size)))
        cx, cy = self.M / n, self.MV / m
        ky = cx / cy if size_v else 1.0
        r = np.random.default_rng(seed)
        jx = ((r.random((m, n), F) - 0.5) * jitter + 0.5).ravel()
        jy = ((r.random((m, n), F) - 0.5) * jitter + 0.5).ravel()
        N = self.N
        d1, edge, dx, dy = (np.empty((N, N), F) for _ in range(4))
        ident = np.empty((N, N), np.int32)

        def go(s):
            x = np.broadcast_to(self.x, (s.stop - s.start, N))
            y = np.broadcast_to(self.y[s], (s.stop - s.start, N))
            if warp is not None:
                x, y = x + warp[0][s], y + warp[1][s]
            ix, iy = np.floor(x / cx).astype(np.int32), np.floor(y / cy).astype(np.int32)
            b1 = np.full(x.shape, 1e9, F); b2 = b1.copy()
            x1 = np.zeros(x.shape, F); y1 = x1.copy(); x2 = x1.copy(); y2 = x1.copy()
            i1 = np.zeros(x.shape, np.int32)
            for oy in (-1, 0, 1):
                for ox in (-1, 0, 1):
                    k = ((iy + oy) % m) * n + (ix + ox) % n
                    ax = (ix + ox + jx[k]) * cx - x
                    ay = ((iy + oy + jy[k]) * cy - y) * F(ky)
                    d = ax * ax + ay * ay
                    near, mid = d < b1, (d < b2)
                    # demote the old nearest where a new one wins, else maybe replace the second
                    b2 = np.where(near, b1, np.where(mid, d, b2))
                    x2 = np.where(near, x1, np.where(mid, ax, x2)); y2 = np.where(near, y1, np.where(mid, ay, y2))
                    b1 = np.where(near, d, b1); x1 = np.where(near, ax, x1); y1 = np.where(near, ay, y1)
                    i1 = np.where(near, k, i1)
            gx, gy = x2 - x1, y2 - y1
            # dividing by the gradient of the stretched metric turns the value back into metres
            gap = np.sqrt(gx ** 2 + (gy * F(ky)) ** 2) + 1e-9
            d1[s], edge[s], ident[s], dx[s], dy[s] = np.sqrt(b1), (b2 - b1) / (2 * gap), i1, -x1, -y1 / F(ky)
        bands(N, go)
        return dict(d=d1, edge=edge, id=ident, dx=dx, dy=dy, n=n * m)

    def stones(self, seed, size, rmin, rmax, keep=1.0, planes=5, power=3.0, dome=0.55, jitter=0.7, zvar=0.0, tilt=0.0, squash=0.75):
        """
        Convex chipped pebbles scattered on a jittered grid, the highest one winning. Returns (height, id, e) where
        e is 0 at the stone's centre and 1 at its rim; id is -1 and height 0 between stones.
        """
        n, m = max(1, round(self.M / size)), max(1, round(self.MV / size))
        cx, cy = self.M / n, self.MV / m
        r = np.random.default_rng(seed)
        q = n * m
        jx, jy = (r.random((2, q), F) - 0.5) * jitter + 0.5
        rad = (rmin + (rmax - rmin) * r.random(q, F) ** 1.5) * np.where(r.random(q) < keep, 1, 0).astype(F)
        z = r.random(q, F) * zvar
        rot, sq = r.random(q, F) * TAU, mix(squash, 1, r.random(q, F))
        base = r.random(q, F) * TAU
        nx, ny = [], []
        for p in range(planes):
            a = base + (p + (r.random(q, F) - 0.5) * 0.55) * TAU / planes
            o = mix(0.72, 1.0, r.random(q, F))
            ux, uy = np.cos(a) / o, np.sin(a) / o
            # squash along the stone's own axis by shearing the plane normals
            along = ux * np.cos(rot) + uy * np.sin(rot)
            k = along * (1 / sq - 1)
            nx.append(ux + k * np.cos(rot)); ny.append(uy + k * np.sin(rot))
        tx, ty = r.normal(0, tilt, (2, q)).astype(F) if tilt else (None, None)
        inv = np.where(rad > 0, 1 / np.maximum(rad, 1e-9), 1e6).astype(F)
        N = self.N
        H, E, I = np.zeros((N, N), F), np.ones((N, N), F), np.full((N, N), -1, np.int32)

        def go(s):
            x, y = np.broadcast_to(self.x, (s.stop - s.start, N)), self.y[s]
            ix, iy = np.floor(self.x / cx).astype(np.int32), np.floor(y / cy).astype(np.int32)
            h, e0, i0 = H[s], E[s], I[s]
            for oy in (-1, 0, 1):
                for ox in (-1, 0, 1):
                    k = np.broadcast_to(((iy + oy) % m) * n + (ix + ox) % n, x.shape)
                    v = inv[k]
                    ax = (x - (ix + ox + jx[k]) * cx) * v
                    ay = (y - (iy + oy + jy[k]) * cy) * v
                    rr = ax * ax + ay * ay
                    e = np.zeros_like(ax)
                    for p in range(planes):
                        np.maximum(e, ax * nx[p][k] + ay * ny[p][k], out=e)
                    e = 0.72 * e + 0.28 * np.sqrt(rr) if planes else np.sqrt(rr)
                    hh = z[k] + rad[k] * dome * (1 - np.minimum(e, 1) ** power)
                    if tilt:
                        hh = hh + (ax * tx[k] + ay * ty[k]) * rad[k]
                    w = (e < 1) & (hh > h)
                    np.copyto(h, hh, where=w); np.copyto(e0, e, where=w); np.copyto(i0, k, where=w)
        bands(N, go)
        return H, I, E

    def dots(self, seed, size, rmin, rmax, keep=1.0, jitter=0.6):
        """Scattered round spots: distance / radius of the nearest one (large where none), and its id."""
        n, m = max(1, round(self.M / size)), max(1, round(self.MV / size))
        cx, cy = self.M / n, self.MV / m
        r = np.random.default_rng(seed)
        q = n * m
        jx, jy = (r.random((2, q), F) - 0.5) * jitter + 0.5
        rad = rmin + (rmax - rmin) * r.random(q, F) ** 2
        inv = np.where(r.random(q) < keep, 1 / rad, 1e6).astype(F)
        N = self.N
        E, I = np.empty((N, N), F), np.empty((N, N), np.int32)

        def go(s):
            y = self.y[s]
            ix, iy = np.floor(self.x / cx).astype(np.int32), np.floor(y / cy).astype(np.int32)
            shape = (s.stop - s.start, N)
            e0, i0 = np.full(shape, 1e9, F), np.zeros(shape, np.int32)
            for oy in (-1, 0, 1):
                for ox in (-1, 0, 1):
                    k = np.broadcast_to(((iy + oy) % m) * n + (ix + ox) % n, shape)
                    ax = self.x - (ix + ox + jx[k]) * cx
                    ay = y - (iy + oy + jy[k]) * cy
                    e = np.sqrt(ax * ax + ay * ay) * inv[k]
                    w = e < e0
                    np.copyto(e0, e, where=w); np.copyto(i0, k, where=w)
            E[s], I[s] = np.minimum(e0, 1e3), i0
        bands(N, go)
        return E, I

    # ---------------------------------------------------------------- surface
    def slopes(self, h):
        return (roll(h, 0, -1) - roll(h, 0, 1)) / (2 * self.px), (roll(h, -1, 0) - roll(h, 1, 0)) / (2 * self.py)

    def normal(self, h, strength=1.0, limit=2.5, extra=None):
        """Tangent-space normal (+Y up the wall). `limit` caps the slope so reveals stay readable instead of black."""
        # a light 1-2-1 filter drops slopes that alternate per pixel: they only alias, and block compression garbles them
        h = (roll(h, 0, 1) + 2 * h + roll(h, 0, -1)) / 4
        h = (roll(h, 1, 0) + 2 * h + roll(h, -1, 0)) / 4
        gx, gy = self.slopes(h)
        gx, gy = gx * strength, gy * strength
        g = np.sqrt(gx * gx + gy * gy) + 1e-9
        k = np.minimum(1, limit / g)
        gx, gy = gx * k, gy * k
        if extra is not None:
            gx, gy = gx + extra[0], gy + extra[1]
        inv = 1 / np.sqrt(gx * gx + gy * gy + 1)
        return np.stack([-gx * inv, -gy * inv, inv], -1)

    def ao(self, h, radius, dirs=10, steps=6, strength=1.0, sky=0.0):
        """
        Horizon-based occlusion of the height field, cosine weighted. `sky` > 0 favours light from above,
        which is what darkens the head of a window recess and the wall under a balcony.
        """
        full = h
        px, py = self.px, self.py
        while min(px, py) < radius / 24 and h.shape[0] > 1024:
            h, px, py = half(h), px * 2, py * 2

        def one(i):
            a = (i + 0.5) / dirs * TAU
            top = np.zeros_like(h)
            seen = set()
            for s in range(steps):
                r = radius * ((s + 1) / steps) ** 1.7
                ox, oy = round(np.cos(a) * r / px), round(np.sin(a) * r / py)
                if (ox, oy) == (0, 0) or (ox, oy) in seen:
                    continue
                seen.add((ox, oy))
                d = np.hypot(ox * px, oy * py)
                np.maximum(top, (roll(h, -oy, -ox) - h) * F((1 - 0.6 * (s / steps) ** 2) / d), out=top)
            w = 1 + sky * np.sin(a)
            return w / (1 + (top * strength) ** 2), w
        res = list(POOL.map(one, range(dirs)))
        a = sum(r[0] for r in res) / F(sum(r[1] for r in res))
        while a.shape[0] < full.shape[0]:
            a = np.repeat(np.repeat(a, 2, 0), 2, 1)
            a = (a + roll(a, 0, 1) + roll(a, 1, 0) + roll(a, 1, 1)) / 4
        return a.astype(F)


def pick(rng_seed, n, colours, weights=None, vary=0.03, hue=0.012):
    """n random colours from a palette with per-item brightness and tint variation."""
    r = np.random.default_rng(rng_seed)
    c = np.array([rgb(c) for c in colours], F)
    w = None if weights is None else np.array(weights, float) / np.sum(weights)
    out = c[r.choice(len(c), n, p=w)]
    return np.clip(out + r.normal(0, vary, (n, 1)).astype(F) + r.normal(0, hue, (n, 3)).astype(F), 0, 1).astype(F)


def tint(alb, col, t):
    """Blend an (H, W, 3) buffer towards a colour (constant or per pixel) in place."""
    alb += (np.asarray(col, F) - alb) * np.asarray(t, F)[..., None]
