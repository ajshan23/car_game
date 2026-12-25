"""Six pedestrians for the crowd and the pavements: public/models/people.glb and people.json.

    blender -b --python-exit-code 1 -P blender/extras/people.py -- [--no-export]

Designed in the game frame (+X the person's left, +Y up, +Z forward, metres). Every surface is a parametric loft S(theta, t), theta measured from
the front towards the left, so topology is clean, normals are analytic and LOD1 is the same body sampled more coarsely.

There is no skeleton. src/npc/people/rig.glsl.ts turns the parts about the pivots written here:
- shin + thigh are one closed tube, bent by a smoothstep over +-7 cm around the knee; upper arm + forearm likewise over +-5.5 cm at the elbow,
  so both need several rings inside those bands and no seam;
- the thigh turns against the pelvis and the arm against the chest as rigid bodies, so each starts with a rounded cap centred on its pivot, sunk
  into the torso;
- cloth on part 0 that hangs well below the hips (skirt, coat tails) follows the thighs, half each, blended across the middle.
Arms are modelled hanging straight down (thumb forward) and rotated into the A-pose about the shoulder; the shader undoes exactly that rotation.
"""
import json, math, os, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'public', 'models')
SKIN, HAIR, TOP, BOTTOM, SHOES = range(5)
A_POSE = math.radians(13)
A = lambda *p: np.asarray(p, float)
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)
ss = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((np.asarray(x, float) - a) / (b - a), 0, 1))
bell = lambda x, c, s: np.exp(-((np.asarray(x, float) - c) / s) ** 2)


class Prof:
    """Rows of numbers keyed by their first column, interpolated by a monotone cubic so silhouettes never overshoot."""

    def __init__(self, rows):
        r = np.array(sorted(rows, key=lambda q: q[0]), float)
        self.x, self.y = r[:, 0], r[:, 1:]
        h, d = np.diff(self.x)[:, None], np.diff(self.y, axis=0) / np.diff(self.x)[:, None]
        m = np.vstack([d[:1], (d[1:] + d[:-1]) / 2, d[-1:]])
        for i in range(1, len(self.x) - 1):
            a, b = d[i - 1], d[i]; w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            with np.errstate(divide='ignore', invalid='ignore'):
                m[i] = np.where(a * b > 0, (w1 + w2) / (w1 / a + w2 / b), 0)
        self.m = m

    def __call__(self, x):
        x = np.clip(np.asarray(x, float), self.x[0], self.x[-1])
        i = np.clip(np.searchsorted(self.x, x, side='right') - 1, 0, len(self.x) - 2)
        h = (self.x[i + 1] - self.x[i])[..., None]; t = ((x - self.x[i]))[..., None] / h
        v = (2 * t**3 - 3 * t**2 + 1) * self.y[i] + (t**3 - 2 * t**2 + t) * h * self.m[i] + (3 * t**2 - 2 * t**3) * self.y[i + 1] + (t**3 - t**2) * h * self.m[i + 1]
        return np.moveaxis(v, -1, 0)


class Body:
    def __init__(self):
        self.V, self.N, self.T, self.part, self.region, self.shade, self.n = [], [], [], [], [], [], 0

    def add(self, P, N, T, part, region, shade=1.):
        P, N, T = np.asarray(P, float).reshape(-1, 3), unit(np.asarray(N, float).reshape(-1, 3)), np.asarray(T, int).reshape(-1, 3)
        # degenerate triangles go, the rest are wound to agree with their normals
        a, b, c = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]
        g = np.cross(b - a, c - a); keep = np.linalg.norm(g, axis=1) > 1e-8
        T, g = T[keep], g[keep]
        flip = (g * N[T].sum(1)).sum(1) < 0
        T[flip] = T[flip][:, ::-1]
        self.V.append(P); self.N.append(N); self.T.append(T + self.n); self.n += len(P)
        self.part.append(np.full(len(P), part, float)); self.region.append(np.full(len(P), region, float)); self.shade.append(np.full(len(P), shade, float))

    def arrays(self):
        V, N, T = np.vstack(self.V), np.vstack(self.N), np.vstack(self.T)
        part, region, self.shading = np.concatenate(self.part), np.concatenate(self.region), np.concatenate(self.shade)
        used = np.zeros(len(V), bool); used[T] = True
        remap = np.cumsum(used) - 1; self.shading = self.shading[used]
        return V[used], N[used], remap[T], part[used], region[used]


def loft(body, S, th, t, part, region, xf=None, closed=True, pole0=False, pole1=False, lip=None, drop=None, inside=0.7, lining=1.):
    """Sample S on a grid. pole0/1: that end has collapsed to a point. lip: close the last ring with a hem folded inwards, facing `lip`; with a dark `lining` the whole opening is closed by a shallow cone,
    so that a skirt seen from the front of a seated person is not a hole.
    drop(P, th, t): vertices that something else covers; triangles made only of those are left out."""
    th, t = np.asarray(th, float), np.asarray(t, float)
    TH, TT = np.meshgrid(th, t); e, f = 0.012, 0.004 * (t.max() - t.min())
    P = S(TH, TT)
    lo, hi = np.clip(TT - f, t.min(), t.max()), np.clip(TT + f, t.min(), t.max())
    N = np.cross(S(TH + e, TT) - S(TH - e, TT), S(TH, hi) - S(TH, lo))
    r, c = len(t), len(th)
    axis = P.mean(1, keepdims=True)
    if (N * (P - axis)).sum() < 0: N = -N
    N = unit(N)
    up = unit(P[-1].mean(0) - P[0].mean(0))
    if pole0: N[0] = -up
    if pole1: N[-1] = up
    q = lambda i, j: i * c + (j % c)
    T = []
    for i in range(r - 1):
        for j in range(c if closed else c - 1):
            a, b, d, g = q(i, j), q(i, j + 1), q(i + 1, j), q(i + 1, j + 1)
            if pole0 and i == 0: T += [(q(0, 0), d, g)]
            elif pole1 and i == r - 2: T += [(a, b, q(r - 1, 0))]
            else:
                # split each quad along the shorter diagonal: fewer creases where the surface twists
                pa, pb, pd, pg = P[i, j], P[i, (j + 1) % c], P[i + 1, j], P[i + 1, (j + 1) % c]
                T += [(a, b, g), (a, g, d)] if np.linalg.norm(pa - pg) < np.linalg.norm(pb - pd) else [(a, b, d), (b, g, d)]
    T = np.array(T)
    if drop is not None:
        gone = drop(P, TH, TT).ravel(); T = T[~gone[T].all(1)]
    P, N = P.reshape(-1, 3), N.reshape(-1, 3)
    X = xf or (lambda p, n: (p, n))
    body.add(*X(P, N), T, part, region)
    if lip is not None and inside == 0:
        ring = P[-c:]; tip = ring.mean(0) - A(*lip) * .05
        body.add(*X(np.vstack([ring, tip]), np.tile(A(*lip), (c + 1, 1))), [(j, (j + 1) % c, c) for j in range(c)], part, region, lining)
    elif lip is not None:
        ring = P[-c:]; mid = ring.mean(0); inner = mid + (ring - mid) * inside - A(*lip) * 0.012
        L = [(j, (j + 1) % c, c + (j + 1) % c) for j in range(c)] + [(j, c + (j + 1) % c, c + j) for j in range(c)]
        body.add(*X(np.vstack([ring, inner]), np.tile(A(*lip), (2 * c, 1))), L, part, region, lining)


def solid(body, P, T, part, region, xf=None):
    """Small hand-placed pieces: normals from the faces."""
    P, T = np.asarray(P, float), np.asarray(T, int)
    c = P.mean(0); g = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    bad = (g * (P[T].mean(1) - c)).sum(1) < 0
    g[bad] *= -1
    N = np.zeros_like(P); np.add.at(N, T.ravel(), np.repeat(g, 3, 0))
    N = np.where(np.linalg.norm(N, axis=1, keepdims=True) > 1e-9, N, P - c)
    body.add(*(xf or (lambda p, n: (p, n)))(P, N), T, part, region)


def tube(rings, tip=True):
    """Rings of equal length joined into a closed skin; `tip` closes the far end with a point."""
    k, P, T = len(rings[0]), [], []
    for r in rings: P += list(r)
    for i in range(len(rings) - 1):
        for j in range(k):
            a, b, c, d = i * k + j, i * k + (j + 1) % k, (i + 1) * k + j, (i + 1) * k + (j + 1) % k
            T += [(a, b, d), (a, d, c)]
    if tip is not False:
        P.append(np.mean(rings[-1], 0) if tip is True else tip); o = (len(rings) - 1) * k
        T += [(o + j, o + (j + 1) % k, len(P) - 1) for j in range(k)]
    return np.array(P), T


def section(x, y, z0, w, zf, zb, n, th):
    """Body cross-section: half width w, depth zf in front and zb behind, n > 2 squares it off. x = w sin(theta) exactly."""
    s, c = np.sin(th), np.cos(th)
    k = np.clip(1 - np.abs(s) ** n, 0, 1) ** (1 / n)
    return np.stack(np.broadcast_arrays(x + w * s, y, z0 + np.where(c >= 0, zf, -zb) * k), -1)


deg = lambda *a: np.radians(a)
def around(half):
    """Columns given for the left half (0 = front, 180 = back) mirrored into a full turn."""
    h = np.radians(np.asarray(half, float)); m = [a for a in h if 1e-6 < a < math.pi - 1e-6]
    return np.concatenate([h, 2 * math.pi - np.array(m)[::-1]])
even = lambda n, off=0.0: (np.arange(n) + off) * 2 * math.pi / n


# ───────────────────────── who they are ─────────────────────────
# Heights are stature in shoes. Torso rows: (fraction of stature, half width, depth in front, depth behind, squareness), clothed.
MAN = dict(
    sex='m', head=1.0, neck=0.057, shoulder=(0.177, 0.797), arm=0.175, handScale=1.0, hip=0.088, foot=1.0,
    chest=[(0.505, .184, .130, .136, 2.4), (0.555, .174, .121, .127, 2.35), (0.61, .162, .115, .106, 2.3), (0.67, .167, .120, .106, 2.35), (0.725, .181, .128, .114, 2.4),
           (0.766, .187, .120, .118, 2.45), (0.798, .187, .098, .112, 2.45), (0.817, .172, .074, .100, 2.3), (0.829, .138, .060, .092, 2.2), (0.840, .098, .052, .083, 2.1), (0.851, .072, .050, .072, 2.0)],
    pelvis=[(0.470, .030, .050, .066, 2.0), (0.482, .070, .080, .100, 2.1), (0.502, .145, .097, .120, 2.3), (0.53, .164, .102, .120, 2.3), (0.575, .158, .102, .104, 2.3), (0.605, .150, .102, .096, 2.3)],
    leg=dict(hip=.090, thigh=.078, knee=.061, calf=.060, hem=.055), sleeve=dict(cap=.060, bicep=.055, elbow=.049, fore=.047, cuff=.037))
WOMAN = dict(
    sex='f', head=0.955, neck=0.047, shoulder=(0.151, 0.798), arm=0.172, handScale=0.88, hip=0.083, foot=0.88,
    chest=[(0.52, .167, .104, .124, 2.2), (0.56, .160, .102, .112, 2.2), (0.60, .138, .097, .092, 2.15), (0.635, .127, .095, .086, 2.15), (0.68, .134, .102, .090, 2.2), (0.72, .146, .108, .097, 2.25),
           (0.765, .156, .101, .102, 2.35), (0.799, .156, .082, .098, 2.35), (0.817, .142, .063, .089, 2.2), (0.829, .113, .052, .081, 2.1), (0.840, .081, .046, .071, 2.0), (0.852, .061, .044, .062, 2.0)],
    pelvis=[(0.468, .028, .046, .066, 2.0), (0.480, .068, .072, .100, 2.1), (0.502, .150, .091, .122, 2.25), (0.53, .166, .096, .122, 2.2), (0.575, .150, .094, .102, 2.2), (0.615, .128, .090, .086, 2.15)],
    leg=dict(hip=.085, thigh=.073, knee=.053, calf=.052, hem=.043), sleeve=dict(cap=.052, bicep=.045, elbow=.041, fore=.039, cuff=.031))


def person(base, **k):
    d = {**base, **k}
    for n in ('leg', 'sleeve'): d[n] = {**base[n], **k.get(n, {})}
    return d


PEOPLE = [
    # 0 average man: zipped jacket with a collar, straight jeans, short hair with some volume on top
    person(MAN, H=1.79, hem=0.503, collar='jacket', hair='short', tee=False),
    # 1 slim woman: fitted short jacket, slim trousers, hair to the shoulders
    person(WOMAN, H=1.67, hem=0.535, collar='jacket', hair='long', tee=False, leg=dict(calf=.047, hem=.036, knee=.050)),
    # 2 heavy man: hooded sweatshirt, loose trousers, cropped receding hair
    person(MAN, H=1.80, hem=0.512, collar='hood', hair='crop', tee=False, girth=1.1, belly=.045, neck=.064, head=1.02, shoulder=(0.188, 0.795),
           leg=dict(hip=.098, thigh=.088, knee=.070, calf=.069, hem=.062), sleeve=dict(cap=.068, bicep=.063, elbow=.056, fore=.053, cuff=.040)),
    # 3 woman in a knee-length skirt and a plain long-sleeved top, bare legs, ankle boots, hair tied in a bun
    person(WOMAN, H=1.68, hem=0.575, collar='open', hair='bun', tee=False, skirt=0.325, boots=True, leg=dict(knee=.050, calf=.049, hem=.034, thigh=.068)),
    # 4 tall lean man: T-shirt, bare forearms, slim jeans, baseball cap
    person(MAN, H=1.86, hem=0.512, collar='tee', hair='cap', tee=True, girth=0.95, neck=.054, head=1.01, hip=.084, leg=dict(hip=.080, thigh=.071, knee=.056, calf=.053, hem=.046),
           sleeve=dict(cap=.056, bicep=.054, elbow=.036, fore=.040, cuff=.026)),
    # 5 fuller older woman: coat to mid-thigh with a wide collar, trousers, bob
    person(WOMAN, H=1.64, hem=0.40, collar='jacket', hair='bob', tee=False, girth=1.13, belly=.020, shoulder=(0.163, 0.796), neck=.051,
           leg=dict(hip=.092, thigh=.082, knee=.062, calf=.058, hem=.050), sleeve=dict(cap=.060, bicep=.054, elbow=.049, fore=.046, cuff=.037)),
]


def pivots(p):
    H, (sx, sy) = p['H'], p['shoulder']
    u = p['arm'] * H
    S = A(sx, sy * H, -0.012)
    E = S + A(math.sin(A_POSE), -math.cos(A_POSE), 0) * u
    L = dict(neck=A(0, 0.838 * H, -0.022), shoulder=S, elbow=E, hip=A(p['hip'], 0.522 * H, -0.002), knee=A(p['hip'] + .004, 0.283 * H, 0.006))
    m = A(-1, 1, 1)
    return dict(neck=L['neck'], shoulderL=S, elbowL=E, shoulderR=S * m, elbowR=E * m, hipL=L['hip'], kneeL=L['knee'], hipR=L['hip'] * m, kneeR=L['knee'] * m)


# ───────────────────────── torso and clothes ─────────────────────────
def girth(p, y):
    """Extra bulk of heavier builds: all of it round the middle, little at the neck."""
    f = y / p['H']
    return 1 + (p.get('girth', 1) - 1) * (1 - 0.6 * ss(f, 0.74, 0.845))


def torso_surface(p, rows):
    H = p['H']; prof = Prof([(r[0] * H, *r[1:]) for r in rows]); fem = p['sex'] == 'f'

    def S(th, y):
        w, zf, zb, n = prof(y); f = y / H; g = girth(p, y)
        c, s = np.cos(th), np.sin(th)
        zf = zf * g + p.get('belly', 0) * bell(f, 0.615, 0.06) * np.maximum(c, 0)
        q = section(0, y, -0.006 - 0.012 * ss(f, 0.79, 0.85), w * g, zf, zb * g, n, th)
        x = np.abs(q[..., 0]); front, back = np.maximum(c, 0) ** .5, np.maximum(-c, 0) ** .5
        d = np.zeros_like(x)
        if fem: d += front * .036 * bell(x, .068 * p.get('girth', 1), .052) * bell(f, 0.722, 0.034) - front * .008 * bell(x, 0, .03) * bell(f, 0.722, 0.03)
        else: d += front * .010 * bell(x, .075, .06) * bell(f, 0.742, 0.035)
        d -= back * (.020 * bell(x, .070, .05) * bell(f, 0.522, 0.030) - .007 * bell(x, 0, .025) * bell(f, 0.70, 0.09) + .006 * bell(x, .09, .05) * bell(f, .755, .035))
        q[..., 2] += np.where(c >= 0, d, d)
        # necklines dip in front and climb at the nape
        q[..., 1] -= c * .020 * ss(f, 0.815, 0.85)
        return q
    return S


TORSO_TH = around([0, 20, 42, 66, 90, 116, 146, 180])


def build_torso(b, p, lod):
    H = p['H']; S = torso_surface(p, p['chest']); hem, top = p['hem'], p['chest'][-1][0]
    skirt, coat = p.get('skirt'), hem < 0.47
    th = even(6, .5) if lod else TORSO_TH
    if coat:  # the coat widens a little below the hips
        rows = [(hem, .188, .130, .138, 2.3), (0.47, .180, .124, .134, 2.3)] + [r for r in p['chest'] if r[0] > 0.51]
        S = torso_surface(p, rows)
        t = [0.846, 0.80, 0.72, 0.62, 0.53, hem] if lod else [top, 0.841, 0.829, 0.815, 0.790, 0.75, 0.715, 0.67, 0.61, 0.55, 0.505, 0.455, hem]
    else:
        t = [0.846, 0.80, 0.72, 0.62, hem] if lod else [top, 0.841, 0.829, 0.815, 0.790, 0.75, 0.715, 0.67, 0.61, *([0.555] if hem < .53 else []), hem]
    loft(b, S, th, np.array(t) * H, 0, TOP, lip=(0, -1, 0) if coat or not lod else None, inside=0 if coat else .82, lining=.3 if coat else 1.)
    if skirt:
        g = p.get('girth', 1); w = p['pelvis']
        rows = [(skirt, .182, .134, .140, 2.1), (0.40, .180, .128, .144, 2.1), (0.47, .175, .112, .134, 2.15), (0.51, .170, .103, .128, 2.2)] + [r for r in w if r[0] > 0.52]
        def K(th, y):
            q = torso_surface(p, rows)(th, y)
            # soft pleats that open towards the hem
            k = 1 + .035 * np.cos(th * 8 + .4) * ss(y / H, 0.47, skirt)
            k = k * (1 - .10 * ss(y / H, hem - .016, hem + .006))  # tucked in under the hem of the top
            q[..., 0] *= k; q[..., 2] *= k
            return q
        loft(b, K, even(7, .5) if lod else even(16, .5), np.array([0.60, 0.50, skirt] if lod else [0.592, hem - .004, 0.53, 0.485, 0.445, 0.39, skirt]) * H, 0, BOTTOM, lip=(0, -1, 0), inside=0, lining=.3)
    elif not coat:
        Q = torso_surface(p, p['pelvis'])
        def P(th, y):  # tucked in behind the hem of whatever is worn above it
            q = Q(th, y); k = 1 - .09 * ss(y / H, hem - .022, hem + .004); q[..., 0] *= k; q[..., 2] *= k; return q
        t = [0.56, 0.50, 0.470] if lod else [hem + .025, hem - .004, *([0.525] if hem > .53 else []), 0.499, 0.481, 0.470]
        if not lod or hem > .53: loft(b, P, even(6, .5) if lod else around([0, 28, 60, 90, 120, 152, 180]), np.array(t) * H, 0, BOTTOM, lip=None if lod else (0, -1, 0), inside=.1)


def build_collar(b, p, lod):
    if lod or p['collar'] in ('tee',): 
        if not lod: ribbed(b, p)
        return
    H, r = p['H'], p['neck']; y0 = 0.842 * H; zc = -0.020
    if p['collar'] == 'hood':  # the hood lies folded on the back: a thick crescent round the nape
        def S(u, v):  # u round the roll, v along it from one collarbone to the other
            a = np.pi + (v - .5) * 2 * 2.45; k = np.sin(np.clip(v, 0, 1) * np.pi)
            R = r + .020 + .030 * k; h = .016 + .030 * k; y = y0 - .012 + .020 * k - .030 * (1 - k) ** 2
            o = R + h * np.cos(u) * (1 + .4 * k)
            return np.stack([np.sin(a) * o, y + h * .95 * np.sin(u) - .010 * k * np.cos(u), zc + np.cos(a) * o - .008 * k], -1)
        loft(b, S, even(6), np.array([.0, .12, .3, .5, .7, .88, 1.0]), 0, TOP)
        ribbed(b, p); return
    wide = p['hem'] < .47; low = .030 if p['collar'] == 'open' else .012
    # stand, fold and fall of a collar, open at the front with the points lying on the chest
    gap = .42 if p['collar'] == 'open' else .30
    def S(a, v):
        front = ss(np.cos(a), .15, .95)
        stand, fall = .030 + (.008 if wide else 0), .040 + (.014 if wide else 0)
        R = np.interp(v, [0, 1, 2], [r + .006, r + .009, r + .026 + (.008 if wide else 0)]) + front * np.interp(v, [0, 1, 2], [.004, .008, .010])
        y = y0 - front * low * 2.2 + np.interp(v, [0, 1, 2], [-.012, stand, stand - fall]) - front * np.interp(v, [0, 1, 2], [.012, .020, .034 + (.02 if wide else 0)])
        return np.stack([np.sin(a) * R, y, zc + np.cos(a) * R * 1.04 + front * np.interp(v, [0, 1, 2], [0, 0, .010])], -1)
    loft(b, S, np.linspace(gap, 2 * math.pi - gap, 13), np.array([0, 1., 1.25, 2.]), 0, TOP, closed=False)


def ribbed(b, p):
    """Neckband of a T-shirt or sweatshirt."""
    r, y0 = p['neck'], 0.846 * p['H']
    def S(a, v):
        R = np.interp(v, [0, 1, 2], [r + .020, r + .013, r + .002]); c = np.cos(a)
        return np.stack([np.sin(a) * R, y0 - .020 * c + np.interp(v, [0, 1, 2], [-.010, .008, .002]), -.020 + c * R], -1)
    loft(b, S, even(12), np.array([0, 1., 2.]), 0, TOP)


# ───────────────────────── limbs ─────────────────────────
def arm_frame(p, side):
    S = pivots(p)['shoulderL']; c, s = math.cos(A_POSE), math.sin(A_POSE); R = np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]]); m = A(side, 1, 1)
    return lambda P, N: ((P @ R + S) * m, (N @ R) * m)


def build_arm(b, p, side, lod):
    H = p['H']; u = p['arm'] * H; W = wrist(p); a = p['sleeve']; X = arm_frame(p, side); up, lo = (2, 3) if side > 0 else (4, 5)
    cap = a['cap']
    def tube_fn(rows):
        pr = Prof(rows)
        def S(th, s):
            rx, rz, cx, cz = pr(s)
            return np.stack([cx + rx * np.sin(th), -s, cz + rz * np.cos(th)], -1)
        return S
    # the shoulder cap: flatter on top than a ball, fuller to the outside like a deltoid under cloth
    head = [(-cap * .70, .0005, .0005, -cap * .42, 0), (-cap * .58, cap * .40, cap * .54, -cap * .38, 0), (-cap * .20, cap * .84, cap * .92, -cap * .10, 0), (cap * .30, cap, cap * 1.04, 0, 0)]
    fwd = lambda s: .012 * (s - u) / (W - u)
    e, f, c = a['elbow'], a['fore'], a['cuff']
    sleeve = head + [(u * .42, a['bicep'], a['bicep'] * 1.10, .002, .002)]
    if p['tee']:
        end = u * .56
        loft(b, tube_fn(sleeve + [(end, a['bicep'] * 1.0, a['bicep'] * 1.10, .002, .002)]), even(4 if lod else 8), [-cap * .70, .01, end] if lod else [-cap * .70, -cap * .50, -cap * .08, u * .17, u * .36, end], up, TOP, xf=X, pole0=True, lip=None if lod else (0, -1, 0))
        bare = [(u * .38, .041, .045, .001, .001), (u * .7, .040, .043, 0, 0), (u - .05, .036, .040, 0, -.001), (u, .036, .039, 0, -.002), (u + .055, .039, .041, .002, .002), (u + .12, .034, .035, .001, .005), (W - .03, .023, .029, 0, .010), (W, .021, .028, 0, .012)]
        # one skin, two part ids: the shader treats upper arm and forearm alike
        t = [u * .45, u, W] if lod else [u * .45, u - .045, u - .015, u + .015, u + .05, u + .12, W - .03, W + .006]
        loft(b, tube_fn(bare), even(4 if lod else 8), t, lo, SKIN, xf=X)
    else:
        rows = sleeve + [(u - .06, e * .98, e * 1.06, 0, 0), (u, e, e * 1.06, 0, -.004), (u + .06, f * 1.02, f * 1.06, .001, 0), (W - .05, c * 1.12, c * 1.18, .001, .009), (W - .012, c, c * 1.12, 0, .011)]
        t = [-cap * .70, .01, u, W - .012] if lod else [-cap * .70, -cap * .50, -cap * .08, u * .17, u * .52, u - .045, u - .015, u + .015, u + .05, u + .13, W - .012]
        S = tube_fn(rows)
        if lod: loft(b, S, even(4), t, up, TOP, xf=X, pole0=True)
        else:
            loft(b, S, even(8), t[:7], up, TOP, xf=X, pole0=True)
            loft(b, S, even(8), t[6:], lo, TOP, xf=X, lip=(0, -1, 0), inside=.48, lining=.6)
    build_hand(b, p, side, lod, X, lo)


wrist = lambda p: (p['arm'] + 0.146) * p['H']  # shoulder pivot to wrist


def build_hand(b, p, side, lod, X, part):
    """Relaxed hand in the arm's hanging frame: fingers down, thumb forward, palm towards the thigh and turned back a little."""
    k = p['handScale']; W = wrist(p); turn = math.radians(-18); ct, st = math.cos(turn), math.sin(turn)
    def at(a, r, c):
        """a along the fingers, r towards the thumb, c towards the back of the hand."""
        a, r, c = a * k, r * k, c * k
        return A(c * ct + r * st, -W - a, .012 - c * st + r * ct)
    if lod:
        rings = [[at(.0, .026, 0), at(.0, 0, .018), at(.0, -.026, 0), at(.0, 0, -.018)], [at(.085, .040, -.004), at(.085, 0, .012), at(.085, -.038, -.004), at(.085, 0, -.018)]]
        P, T = tube(rings, at(.165, .002, -.035)); solid(b, P, T, part, SKIN, X); return
    # palm: eight-sided, the heel of the hand narrower than the knuckles
    def sec(a, wr, wu, top, bot, sh=0):
        return [at(a, wr, sh), at(a, wr * .62, sh + top), at(a, -wu * .20, sh + top * 1.12), at(a, -wu * .72, sh + top * .8), at(a, -wu, sh - .002), at(a, -wu * .60, sh - bot), at(a, .0, sh - bot * .72), at(a, wr * .66, sh - bot * 1.05)]
    rings = [sec(-.012, .026, .025, .019, .018), sec(.030, .034, .033, .017, .019, -.001), sec(.092, .041, .040, .011, .013, -.002)]
    P, T = tube(rings, at(.097, 0, -.003)); solid(b, P, T, part, SKIN, X)
    # four fingers, each a little more curled than its neighbour
    for r, L, w, c0, c1, a0 in ((.0300, .080, .0100, 14, 42, .088), (.0100, .090, .0104, 20, 50, .093), (-.0100, .084, .0098, 25, 56, .090), (-.0290, .066, .0088, 30, 60, .082)):
        ring, a, c, g = [], a0 - .006, -.003, math.radians(4)
        for i, (seg, w1) in enumerate(((0, w * 1.05), (L * .52, w), (L * .40, w * .86))):
            if i: g = math.radians((c0, c1)[i - 1]); a += seg * math.cos(g); c -= seg * math.sin(g)
            n = (math.sin(g), math.cos(g))  # towards the back of the finger, in (a, c)
            ring.append([at(a + n[0] * h, r + q, c + n[1] * h) for q, h in ((w1, 0), (0, w1 * .95), (-w1, 0), (0, -w1 * .95))])
        g = math.radians(c1 + 12)
        P, T = tube(ring, at(a + .012 * math.cos(g), r, c - .012 * math.sin(g))); solid(b, P, T, part, SKIN, X)
    # thumb: out of the heel of the hand, along the index side, tip turned in
    path = [(.016, .022, -.008, .0135), (.046, .043, -.018, .0125), (.074, .052, -.026, .0105), (.092, .053, -.031, .0080)]
    ring = [[at(a, r + w * .8, c + w * .5), at(a - w * .2, r - w * .5, c + w * .8), at(a, r - w * .8, c - w * .5), at(a + w * .2, r + w * .5, c - w * .9)] for a, r, c, w in path]
    P, T = tube(ring, at(.102, .051, -.034)); solid(b, P, T, part, SKIN, X)


def build_leg(b, p, side, lod):
    H = p['H']; piv = pivots(p); hip, knee = piv['hipL'], piv['kneeL']; l = p['leg']; up, lo = (6, 7) if side > 0 else (8, 9); m = A(side, 1, 1); X = lambda P, N: (P * m, N * m)
    boots, bare = p.get('boots'), bool(p.get('skirt'))
    hx, hy, ky, r = hip[0], hip[1], knee[1], l['hip']; end = .150 if boots else (.074 if l['hem'] < .045 else .052)
    kn, cf, he = l['knee'], l['calf'], l['hem']
    #        y                rx            rz front   rz back    cx          cz
    rows = [(hy + r * .92, .0005, .0005, .0005, hx - .004, -.004), (hy + r * .74, r * .60, r * .62, r * .66, hx - .003, -.004), (hy + r * .36, r * .90, r * .94, r * .98, hx - .002, -.004), (hy, r, r * 1.04, r * 1.12, hx, -.004),
            (hy - .10, r * .97, r * 1.05, r * 1.10, hx + .001, -.002), (hy - .22, l['thigh'], l['thigh'] * 1.12, l['thigh'] * 1.05, hx + .003, .004), (ky + .06, kn * 1.03, kn * 1.12, kn * 1.03, hx + .004, .006),
            (ky, kn, kn * 1.10, kn * .96, hx + .004, .006), (ky - .06, kn * .96, kn * 1.0, kn * 1.02, hx + .004, .002), (ky - .14, cf, cf * .94, cf * 1.16, hx + .005, -.008), (.20, (cf + he * 2) / 3, (cf + he * 2) / 3, he * 1.10, hx + .006, -.012), (end, he * 1.03, he * (1.1 if bare else 1.34), he * (1.1 if bare else 1.20), hx + .008, -.006)]
    pr = Prof(rows); under = p['hem'] * H if p['hem'] < .47 else None
    def S(th, y):
        rx, zf, zb, cx, cz = pr(y); c = np.cos(th)
        if under: k = 1 - .16 * ss(y, under - .01, under + .07); rx, zf, zb = rx * k, zf * k, zb * k  # hidden by the coat, and must not push through its front in mid-stride
        return np.stack([cx + rx * np.sin(th), y, cz + np.where(c > 0, zf, zb) * c], -1)
    n = 5 if lod else 8
    if lod:
        t = [hy + r * .92, hy - .02, ky, end]
        if bare: loft(b, S, even(n, .5), [ky + .12, ky, end], lo, SKIN, xf=X)
        else: loft(b, S, even(n, .5), t, lo, BOTTOM, xf=X, pole0=True)
    else:
        a = [hy + r * .92, hy + r * .70, hy + r * .25, hy - .06, (hy + ky) / 2 - .01, ky + .06, ky + .02]
        c = [ky + .02, ky - .02, ky - .06, ky - .15, .20, end]
        if bare:
            loft(b, S, even(n), [ky + .20, ky + .11, ky + .06, ky + .02], up, SKIN, xf=X); loft(b, S, even(n), c, lo, SKIN, xf=X)
        else:
            loft(b, S, even(n), a, up, BOTTOM, xf=X, pole0=True); loft(b, S, even(n), c, lo, BOTTOM, xf=X, lip=(0, -1, 0), inside=.6, lining=.6)
    build_shoe(b, p, lod, lo, X, hx + .008, boots)


def build_shoe(b, p, lod, part, X, cx, boots):
    f = p['foot']; a = math.radians(8); ca, sa = math.cos(a), math.sin(a); fem = p['sex'] == 'f'
    def put(x, y, z): return A(cx + x * ca + z * sa, y, -.010 - x * sa + z * ca)
    # stations from heel to toe: z, half width, height of the upper, how far its top is narrowed
    st = [(-.070, .026, .044, .7), (-.046, .035, .070, .62), (.000, .037, .084, .50), (.060, .041, .064, .52), (.130, .047, .046, .58), (.183, .031, .031, .7)]
    if lod: st = [(-.070, .032, .075, .7), (.170, .040, .034, .6)]
    rings = []
    for z, w, h, k in st:
        w, h, z = w * (.90 if fem else 1) , h * (1 if fem else 1.04), z * f if z > 0 else z * (.95 if fem else 1)
        toe = .008 * ss(z, .11, .19)  # toe spring
        if lod: rings.append([put(-w, toe, z), put(-w * k, h, z), put(w * k, h, z), put(w, toe, z)])
        else: rings.append([put(-w * .94, toe, z), put(-w * 1.04, toe + .020, z), put(-w * .86, h * .66, z), put(0, h, z), put(w * .86, h * .66, z), put(w * 1.04, toe + .020, z), put(w * .94, toe, z)])
    z = st[-1][0] * f
    P, T = tube(rings, put(0, .018, z + .013)); n = len(rings[0]); P = np.vstack([P, put(0, .03, st[0][0] - .010)[None]])
    T += [(j, (j + 1) % n, len(P) - 1) for j in range(n)]
    solid(b, P, T, part, SHOES, X)
    if boots:
        pr = Prof([(.055, .036, .050, .046), (.10, .037, .046, .050), (.175, .043, .047, .056)])
        def S(th, y):
            rx, zf, zb = pr(y); c = np.cos(th); return np.stack([cx + rx * np.sin(th), y, -.010 + np.where(c > 0, zf, zb) * c], -1)
        loft(b, S, even(5 if lod else 10), [.055, .175] if lod else [.055, .10, .145, .175], part, SHOES, xf=X, lip=None if lod else (0, 1, 0), inside=.75)


# ───────────────────────── head ─────────────────────────
EYE = 0.9335  # eye line as a fraction of stature


def head_rows(p):
    """Rows from crown to collar, relative to the eye line: y in front, y behind, half width, depth in front, depth behind, squareness."""
    f = p['sex'] == 'f'; n = p['neck'] / p['head']; base = (0.838 - EYE) * p['H'] / p['head']
    j = -.004 if f else 0  # a narrower, higher jaw
    return [(0, .1165, .1165, .0005, .0005, .0005, 2), (.5, .112, .112, .031, .034, .044, 2), (1, .096, .096, .056, .063, .078, 2.1), (2, .070, .070, .0700, .0835, .094, 2.2), (3, .043, .043, .0750, .0925, .1000, 2.3), (4, .020, .020, .0755, .0945, .1010, 2.35),
            (5, .003, .003, .0745, .0905, .0990, 2.35), (6, -.018, -.016, .0730 + j * .3, .0900, .0950, 2.3), (7, -.036, -.032, .0705 + j * .6, .0900, .0880, 2.25), (8, -.0485, -.043, .0685 + j * .8, .0900, .0800, 2.2), (9, -.066, -.053, .0650 + j, .0905, .0730, 2.15),
            (10, -.083, -.062, .0610 + j * 1.3, .0855, .0690, 2.1), (11, -.101 - j * .5, -.071, .0560 + j * 1.6, .0860, .0660, 2.05), (12, -.1130 - j, -.080, .0500 + j * 1.6, .0730, .0640, 2.0),
            (13, -.1165 - j, -.092, max(n * .93, .044), .0400, .0640, 2), (14, -.150, -.125, n * .97, n * .66, n * 1.14, 2), (15, base - .030, base - .030, n * 1.05, n * .72, n * 1.25, 2)]


def head_surface(p):
    pr = Prof(head_rows(p)); k = p['head']; ey = EYE * p['H']; f = p['sex'] == 'f'; heavy = p.get('girth', 1) > 1.05
    ridge = Prof([(-.056, 0), (-.0485, .004), (-.044, .0175), (-.037, .0225), (-.029, .0195), (-.015, .0115), (.002, .0050), (.013, 0), (.05, 0)])
    wide = Prof([(-.056, .013), (-.043, .0140), (-.030, .0115), (-.012, .0085), (.02, .0085)])
    nose = (.80 if f else 1.0) * p.get('nose', 1)

    def S(th, r):
        th = np.asarray(th, float); yf, yb, w, zf, zb, n = pr(r); a = np.abs(np.arctan2(np.sin(th), np.cos(th)))
        y = yf + (yb - yf) * ss(a, .30, 1.60)
        if heavy: w = w * (1 + .05 * ss(-y, .02, .07)); zf = zf
        q = section(0, y, 0, w, zf, zb, n, th); x, c = np.abs(q[..., 0]), np.cos(th); g = ss(c, .05, .5)
        h, = ridge(y); s, = wide(y)
        z = nose * h * np.exp(-(x / s) ** 2.4)
        z -= (.0075 if not f else .0060) * bell(x, .031, .0150) * bell(y, .002, .0100)          # eye sockets
        z += (.0035 if not f else .0010) * bell(x, .026, .022) * bell(y, .020, .0075)           # brow
        z += .0030 * bell(x, .046, .016) * bell(y, -.020, .015)                                 # cheekbones
        z -= .0014 * bell(x, .050, .016) * bell(y, -.056, .016) * (0 if heavy else 1)           # hollow below them
        z += .0042 * bell(x, 0, .022) * bell(y, -.066, .0095)                                   # lips
        z += (.0050 if not f else .0030) * bell(x, 0, .020) * bell(y, -.099, .012)              # chin
        q[..., 2] += z * g
        q[..., 0] += np.sign(np.sin(th)) * .003 * bell(a, 1.05, .35) * bell(y, -.022, .016)
        return q * k + A(0, ey, -.004)
    return S


HEAD_TH = [0, 9, 18, 30, 46, 66, 92, 130, 180]


def cranium(p, y, th, extra, lift):
    """Scalp grown outwards by `extra`; `lift` raises the crown. y is relative to the eye line, all before the head scale."""
    y1, top = .030, .1165 + lift; v = np.clip((y - y1) / (top - y1), 0, 1); r = (1 - v ** 2.25) ** (1 / 2.25)
    lo = Prof([(-.13, .058, .058, .066), (-.09, .062, .07, .068), (-.06, .068, .09, .079), (-.03, .0715, .092, .092), (0, .0745, .092, .099), (.030, .0755, .0945, .101)])
    w, zf, zb = lo(np.minimum(y, y1)); return section(0, y, 0, (w + extra) * r, (zf + extra) * r, (zb + extra) * r, 2.15, th)


def build_head(b, p, lod):
    S = head_surface(p); k, ey, style = p['head'], EYE * p['H'], p['hair']; put = lambda q: q * k + A(0, ey, -.004)
    fold = lambda th: np.abs(np.arctan2(np.sin(th), np.cos(th)))
    # hairline height against the angle from the front
    lines = {'short': [(0, .066), (25, .064), (48, .048), (60, .026), (72, -.020), (84, -.030), (98, -.004), (118, -.020), (180, -.082)],
             'crop': [(0, .082), (25, .074), (45, .068), (60, .040), (74, .002), (86, -.014), (98, .000), (118, -.018), (180, -.074)],
             'cap': [(0, .050), (45, .048), (62, .026), (74, -.018), (85, -.026), (98, -.002), (118, -.018), (180, -.080)],
             'bun': [(0, .064), (25, .060), (48, .044), (66, .018), (80, -.016), (98, -.024), (120, -.040), (180, -.086)],
             'long': [(0, .066), (25, .058), (45, .036), (62, .000), (80, -.030), (180, -.060)], 'bob': [(0, .052), (25, .048), (45, .034), (62, -.004), (80, -.030), (180, -.060)]}[style]
    line = Prof([(math.radians(a), y) for a, y in lines])
    hidden = lambda P, th, t: P[..., 1] > ey + k * (line(fold(th))[0] + .016)
    if lod: loft(b, S, around([0, 38, 80, 130, 180]) if style in ('short', 'crop', 'cap', 'bun') else around([0, 38, 84, 180]), [3, 5, 7, 9, 12, 13, 15], 1, SKIN, drop=hidden)
    else: loft(b, S, around(HEAD_TH), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 1, SKIN, drop=hidden)

    vol = {'short': (.013, .017), 'crop': (.0045, .005), 'cap': (.007, .004), 'bun': (.007, .010), 'long': (.011, .014), 'bob': (.014, .018)}[style]
    def H(th, t):
        a = fold(th); yl, = line(a); top = .1165 + vol[1]
        y = yl + (top - yl) * np.cos(np.clip(t, 0, 1) * np.pi / 2)
        side = ss(a, .7, 1.4) * (1 - ss(a, 2.0, 2.8))
        e = vol[0] * (1 - (.45 if style == 'short' else 0) * side * ss(t, .55, .9))
        e = e * (1 - ss(t, .90, 1.0) * .75)
        if style == 'short': e = e + .008 * ss(np.cos(th), .3, 1) * bell(t, .68, .22) + .003 * np.sin(th * 1 + 1.2) * bell(t, .5, .3)  # swept up and to one side
        if style == 'cap': e = e - .010 * ss(y, .030, .055)  # flattened under the cap
        q = cranium(p, y, th, e, vol[1])
        if style in ('long', 'bob', 'bun'): q[..., 1] -= .006 * np.exp(-((q[..., 0] - .018) / .012) ** 2) * ss(t, .02, .3) * (1 - ss(t, .8, 1)) * (style != 'bun')  # parting
        return put(q)
    th = around([0, 60, 110, 180]) if lod else around([0, 22, 45, 62, 80, 98, 125, 153, 180])
    loft(b, H, th, [0, .6, 1] if lod else [0, .28, .52, .74, .90, 1.0], 1, HAIR, pole0=True)

    if style in ('long', 'bob'):
        # a closed mass round the back and sides that the face and neck stand out of
        if style == 'long': rows = [(.060, .080, .030, .100, 2.1), (.020, .0875, .046, .112, 2.2), (-.030, .0890, .046, .112, 2.3), (-.080, .0910, .040, .108, 2.3), (-.130, .0950, .036, .110, 2.3), (-.175, .0930, .030, .114, 2.2), (-.205, .0750, .016, .110, 2.1)]
        else: rows = [(.060, .082, .034, .102, 2.1), (.020, .0920, .052, .116, 2.2), (-.030, .0975, .058, .120, 2.3), (-.070, .0985, .056, .114, 2.3), (-.100, .0920, .048, .100, 2.3), (-.114, .0760, .034, .084, 2.1)]
        pr = Prof([(-r[0], *r[1:]) for r in rows])
        def M(th, v):
            w, zf, zb, n = pr(v); wave = 1 + .018 * np.sin(th * 6 + v * 30) * ss(v, 0, .08)
            return put(section(0, -v, -.004, w * wave, zf, zb * wave, n, th))
        t = [-r[0] for r in rows]
        loft(b, M, even(6, .5) if lod else around([0, 40, 68, 90, 118, 148, 180]), [t[1], t[-3], t[-1]] if lod else t, 1, HAIR, lip=None if lod else (0, -1, 0), inside=.4)
    if style == 'bun':
        def B(th, t):
            r = .036 * np.sin(np.clip(t, .004, 1) * np.pi); return put(np.stack([r * np.sin(th), .060 + r * np.cos(th) * .95, -.112 - .034 * np.cos(np.clip(t, .004, 1) * np.pi) * -1 - .012], -1))
        loft(b, B, even(4 if lod else 7), [0.004, .5, .996] if lod else [.004, .27, .5, .75, .996], 1, HAIR, pole0=True, pole1=True)
    if style == 'cap': build_cap(b, p, lod, put)
    if style not in ('long', 'bob') and not lod: ears(b, p, put)


def build_cap(b, p, lod, put):
    def C(th, t):
        c = np.cos(th); yl = .043 + .006 * c; y = yl + (.137 - yl) * np.cos(np.clip(t, 0, 1) * np.pi / 2)
        return put(cranium(p, y, th, .011 + .010 * bell(t, .6, .3) * ss(c, 0, 1), .0205))
    loft(b, C, even(6) if lod else around([0, 26, 55, 90, 126, 180]), [0, .6, 1] if lod else [0, .3, .56, .8, 1.0], 1, TOP, pole0=True)
    # peak: a curved plate, top and underside
    a = np.linspace(-.92, .92, 4 if lod else 7); P, T = [], []
    for v, (reach, drop) in enumerate(((0, 0), (.072, -.012))):
        for s in (0, 1):
            for x in a:
                e = cranium(p, .046, np.array(x), .010, .0205); k = math.cos(x / .92 * math.pi / 2) ** .45
                P.append(put(A(e[0] * (1 + .03 * v), .048 + drop - .012 * (x / .92) ** 2 - .004 * s, e[2] - .004 + reach * k)))
    n = len(a); q = lambda v, s, j: (v * 2 + s) * n + j
    for j in range(n - 1):
        T += [(q(0, 0, j), q(0, 0, j + 1), q(1, 0, j + 1)), (q(0, 0, j), q(1, 0, j + 1), q(1, 0, j))]
        T += [(q(0, 1, j), q(1, 1, j + 1), q(0, 1, j + 1)), (q(0, 1, j), q(1, 1, j), q(1, 1, j + 1))]
    P = np.array(P); N = np.tile(A(0, 1, .15), (len(P), 1)); N[[q(v, 1, j) for v in (0, 1) for j in range(n)]] = A(0, -1, 0)
    b.add(P, N, T, 1, TOP)


def ears(b, p, put):
    for sd in (1, -1):
        c = A(.0690, -.010, -.010); rim = []
        for a in even(7):
            y, z = .031 * math.cos(a), .017 * math.sin(a) * (1 if math.cos(a) > -.3 else .7)
            rim.append(c + A(.0145 - .010 * ss(z, -.006, .016) + .003 * math.cos(a), y - .15 * z, z))
        P = [put(q * A(sd, 1, 1)) for q in rim] + [put((c + A(.0045, 0, .002)) * A(sd, 1, 1))] + [put((q - A(.020, 0, 0)) * A(sd, 1, 1)) for q in rim]
        T = [(j, (j + 1) % 7, 7) for j in range(7)] + [t for j in range(7) if math.sin(even(7)[j]) < .5 for t in ((j, (j + 1) % 7, 8 + j), ((j + 1) % 7, 8 + (j + 1) % 7, 8 + j))]
        P = np.array(P); N = np.tile(A(sd * .9, 0, .35), (len(P), 1)); N[:7] += (P[:7] - P[7]) * 25; N[8:] = (P[8:] - P[7]) * 30 + A(0, 0, -.3)
        b.add(P, N, T, 1, SKIN)


def build(i, lod=0):
    p, b = PEOPLE[i], Body()
    build_torso(b, p, lod); build_collar(b, p, lod); build_head(b, p, lod)
    for side in (1, -1): build_arm(b, p, side, lod); build_leg(b, p, side, lod)
    return (*b.arrays(), b.shading)


# ───────────────────────── the shader's pose, for checking joints ─────────────────────────
def qrot(q, v): t = 2 * np.cross(q[..., :3], v); return v + q[..., 3:] * t + np.cross(q[..., :3], t)
def qmul(a, b): return np.concatenate([a[..., 3:] * b[..., :3] + b[..., 3:] * a[..., :3] + np.cross(a[..., :3], b[..., :3]), a[..., 3:] * b[..., 3:] - (a[..., :3] * b[..., :3]).sum(-1, keepdims=True)], -1)
def qa(axis, a): a = np.asarray(a, float); s = np.sin(a / 2); o = np.zeros(a.shape + (4,)); o[..., axis] = s; o[..., 3] = np.cos(a / 2); return o


def pose(V, N, part, piv, armL=(0, .1, .1, .2), armR=(0, .1, .1, .2), legs=(0, .035, 0, .035), knees=(0, 0), torso=(0, 0, 0), head=(0, 0, 0)):
    """Mirror of poseVertex() in src/npc/people/rig.glsl.ts, feet left where the pelvis puts them."""
    P, M = V.copy(), N.copy(); C = (piv['hipL'] + piv['hipR']) / 2; st = lambda x, a, b: ss(x, a, b)
    qt = qmul(qa(1, torso[1]), qmul(qa(0, torso[0]), qa(2, torso[2]))); qh = qmul(qa(1, head[1]), qmul(qa(0, head[0]), qa(2, head[2])))
    def leg(sel, left):
        H, K = (piv['hipL'], piv['kneeL']) if left else (piv['hipR'], piv['kneeR']); fl, ab = legs[:2] if left else legs[2:]; kn = knees[0 if left else 1]
        p, n = V[sel], N[sel]; q = qa(0, kn * st(-(p[:, 1] - K[1]), -.07, .07)) if left is not None else 0
        p = K + qrot(q, p - K); n = qrot(q, n); q = qmul(qa(0, -fl), qa(2, (1 if left else -1) * ab)); return H + qrot(q, p - H), qrot(q, n)
    for left, ids in ((True, (6, 7)), (False, (8, 9))):
        s = np.isin(part, ids); P[s], M[s] = leg(s, left)
    for left, ids, a in ((True, (2, 3), armL), (False, (4, 5), armR)):
        s = np.isin(part, ids); sd = 1 if left else -1; S, E = (piv['shoulderL'], piv['elbowL']) if left else (piv['shoulderR'], piv['elbowR'])
        r = qa(2, -sd * A_POSE); p, n = qrot(r, V[s] - S), qrot(r, N[s]); e = A(0, -np.linalg.norm(S - E), 0)
        q = qa(0, -a[3] * st(-(p[:, 1] - e[1]), -.055, .055)); p = e + qrot(q, p - e); n = qrot(q, n)
        q = qmul(qa(0, -a[0]), qmul(qa(2, sd * a[1]), qa(1, -sd * a[2]))); P[s], M[s] = S + qrot(q, p), qrot(q, n)
    s = part == 1; P[s], M[s] = piv['neck'] + qrot(qh, P[s] - piv['neck']), qrot(qh, M[s])
    s = part < 5.5; P[s], M[s] = C + qrot(qt, P[s] - C), qrot(qt, M[s])
    # hanging cloth follows the thighs
    s = part < .5; fr = st(V[s, 2], 0, .06); w = (1 - st(V[s, 1] - C[1], -.17 + .05 * fr, -.06 + .08 * fr))[:, None]; k = st(V[s, 0], -.07, .07)[:, None]
    hl, hr = piv['hipL'], piv['hipR']; ql, qr = qmul(qa(0, -legs[0]), qa(2, legs[1])), qmul(qa(0, -legs[2]), qa(2, -legs[3]))
    a = (hl + qrot(ql, V[s] - hl)) * k + (hr + qrot(qr, V[s] - hr)) * (1 - k); an = qrot(ql, N[s]) * k + qrot(qr, N[s]) * (1 - k)
    P[s] = P[s] * (1 - w) + a * w; M[s] = unit(M[s] * (1 - w) + an * w)
    return P, M


# ───────────────────────── ambient occlusion and export ─────────────────────────
def occlusion(V, N, T, part, src=None, reach=0.32, rays=64):
    """Soft sky occlusion per vertex. A limb only half darkens the body it swings past, since it will not stay there. src: denser body to test against."""
    from mathutils.bvhtree import BVHTree
    OV, OT, OP = (V, T, part) if src is None else (src[0], src[2], src[3])
    tree = BVHTree.FromPolygons(OV.tolist(), OT.tolist()); group = np.array([0, 1, 2, 2, 3, 3, 4, 4, 5, 5]); fp = group[OP[OT[:, 0]].astype(int)]; vp = group[part.astype(int)]
    i = np.arange(rays) + .5; z = np.sqrt(1 - i / rays); r = np.sqrt(i / rays); f = np.pi * (1 + 5**.5) * i; D = np.stack([r * np.cos(f), r * np.sin(f), z], 1)
    out = np.ones(len(V))
    for v in range(len(V)):
        n = N[v]; t = unit(np.cross(n, A(0, 1, 0) if abs(n[1]) < .9 else A(1, 0, 0))); W = D @ np.stack([t, np.cross(n, t), n]); o = (V[v] + n * .005).tolist(); acc = 0.
        for d in W:
            hit, nn, face, dist = tree.ray_cast(o, d.tolist(), reach)
            if hit is None: acc += .10 * max(0, -d[1])  # the pavement
            elif np.dot(nn, d) > 0 and dist < .03: acc += .15 if fp[face] != vp[v] else 0  # started inside a neighbour: hidden at rest, seen when it moves
            else: acc += (1 - dist / reach) ** .8 * (1 if fp[face] == vp[v] or {fp[face], vp[v]} <= {0, 1} else .55)
        out[v] = 1 - acc / rays
    return np.clip(out, 0, 1) ** 1.15


def make(name, V, N, T, part, region, ao, colors=None):
    import bpy
    g2b = lambda v: np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)
    me = bpy.data.meshes.new(name); me.from_pydata(g2b(V).tolist(), [], T.tolist()); me.polygons.foreach_set('use_smooth', [True] * len(T))
    me.normals_split_custom_set_from_vertices(g2b(N).tolist())
    for n, d in (('_PART', part), ('_REGION', region)): me.attributes.new(n, 'FLOAT', 'POINT').data.foreach_set('value', d.astype(np.float32))
    c = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT'); rgb = np.repeat(ao[:, None], 4, 1) if colors is None else np.hstack([colors * ao[:, None], np.ones((len(V), 1))])
    rgb[:, 3] = 1; c.data.foreach_set('color', rgb.astype(np.float32).ravel()); me.color_attributes.active_color = c; me.color_attributes.render_color_index = 0
    me.update(); o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    return o


def face_at(p):
    """Eye height and the depth of the face there, for the features the shader paints on."""
    q = head_surface(p)(np.array(math.asin(.031 / .0745)), np.array(5.))
    return [round(float(EYE * p['H']), 4), round(float(q[2]), 4)]


def traits(p):
    """What the shader has to know to dress and vary a body: see TRAIT_* in src/npc/people/rig.glsl.ts."""
    return (1 if p['sex'] == 'f' else 0) + (2 if p['collar'] == 'jacket' else 0) + (4 if p['hair'] in ('long', 'bob') else 0) + (8 if p['hair'] == 'cap' else 0)


def main():
    import bpy
    bpy.ops.wm.read_factory_settings(use_empty=True)
    meta = {}
    for i, p in enumerate(PEOPLE):
        piv = {k: [round(float(x), 4) for x in v] for k, v in pivots(p).items()}
        near = build(i, 0)[:5]
        for lod in (0, 1):
            V, N, T, part, region, shade = build(i, lod); name = f'Person_{i}' + ('_lod1' if lod else '')
            ao = occlusion(V, N, T, part, None if lod == 0 else near) * shade
            make(name, V, N, T, part, region, ao)
            meta[name] = dict(pivots=piv, face=face_at(p), hand=[round(wrist(p), 4), p['handScale']], traits=traits(p), triangles=len(T), height=round(float(V[:, 1].max()), 3))
            print(name, len(T), 'tris', len(V), 'verts', 'height', meta[name]['height'], 'ao', ao.min().round(2), ao.mean().round(2))
    if '--no-export' in sys.argv: return
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'people.glb'), export_format='GLB', export_yup=True, export_attributes=True, export_animations=False, export_materials='NONE',
                              export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True, export_texcoords=False)
    json.dump(meta, open(os.path.join(OUT, 'people.json'), 'w'), indent=1)


if __name__ == '__main__': main()
