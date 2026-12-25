"""Geometry kernel for the civilian vehicles and people.

Everything is designed in the game frame (+X left, +Y up, +Z forward, metres) and turned into Blender's frame only when a mesh is created,
so numbers here can be compared directly with src/cars/specs.ts.

A car shell is one smooth implicit function F(P) (< 0 inside). A panel is a closed outline drawn on that surface, meshed in a 2D chart by
constrained Delaunay triangulation and lifted back. Neighbouring panels share the same outline curves, so shut lines, wheel arches and lamp
apertures are exact, and shading normals come from the gradient of F, so reflections stay smooth at low triangle counts.
"""
import math
import numpy as np
from mathutils.geometry import delaunay_2d_cdt

A = lambda *p: np.asarray(p, float)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


# ───────── smooth scalar tools ─────────
class Curve:
    """1-D profile through points: monotone cubic, then Gaussian-smoothed so its curvature is continuous too. Linear beyond the ends."""

    def __init__(self, pts, smooth=0.06, pad=0.8, step=0.002):
        pts = sorted(pts)
        x, y = np.array([p[0] for p in pts], float), np.array([p[1] for p in pts], float)
        h, d = np.diff(x), np.diff(y) / np.diff(x)
        m = np.zeros_like(x)
        m[0], m[-1] = d[0], d[-1]
        for i in range(1, len(x) - 1):
            if d[i - 1] * d[i] > 0:
                w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
                m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
        g = np.arange(x[0] - pad, x[-1] + pad, step)
        i = np.clip(np.searchsorted(x, g) - 1, 0, len(x) - 2)
        t = (g - x[i]) / h[i]
        v = (2 * t**3 - 3 * t**2 + 1) * y[i] + (t**3 - 2 * t**2 + t) * h[i] * m[i] + (-2 * t**3 + 3 * t**2) * y[i + 1] + (t**3 - t**2) * h[i] * m[i + 1]
        v = np.where(g < x[0], y[0] + m[0] * (g - x[0]), np.where(g > x[-1], y[-1] + m[-1] * (g - x[-1]), v))
        if smooth > 0:
            n = int(3 * smooth / step)
            k = np.exp(-0.5 * (np.arange(-n, n + 1) * step / smooth) ** 2)
            v = np.convolve(np.pad(v, n, mode='reflect', reflect_type='odd'), k / k.sum(), mode='valid')
        self.g, self.v = g, v

    def __call__(self, t):
        return np.interp(t, self.g, self.v)


def smax(a, b, k):
    """Cubic smooth maximum: exact outside the blend zone and curvature-continuous through it."""
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.maximum(a, b) + h**3 * k / 6


def smin(a, b, k):
    return -smax(-a, -b, k)


def step01(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def grad(F, P, h=0.002):
    E = np.eye(3) * h
    return np.stack([F(P + e) - F(P - e) for e in E], axis=1) / (2 * h)


def normal(F, P, h=0.002):
    return unit(grad(F, P, h))


def snap(F, P, it=4):
    """Newton projection onto F = 0."""
    P = np.array(P, float)
    for _ in range(it):
        g = grad(F, P)
        P = P - g * (F(P) / np.maximum((g * g).sum(1), 1e-9))[:, None]
    return P


def cast(F, O, D, tmax, tmin=0.0, n=70):
    """First crossing of F = 0 when walking from O + tmax·D back towards O."""
    t = np.linspace(tmax, tmin, n)
    v = F((O[:, None] + D[:, None] * t[None, :, None]).reshape(-1, 3)).reshape(len(O), n)
    inside = v < 0
    hit = inside.any(1)
    j = np.where(hit, np.argmax(inside, 1), np.argmin(v, 1))
    a, b = t[np.maximum(j - 1, 0)], t[j]
    for _ in range(26):
        m = (a + b) / 2
        neg = F(O + D * m[:, None]) < 0
        a, b = np.where(neg, a, m), np.where(neg, m, b)
    return O + D * np.where(hit, (a + b) / 2, t[j])[:, None], hit


# ───────── charts: invertible 2-D views of the shell ─────────
class Planar:
    def __init__(self, d, c=(0, 0.6, 0), u=None, far=8.0):
        self.d = unit(A(*d)); self.c = A(*c); self.far = far
        up = A(0, 0, 1) if abs(self.d[1]) > 0.9 else A(0, 1, 0)
        self.u = unit(A(*u)) if u else unit(np.cross(up, self.d)); self.v = np.cross(self.d, self.u)

    def to2d(self, P):
        return np.stack([(P - self.c) @ self.u, (P - self.c) @ self.v], 1)

    def lift(self, F, uv):
        O = self.c + uv[:, :1] * self.u + uv[:, 1:] * self.v
        return cast(F, O, np.broadcast_to(self.d, O.shape), self.far, n=int(self.far / 0.05))[0]


class Barrel:
    """Rays leave a lengthwise axis at height y0: sill, side, shoulder, pillar and roof in one chart."""

    def __init__(self, y0, R=0.9, far=2.6, x0=0.0):
        self.y0, self.R, self.far, self.x0 = y0, R, far, x0

    def to2d(self, P):
        return np.stack([P[:, 2], self.R * np.arctan2(P[:, 1] - self.y0, P[:, 0] - self.x0)], 1)

    def lift(self, F, uv):
        a = uv[:, 1] / self.R
        O = np.stack([np.full_like(a, self.x0), np.full_like(a, self.y0), uv[:, 0]], 1)
        return cast(F, O, np.stack([np.cos(a), np.sin(a), 0 * a], 1), self.far)[0]


class Turret:
    """Rays leave a vertical axis at z0: a bumper that wraps round both corners. s = +1 looks forward, -1 rearward."""

    def __init__(self, z0, s=1, R=0.9, far=3.0):
        self.z0, self.s, self.R, self.far = z0, s, R, far

    def to2d(self, P):
        return np.stack([self.R * np.arctan2(P[:, 0], self.s * (P[:, 2] - self.z0)), P[:, 1]], 1)

    def lift(self, F, uv):
        a = uv[:, 0] / self.R
        O = np.stack([0 * a, uv[:, 1], np.full_like(a, self.z0)], 1)
        return cast(F, O, np.stack([np.sin(a), 0 * a, self.s * np.cos(a)], 1), self.far)[0]


# ───────── curves on the shell ─────────
def polyline(uv, spline, ds=0.012):
    uv = np.asarray(uv, float)
    if spline and len(uv) > 2:  # centripetal Catmull-Rom: no loops at tight corners
        p = np.vstack([2 * uv[0] - uv[1], uv, 2 * uv[-1] - uv[-2]])
        out = []
        for i in range(1, len(p) - 2):
            a, b, c, d = p[i - 1:i + 3]
            t = np.cumsum([0] + [max(np.linalg.norm(q - r), 1e-6) ** 0.5 for q, r in ((b, a), (c, b), (d, c))])
            s = np.linspace(t[1], t[2], max(2, int(np.linalg.norm(c - b) / ds) + 1), endpoint=False)[:, None]
            a1 = ((t[1] - s) * a + (s - t[0]) * b) / (t[1] - t[0]); a2 = ((t[2] - s) * b + (s - t[1]) * c) / (t[2] - t[1]); a3 = ((t[3] - s) * c + (s - t[2]) * d) / (t[3] - t[2])
            b1 = ((t[2] - s) * a1 + (s - t[0]) * a2) / (t[2] - t[0]); b2 = ((t[3] - s) * a2 + (s - t[1]) * a3) / (t[3] - t[1])
            out.append(((t[2] - s) * b1 + (s - t[1]) * b2) / (t[2] - t[1]))
        return np.vstack(out + [uv[-1:]])
    out = [uv[i] + (uv[i + 1] - uv[i]) * np.linspace(0, 1, max(2, int(np.linalg.norm(uv[i + 1] - uv[i]) / ds) + 1), endpoint=False)[:, None] for i in range(len(uv) - 1)]
    return np.vstack(out + [uv[-1:]])


def on(F, chart, pts, spline=False):
    """Draw a curve through rough 3-D points as seen in `chart`, landing exactly on the shell."""
    return chart.lift(F, polyline(chart.to2d(np.asarray(pts, float)), spline))


def resample(seg, edge, turn=0.28):
    """Even spacing, tighter where the curve bends, corners kept. Depends on the segment alone, so both neighbours of a seam get identical points."""
    d = np.linalg.norm(np.diff(seg, axis=0), axis=1)
    seg = seg[np.r_[True, d > 1e-7]]; t = unit(np.diff(seg, axis=0)); d = d[d > 1e-7]
    bend = np.r_[0, np.arccos(np.clip((t[1:] * t[:-1]).sum(1), -1, 1)), 0]
    cuts = [0] + [i for i in range(1, len(seg) - 1) if bend[i] > 0.4] + [len(seg) - 1]
    out = []
    for a, b in zip(cuts[:-1], cuts[1:]):
        k = bend[a:b + 1].copy(); k[0] = k[-1] = 0
        w = np.r_[0, np.cumsum(d[a:b] / edge + (k[:-1] + k[1:]) / 2 / turn)]
        s = np.linspace(0, w[-1], max(1, int(math.ceil(w[-1] - 0.05))) + 1)
        out.append(np.stack([np.interp(s, w, seg[a:b + 1, j]) for j in range(3)], 1)[:-1])
    return np.vstack(out + [seg[-1:]])


def chain(segs, edge, turn=0.28, tol=0.06):
    """Join segments head to tail, flipping as needed, into one closed loop of points (last point not repeated)."""
    segs = [np.asarray(s) for s in segs]
    pts = [resample(s, edge, turn) for s in segs]
    if len(pts) > 1:
        a, b = pts[0], pts[1]
        if min(np.linalg.norm(a[0] - b[0]), np.linalg.norm(a[0] - b[-1])) < min(np.linalg.norm(a[-1] - b[0]), np.linalg.norm(a[-1] - b[-1])):
            pts[0] = a[::-1]
    out = [pts[0]]
    for i, s in enumerate(pts[1:], 1):
        e = out[-1][-1]
        if np.linalg.norm(s[-1] - e) < np.linalg.norm(s[0] - e):
            s = s[::-1]
        g = np.linalg.norm(s[0] - e)
        if g > tol:
            print(f'  ! outline gap {g:.3f} m before segment {i} at {np.round(e, 3)} → {np.round(s[0], 3)}')
        s = s.copy(); s[0] = out[-1][-1] = (s[0] + e) / 2
        out.append(s)
    g = np.linalg.norm(out[-1][-1] - out[0][0])
    if g > tol:
        print(f'  ! outline does not close by {g:.3f} m at {np.round(out[0][0], 3)} vs {np.round(out[-1][-1], 3)}')
    loop = np.vstack([s[:-1] for s in out]); loop[0] = (out[0][0] + out[-1][-1]) / 2
    return loop


def inset(F, loop, uv, by):
    """Move a loop sideways within the surface; positive = towards its inside."""
    ccw = area2(uv) > 0
    n = normal(F, loop)
    e = unit(np.roll(loop, -1, 0) - loop); ep = np.roll(e, 1, 0)
    b = lambda t: unit(np.cross(n, t))
    m = b(e) + b(ep); m = m / np.maximum((m * b(e)).sum(1, keepdims=True), 0.45)
    return loop + m * by * (1 if ccw else -1), m * (1 if ccw else -1)


def area2(uv):
    x, y = uv[:, 0], uv[:, 1]
    return 0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def inside(poly, p):
    x, y = p[:, 0][:, None], p[:, 1][:, None]
    a, b = poly, np.roll(poly, -1, 0)
    c = ((a[:, 1] > y) != (b[:, 1] > y)) & (x < (b[:, 0] - a[:, 0]) * (y - a[:, 1]) / np.where(b[:, 1] == a[:, 1], 1e-12, b[:, 1] - a[:, 1]) + a[:, 0])
    return (c.sum(1) % 2) == 1


def seg_dist(poly, p):
    a, b = poly[None], np.roll(poly, -1, 0)[None]
    d = b - a
    t = np.clip(((p[:, None] - a) * d).sum(2) / np.maximum((d * d).sum(2), 1e-12), 0, 1)
    return np.linalg.norm(p[:, None] - a - d * t[..., None], axis=2).min(1)


# ───────── mesh accumulator ─────────
class Part:
    def __init__(self, name, origin=(0, 0, 0)):
        self.name, self.origin = name, A(*origin)
        self.V, self.N, self.UV, self.T, self.M, self.n = [], [], [], [], [], 0
        self.rot = 0.0  # pitch of the node about X (steering wheel)

    def add(self, V, N, T, mat, uv=None, mats=None):
        V = np.asarray(V, float); T = np.asarray(T, int).reshape(-1, 3)
        if not len(T): return self
        self.V.append(V); self.N.append(np.asarray(N, float)); self.UV.append(np.zeros((len(V), 2)) if uv is None else np.asarray(uv, float))
        self.T.append(T + self.n); self.M += list(mats) if mats is not None else [mat] * len(T)
        self.n += len(V)
        return self

    def take(self, other, move=(0, 0, 0)):
        if other.n: self.add(np.vstack(other.V) + A(*move), np.vstack(other.N), np.vstack(other.T), None, np.vstack(other.UV), other.M)
        return self

    def arrays(self):
        return np.vstack(self.V), np.vstack(self.N), np.vstack(self.T), np.vstack(self.UV)

    @property
    def tris(self):
        return sum(len(t) for t in self.T)

    def mirrored(self, name):
        p = Part(name, self.origin * A(-1, 1, 1)); p.rot = self.rot
        f = A(-1, 1, 1)
        p.V, p.N, p.UV, p.M, p.n = [v * f for v in self.V], [n * f for n in self.N], [u.copy() for u in self.UV], list(self.M), self.n
        p.T = [t[:, ::-1].copy() for t in self.T]
        return p


def orient(V, N, T):
    """Wind every triangle to agree with the vertex normals."""
    f = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    bad = (f * N[T].sum(1)).sum(1) < 0
    T = T.copy(); T[bad] = T[bad][:, ::-1]
    return T


def smooth_normals(V, T, angle=40):
    """Split vertices at creases sharper than `angle` and average normals elsewhere."""
    f = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]); fn = unit(f)
    key = np.round(V, 5); _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.ravel()
    by = {}
    for i, t in enumerate(T):
        for v in t: by.setdefault(inv[v], []).append(i)
    c = math.cos(math.radians(angle)); nv, nn, nt, cache = [], [], [], {}
    src = []
    for i, t in enumerate(T):
        r = []
        for v in t:
            fs = tuple(j for j in by[inv[v]] if fn[i] @ fn[j] >= c)
            k = (int(v), fs)
            if k not in cache:
                cache[k] = len(nv); nv.append(V[v]); nn.append(f[list(fs)].sum(0)); src.append(v)
            r.append(cache[k])
        nt.append(r)
    return np.array(nv), unit(np.array(nn)), np.array(nt), np.array(src)


def panel(P, F, chart, outer, holes=(), mat='Paint', edge=0.11, tol=0.0035, gap=0.0, flange=0.0, off=0.0, inlays=(), turn=0.28, hole_flange=None, hole_mat=None, flange_mat=None, rows=(), uvfit=False, passes=3, soft=0.002, hug=0.33):
    """Mesh the region inside `outer` minus `holes` (each a list of curve segments) and append it to part P.
    gap: pull the outline in to leave a shut line. flange: fold the edge inwards by this depth. off: sink (−) or raise (+) along the normal.
    inlays: [(segments, material)] regions, or [(chart loop, material)], that may overlap the outline and keep the same surface but take another material.
    rows: polylines in chart coordinates that mesh edges must follow. Laid along creases they keep reflections fair, which a random mesh does not.
    hug: how close to an outline a row may come, in edge lengths.
    soft: radius over which shading normals are averaged, so a coarse mesh does not sample a tight crease at random."""
    loops = [chain(outer, edge, turn)] + [chain(h, edge, turn) for h in holes]
    uvs = [chart.to2d(l) for l in loops]
    side = handedness(chart, F, uvs[0])
    outs = []
    for i, l in enumerate(loops):
        moved, m = inset(F, l, uvs[i] * A(side, 1), (gap if i == 0 else -gap))
        if gap:
            loops[i] = snap(F, moved); uvs[i] = chart.to2d(loops[i])
        outs.append(-m if i == 0 else m)
    inl = [(s if isinstance(s, np.ndarray) else chart.to2d(chain(s, edge, turn)), m) for s, m in inlays]
    allp, cons = [], []
    k = 0
    for u in uvs + [u for u, _ in inl]:
        allp.append(u); n = len(u); cons += [(k + i, k + (i + 1) % n) for i in range(n)]; k += n
    nb = sum(len(u) for u in uvs)
    lo, hi = uvs[0].min(0), uvs[0].max(0)
    gx = np.arange(lo[0], hi[0] + edge, edge); gy = np.arange(lo[1], hi[1] + edge, edge * 0.87)
    G = np.stack(np.meshgrid(gx, gy, indexing='ij'), 2); G[:, 1::2, 0] += edge / 2
    G = G.reshape(-1, 2)

    def clearof(p, clear):
        m = inside(uvs[0], p)
        for h in uvs[1:]: m &= ~inside(h, p)
        for u in uvs + [u for u, _ in inl]: m &= seg_dist(u, p) > clear
        return m

    def ok(p, clear):
        return p[clearof(p, clear)] if len(p) else p
    laid = []
    for r in rows:
        r = np.asarray(r, float); good = clearof(r, edge * hug); mid = clearof((r[1:] + r[:-1]) / 2, edge * hug * 0.6)
        idx = np.cumsum(good) - 1; cons += [(k + idx[i], k + idx[i + 1]) for i in range(len(r) - 1) if good[i] and good[i + 1] and mid[i]]
        laid.append(r[good]); k += int(good.sum())
    allp += [r for r in laid if len(r)]
    free = ok(G, edge * 0.5)
    if laid:
        L2 = np.vstack(laid)
        if len(L2) and len(free): free = free[np.sqrt(((free[:, None] - L2[None]) ** 2).sum(2)).min(1) > edge * 0.62]
    for step in range(passes + 1):
        base = np.vstack(allp + [free])
        r = delaunay_2d_cdt([tuple(p) for p in base], cons, [], 0, 1e-6, True)
        uv = np.array([tuple(v) for v in r[0]]); T = np.array(r[2], int)
        c = uv[T].mean(1)
        m = inside(uvs[0], c)
        for h in uvs[1:]: m &= ~inside(h, c)
        a2 = np.abs(np.cross(np.c_[uv[T[:, 1]] - uv[T[:, 0]], np.zeros(len(T))], np.c_[uv[T[:, 2]] - uv[T[:, 0]], np.zeros(len(T))])[:, 2])
        T = T[m & (a2 > 1e-9)]
        V = chart.lift(F, uv)
        # boundary vertices keep the exact shared 3-D points
        L = np.vstack(loops)
        for i, o in enumerate(r[3]):
            b = [j for j in o if j < nb]
            if b: V[i] = L[b[0]]
        if step == passes: break
        E = np.unique(np.sort(np.vstack([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), 1), axis=0)
        mid = uv[E].mean(1); tru = chart.lift(F, mid); lin = V[E].mean(1)
        err = np.linalg.norm(tru - lin, axis=1)
        ln = np.linalg.norm(V[E[:, 0]] - V[E[:, 1]], axis=1)
        bad = (err > tol) & (ln > edge * 0.55) | (ln > edge * 1.45)
        new = ok(mid[bad], edge * 0.12)
        if not len(new): break
        keep = list(np.vstack(laid)) if laid else []; had = len(keep)
        for p in new[np.argsort(-err[bad][:len(new)]) if len(new) == bad.sum() else slice(None)]:
            if all((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 > (edge * 0.3) ** 2 for q in keep): keep.append(p)
        if len(keep) == had: break
        free = np.vstack([free, keep[had:]])
    N = normal(F, V, soft)
    if off: V = V + normal(F, V) * off
    used = np.unique(T); remap = -np.ones(len(V), int); remap[used] = np.arange(len(used))
    mats = np.array([mat] * len(T), object)
    c = uv[T].mean(1)
    for u, m in inl: mats[inside(u, c)] = m
    T = orient(V, N, T)
    q = uv[used]
    if uvfit: q = (q - q.min(0)) / (q.max(0) - q.min(0))
    P.add(V[used], N[used], remap[T], None, q, list(mats))
    for i, l in enumerate(loops):
        depth = flange if i == 0 else (flange if hole_flange is None else hole_flange)
        if depth: skirt(P, F, l + (normal(F, l) * off if off else 0), outs[i], depth, (flange_mat or mat) if i == 0 else (hole_mat or flange_mat or mat))
    return loops


def handedness(chart, F, uv):
    """+1 if counter-clockwise in the chart is counter-clockwise seen from outside the shell."""
    c = uv.mean(0)[None]; h = 0.01
    p, a, b = chart.lift(F, c), chart.lift(F, c + A(h, 0)), chart.lift(F, c + A(0, h))
    return 1 if np.cross((a - p)[0], (b - p)[0]) @ normal(F, p)[0] > 0 else -1


def skirt(P, F, loop, out, depth, mat):
    """The folded edge behind a panel outline: this is what makes a shut line read as a dark gap."""
    n = normal(F, loop); k = len(loop)
    V = np.vstack([loop, loop - n * depth]); N = np.vstack([out, out]); N = unit(N)
    i = np.arange(k); j = (i + 1) % k
    P.add(V, N, orient(V, N, np.vstack([np.stack([i, j, j + k], 1), np.stack([i, j + k, i + k], 1)])), mat)


# ───────── solids ─────────
def rbox(P, size, at=(0, 0, 0), r=0.03, mat='Interior', seg=1, fn=None, cuts=(0, 0, 0)):
    """Box with rounded edges, optionally reshaped by fn(V). `cuts` adds loops along each axis so fn has something to bend."""
    h = A(*size) / 2; r = min(r, h.min() * 0.999); ax = []
    for i in range(3):
        a = [-h[i] + r * k / seg for k in range(seg)]
        mids = list(np.linspace(-h[i] + r, h[i] - r, cuts[i] + 2))
        ax.append(np.array(a + mids + [-x for x in reversed(a)]))
    Vs, Ts, k = [], [], 0
    for i in range(3):
        u, v = (i + 1) % 3, (i + 2) % 3
        for s in (-1, 1):
            g = np.stack(np.meshgrid(ax[u], ax[v], indexing='ij'), 2).reshape(-1, 2); a, b = len(ax[u]), len(ax[v])
            p = np.zeros((len(g), 3)); p[:, u], p[:, v], p[:, i] = g[:, 0], g[:, 1], s * h[i]
            q = np.array([(x * b + y, (x + 1) * b + y, (x + 1) * b + y + 1, x * b + y + 1) for x in range(a - 1) for y in range(b - 1)])
            t = np.vstack([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]); t = t if s > 0 else t[:, ::-1]
            Vs.append(p); Ts.append(t + k); k += len(p)
    V, T = np.vstack(Vs), np.vstack(Ts)
    core = np.clip(V, -(h - r), h - r); V = core + r * unit(V - core) if r > 1e-6 else V
    if fn is not None: V = fn(V)
    V, N, T, _ = smooth_normals(V, T, 50 if r > 0.004 else 30)
    P.add(V + A(*at), N, T, mat)
    return P


def box(P, size, at=(0, 0, 0), mat='Interior', fn=None):
    """Twelve triangles, flat shaded, for distant versions."""
    c = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], float) * A(*size) / 2
    if fn is not None: c = fn(c)
    for f in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)): quad(P, *(c[list(f)] + A(*at)), mat, False)
    return P


def cbox(P, size, at=(0, 0, 0), r=0.02, mat='Interior', fn=None, cuts=(0, 0, 0)):
    """Chamfered box whose face normals are carried across the chamfers: reads as a rounded edge for 44 triangles."""
    h = A(*size) / 2; r = min(r, h.min() * 0.95); Vs, Ns, Ts, k = [], [], [], 0; corner = {}
    for i in range(3):
        u, v = (i + 1) % 3, (i + 2) % 3
        for s in (-1, 1):
            a, b = np.linspace(-h[u] + r, h[u] - r, cuts[u] + 2), np.linspace(-h[v] + r, h[v] - r, cuts[v] + 2); m, n = len(a), len(b)
            g = np.stack(np.meshgrid(a, b, indexing='ij'), 2).reshape(-1, 2); p = np.zeros((m * n, 3)); p[:, u], p[:, v], p[:, i] = g[:, 0], g[:, 1], s * h[i]
            q = np.zeros((m * n, 3)); q[:, i] = s; Vs.append(p); Ns.append(q)
            for x in range(m):
                for y in range(n):
                    if x < m - 1 and y < n - 1: o = k + x * n + y; Ts += [(o, o + n, o + n + 1), (o, o + n + 1, o + 1)]
                    for ax, e in ((u, x in (0, m - 1) and (1 if x else -1)), (v, y in (0, n - 1) and (1 if y else -1))):
                        if e: corner.setdefault((min(i, ax), max(i, ax), s if i < ax else e, e if i < ax else s), {}).setdefault(i, []).append((g[x * n + y][1 if ax == u else 0], k + x * n + y))
            k += m * n
    for c in corner.values():  # chamfer strips between neighbouring faces
        (_, p), (_, q) = sorted(c.items()); p, q = [x[1] for x in sorted(p)], [x[1] for x in sorted(q)]
        for j in range(len(p) - 1): Ts += [(p[j], p[j + 1], q[j + 1]), (p[j], q[j + 1], q[j])]
    V, N = np.vstack(Vs), np.vstack(Ns)
    for sx in (-1, 1):  # corner triangles
        for sy in (-1, 1):
            for sz in (-1, 1):
                t = [int(np.argmin(np.abs(V - A(*(d if d_i == i else d - e * r for d_i, (d, e) in enumerate(zip((sx * h[0], sy * h[1], sz * h[2]), (sx, sy, sz)))))).sum(1))) for i in range(3)]; Ts.append(t)
    T = orient(V, N, np.array(Ts))
    if fn is not None:
        W = fn(V); f = 1e-4; J = [(fn(V + e * f) - W) / f for e in np.eye(3)]  # normals follow the deformation: n' ∝ cofactor(J)·n
        N = unit(N[:, :1] * np.cross(J[1], J[2]) + N[:, 1:2] * np.cross(J[2], J[0]) + N[:, 2:] * np.cross(J[0], J[1])); V = W
    P.add(V + A(*at), N, T, mat)
    return P


def lathe(P, prof, segs, mat, axis='x', at=(0, 0, 0), angle=38, arc=(0, 2 * math.pi), mats=None, flip=None):
    """Revolve [(radius, along)] about an axis through `at`. mats: one material per profile span. Closed shapes orient themselves."""
    full = arc[1] - arc[0] > 6.28; m = segs if full else segs + 1
    a = arc[0] + np.arange(m) * (arc[1] - arc[0]) / segs
    pr = np.array(prof, float); k = len(pr)
    R = pr[:, 0][:, None]; X = np.broadcast_to(pr[:, 1][:, None], (k, m)); c, s = R * np.cos(a), R * np.sin(a)
    V = {'x': np.stack([X, c, s], 2), 'y': np.stack([s, X, c], 2), 'z': np.stack([c, s, X], 2)}[axis].reshape(-1, 3)
    T, mt = [], []
    for i in range(k - 1):
        for j in range(segs):
            j2 = (j + 1) % m; q = (i * m + j, (i + 1) * m + j, (i + 1) * m + j2, i * m + j2)
            for t in ((q[0], q[1], q[2]), (q[0], q[2], q[3])):
                p = V[list(t)]
                if np.linalg.norm(np.cross(p[1] - p[0], p[2] - p[0])) > 1e-9: T.append(t); mt.append(mats[i] if mats else mat)
    T = np.array(T)
    vol = np.einsum('ij,ij->', V[T[:, 0]], np.cross(V[T[:, 1]], V[T[:, 2]]))
    if (vol < 0) if flip is None else flip: T = T[:, ::-1]
    V2, N, T2, _ = smooth_normals(V, T, angle)
    P.add(V2 + A(*at), N, T2, None, None, mt)
    return P


def tube(P, path, rad, mat, segs=8, close=False, flat=None, caps=True):
    """Sweep a circle (or an ellipse of half-sizes `flat` = (side, up)) along a path."""
    path = np.asarray(path, float); n = len(path); r = np.broadcast_to(np.asarray(rad, float), (n,))
    t = unit(np.roll(path, -1, 0) - np.roll(path, 1, 0)) if close else unit(np.gradient(path, axis=0))
    up = np.tile(A(0, 1, 0), (n, 1)); up[np.abs(t[:, 1]) > 0.95] = A(0, 0, 1)
    s = unit(np.cross(up, t)); u = np.cross(t, s); a = np.arange(segs) * 2 * math.pi / segs
    fs, fu = flat or (1, 1)
    d = s[:, None] * (np.cos(a) * fs)[None, :, None] + u[:, None] * (np.sin(a) * fu)[None, :, None]
    V = (path[:, None] + d * r[:, None, None]).reshape(-1, 3)
    nn = s[:, None] * (np.cos(a) / fs)[None, :, None] + u[:, None] * (np.sin(a) / fu)[None, :, None]
    N = unit(nn).reshape(-1, 3); T = []
    for i in range(n if close else n - 1):
        for j in range(segs):
            q = (i * segs + j, i * segs + (j + 1) % segs, ((i + 1) % n) * segs + (j + 1) % segs, ((i + 1) % n) * segs + j)
            T += [(q[0], q[1], q[2]), (q[0], q[2], q[3])]
    P.add(V, N, orient(V, N, np.array(T)), mat)
    if caps and not close:
        for i, sg in ((0, -1), (n - 1, 1)):
            v = V[i * segs:(i + 1) * segs]; nn = np.tile(t[i] * sg, (segs, 1))
            T = np.array([(0, j, j + 1) for j in range(1, segs - 1)]); P.add(v, nn, orient(v, nn, T), mat)
    return P


def bar(P, F, path, width, height, mat, edge=0.12, off=0.0, taper=False, close=False, turn=0.28):
    """A raised strip lying on the shell along `path`: mouldings, slats, wipers, chequer frames."""
    p = resample(np.asarray(path), edge, turn) if not close else chain([path], edge, turn)
    n = normal(F, p); t = unit(np.roll(p, -1, 0) - np.roll(p, 1, 0)) if close else unit(np.gradient(p, axis=0)) if len(p) > 1 else None
    b = unit(np.cross(n, t)); k = len(p)
    w = np.full(k, width / 2.0); h = np.full(k, float(height))
    if taper: w[[0, -1]] *= 0.25; h[[0, -1]] *= 0.2
    w, h = w[:, None], h[:, None]
    base = p + n * off
    a, c, d, e = base - b * w, base - b * w * 0.8 + n * h, base + b * w * 0.8 + n * h, base + b * w
    i = np.arange(k if close else k - 1); j = (i + 1) % k
    for q, r, nn in ((a, c, -b * 0.95 + n * 0.3), (c, d, n), (d, e, b * 0.95 + n * 0.3)):
        V = np.vstack([q, r]); N = unit(np.vstack([nn, nn]))
        P.add(V, N, orient(V, N, np.vstack([np.stack([i, j, j + k], 1), np.stack([i, j + k, i + k], 1)])), mat)
    return P


def quad(P, a, b, c, d, mat, uv=True):
    """Flat quad a-b-c-d, counter-clockwise from outside, with 0..1 UVs."""
    V = np.array([a, b, c, d], float); n = unit(np.cross(V[1] - V[0], V[2] - V[0]))
    P.add(V, np.tile(n, (4, 1)), [(0, 1, 2), (0, 2, 3)], mat, [(0, 0), (1, 0), (1, 1), (0, 1)] if uv else None)
    return P
