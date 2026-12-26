"""
kit.py - shared toolkit for the scripted supercars in blender/cars/.

RUN      blender -b --python-exit-code 1 -P blender/cars/<car>.py -- [--views front34,side] [--res 1200x675] [--samples 48]
              [--engine eevee|cycles] [--light studio|zebra|sun] [--sheet out.png] [--out dir] [--blend scene.blend] [--lod] [--export]
         EEVEE is the default: ~1 s per view. The first Cycles run compiles Metal kernels for many minutes; use it only when that is cached.
         Views are the names in views(), or x:y:z:tx:ty:tz:lens. --sheet tiles all views into one image. A full build takes ~15 s.
AXES     Blender space: -Y forward, +X the car's LEFT, Z up, metres, origin on the ground midway between the axles.
         Export turns that into glTF +Z forward, +X left, +Y up. Model the LEFT half; mirror for the right.

PIPELINE (meridian.py is the complete example)
  1  spec('meridian')       dims/wheels parsed out of src/cars/specs.ts, so numbers cannot drift. .axF .axR .front .rear are Y stations, .hw half width.
  2  Hull(plan, yF, yR, cols, wrapF, wrapR, side, top) -> cage; cage.build() -> dense Surf of the left half.
                            `plan` is the plan-view outline at full width, front centre to rear centre. A SIDE patch follows it from the nose centre
                            round the corner (yF), along the flank, round the tail (yR); a TOP patch fills from the crest line (last side line) to x = 0.
                            Line(name, inset, z, crease, y) are the feature lines, given as spline knots over t. t = y along the flank;
                            yF - 1 is the nose centre and yR + 1 the tail centre. Top lines are Line(name, x(y), z(y)).
                            The surface passes THROUGH the lines (the cage is pre-compensated), so numbers mean what they say.
                            cage.at(t) gives outline point + inward normal; plot_hull(cage, png) draws the lines: use it when a highlight wobbles.
  3  surf.displace(fn)      sculpt channels and bulges on the dense surface. surf.t and surf.v (line index, fractional) are per-vertex arrays.
     cage.reduce(surf)      structured thinning to a target edge length that keeps the dense normals. Cut THIS one.
  4  surf.clip(field)       keep field < 0. Boundary vertices land on the curve and normals stay those of the uncut surface, so highlights run
                            unbroken over shut lines. surf.refine(field) first gives small features more vertices along the cut.
       fields               poly(outline([(a, b, radius)..]), ax, ay) = rounded polygon in a projection plane (default side view y, z);
                            arch(..) wheel opening; near(surf, d) distance to another surface; both/either/inv/grow combine; or lambda S -> array.
                            near() is only meaningful close to the other surface: combine it with a plan or height limit.
  5  split_panels(S, [(name, field)..], gap) -> {name: Surf}, remainder under ''.
  6  surf.hem(depth, r, wall, wide=[fields])   rolled, turned-in edges with dark walls; edges on a `wide` field (arches, intake lips) get a deep painted
                            return. surf.flange() is the plain version. The x = 0 seam is never treated as an edge.
  7  surf.part(mat) -> Part  polygon soup with corner normals, UVs, per-face material. Parts add with +, and have .mirror() .move() .rot() .xf(Matrix)
                            .mat(name) .warp(fn). both_sides(p) = p + p.mirror().
     placing things on the body: surf.drop(x, y), .flank(y, z), .nose(x, z), .project(outline, ax, ay, view), .snap(points, offset).
     recess(loop, dir, rings) builds the walls of a socket or vent from a projected outline; honeycomb(outline, .., place) fills it with mesh.
  8  emit(name, part, origin)   object with its pivot at origin (vertices stay in car space). pair() emits _L and _R. empty() for cameras/exhausts.
                            Indicators have no underscore before L/R (Light_Indicator_FL): emit those by hand.
  9  finish(spec, options())  validates the node contract, renders the requested views, exports with --export.

PRIMITIVES   box cyl revolve loft tube extrude text honeycomb recess cushion outline path Curve
COMPONENTS   wheel (= tyre + rim + disc) turn caliper arch_liner led projector plate wiper exhaust mirror_pod seat steering_wheel strip_on ledge frit
             rim(): spokes, dish, w/depth profiles, twin (split spokes), sweep (curved spokes), cut (face groove), lugs=0 for centre lock, edge material.
             Right-hand wheels are turn(left), never mirrored, so lettering stays readable.
MATERIALS    mats(paint, Rim=dict(color=.., rough=..)) builds every contract material; refer to them by name. `Screen` is the one addition (dash displays).
             emit() folds Grille and Underbody into one per object to save draw calls.
LOD1         run the same script with --lod --export. LOD is a module flag: every builder samples coarser and skips lettering, bevels, holes and
             honeycombs, then squeeze() decimates only what is still over budget. A car script needs no LOD code of its own.
MID          run the same script with --mid --export: the full build, thinned to 70,000 triangles for phones, with the full build's normals, so
             highlights run over it as they do over the original.
CHECKS       --light zebra: stripes must flow across panels without kinks. A swirl means cage columns bunch up at a corner; spread them (see plot_hull).
"""
import bpy, bmesh, math, os, re, sys, json, time
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MODELS = os.path.join(ROOT, 'public', 'models')
SHOTS = os.path.join(ROOT, 'shots', 'cars')
TAU = math.tau
LOD = '--lod' in sys.argv  # low-poly build: every builder below picks coarser sampling and drops what cannot be seen from 30 m
MID = '--mid' in sys.argv  # the full build, decimated at the end
_T0 = time.time()
def log(*a): print(f'[kit {time.time() - _T0:5.1f}s]', *a, flush=True)

# ───────────────────────────── specs ─────────────────────────────
class Spec: pass
def spec(cid):
    src = open(os.path.join(ROOT, 'src', 'cars', 'specs.ts'), encoding='utf8').read()
    body = src[src.index(f"id: '{cid}'"):]
    s = Spec(); s.id = cid
    for block in ('dims', 'wheels'):
        m = re.search(block + r':\s*\{([^}]*)\}', body)
        for k, v in re.findall(r'(\w+):\s*([\d.]+)', m.group(1)): setattr(s, k, float(v))
    s.paint = re.search(r"color: '(#[0-9a-fA-F]{6})'", body).group(1)
    s.axF, s.axR = -s.wheelbase / 2, s.wheelbase / 2
    s.front = s.axF - s.frontOverhang; s.rear = s.front + s.length; s.hw = s.width / 2
    return s

# ───────────────────────────── maths ─────────────────────────────
def smooth(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def lerp(a, b, t): return a + (b - a) * t
def bump(x, c, w): return np.exp(-((np.asarray(x, float) - c) / w) ** 2)
def unit(v): v = np.asarray(v, float); return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)

class Curve:
    """Spline through knots [(t, value)] or [(t, (x, y, ..))]. C2 natural cubic; mono=True never overshoots. Linear outside."""
    def __init__(s, knots, mono=False):
        if isinstance(knots, (int, float)): knots = [(0.0, knots)]
        k = sorted(knots, key=lambda q: q[0])
        s.t = np.array([q[0] for q in k], float); s.v = np.array([np.atleast_1d(q[1]) for q in k], float); s.scalar = np.ndim(k[0][1]) == 0
        n = len(k)
        if n == 1: s.m = np.zeros_like(s.v); return
        h = np.diff(s.t); d = np.diff(s.v, axis=0) / h[:, None]
        if n == 2: s.m = np.repeat(d, 2, axis=0); return
        if mono:
            m = np.zeros_like(s.v); m[0], m[-1] = d[0], d[-1]
            for i in range(1, n - 1):
                w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
                ok = d[i - 1] * d[i] > 0
                with np.errstate(divide='ignore', invalid='ignore'): m[i] = np.where(ok, (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]), 0)
            s.m = m; return
        A = np.zeros((n, n)); b = np.zeros_like(s.v)
        A[0, 0], A[0, 1], b[0] = 2, 1, 3 * d[0]; A[-1, -1], A[-1, -2], b[-1] = 2, 1, 3 * d[-1]
        for i in range(1, n - 1):
            A[i, i - 1], A[i, i], A[i, i + 1] = h[i], 2 * (h[i - 1] + h[i]), h[i - 1]
            b[i] = 3 * (h[i] * d[i - 1] + h[i - 1] * d[i])
        s.m = np.linalg.solve(A, b)
    def __call__(s, x):
        x = np.asarray(x, float); q = np.atleast_1d(x)
        if len(s.t) == 1: r = np.repeat(s.v, len(q), axis=0)
        else:
            i = np.clip(np.searchsorted(s.t, q) - 1, 0, len(s.t) - 2); h = (s.t[i + 1] - s.t[i])[:, None]
            u = ((q - s.t[i])[:, None]) / h; c = np.clip(u, 0, 1)
            r = (2 * c**3 - 3 * c**2 + 1) * s.v[i] + (c**3 - 2 * c**2 + c) * h * s.m[i] + (3 * c**2 - 2 * c**3) * s.v[i + 1] + (c**3 - c**2) * h * s.m[i + 1]
            r = r + np.where(u < 0, u, 0) * h * s.m[i] + np.where(u > 1, u - 1, 0) * h * s.m[i + 1]
        if s.scalar: r = r[:, 0]
        return r[0] if x.ndim == 0 else r

def path(points, n=40, closed=False):
    """Resample a smooth curve through 2D/3D points, chord-length parameterised."""
    p = np.array(points, float)
    if closed: p = np.vstack([p[-3:-1] if np.allclose(p[0], p[-1]) else p[-2:], p, p[1:3] if np.allclose(p[0], p[-1]) else p[:3]])
    t = np.r_[0, np.cumsum(np.maximum(np.linalg.norm(np.diff(p, axis=0), axis=1), 1e-9) ** .75)]
    c = Curve([(a, tuple(b)) for a, b in zip(t, p)])
    a, b = (t[2], t[len(p) - 3]) if closed else (t[0], t[-1])
    return c(np.linspace(a, b, n, endpoint=not closed))

def outline(points, r=.02, seg=6):
    """Closed polygon with filleted corners. points: (a, b) or (a, b, radius)."""
    if LOD: seg = 2
    p = [np.array(q[:2], float) for q in points]; rad = [q[2] if len(q) > 2 else r for q in points]; out = []; n = len(p)
    for i in range(n):
        a, b, c = p[i - 1], p[i], p[(i + 1) % n]; u, w = unit(a - b), unit(c - b)
        ang = math.acos(float(np.clip(u @ w, -1, 1))); R = rad[i]
        if R <= 0 or ang > math.pi - .03: out.append(b); continue
        cut = min(R / math.tan(ang / 2), .48 * np.linalg.norm(a - b), .48 * np.linalg.norm(c - b)); R = cut * math.tan(ang / 2)
        ctr = b + unit(u + w) * (R / math.sin(ang / 2)); s, e = b + u * cut - ctr, b + w * cut - ctr
        a0 = math.atan2(s[1], s[0]); da = (math.atan2(e[1], e[0]) - a0 + math.pi) % TAU - math.pi
        out += [ctr + R * np.array([math.cos(a0 + da * k / seg), math.sin(a0 + da * k / seg)]) for k in range(seg + 1)]
    return np.array(out)

def sdf2(q, poly_pts):
    """Signed distance (negative inside) from points q (n,2) to a closed polygon."""
    a = np.asarray(poly_pts, float); b = np.roll(a, -1, axis=0); d2 = np.full(len(q), 1e18); ins = np.zeros(len(q), bool)
    for p0, p1 in zip(a, b):
        e = p1 - p0; w = q - p0; L = e @ e
        if L < 1e-16: continue
        h = np.clip((w @ e) / L, 0, 1); d2 = np.minimum(d2, ((w - h[:, None] * e) ** 2).sum(1))
        c = (p0[1] > q[:, 1]) != (p1[1] > q[:, 1])
        with np.errstate(divide='ignore', invalid='ignore'): ins ^= c & (q[:, 0] < e[0] * (q[:, 1] - p0[1]) / (e[1] if e[1] else 1e-18) + p0[0])
    return np.where(ins, -1, 1) * np.sqrt(d2)

# ───────────────────────────── fields ─────────────────────────────
X, Y, Z = np.eye(3)
def poly(pts, ax=Y, ay=Z, side=None):
    """Field of a closed outline drawn in the plane spanned by ax, ay (default side view: y, z)."""
    pts = np.asarray(pts, float); ax, ay = unit(ax), unit(ay)
    def f(S): return sdf2(np.c_[S.P @ ax, S.P @ ay], pts)
    return f
def arch(y, z, r, xmin=.55, stretch=(1., 1.)):
    """Wheel opening: circle in side view, limited to x > xmin. stretch widens it lengthwise/upwards."""
    def f(S):
        q = np.hypot((S.P[:, 1] - y) / stretch[0], (S.P[:, 2] - z) / stretch[1]) - r
        return np.maximum(q, xmin - S.P[:, 0])
    return f
def near(surf, offset=0.):
    """Signed distance to another Surf (negative behind its normals) minus offset."""
    tree = BVHTree.FromPolygons([tuple(p) for p in surf.P], [tuple(f) for f in surf.F])
    def f(S):
        out = np.empty(len(S.P))
        for i, p in enumerate(S.P):
            c, n, _, d = tree.find_nearest(p); out[i] = math.copysign(d, (Vector(p) - c).dot(n)) if c else 1e3
        return out - offset
    return f
def both(*f): return lambda S: np.max([g(S) for g in f], axis=0)
def either(*f): return lambda S: np.min([g(S) for g in f], axis=0)
def inv(f): return lambda S: -f(S)
def grow(f, d): return lambda S: f(S) - d

# ───────────────────────────── Surf: panel sheet with smooth master normals ─────────────────────────────
class Surf:
    def __init__(s, P, F, N=None, t=None, v=None, tag=None):
        s.P = np.asarray(P, float); s.F = [tuple(f) for f in F]; n = len(s.P)
        s.t = np.zeros(n) if t is None else np.asarray(t, float); s.v = np.zeros(n) if v is None else np.asarray(v, float)
        s.tag = ['' for _ in s.F] if tag is None else list(tag)
        s.N = s.normals() if N is None else np.asarray(N, float)
    def copy(s): return Surf(s.P.copy(), s.F, s.N.copy(), s.t.copy(), s.v.copy(), s.tag)
    def normals(s):
        N = np.zeros_like(s.P); by = {}
        for f in s.F: by.setdefault(len(f), []).append(f)
        for k, fs in by.items():
            a = np.array(fs); p = s.P[a]; nn = np.zeros((len(a), 3))
            for i in range(1, k - 1): nn += np.cross(p[:, i] - p[:, 0], p[:, i + 1] - p[:, 0])
            for i in range(k):
                e1, e2 = unit(p[:, (i + 1) % k] - p[:, i]), unit(p[:, i - 1] - p[:, i])
                w = np.arccos(np.clip((e1 * e2).sum(1), -1, 1)); np.add.at(N, a[:, i], unit(nn) * w[:, None])
        N[np.abs(s.P[:, 0]) < 1e-6, 0] = 0
        return unit(N)
    def displace(s, fn, renormal=True):
        """fn(S) -> (n,3) offsets."""
        g = s; s = s.copy(); c = np.abs(s.P[:, 0]) < 1e-6; s.P = s.P + fn(s); s.P[c, 0] = 0
        if hasattr(g, 'cells'): s.cells, s.flipped = g.cells, g.flipped
        if renormal: s.N = s.normals()
        return s
    def offset(s, d): r = s.copy(); r.P = r.P + r.N * d; r.P[np.abs(s.P[:, 0]) < 1e-6, 0] = 0; return r
    def edges(s):
        d = {}
        for f in s.F:
            for i in range(len(f)): d[(f[i - 1], f[i])] = 1
        return d
    def boundary(s):
        d = s.edges(); return [(a, b) for (a, b) in d if (b, a) not in d]
    def compact(s):
        used = np.zeros(len(s.P), bool)
        for f in s.F: used[list(f)] = True
        m = np.cumsum(used) - 1
        return Surf(s.P[used], [tuple(int(m[i]) for i in f) for f in s.F], s.N[used], s.t[used], s.v[used], s.tag)
    def clip(s, field, snap=.22):
        """Keep the region where field < 0. Near-miss vertices slide onto the curve so no sliver faces appear."""
        s = s.copy(); d = field(s)
        if (d <= 0).all(): return s
        if (d >= 0).all(): return Surf(np.zeros((0, 3)), [], np.zeros((0, 3)))
        def crossings(d):
            e = np.array([(a, b) for (a, b) in {(min(p), max(p)) for p in s.edges()}]); a, b = e[:, 0], e[:, 1]
            k = d[a] * d[b] < 0; a, b = a[k], b[k]
            sw = d[a] > 0; a, b = np.where(sw, b, a), np.where(sw, a, b)
            lo, hi = np.zeros(len(a)), np.ones(len(a))
            for _ in range(9):
                w = (lo + hi) / 2; q = s._mix(a, b, w); m = field(q) < 0; lo = np.where(m, w, lo); hi = np.where(m, hi, w)
            return a, b, (lo + hi) / 2
        a, b, w = crossings(d)
        if snap and len(a):
            onb = np.zeros(len(s.P), bool); bd = set()
            for i, j in s.boundary(): onb[i] = onb[j] = True; bd.add((i, j)); bd.add((j, i))
            best = {}
            for i, j, x in zip(a, b, w):
                for p, o, r in ((i, j, x), (j, i, 1 - x)):
                    if r < snap and (not onb[p] or (p, o) in bd) and r < best.get(p, (9,))[0]: best[p] = (r, o)
            if best:
                p = np.array(list(best)); r = np.array([best[i][0] for i in p]); o = np.array([best[i][1] for i in p]); q = s._mix(p, o, r)
                s.P[p], s.N[p], s.t[p], s.v[p] = q.P, q.N, q.t, q.v; d[p] = 0
                a, b, w = crossings(d)
        q = s._mix(a, b, w); base = len(s.P); idx = {}
        for k, (i, j) in enumerate(zip(a.tolist(), b.tolist())): idx[(i, j)] = idx[(j, i)] = base + k
        F, T = [], []; dl = d.tolist()
        for f, tg in zip(s.F, s.tag):
            fd = [dl[i] for i in f]
            if max(fd) <= 0: 
                if min(fd) < 0: F.append(f); T.append(tg)
                continue
            if min(fd) >= 0: continue
            g = []
            for k in range(len(f)):
                i, j = f[k - 1], f[k]
                if dl[i] * dl[j] < 0: g.append(idx[(i, j)])
                if dl[j] <= 0: g.append(j)
            if len(g) >= 3: F.append(tuple(g)); T.append(tg)
        r = Surf(np.vstack([s.P, q.P]), F, np.vstack([s.N, q.N]), np.r_[s.t, q.t], np.r_[s.v, q.v], T)
        return r.compact()
    def refine(s, field, band=.03):
        """Quarter the faces that a curve runs through, so tight corners survive clip(). Neighbours take the extra edge points: no cracks."""
        if LOD: return s
        d = field(s); hit = [min(d[i] for i in f) < 0 < max(d[i] for i in f) or min(abs(d[i]) for i in f) < band * .15 for f in s.F]; ed = {}
        for f, h in zip(s.F, hit):
            if h:
                for i in range(len(f)): ed.setdefault((min(f[i - 1], f[i]), max(f[i - 1], f[i])), len(ed))
        if not ed: return s
        e = np.array(list(ed)); m = s._mix(e[:, 0], e[:, 1], np.full(len(e), .5)); n = len(s.P); F, T, C = [], [], []; base = n + len(e)
        for f, h, g in zip(s.F, hit, s.tag):
            r = []
            for i in range(len(f)):
                a, b = f[i - 1], f[i]; k = ed.get((min(a, b), max(a, b))); r += ([n + k] if k is not None else []) + [b]
            if h and len(f) == 4 and len(r) == 8:  # r = [m0, v0, m1, v1, ..]
                c = base + len(C); C.append(f); F += [(r[2 * i], r[2 * i + 1], r[(2 * i + 2) % 8], c) for i in range(4)]; T += [g] * 4
            else: F.append(tuple(r)); T.append(g)
        q = np.array(C) if C else np.zeros((0, 4), int); cat = lambda k: np.concatenate([getattr(s, k), getattr(m, k), getattr(s, k)[q].mean(1)])
        return Surf(cat('P'), F, unit(cat('N')), cat('t'), cat('v'), T)
    def _mix(s, a, b, w):
        q = Surf.__new__(Surf); w1 = w[:, None]
        q.P = s.P[a] * (1 - w1) + s.P[b] * w1; q.N = unit(s.N[a] * (1 - w1) + s.N[b] * w1)
        q.t = s.t[a] * (1 - w) + s.t[b] * w; q.v = s.v[a] * (1 - w) + s.v[b] * w
        q.P[(np.abs(s.P[a, 0]) < 1e-6) & (np.abs(s.P[b, 0]) < 1e-6), 0] = 0
        return q
    def chains(s, keep=None):
        """Ordered boundary vertex chains [(ids, closed)], the sheet on the left. The x = 0 seam is not a boundary."""
        nx = {}
        for a, b in s.boundary():
            if abs(s.P[a, 0]) < 1e-5 and abs(s.P[b, 0]) < 1e-5: continue
            if keep is not None and not (keep[a] and keep[b]): continue
            nx.setdefault(a, []).append(b)
        out = []; starts = set(nx) - {b for v in nx.values() for b in v}
        while nx:
            a = next((q for q in starts if q in nx), None)
            if a is None: a = next(iter(nx))
            c = [a]
            while c[-1] in nx:
                b = nx[c[-1]].pop(); 
                if not nx[c[-1]]: del nx[c[-1]]
                if b == c[0]: out.append((c, True)); break
                c.append(b)
            else:
                if len(c) > 1: out.append((c, False))
        return out
    def rim(s, ids, closed):
        """Outward in-surface direction at each vertex of a chain."""
        p, n = s.P[ids], s.N[ids]; k = len(ids); e = np.roll(p, -1, 0) - p; e = unit(e)
        if not closed: e[-1] = e[-2]
        q = np.roll(e, 1, 0)
        if not closed: q[0] = e[0]
        o = unit(np.cross(e, n)) + unit(np.cross(q, n)); m = np.linalg.norm(o, axis=1, keepdims=True); o = o / np.maximum(m, .3)
        c = np.abs(p[:, 0]) < 1e-5; o[c, 0] = 0
        return unit(o)
    def flange(s, depth=.012, r=.0016, keep=None, tag=None, back=0., steps=2, lean=0., wall=None):
        """Roll every free edge over radius r, then turn it inward by depth. keep(S) -> bool per vertex limits it to some edges;
        wall = material of the turned-in part (dark walls make shut lines read as gaps); back tucks the end behind the skin; lean tilts it outward."""
        P, N, T, V, F, G = [s.P], [s.N], [s.t], [s.v], list(s.F), list(s.tag); base = len(s.P)
        for ids, closed in s.chains(keep(s) if callable(keep) else keep):
            o = s.rim(ids, closed); p, n = s.P[ids], s.N[ids]; prev = list(ids); k = len(ids)
            if LOD: steps_, r_ = 0, 0.
            else: steps_, r_ = steps, r
            rings = [(math.sin(a) * r, -(1 - math.cos(a)) * r, a) for a in np.linspace(0, math.pi / 2, steps_ + 1)[1:]] + [(r_ + lean * depth, -depth, math.pi / 2)]
            if back: rings.append((r + lean * depth - back, -depth - .002, math.pi))
            for ri, (u, w, a) in enumerate(rings):
                gt = wall if wall and ri >= steps_ else (tag or '')
                q = p + o * u + n * w; q[np.abs(p[:, 0]) < 1e-5, 0] = 0
                P.append(q); N.append(unit(o * math.sin(a) + n * math.cos(a))); T.append(s.t[ids]); V.append(s.v[ids])
                cur = list(range(base, base + k)); base += k
                for i in range(k if closed else k - 1):
                    j = (i + 1) % k; F.append((prev[j], prev[i], cur[i], cur[j])); G.append(gt)
                prev = cur
        return Surf(np.vstack(P), F, np.vstack(N), np.r_[tuple(T)], np.r_[tuple(V)], G)
    def thin(s, ratio):
        """Spend fewer triangles on calm surface: collapse-decimate, keep the cut edges, and re-read normals from the original sheet."""
        me = bpy.data.meshes.new('t'); me.from_pydata([tuple(p) for p in s.P], [], s.F); ob = bpy.data.objects.new('t', me); bpy.context.scene.collection.objects.link(ob)
        b = np.zeros(len(s.P), bool)
        for e in s.boundary(): b[list(e)] = True
        g = ob.vertex_groups.new(name='g'); g.add(np.where(~b)[0].tolist(), 1., 'REPLACE'); g.add(np.where(b)[0].tolist(), 0., 'REPLACE')
        m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = ratio; m.vertex_group = 'g'; m.vertex_group_factor = 1.; e = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        P = np.array([v.co for v in e.vertices]); F = [tuple(q.vertices) for q in e.polygons]; ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh_clear(); bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
        if not hasattr(s, '_bvh'): s._bvh = s.tree()
        P[np.abs(P[:, 0]) < 1e-5, 0] = 0; N, t, v = np.zeros_like(P), np.zeros(len(P)), np.zeros(len(P))
        for i, p in enumerate(P):
            c, _, f, _ = s._bvh.find_nearest(Vector(p)); f = list(s.F[f]); w = 1 / (((s.P[f] - np.array(c)) ** 2).sum(1) + 1e-10); w /= w.sum(); N[i] = w @ s.N[f]; t[i] = w @ s.t[f]; v[i] = w @ s.v[f]
        return Surf(P, F, unit(N), t, v)
    def hem(s, depth=.014, r=.0016, wall='Underbody', wide=(), wdepth=.03, wr=.004, steps=2):
        """Finish a panel: ordinary edges get a dark shut-line flange, edges lying on any field in `wide` (arches, intake lips) a deep painted return."""
        d = np.min([np.abs(f(s)) for f in wide], axis=0) if wide else np.full(len(s.P), 1.); on = d < .0015; n = len(s.P)
        a = s.flange(wdepth, wr, keep=on) if on.any() else s; off = ~on; b = {q for e in s.boundary() for q in e}
        for i, j in s.boundary():  # an edge with one end on the arch still belongs to the shut line
            if on[i] != on[j]: off[i] = off[j] = True
        k = np.zeros(len(a.P), bool); k[:n] = off; return a.flange(depth, r, keep=k, wall=wall, steps=steps)
    def flip(s): return Surf(s.P, [f[::-1] for f in s.F], -s.N, s.t, s.v, s.tag)
    def weld(s, o, tol=1e-5, renormal=True):
        """Join two sheets that share boundary vertices."""
        P = np.vstack([s.P, o.P]); key = {}; mp = np.arange(len(P))
        for i, q in enumerate(np.round(P / tol).astype(np.int64)): mp[i] = key.setdefault(tuple(q), i)
        b = len(s.P); F, T = [], []
        for f, g in zip(s.F + [tuple(i + b for i in f) for f in o.F], s.tag + o.tag):
            f = tuple(int(mp[i]) for i in f); f = tuple(q for i, q in enumerate(f) if q != f[i - 1])
            if len(f) > 2: F.append(f); T.append(g)
        r = Surf(P, F, np.vstack([s.N, o.N]), np.r_[s.t, o.t], np.r_[s.v, o.v], T).compact()
        if renormal: r.N = r.normals()
        return r
    def tree(s): return BVHTree.FromPolygons([tuple(p) for p in s.P], [tuple(f) for f in s.F])
    def hit(s, origin, direction):
        """First point where a ray meets the sheet, or None."""
        if not hasattr(s, '_bvh'): s._bvh = s.tree()
        c = s._bvh.ray_cast(Vector(origin), Vector(direction)); return None if c[0] is None else np.array(c[0])
    def drop(s, x, y, off=0.):
        """Point on the sheet seen from above at (x, y), lifted by off."""
        p = s.hit((x, y, 5), (0, 0, -1)); return p + [0, 0, off] if p is not None else np.array([x, y, np.nan])
    def flank(s, y, z, off=0.):
        """Point on the sheet seen from the left side at (y, z), pushed out by off."""
        p = s.hit((5, y, z), (-1, 0, 0)); return p + [off, 0, 0] if p is not None else np.array([np.nan, y, z])
    def nose(s, x, z, off=0., rear=False):
        """Point on the sheet seen from the front (or rear) at (x, z)."""
        p = s.hit((x, 9 if rear else -9, z), (0, -1 if rear else 1, 0)); return p + [0, off if rear else -off, 0] if p is not None else np.array([x, np.nan, z])
    def project(s, pts2, ax, ay, view, off=0.):
        """Lay a 2D outline drawn in the plane (ax, ay) onto the sheet, looking along -view (view points out of the car)."""
        ax, ay, view = unit(ax), unit(ay), unit(view); out = []
        for a, b in np.asarray(pts2, float)[:, :2]:
            p = s.hit(ax * a + ay * b + view * 6, -view); out.append(p + view * off if p is not None else np.full(3, np.nan))
        out = np.array(out); return out[~np.isnan(out).any(1)]
    def snap(s, pts, off=0.):
        """Nearest surface points, offset along the normal."""
        if not hasattr(s, '_bvh'): s._bvh = s.tree()
        out = []
        for p in np.atleast_2d(pts): c, n, _, _ = s._bvh.find_nearest(Vector(p)); out.append(np.array(c) + np.array(n) * off)
        return np.array(out)
    def part(s, mat='Paint'):
        """Face tags, where set, override mat."""
        s = s.compact()
        c = np.concatenate([np.array(f) for f in s.F]) if s.F else np.zeros(0, int)
        p = Part(s.P, s.F, [g or mat for g in s.tag], s.N[c] if len(c) else np.zeros((0, 3))); return p
    def full(s, mat='Paint'): return both_sides(s.part(mat))

def split_panels(S, panels, gap=.004, r=.0016):
    """Carve named regions out of S. Returns {name: Surf} plus '' for what is left. gap is the finished shut line."""
    g = gap / 2 + r; out = {}
    for name, f in panels:
        out[name] = S.clip(grow(f, -g)); S = S.clip(inv(grow(f, g)))
    out[''] = S
    return out

# ───────────────────────────── Hull ─────────────────────────────
class Line:
    """Feature line. Side: a = inset from the plan outline, z = height, y = extra shift along the car (raked pillars), all knots over t.
    Top: a = x, z = height, knots over y."""
    def __init__(s, name, a, z, crease=0., mono=False, y=0.):
        s.name, s.a, s.z, s.y = name, Curve(a, mono), Curve(z, mono), Curve(y, mono); s.crease = Curve(crease)
        s.ak, s.zk, s.mono = a, z, mono

class Hull:
    def __init__(s, plan, yF, yR, cols, wrapF, wrapR, side, top, blend=.9, level=3):
        """plan: [(x, y)] from front centre (0, y) to rear centre (0, y). cols: y stations from yF to yR inclusive.
        wrapF/wrapR: positions 0..1 (0 = centre, 1 = corner) of the wrapped columns; one per top line."""
        assert len(wrapF) == len(wrapR) == len(top), 'one wrap column per top line'
        s.yF, s.yR, s.level = yF, yR, level; p = np.array(plan, float)
        full = np.vstack([(-p[1:4][::-1]) * [1, -1], p, (-p[-4:-1][::-1]) * [1, -1]])
        k = np.r_[0, np.cumsum(np.linalg.norm(np.diff(full, axis=0), axis=1))]; c = Curve([(a, tuple(b)) for a, b in zip(k, full)])
        q = c(np.linspace(k[3], k[-4], 4000)); q[0, 0] = q[-1, 0] = 0
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]
        iF = np.argmax(q[:, 1] >= yF); iR = len(q) - 1 - np.argmax(q[::-1, 1] <= yR)
        t = q[:, 1].copy(); t[:iF] = yF - 1 + arc[:iF] / arc[iF]; t[iR:] = yR + (arc[iR:] - arc[iR]) / (arc[-1] - arc[iR])
        s._t, s._q = np.maximum.accumulate(t + np.arange(len(t)) * 1e-12), q
        g = unit(np.gradient(q, axis=0)); s._n = np.c_[-g[:, 1], g[:, 0]]; s._n[0] = [0, 1]; s._n[-1] = [0, -1]
        T = len(top); m = len(cols)
        s.T = np.r_[[yF - 1 + w for w in wrapF], cols, [yR + 1 - w for w in wrapR[::-1]]]
        C = len(s.T); L = len(side); s.side, s.top = side, top
        G = np.zeros((L, C, 3)); O, NN = s.at(s.T)
        for l, ln in enumerate(side):
            G[l, :, :2] = O + NN * ln.a(s.T)[:, None]; G[l, :, 1] += ln.y(s.T); G[l, :, 2] = ln.z(s.T)
        G[:, [0, -1], 0] = 0
        crest = G[-1]; H = np.zeros((T, m, 3)); y = crest[T:T + m, 1]; y0, y1 = y[0], y[-1]
        for j, ln in enumerate(top):
            e0, e1 = crest[T - 1 - j], crest[T + m + j]
            yy = y + (e0[1] - y0) * np.clip(1 - (y - y0) / blend, 0, 1) ** 2 + (e1[1] - y1) * np.clip(1 - (y1 - y) / blend, 0, 1) ** 2
            inner = lambda k: [q for q in k if yy[0] + .02 < q[0] < yy[-1] - .02]
            xs = Curve([(e0[1], e0[0])] + inner(ln.ak) + [(e1[1], e1[0])], ln.mono); zs = Curve([(e0[1], e0[2])] + inner(ln.zk) + [(e1[1], e1[2])], ln.mono)
            H[j] = np.c_[xs(yy) if j < T - 1 else np.zeros(m), yy, zs(yy)]; H[j, 0], H[j, -1] = e0, e1
        H[-1, :, 0] = 0
        s.G, s.H = G, H
        V, tt, vv, id_ = [], [], [], {}
        def add(key, p, t, v):
            id_[key] = len(V); V.append(p); tt.append(t); vv.append(v)
        for l in range(L):
            for c_ in range(C): add(('s', l, c_), G[l, c_], s.T[c_], l)
        for j in range(T):
            for i in range(m):
                if i == 0: id_[('t', j, i)] = id_[('s', L - 1, T - 1 - j)]
                elif i == m - 1: id_[('t', j, i)] = id_[('s', L - 1, T + m + j)]
                else: add(('t', j, i), H[j, i], y[i], L + j)
        F, tag, cr = [], [], {}
        for l in range(L - 1):
            for c_ in range(C - 1): F.append((id_['s', l, c_], id_['s', l, c_ + 1], id_['s', l + 1, c_ + 1], id_['s', l + 1, c_])); tag.append(0)
        row = lambda j, i: id_['s', L - 1, T + i] if j < 0 else id_['t', j, i]
        for j in range(T):
            for i in range(m - 1): F.append((row(j - 1, i), row(j - 1, i + 1), row(j, i + 1), row(j, i))); tag.append(1)
        for l, ln in enumerate(side):
            for c_ in range(C - 1): cr[(id_['s', l, c_], id_['s', l, c_ + 1])] = float(ln.crease((s.T[c_] + s.T[c_ + 1]) / 2))
        for j, ln in enumerate(top):
            for i in range(m - 1): cr[(row(j, i), row(j, i + 1))] = float(ln.crease((y[i] + y[i + 1]) / 2))
        s.V, s.tt, s.vv, s.F, s.tag, s.cr = np.array(V), np.array(tt), np.array(vv), F, tag, cr
    def at(s, t):
        """Plan outline point and inward normal at coordinate t."""
        t = np.asarray(t, float); q = np.c_[np.interp(t, s._t, s._q[:, 0]), np.interp(t, s._t, s._q[:, 1])]
        return q, unit(np.c_[np.interp(t, s._t, s._n[:, 0]), np.interp(t, s._t, s._n[:, 1])])
    def build(s, level=None):
        level = level or s.level; n = len(s.V); V = s.V; mid = V[:, 0] < 1e-6; V[mid, 0] = 0
        rem = np.full(n, -1); k = n
        for i in range(n):
            if mid[i]: rem[i] = i
            else: rem[i] = k; k += 1
        src = np.r_[np.arange(n), np.where(~mid)[0]]; sg = np.r_[np.ones(n), -np.ones(k - n)]
        A = V[src] * np.c_[sg, np.ones(k), np.ones(k)]
        F = [tuple(f) for f in s.F] + [tuple(int(rem[i]) for i in f[::-1]) for f in s.F]
        me = bpy.data.meshes.new('hull'); me.from_pydata([tuple(p) for p in A], [], F); me.update()
        for nm, val in (('t', s.tt[src]), ('v', s.vv[src])): me.attributes.new(nm, 'FLOAT', 'POINT').data.foreach_set('value', val.astype(np.float32))
        me.attributes.new('parent', 'INT', 'FACE').data.foreach_set('value', np.arange(len(F), dtype=np.int32))
        me.uv_layers.new(name='cell').data.foreach_set('uv', np.tile(np.array([0, 0, 1, 0, 1, 1, 0, 1], np.float32), len(F)))
        ed = np.zeros(len(me.edges) * 2, np.int32); me.edges.foreach_get('vertices', ed); ed = ed.reshape(-1, 2)
        cr = {}
        for (a, b), w in s.cr.items():
            if w > .001: cr[(min(a, b), max(a, b))] = w; a, b = rem[a], rem[b]; cr[(min(a, b), max(a, b))] = w
        me.attributes.new('crease_edge', 'FLOAT', 'EDGE').data.foreach_set('value', np.array([cr.get((min(a, b), max(a, b)), 0) for a, b in ed.tolist()], np.float32))
        ob = bpy.data.objects.new('hull', me); bpy.context.scene.collection.objects.link(ob)
        md = ob.modifiers.new('s', 'SUBSURF'); md.use_limit_surface = True; md.quality = 4; md.uv_smooth = 'NONE'; md.boundary_smooth = 'PRESERVE_CORNERS'
        def ev(lv):
            md.levels = lv; me.update(); dg = bpy.context.evaluated_depsgraph_get(); dg.update(); e = ob.evaluated_get(dg); m = e.to_mesh(); return e, m
        cur = A.copy()
        for _ in range(7):  # interpolate: move the cage until its limit surface hits the feature lines
            e, m = ev(1); co = np.zeros(len(m.vertices) * 3, np.float32); m.vertices.foreach_get('co', co); lim = co.reshape(-1, 3)[:k]; e.to_mesh_clear()
            err = A - lim; cur += err * .9; me.vertices.foreach_set('co', cur.astype(np.float32).ravel())
        e, m = ev(level); nv = len(m.vertices); co = np.zeros(nv * 3, np.float32); m.vertices.foreach_get('co', co); co = co.reshape(-1, 3).astype(float)
        t, v = np.zeros(nv, np.float32), np.zeros(nv, np.float32); m.attributes['t'].data.foreach_get('value', t); m.attributes['v'].data.foreach_get('value', v)
        pt = np.zeros(len(m.polygons), np.int32); m.attributes['parent'].data.foreach_get('value', pt); uv = np.zeros(len(m.loops) * 2, np.float32); m.uv_layers['cell'].data.foreach_get('uv', uv)
        lv = np.zeros(len(m.loops), np.int32); m.loops.foreach_get('vertex_index', lv); fs = lv.reshape(-1, 4)
        e.to_mesh_clear(); bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
        co[np.abs(co[:, 0]) < 2e-5, 0] = 0
        keep = (co[fs][:, :, 0] >= -1e-7).all(1)
        S = Surf(co, [tuple(f) for f in fs[keep].tolist()], np.zeros_like(co) + Z, t, v, ['' for _ in range(int(keep.sum()))])
        ctr = co[fs[keep]].mean(1); q = co[fs[keep]]; nn = np.cross(q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]); lo = np.array([0, co[:, 1].mean(), co[:, 2].min()])
        if (nn * (ctr - lo)).sum() < 0: S.F = [f[::-1] for f in S.F]
        S.N = S.normals(); k = 2 ** level; ij = np.rint(uv.reshape(-1, 4, 2) * k).astype(int); half = len(s.F)  # grid of vertex ids inside every cage face, for reduce()
        S.cells = np.full((half, k + 1, k + 1), -1); q = pt < half
        for c in range(4): S.cells[pt[q], ij[q, c, 0], ij[q, c, 1]] = fs[q, c]
        S.flipped = (nn * (ctr - lo)).sum() < 0; log('hull', int(keep.sum()), 'quads; line error', round(float(np.abs(err).max() * 1000), 2), 'mm')
        return S

    def reduce(s, S, du=.046, dv=.021, dw=.036, lod=(3.0, 2.8, 3.0)):
        """Coarser quad sheet from a dense one (build() output, possibly displaced): keeps a subset of grid lines so spacing stays below du along the car,
        dv up the flank, dw across the top. Structured, no T-junctions, and shading normals still come from the dense surface."""
        if LOD: du, dv, dw = du * lod[0], dv * lod[1], dw * lod[2]
        L, T, m = len(s.side), len(s.top), s.H.shape[1]; C = m + 2 * T; k = S.cells.shape[1] - 1; ln = {}
        def cls(f):  # (lengthwise class, crosswise class) of cage face f
            n = (L - 1) * (C - 1)
            if f < n: l, c = divmod(f, C - 1); return (('w', T - 1 - c) if c < T else ('w', c - T - m + 1) if c >= T + m - 1 else ('u', c - T)), ('v', l)
            j, i = divmod(f - n, m - 1); return ('u', i), ('w', j)
        G = S.P[S.cells]; du_ = np.linalg.norm(np.diff(G, axis=1), axis=-1).mean((1, 2)) * k; dv_ = np.linalg.norm(np.diff(G, axis=2), axis=-1).mean((1, 2)) * k
        for f in range(len(G)):
            a, b = cls(f); ln[a] = max(ln.get(a, 0), du_[f]); ln[b] = max(ln.get(b, 0), dv_[f])
        lim = dict(u=du, v=dv, w=dw); st = {}
        for c, x in ln.items():
            q = int(np.clip(math.ceil(x / lim[c[0]]), 1, k)); st[c] = np.rint(np.linspace(0, k, q + 1)).astype(int)
        F = []
        for f in range(len(G)):
            a, b = cls(f); g = S.cells[f][np.ix_(st[a], st[b])]
            for i in range(g.shape[0] - 1):
                for j in range(g.shape[1] - 1): q = (int(g[i, j]), int(g[i + 1, j]), int(g[i + 1, j + 1]), int(g[i, j + 1])); F.append(q[::-1] if S.flipped else q)
        r = Surf(S.P, F, S.N, S.t, S.v).compact(); log('reduced to', len(F), 'quads'); return r

# ───────────────────────────── Part ─────────────────────────────
UV_TILE = {'Carbon': .032, 'Interior': .06, 'Alcantara': .05, 'Underbody': .5}
class Part:
    def __init__(s, V, F, M, N, UV=None):
        s.V = np.asarray(V, float).reshape(-1, 3); s.F = [tuple(f) for f in F]; s.M = list(M); s.N = np.asarray(N, float).reshape(-1, 3)
        s.UV = s._box() if UV is None else np.asarray(UV, float).reshape(-1, 2)
    def _box(s):
        """Box-projected UVs in tiles of UV_TILE metres."""
        uv = np.zeros((len(s.N), 2)); k = 0
        for f, m in zip(s.F, s.M):
            n = len(f); a = np.abs(s.N[k:k + n].sum(0)); p = s.V[list(f)]; i = int(a.argmax())
            uv[k:k + n] = p[:, [(1, 2), (0, 2), (0, 1)][i]] / UV_TILE.get(m, 1.); k += n
        return uv
    def __add__(s, o):
        if o is None or not len(o.F): return s
        if not len(s.F): return o
        b = len(s.V); return Part(np.vstack([s.V, o.V]), s.F + [tuple(i + b for i in f) for f in o.F], s.M + o.M, np.vstack([s.N, o.N]), np.vstack([s.UV, o.UV]))
    def __radd__(s, o): return s
    def xf(s, M):
        M = np.array(M); A = M[:3, :3]; V = s.V @ A.T + M[:3, 3]; N = unit(s.N @ np.linalg.inv(A)); p = Part(V, s.F, s.M, N, s.UV)
        return p._rev() if np.linalg.det(A) < 0 else p
    def _rev(s):
        i = []; k = 0
        for f in s.F: i += range(k + len(f) - 1, k - 1, -1); k += len(f)
        return Part(s.V, [f[::-1] for f in s.F], s.M, s.N[i], s.UV[i])
    def flip(s): r = s._rev(); r.N = -r.N; return r
    def move(s, x=0, y=0, z=0): return Part(s.V + [x, y, z], s.F, s.M, s.N, s.UV)
    def rot(s, axis, ang, c=(0, 0, 0)): c = Vector(c); return s.xf(Matrix.Translation(c) @ Matrix.Rotation(ang, 4, axis) @ Matrix.Translation(-c))
    def scale(s, x, y=None, z=None): return s.xf(np.diag([x, x if y is None else y, x if z is None else z, 1.]))
    def mirror(s): return s.xf(np.diag([-1., 1, 1, 1]))
    def mat(s, m, only=None): return Part(s.V, s.F, [m if only is None or q == only else q for q in s.M], s.N, s.UV)
    def warp(s, fn):
        """Move vertices with fn(V) -> V and rebuild normals as an auto-smoothed mesh."""
        me = bpy.data.meshes.new('w'); me.from_pydata([tuple(p) for p in fn(s.V)], [], s.F); q = _from_mesh(me, s.M, 38); q.UV = s.UV; return q
    @property
    def tris(s): return sum(len(f) - 2 for f in s.F)
def join(parts):
    r = None
    for p in parts: r = p if r is None else r + p
    return r
def both_sides(p): return p + p.mirror()

def _from_mesh(me, mats, angle=35, free=True):
    """mats: one name, list per face, or list per material slot when faces carry material_index."""
    me.update(); nl = len(me.loops)
    if angle is not None:
        me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(angle))
    N = np.zeros(nl * 3, np.float32); me.corner_normals.foreach_get('vector', N); V = np.zeros(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', V)
    F = [tuple(p.vertices) for p in me.polygons]
    if isinstance(mats, str): M = [mats] * len(F)
    elif len(mats) == len(F): M = mats
    else: M = [mats[p.material_index] for p in me.polygons]
    if free: bpy.data.meshes.remove(me)
    return Part(V, F, M, N)
def from_bm(bm, mat='Carbon', bevel=0., seg=2, angle=35, sub=0, limit=30):
    """Turn a bmesh into a Part, optionally subdivided, then bevelled with face-weighted normals."""
    if LOD: bevel, sub = 0., min(sub, 1)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); me = bpy.data.meshes.new('p'); bm.to_mesh(me); bm.free()
    if not bevel and not sub: return _from_mesh(me, mat, angle)
    ob = bpy.data.objects.new('p', me); bpy.context.scene.collection.objects.link(ob); me.shade_smooth()
    if sub: m = ob.modifiers.new('s', 'SUBSURF'); m.levels = sub
    if bevel:
        m = ob.modifiers.new('b', 'BEVEL'); m.width = bevel; m.segments = seg; m.limit_method = 'ANGLE'; m.angle_limit = math.radians(limit); m.use_clamp_overlap = True
        w = ob.modifiers.new('w', 'WEIGHTED_NORMAL'); w.keep_sharp = False; w.weight = 90
    dg = bpy.context.evaluated_depsgraph_get(); e = ob.evaluated_get(dg); r = _from_mesh(e.to_mesh(), mat, None, free=False)
    e.to_mesh_clear(); bpy.data.objects.remove(ob); bpy.data.meshes.remove(me); return r

# ───────────────────────────── primitives ─────────────────────────────
def box(size, loc=(0, 0, 0), mat='Carbon', bevel=.003, seg=2, rot=None, taper=None):
    """taper = (sx, sy) scales the top face."""
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        k = taper if taper and v.co.z > 0 else (1, 1); v.co = Vector((v.co.x * size[0] * k[0], v.co.y * size[1] * k[1], v.co.z * size[2]))
    p = from_bm(bm, mat, min(bevel, min(size) * .45), seg)
    if rot: p = p.rot('X', rot[0]).rot('Y', rot[1]).rot('Z', rot[2])
    return p.move(*loc)
def _frame(d, up=(0, 0, 1)):
    d = unit(d); up = np.asarray(up, float); up = up if abs(d @ unit(up)) < .98 else np.array([0, 1., 0]); a = unit(np.cross(up, d)); return a, np.cross(d, a)
def cyl(r, depth, loc=(0, 0, 0), axis=(0, 0, 1), mat='Carbon', seg=24, bevel=.0, r2=None, hole=0.):
    """Cylinder/cone centred on loc. hole > 0 makes a ring."""
    a, b = _frame(axis); ax = unit(axis); r2 = r if r2 is None else r2
    prof = [(-depth / 2, r - bevel), (-depth / 2 + bevel, r), (depth / 2 - bevel, r2), (depth / 2, r2 - bevel)] if bevel else [(-depth / 2, r), (depth / 2, r2)]
    prof = [(prof[0][0], hole)] + prof + [(prof[-1][0], hole)] + ([(prof[0][0], hole)] if hole else [])
    return revolve(prof, seg, mat).xf(Matrix([[ax[i], a[i], b[i], loc[i]] for i in range(3)] + [[0, 0, 0, 1]]))
def revolve(prof, seg=48, mat='Rim', angle=32, uv=None, arc=(0, TAU), mats=None):
    """Spin profile [(x, r)] about X. mats: material per profile segment. uv: (repeats around, [v per point])."""
    if LOD: seg = max(6, int(seg * .36))
    p = np.array(prof, float); n = len(p); full = abs(arc[1] - arc[0] - TAU) < 1e-6; k = seg if full else seg + 1
    a = np.linspace(arc[0], arc[1], seg + 1)[:k]; V = np.stack([np.repeat(p[:, 0][None], k, 0), np.cos(a)[:, None] * p[:, 1], np.sin(a)[:, None] * p[:, 1]], -1).reshape(-1, 3)
    F, M, UV = [], [], []; pole = p[:, 1] < 1e-7
    for i in range(seg):
        j = (i + 1) % k
        for q in range(n - 1):
            if pole[q] and pole[q + 1]: continue
            f = [i * n + q, j * n + q, j * n + q + 1, i * n + q + 1]; w = [(i, q), (i + 1, q), (i + 1, q + 1), (i, q + 1)]
            if pole[q]: f[1] = f[0]; f = [f[0], f[2], f[3]]; w = [w[0], w[2], w[3]]
            elif pole[q + 1]: f = f[:3]; w = w[:3]
            F.append(tuple(f)); M.append(mats[q] if mats else mat); UV += [(x / seg * (uv[0] if uv else 1), uv[1][y] if uv else y / n) for x, y in w]
    me = bpy.data.meshes.new('r'); me.from_pydata([tuple(v) for v in V], [], F); q = _from_mesh(me, M, angle)
    if pole.any():
        # collapse the coincident pole vertices so their fans smooth together
        used = {}; mp = []
        for i, v in enumerate(q.V): mp.append(used.setdefault(tuple(np.round(v, 6)), i))
        q.F = [tuple(mp[i] for i in f) for f in q.F]
        me = bpy.data.meshes.new('r'); me.from_pydata([tuple(v) for v in q.V], [], q.F); q = _from_mesh(me, M, angle)
    if uv: q.UV = np.array(UV, float)
    return q
def loft(rings, mat='Carbon', closed=True, caps=True, bevel=0., sub=0, angle=35, loop=False, seg=2):
    """Skin between equal-length rings of 3D points. loop=True also joins last ring to first."""
    if LOD and len(rings) > 6: rings = list(rings)[::4] + ([] if loop or (len(rings) - 1) % 4 == 0 else [rings[-1]])
    R = [np.asarray(r, float) for r in rings]; n = len(R[0]); bm = bmesh.new(); vs = [[bm.verts.new(p) for p in r] for r in R]
    pairs = list(zip(vs[:-1], vs[1:])) + ([(vs[-1], vs[0])] if loop else [])
    for a, b in pairs:
        for i in range(n if closed else n - 1):
            q = [a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]]
            if len({tuple(np.round(v.co, 7)) for v in q}) > 2: bm.faces.new(q)
    if caps and closed and not loop:
        for r in (vs[0], vs[-1]): bm.faces.new(r)
    return from_bm(bm, mat, bevel, seg, angle, sub)
def tube(pts, r, mat='Carbon', seg=8, section=None, up=(0, 0, 1), closed=False, caps=True, bevel=0., scale=None):
    """Sweep a circle, or section [(a, b)] in the (side, up) frame, along pts. scale: per-point factor."""
    p = np.asarray(pts, float)
    if LOD and len(p) > 8:
        k = np.arange(0, len(p), 4); k = k if closed or k[-1] == len(p) - 1 else np.r_[k, len(p) - 1]; p = p[k]; scale = None if scale is None else np.asarray(scale)[k]
    if LOD: seg = min(seg, 4)
    n = len(p); d = np.gradient(p, axis=0) if not closed else np.roll(p, -1, 0) - np.roll(p, 1, 0); d = unit(d)
    sec = np.array(section, float) if section is not None else np.array([(math.cos(a) * r, math.sin(a) * r) for a in np.linspace(0, TAU, seg, endpoint=False)])
    rings = []
    for i in range(n):
        s = unit(np.cross(d[i], up)); u = np.cross(s, d[i]); k = 1 if scale is None else scale[i]
        rings.append(p[i] + sec[:, :1] * s * k + sec[:, 1:] * u * k)
    return loft(rings, mat, True, caps, bevel, 0, 40, closed)
def extrude(poly2, depth, o=(0, 0, 0), ax=X, ay=Y, mat='Carbon', bevel=.002, seg=2, curve=None):
    """Prism from a 2D outline; extruded along ax x ay, starting at o. curve(V) may bend the result."""
    ax, ay = np.asarray(ax, float), np.asarray(ay, float); n = unit(np.cross(ax, ay)); q = np.asarray(poly2, float)
    base = np.asarray(o, float) + q[:, :1] * ax + q[:, 1:] * ay; bm = bmesh.new(); a = [bm.verts.new(p) for p in base]; b = [bm.verts.new(p + n * depth) for p in base]
    fs = [bm.faces.new(a), bm.faces.new(b)]
    for i in range(len(a)): bm.faces.new((a[i], a[(i + 1) % len(a)], b[(i + 1) % len(a)], b[i]))
    p = from_bm(bm, mat, bevel, seg)
    return p.warp(curve) if curve else p
def text(s, size, depth, mat='Chrome', res=2, spacing=1.05):
    """Extruded lettering centred on the origin in the XY plane, facing +Z."""
    if LOD: return Part([], [], [], [])
    c = bpy.data.curves.new('t', 'FONT'); c.body = s; c.size = size; c.extrude = depth / 2; c.resolution_u = res; c.align_x = 'CENTER'; c.align_y = 'CENTER'; c.space_character = spacing
    o = bpy.data.objects.new('t', c); bpy.context.scene.collection.objects.link(o); dg = bpy.context.evaluated_depsgraph_get(); e = o.evaluated_get(dg)
    r = _from_mesh(e.to_mesh(), mat, 30, free=False); e.to_mesh_clear(); bpy.data.objects.remove(o); bpy.data.curves.remove(c); return r
def honeycomb(poly2, pitch, bar, depth, mat='Grille', place=None, squash=1., margin=0.):
    """Hex mesh filling a 2D outline. place(a, b, c) -> xyz arrays maps plane coordinates and depth onto the car."""
    if LOD:
        q = np.asarray(poly2, float); V = np.c_[q, np.zeros(len(q))]; bm = bmesh.new(); vs = [bm.verts.new(p) for p in V]; ed = [bm.edges.new((vs[i - 1], vs[i])) for i in range(len(vs))]; bmesh.ops.triangle_fill(bm, use_beauty=True, edges=ed)
        me = bpy.data.meshes.new('h'); bm.to_mesh(me); bm.free(); co = np.array([v.co for v in me.vertices]); F = [tuple(f.vertices) for f in me.polygons]; bpy.data.meshes.remove(me)
        P = np.asarray(place(co[:, 0], co[:, 1], co[:, 2] - depth * .5), float) if place else co; me = bpy.data.meshes.new('h'); me.from_pydata([tuple(v) for v in P], [], F); return _from_mesh(me, mat, 60)
    q = np.asarray(poly2, float); lo, hi = q.min(0), q.max(0); dx, dy = pitch, pitch * math.sqrt(3) / 2 * squash; V, F = [], []
    ang = np.radians(np.arange(6) * 60 + 30); out = np.c_[np.cos(ang), np.sin(ang) * squash] * pitch / math.sqrt(3); inn = out * (1 - bar / pitch * 1.6)
    cs = [(lo[0] + (i + .5 * (j % 2)) * dx, lo[1] + j * dy) for j in range(int((hi[1] - lo[1]) / dy) + 2) for i in range(int((hi[0] - lo[0]) / dx) + 2)]
    d = sdf2(np.array(cs), q)
    for (cx, cy), e in zip(cs, d):
        if e > margin: continue
        b = len(V)
        for ring, z in ((out, 0), (inn, 0), (inn * .97, -depth)): V += [(cx + p[0], cy + p[1], z) for p in ring]
        for i in range(6):
            j = (i + 1) % 6; F += [(b + i, b + j, b + 6 + j, b + 6 + i), (b + 6 + i, b + 6 + j, b + 12 + j, b + 12 + i)]
    V = np.array(V, float)
    if not len(V): return Part(np.zeros((0, 3)), [], [], np.zeros((0, 3)))
    if place: V = np.asarray(place(V[:, 0], V[:, 1], V[:, 2]), float); V = V if V.shape[-1] == 3 else V.T
    me = bpy.data.meshes.new('h'); me.from_pydata([tuple(v) for v in V], [], F); return _from_mesh(me, mat, 30)
def recess(loop, direction, rings, mat='Grille', cap='Grille', center=None, flip=False):
    """Walls running inward from a boundary loop (n,3). rings: [(scale about centre, depth along direction)]. cap=None leaves the end open."""
    if LOD: loop = np.asarray(loop)[::3]; rings = rings[-1:]
    p = np.asarray(loop, float); c = p.mean(0) if center is None else np.asarray(center, float); d = unit(direction)
    R = [p] + [c + (p - c) * k + d * h for k, h in rings]; bm = bmesh.new(); vs = [[bm.verts.new(q) for q in r] for r in R]; n = len(p); mi = []
    for a, b in zip(vs[:-1], vs[1:]):
        for i in range(n): bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]) if flip else (a[(i + 1) % n], a[i], b[i], b[(i + 1) % n])); mi.append(mat)
    if cap:
        g = bmesh.ops.triangle_fill(bm, use_beauty=True, edges=[bm.edges.get((vs[-1][i], vs[-1][(i + 1) % n])) for i in range(n)])
        new = [f for f in g['geom'] if isinstance(f, bmesh.types.BMFace)]
        for f in new:
            f.normal_update()
            if f.normal.dot(Vector(-d)) < 0: f.normal_flip()
            mi.append(cap)
    bm.faces.index_update(); me = bpy.data.meshes.new('rc'); bm.to_mesh(me); bm.free(); return _from_mesh(me, mi, 40)
def cushion(size, loc=(0, 0, 0), mat='Alcantara', puff=.35, sub=2, rot=None):
    """Soft padded block."""
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1); bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=1, use_grid_fill=True)
    for v in bm.verts:
        e = sum(abs(c) > .4 for c in v.co); k = 1 - puff * .12 * max(e - 1, 0); v.co = Vector((v.co.x * size[0] * k, v.co.y * size[1] * k, v.co.z * size[2] * k))
    p = from_bm(bm, mat, sub=sub, angle=60)
    if rot: p = p.rot('X', rot[0]).rot('Y', rot[1]).rot('Z', rot[2])
    return p.move(*loc)

# ───────────────────────────── components ─────────────────────────────
def tyre(R, W, rr, seg=60, grooves=(.10, .27), letters='MERIDIAN  CORSA', shape=1.):
    """Tyre with sidewall bulge, rim protector, grooves and raised lettering. Outer face +X."""
    h = R - rr
    if LOD: return revolve([(W * .45, rr - .008), (W * .5, rr + .5 * h), (W * .45, R - .006), (W * .3, R), (-W * .3, R), (-W * .45, R - .006), (-W * .5, rr + .5 * h), (-W * .45, rr - .008)], 72, 'Rubber', 40, uv=(12, [0, .15, .3, .4, .6, .7, .85, 1]))
    half = [(W * .400, rr - .014), (W * .440, rr - .009), (W * .462, rr + .003), (W * .482, rr + .010), (W * .486, rr + .016), (W * .484, rr + .022), (W * .494, rr + .32 * h), (W * .500, rr + .50 * h), (W * .495, rr + .66 * h), (W * .482, rr + .80 * h), (W * .466, rr + .90 * h), (W * .446, R - .0062), (W * .418, R - .0030)]
    crown = lambda x: R - .0030 * (abs(x) / (W * .418)) ** 2.2
    xs = []
    for g in sorted(grooves, reverse=True): w = .0046; xs += [(W * g + w, 0), (W * g + w - .0012, .0062), (W * g - w + .0012, .0062), (W * g - w, 0)]
    half += [(W * .36, crown(W * .36))] + [(x, crown(x) - d) for x, d in xs]
    p = half + [(-x, r) for x, r in half[::-1]]
    def vv(x, r):
        if abs(x) < W * .4181 and r > R - .02: return .5 - x / (W * .418) * .2
        k = np.clip((r - rr + .014) / (h + .014), 0, 1) * .3; return k if x > 0 else 1 - k
    t = revolve(p, seg, 'Rubber', 28, uv=(12, [vv(*q) for q in p]))
    side = Curve([(r, x) for x, r in half[5:12]], mono=True)
    if letters:
        rm = rr + .50 * h; hgt = .30 * h
        for s0, k in ((letters, 0.), (letters, math.pi)):
            L = text(s0, hgt * 1.35, .0016, 'Rubber', 1, 1.25)
            def bend(V, k=k): a = V[:, 0] / rm + k; r = rm + V[:, 1]; return np.c_[side(r) + V[:, 2] + .0003, np.sin(a) * r, np.cos(a) * r]
            t = t + L.warp(bend)
    return t
def _drilled(r0, r1, x, cells=20, rows=3, hole=.0055, mat='Disc'):
    """Brake disc face with real holes. Hole centres stagger inside each cell so rows share vertices."""
    V, F = [], []; dr = (r1 - r0) / rows; q = 8
    for j in range(rows):
        for i in range(cells):
            a0, a1, ra, rb = i * TAU / cells, (i + 1) * TAU / cells, r0 + j * dr, r0 + (j + 1) * dr; am, rm = (a0 + a1) / 2, (ra + rb) / 2; b = len(V)
            am2 = am + (j - (rows - 1) / 2) * (a1 - a0) * .24
            for a, r in ((a0, ra), (am, ra), (a1, ra), (a1, rm), (a1, rb), (am, rb), (a0, rb), (a0, rm)): V.append((x, math.sin(a) * r, math.cos(a) * r))
            for k in range(q):
                t = -math.pi * .75 + k * math.pi / 4; a = am2 + math.cos(t) * hole / rm; r = rm + math.sin(t) * hole; V.append((x, math.sin(a) * r, math.cos(a) * r))
            for k in range(q): F.append((b + (k + 1) % q, b + k, b + q + k, b + q + (k + 1) % q))
    n = np.zeros((len(F) * 4, 3)); n[:, 0] = 1; p = Part(V, F, [mat] * len(F), n); f = p.V[list(F[0])]
    return p if np.cross(f[1] - f[0], f[2] - f[0])[0] > 0 else Part(p.V, [g[::-1] for g in F], p.M, n)
def disc(r, x, thick=.034, bell=.088, drilled=True):
    """Vented disc centred on x: friction rings, recessed vent, bell and mounting hat. Outer face +X."""
    a, b = x + thick / 2, x - thick / 2; r0 = bell + .016
    if LOD: return revolve([(b, r), (a, r), (a, bell)], 56, 'Disc', 30) + revolve([(a - .004, bell + .004), (a - .004, 0)], 30, 'Underbody')
    p = revolve([(b, r0), (b, r - .001), (b + .001, r), (b + thick * .33, r), (b + thick * .33, r - .012), (a - thick * .33, r - .012), (a - thick * .33, r), (a - .001, r), (a, r - .001)], 48, 'Disc', 30, mats=['Disc'] * 3 + ['Underbody'] * 3 + ['Disc'] * 2)
    if drilled: p = p + _drilled(r0, r - .001, a) + revolve([(a - .007, r - .004), (a - .007, r0)], 24, 'Underbody')
    else: p = p + revolve([(a, r - .001), (a, r0)], 40, 'Disc')
    hat = revolve([(a, r0), (a - .003, r0 - .003), (a - .003, bell + .004), (a + .018, bell - .004), (a + .020, bell - .008), (a + .020, .03)], 40, 'Chrome', 30, mats=['Disc'] + ['Underbody'] * 4)
    for i in range(10): t = i * TAU / 10; hat = hat + cyl(.0042, .006, (a, math.sin(t) * (bell + .010), math.cos(t) * (bell + .010)), X, 'Chrome', 6)
    return p + hat
def rim(rr, W, spokes=10, dish=.040, hub=.071, w=(.040, .021, .0165, .019, .040), depth=(.046, .038, .030, .026, .030), face=.60, lip=.455, mat='Rim', cut=None, twin=0., lugs=5, sweep=0., edge=None):
    """Forged wheel: barrel, lip, lofted spokes and hub. w/depth: spoke width and thickness from hub to rim. face: flat fraction of the width.
    dish: how far the hub sits behind the lip. twin > 0 splits every spoke into a pair that far apart (rad) at the rim. sweep: spoke lean in rad."""
    e = W * lip
    if LOD:
        xh = e - dish; r0, r1 = hub * .8, rr - .010; p = revolve([(e, rr + .010), (e + .003, rr - .003), (e - .02, rr - .014), (W * .10, rr - .026), (-e, rr - .003)], 72, mat, 50)
        for i in range(spokes):
            one = [[(x - .02, -a), (x, -a * .7), (x, a * .7), (x - .02, a)] for x, a, r in ((xh, w[0] / 2, r0), (lerp(xh, e, .35), w[2] / 2 * 1.15, lerp(r0, r1, .55)), (e - .012, w[-1] / 2, r1))]
            for sg in ((twin, -twin) if twin else (0,)):
                q = []
                for (ring, r, k) in zip(one, (r0, lerp(r0, r1, .55), r1), (0, .5, 1)): th = sg * k + sweep * k; q.append([(X_, Y_ * math.cos(th) + r * math.sin(th), r * math.cos(th) - Y_ * math.sin(th)) for X_, Y_ in ring])
                p = p + loft(q, mat, False, False, angle=30).rot('X', i * TAU / spokes)
        return p + revolve([(xh - .02, hub), (xh, hub * .95), (xh + .002, 0)], 30, mat, 30)
    bar = [(e - .006, rr + .010), (e + .001, rr + .009), (e + .004, rr + .005), (e + .004, rr - .003), (e, rr - .008), (e - .012, rr - .012), (e - .030, rr - .017), (W * .10, rr - .026), (-W * .25, rr - .024), (-e + .02, rr - .012), (-e, rr - .003), (-e - .002, rr + .010)]
    p = revolve(bar, 60, mat, 40, mats=[edge or mat] * 4 + [mat] * 7); r0, r1 = hub * .93, rr - .013; xh = e - dish; k = np.array([0, .07, .16, .30, .48, .68, .84, .94, 1]); cw, cd = Curve(list(zip(np.linspace(0, 1, len(w)), w)), True), Curve(list(zip(np.linspace(0, 1, len(depth)), depth)), True)
    def spoke(da):
        rings = []
        for t in k:
            r = r0 + (r1 - r0) * t; x = xh + (e - .010 - xh) * (t ** 1.7); a, d = cw(t) / 2, cd(t); f = a * face; th = da * t ** 1.15 + sweep * t; c, q = math.cos(th), math.sin(th)
            sec = [(x - d, -a * .82), (x - d * .55, -a), (x - .0055, -a * .97), (x - .0008, -f), (x + .0004, 0), (x - .0008, f), (x - .0055, a * .97), (x - d * .55, a), (x - d, a * .82)]
            if cut: sec[4] = (x - cut * math.sin(math.pi * np.clip(t * 1.15, 0, 1)), 0)
            rings.append([(X_, Y_ * c + r * q, r * c - Y_ * q) for X_, Y_ in sec])
        return loft(rings, mat, True, False, angle=19)
    one = spoke(0) if not twin else spoke(twin) + spoke(-twin)
    for i in range(spokes): p = p + one.rot('X', i * TAU / spokes)
    p = p + revolve([(xh - .05, hub * .9), (xh - .034, hub), (xh - .006, hub), (xh - .002, hub - .003), (xh - .001, hub - .008), (xh - .004, .038), (xh - .006, .034), (xh - .006, .0315)], 40, mat, 30)
    p = p + revolve([(xh - .008, .030), (xh + .003, .030), (xh + .0045, .0285), (xh + .0050, .024), (xh + .0040, .0225), (xh + .0045, 0)], 32, 'Grille', 30, mats=[edge or mat] * 3 + ['Grille'] * 2)
    if lugs:
        for i in range(lugs):
            a = (i + .5) * TAU / lugs; r = (hub + .034) / 2; c = (xh - .002, math.sin(a) * r, math.cos(a) * r)
            p = p + cyl(.0125, .003, c, X, 'Underbody', 16) + cyl(.0092, .016, (c[0] + .003, c[1], c[2]), X, 'Chrome', 6, .0015)
    a = -.35; v = [(xh, math.sin(a) * (rr - .020), math.cos(a) * (rr - .020))]
    return p + tube([(e - .012, v[0][1], v[0][2]), (e + .012, v[0][1] * .985, v[0][2] * .985)], .0035, 'Rubber', 8)
def wheel(R, W, rr, disc_r=.19, disc_x=-.012, badge=None, tyre_kw=None, **rim_kw):
    """Whole left-hand wheel around the hub: rim_kw goes to rim(). For the right side use turn(part), which keeps lettering readable."""
    p = tyre(R, W, rr, **(tyre_kw or {})) + rim(rr, W, **rim_kw) + disc(disc_r, disc_x)
    if badge: p = p + badge.xf(Matrix([[0, 0, 1, W * rim_kw.get('lip', .455) - rim_kw.get('dish', .040) + .0045], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 1]]))
    return p
def turn(p): return p.rot('Z', math.pi)
def caliper(disc_r, disc_x, angle, span=1.15, name='MERIDIAN', width=.092, band=.062, pistons=3, mat='Caliper'):
    """Monobloc caliper around the disc edge, centred at `angle` (0 = up, positive = towards the rear). Outer face +X, hub-centred."""
    w = width / 2; r1 = disc_r + .020; r0 = disc_r - band; g = .023
    sec = [(w, r0 + .008), (w + .002, (r0 + r1) / 2), (w - .006, r1 - .010), (w - .018, r1), (-w + .018, r1), (-w + .006, r1 - .010), (-w, r0 + .008), (-w + .008, r0), (-g, r0), (-g, disc_r + .004), (g, disc_r + .004), (g, r0), (w - .008, r0)]
    if LOD: sec = [(w, r0), (w, r1), (-w, r1), (-w, r0)]; pistons = 0
    A = np.linspace(-span / 2, span / 2, 4 if LOD else 11); rings = []
    for a in A:
        e = abs(a) / (span / 2); k = 1 - .16 * max(0, e - .6) / .4
        rings.append([(x * k, math.sin(a) * r, math.cos(a) * r) for x, r in sec])
    p = loft(rings, mat, True, True, .0035, 0, 35)
    if LOD: return p.rot('X', -angle)
    for i in range(pistons):
        a = (i - (pistons - 1) / 2) * span / (pistons + .35); r = (r0 + disc_r) / 2 - .007; p = p + cyl(.0205, .012, (w + .0015, math.sin(a) * r, math.cos(a) * r), X, mat, 24, .0025) + cyl(.010, .004, (w + .008, math.sin(a) * r, math.cos(a) * r), X, 'Chrome', 6, .001)
    for a in (-.30, 0, .30): p = p + box((width * .46, .030, .006), (0, 0, r1 - .001), 'Underbody', .002).rot('X', -a * span / 1.15)
    for a in (-span / 2 + .06, span / 2 - .06): p = p + cyl(.0065, width * .8, (0, math.sin(a) * (r1 - .004), math.cos(a) * (r1 - .004)), X, 'Chrome', 6, .001)
    p = p + tube([(w * .6, math.sin(-span / 2) * r1, math.cos(-span / 2) * r1), (0, math.sin(-span / 2 - .03) * (r1 + .008), math.cos(-span / 2 - .03) * (r1 + .008)), (-w * .6, math.sin(-span / 2) * r1, math.cos(-span / 2) * r1)], .003, 'Chrome', 6)
    if name:
        rm = disc_r + .003; T = text(name, .0150, .0012, 'Plate', 2, 1.1)
        p = p + T.warp(lambda V: np.c_[w + .0012 - .15 * np.clip(rm + V[:, 1] - (r0 + r1) / 2, 0, 1) + V[:, 2], np.sin(V[:, 0] / rm) * (rm + V[:, 1]), np.cos(V[:, 0] / rm) * (rm + V[:, 1])])
    return p.rot('X', -angle)
def arch_liner(y, z, r, x0, x1, a0=-1.95, a1=1.95, mat='Underbody'):
    """Dark inner wheel house: half drum from x0 (inboard) to x1 plus a closing wall. Angles from straight up."""
    A = np.linspace(a0, a1, 9 if LOD else 25); V = [(x, y + math.sin(a) * r, z + math.cos(a) * r) for x in (x1, x1 - .03, x0) for a in A]; n = len(A)
    F = [(k * n + i, (k + 1) * n + i, (k + 1) * n + i + 1, k * n + i + 1) for k in range(2) for i in range(n - 1)]; c = len(V); V.append((x0, y, z)); F += [(2 * n + i, c, 2 * n + i + 1) for i in range(n - 1)]
    me = bpy.data.meshes.new('al'); me.from_pydata(V, [], F); return _from_mesh(me, mat, 40)
def led(points, w, h, mat='LightHead', n=30, closed=False, up=(0, 0, 1), taper=None, housing=None, back=.010):
    """Thin light blade: rounded bar swept along a smooth path; taper = (start, end) scale. housing adds a dark channel behind it."""
    if LOD: n = max(5, n // 4)
    p = path(points, n, closed); sc = None if taper is None else [lerp(1, taper[0], max(0, 1 - i / (n * .3))) * lerp(1, taper[1], max(0, 1 - (n - 1 - i) / (n * .3))) for i in range(n)]
    sec = [(-w / 2, -h * .3), (-w * .3, -h / 2), (w * .3, -h / 2), (w / 2, -h * .3), (w / 2, h * .3), (w * .3, h / 2), (-w * .3, h / 2), (-w / 2, h * .3)]
    if LOD: sec = [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]
    return tube(p, 0, mat, section=sec, up=up, closed=closed, scale=sc)
def projector(loc, d, r=.030, mat='LightHead'):
    """Bi-LED projector: bezel, stepped shroud and a bulged lens lit from inside. d points out of the car."""
    a, b = _frame(d); d = unit(d); M = Matrix([[d[i], a[i], b[i], loc[i]] for i in range(3)] + [[0, 0, 0, 1]])
    p = revolve([(-.05, r * 1.02), (.006, r * 1.18), (.009, r * 1.12), (.007, r * 1.02), (-.004, r * .94)], 32, 'Chrome', 30, mats=['Grille', 'Chrome', 'Chrome', 'Grille'])
    p = p + revolve([(-.004, r * .94), (.004, r * .80), (.010, r * .52), (.012, r * .25), (.0125, 0)], 32, mat, 60)
    return p.xf(M)
def cam_xf(o, fwd, up=(0, 0, 1)):
    """Matrix taking +Z to fwd and +Y towards up, placed at o (for text(), plates and badges)."""
    f = unit(fwd); x = unit(np.cross(up, f)); y = np.cross(f, x); return Matrix([[x[i], y[i], f[i], o[i]] for i in range(3)] + [[0, 0, 0, 1]])
def plate(label, loc, fwd, size=(.52, .11), up=(0, 0, 1)):
    """Licence plate with embossed characters and a holder."""
    q = extrude(outline([(-size[0] / 2, -size[1] / 2), (size[0] / 2, -size[1] / 2), (size[0] / 2, size[1] / 2), (-size[0] / 2, size[1] / 2)], .010), .003, mat='Plate', bevel=.001) + extrude(outline([(-size[0] / 2 - .008, -size[1] / 2 - .008), (size[0] / 2 + .008, -size[1] / 2 - .008), (size[0] / 2 + .008, size[1] / 2 + .008), (-size[0] / 2 - .008, size[1] / 2 + .008)], .014), .004, (0, 0, -.004), mat='Grille', bevel=.001)
    return (q + text(label, size[1] * .82, .002, 'Grille', 2, 1.1).move(0, 0, .0036)).xf(cam_xf(loc, fwd, up))
def wiper(surf, pivot, tip, blade, lift=.012):
    """Arm and blade laid on a glass Surf. pivot, tip: (x, y) plan positions; blade: ((x0, y0), (x1, y1)) ends of the rubber."""
    a, b = np.array(pivot), np.array(tip); pts = [surf.drop(*(a + (b - a) * t), lift + .010 * math.sin(math.pi * t)) for t in np.linspace(0, 1, 8)]; pts = [p for p in pts if not np.isnan(p).any()]
    c, d = np.array(blade[0]), np.array(blade[1]); q = [surf.drop(*(c + (d - c) * t), lift * .8) for t in np.linspace(0, 1, 14)]; q = [p for p in q if not np.isnan(p).any()]
    p = tube(pts, 0, 'Grille', section=[(-.008, -.003), (.008, -.003), (.006, .003), (-.006, .003)], scale=np.linspace(1.3, .7, len(pts))) + tube(q, 0, 'Grille', section=[(-.005, -.008), (.005, -.008), (.004, .003), (-.004, .003)])
    return p + cyl(.014, .02, pts[0], (0, 0, 1), 'Grille', 16, .003)

def seat(loc, shell='Carbon', pad='Alcantara', accent='Paint', belts='Caliper'):
    """One-piece racing seat: carbon shell, bolstered pads, harness slots, headrest. loc = floor point under the hips; faces -Y."""
    prof = path([(-.30, .185), (-.12, .150), (.06, .135), (.17, .175), (.235, .30), (.30, .48), (.355, .66), (.395, .80), (.405, .875)], 22)  # (y, z) centre line
    hw = Curve([(0, .215), (.25, .235), (.45, .240), (.62, .265), (.78, .250), (.88, .165), (1, .115)]); wing = Curve([(0, .035), (.2, .085), (.42, .115), (.6, .110), (.78, .085), (.9, .045), (1, .02)]); rows = []
    d = unit(np.gradient(prof, axis=0)); n = np.c_[-d[:, 1], d[:, 0]]  # n points to the occupant
    n = np.where((n[:, 1:] < 0) & (np.arange(22)[:, None] < 8), -n, n); U = np.linspace(-1, 1, 15)
    for i, (y, z) in enumerate(prof):
        t = i / 21; w, h = hw(t), wing(t); up = np.abs(U) ** 3.2 * h; rows.append(np.c_[U * w * (1 - .10 * np.abs(U) ** 6), y + n[i, 0] * up, z + n[i, 1] * up])
    R = np.array(rows); N = np.zeros_like(R); N[:, :, 1:] = n[:, None]; back = R - N * .016
    def sheet(A, mat, flip=False):
        a, b = A.shape[:2]; F = [(i * b + j, i * b + j + 1, (i + 1) * b + j + 1, (i + 1) * b + j) for i in range(a - 1) for j in range(b - 1)]
        me = bpy.data.meshes.new('s'); me.from_pydata([tuple(v) for v in A.reshape(-1, 3)], [], [f[::-1] for f in F] if flip else F); return _from_mesh(me, mat, 60)
    p = sheet(R, shell) + sheet(back, shell, True); edge = [R[0, j] for j in range(15)] + [R[i, -1] for i in range(1, 22)] + [R[-1, j] for j in range(13, -1, -1)] + [R[i, 0] for i in range(20, 0, -1)]
    p = p + tube(np.array(edge) - 0, .0095, shell, 6, closed=True)
    def pad_(i0, i1, u0, u1, th, m, puff=.6):
        ii = np.linspace(i0, i1, 9); uu = np.linspace(u0, u1, 8); A = np.zeros((9, 8, 3))
        for a, i in enumerate(ii):
            t = i / 21; k = int(min(i, 20)); f = i - k; y, z = prof[k] * (1 - f) + prof[k + 1] * f; nn = unit(n[k] * (1 - f) + n[k + 1] * f)
            for b, u in enumerate(uu):
                e = min(1, 3.2 * min(a, 8 - a) / 8) * min(1, 3.0 * min(b, 7 - b) / 7); q = abs(u) ** 3.2 * wing(t) + th * (1 - (1 - e) ** 2) ** puff - .002; A[a, b] = (u * hw(t) * (1 - .10 * abs(u) ** 6), y + nn[0] * q, z + nn[1] * q)
        return sheet(A, m)
    for a, b, c, e, th, m in ((.6, 6.6, -.62, .62, .040, pad), (8.2, 14.6, -.60, .60, .034, pad), (14.9, 17.4, -.58, .58, .030, pad), (18.6, 20.7, -.72, .72, .036, pad), (1, 7.2, -.93, -.65, .026, 'Interior'), (1, 7.2, .65, .93, .026, 'Interior'), (8.4, 15.6, -.93, -.63, .030, 'Interior'), (8.4, 15.6, .63, .93, .030, 'Interior')): p = p + pad_(a, b, c, e, th, m)
    for x in (-.07, .07): q = prof[17] + n[17] * .012; p = p + box((.075, .012, .03), (x, q[0], q[1] + .012), 'Grille', .004)
    for x in (-.185, .185): p = p + box((.03, .42, .05), (x, -.06, .09), 'Grille', .006)
    if belts and not LOD:  # four-point harness lying on the pads
        for x in (-.075, .075):
            q = [(x * (1 + .5 * smooth(.45, 1, 1 - k / 8)), *(prof[i] + n[i] * .046)) for k, i in enumerate((17, 16, 15, 13, 11, 9, 8, 7, 6))]; p = p + tube(path(q, 14), 0, belts, section=[(-.023, -.001), (.023, -.001), (.023, .001), (-.023, .001)], up=(0, -.8, .6))
            q = [(np.sign(x) * u * 1., *(prof[6] + n[6] * h)) for u, h in ((.0, .052), (.09, .054), (.17, .075), (.235, .10))]; p = p + tube(path(q, 8), 0, belts, section=[(-.023, -.001), (.023, -.001), (.023, .001), (-.023, .001)], up=(0, -.5, .8))
        q = prof[6] + n[6] * .056; p = p + cyl(.026, .012, (0, q[0], q[1]), (0, n[6][0], n[6][1]), 'Chrome', 20, .003)
    q = prof[19] + n[19] * .038; p = p + box((.10, .004, .006), (0, q[0], q[1] - .02), accent, .001)
    return p.move(*loc)
def steering_wheel(r=.172, mat='Alcantara', badge=None):
    """Flat-bottomed wheel in its own frame: spins about local Z, +Z towards the driver, +Y up. Paddles sit behind the spokes."""
    a = np.linspace(0, TAU, 56, endpoint=False); x, y = np.cos(a) * r, np.sin(a) * r; y = np.maximum(y, -r * .80); k = np.abs(np.sin(a * 2)) ** 4
    p = tube(np.c_[x, y, np.zeros(56)], .0145, mat, 10, closed=True, up=(0, 0, 1), scale=1 + .12 * k)
    p = p + tube([(math.sin(t) * (r + .0005), math.cos(t) * (r + .0005), 0) for t in np.linspace(-.05, .05, 4)], .0150, 'Paint', 10)
    hub = outline([(-.058, -.050), (.058, -.050), (.070, .030), (.045, .050), (-.045, .050), (-.070, .030)], .016)
    p = p + extrude(hub, .030, (0, 0, -.022), mat='Interior', bevel=.007, seg=3) + cyl(.017, .003, (0, 0, .0090), Z, 'Grille', 24, .001)
    for s in (1, -1):
        p = p + loft([[(s * q, y0, z), (s * q, y1, z), (s * q, y1, z - .013), (s * q, y0, z - .013)] for q, y0, y1, z in ((.055, -.022, .030, .004), (.095, -.014, .024, -.003), (.135, -.010, .022, -.005), (r - .004, -.012, .024, -.002))], 'Carbon', bevel=.003)
        p = p + extrude(outline([(s * .058, -.030), (s * .135, .010), (s * .150, .070), (s * .118, .078), (s * .070, .034)], .010), .0035, (0, 0, -.045), mat='Carbon', bevel=.0012)
        for yy, m in ((.016, 'Grille'), (-.004, 'Caliper')): p = p + cyl(.0065, .006, (s * .078, yy, .004), Z, m, 14, .0015)
    p = p + loft([[(-w, y0, -.004), (w, y0, -.004), (w, y0, -.016), (-w, y0, -.016)] for w, y0 in ((.020, -.045), (.016, -.09), (.024, -r * .80 + .004))], 'Carbon', bevel=.003) + cyl(.030, .16, (0, 0, -.11), Z, 'Interior', 20, .004)
    return p
def mirror_pod(root, pod, size=(.19, .085, .115), mat='Paint', stalk='Carbon', under='Carbon'):
    """Door mirror: aerofoil stalk from root to a rounded pod with a glass face turned to the driver."""
    r, c = np.asarray(root, float), np.asarray(pod, float); w, d, h = size; rings = []; m_ = 8 if LOD else 20; ang = np.linspace(0, TAU, m_, endpoint=False) + TAU / m_ / 2
    for t in np.linspace(-1, 1, 5 if LOD else 12):  # sections across the car: blunt inboard, swept back and tapering outboard
        k = max(1 - abs(t) ** (3.6 if t < 0 else 2.6), 0) ** .5; k = max(k, .16); q = []
        for a in ang:
            y, z = math.cos(a), math.sin(a); f = np.sign(y) * abs(y) ** (1.0 if y < 0 else .7) * (d * (1.05 if y < 0 else .22)); q.append((c[0] + t * w / 2, c[1] + f * k + .020 * (t + .3) * abs(t), c[2] + np.sign(z) * abs(z) ** .82 * h / 2 * (k if z < 0 else .55 * k + .45 * k ** .5) + .010 * t))
        rings.append(q)
    p = loft(rings, mat, angle=60); low = {i * m_ + j for i in range(12) for j in range(m_) if math.sin(ang[j]) < -.40}
    p.M = [under if all(i in low for i in f) else mat for f in p.F]
    g = [(c[0] + a * w * .41 - .004, c[1] + d * .235 + .020 * (a * .41 + .3) * abs(a * .82) + .004, c[2] + b * h * .33 + .002) for a, b in outline([(-1, -1), (1, -1), (1, 1), (-1, 1)], .5)]; g = np.array(g); bm = bmesh.new(); f = bm.faces.new([bm.verts.new(q) for q in g]); p = p + from_bm(bm, 'Chrome').move(0, .0015, 0) + tube(g + [0, .001, 0], .003, 'Grille', 6, closed=True)
    e = c + [-w * .22, -.004, -h * .34]; P = path([r, lerp(r, e, .45) + [0, 0, .008], e], 9); return p + tube(P, 0, stalk, section=[(-.026, 0), (-.013, -.0055), (.010, -.0055), (.026, 0), (.010, .005), (-.013, .005)], up=(1, 0, .4), scale=np.linspace(1.35, .95, 9))
def exhaust(loc, r=.052, length=.07, mat='Chrome', fwd=(0, 1, 0)):
    """Rolled-lip tail pipe pointing along fwd; loc is the centre of the opening."""
    a, b = _frame(fwd); f = unit(fwd); p = revolve([(-length, r - .004), (-.004, r), (.001, r - .001), (.002, r - .004), (0, r - .007), (-length, r - .011)], 40, mat, 40) + revolve([(-length + .01, r - .008), (-length + .01, 0)], 24, 'Underbody')
    return p.xf(Matrix([[f[i], a[i], b[i], loc[i]] for i in range(3)] + [[0, 0, 0, 1]]))
def strip_on(surf, pts3, w, off=.002, mat='Grille', n=60, closed=False):
    """Flat rubber or trim strip hugging a sheet along a 3D polyline."""
    p = surf.snap(path(pts3, n, closed), off); return tube(p, 0, mat, section=[(-w / 2, -.003), (w / 2, -.003), (w / 2 - .001, .001), (-w / 2 + .001, .001)], closed=closed)
def ledge(surf, points, depth, h=.007, off=.004, mat='Grille', n=40):
    """Shelf standing behind a light blade: runs along the same points and reaches `depth` into the body along the surface normals."""
    p = path(points, n); o = surf.snap(p) ; q = surf.snap(p, -1.) - o  # unit inward normals
    d = unit(np.gradient(p, axis=0)); u = unit(np.cross(d, q)) * h / 2; a, b = p + q * off, p + q * depth
    return loft([[a[i] + u[i], a[i] - u[i], b[i] - u[i], b[i] + u[i]] for i in range(n)], mat, angle=50)
def frit(surf, field, band=.035, depth=.003, mat='Grille'):
    """Black ceramic border under a glass panel: the strip of surf within band of the field's edge."""
    return surf.clip(inv(grow(field, -band))).offset(-depth).part(mat)

# ───────────────────────────── textures & materials ─────────────────────────────
def _image(name, rgb, srgb):
    """Packed image from an (h, w, 3) float array."""
    h, w, _ = rgb.shape; im = bpy.data.images.get(name) or bpy.data.images.new(name, w, h, alpha=False, float_buffer=False)
    im.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
    im.pixels.foreach_set(np.dstack([rgb, np.ones((h, w))]).astype(np.float32).ravel()); im.pack(); return im
def _normal_from_height(h, strength):
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength; gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    return unit(np.dstack([-gx, -gy, np.ones_like(h)])) * .5 + .5
def _tileable_noise(n, octaves, seed):
    r = np.random.default_rng(seed); out = np.zeros((n, n))
    for o in octaves:
        g = r.random((o, o)); i = np.arange(n) * o / n; a = i.astype(int); f = i - a; f = f * f * (3 - 2 * f); b = (a + 1) % o
        top = g[a][:, a] * (1 - f) + g[a][:, b] * f; bot = g[b][:, a] * (1 - f) + g[b][:, b] * f
        out += (top * (1 - f[:, None]) + bot * f[:, None]) / len(octaves)
    return out
def tex_carbon(n=512, tows=8):
    """2x2 twill: tows alternate over/under, each tow rounded and lit along its own fibre direction."""
    i = np.arange(n) * tows / n; u, v = np.meshgrid(i, i); a, b = u.astype(int), v.astype(int); fu, fv = u - a - .5, v - b - .5
    warp = ((a + b) % 4) < 2; across = np.where(warp, fu, fv); along = np.where(warp, fv, fu)
    h = np.sqrt(np.clip(1 - (across * 1.75) ** 2, 0, 1)) * .8 + .2 * np.cos(along * 2.2)
    fib = np.random.default_rng(3).random((n,)) * .25 + .75; fibre = np.where(warp, fib[None, :], fib[:, None])
    c = np.where(warp, .048, .024) * fibre * (.55 + .45 * h); s = np.clip(c, 0, 1) ** (1 / 2.2)
    return np.dstack([s, s, s * 1.03]), _normal_from_height(h, 2.2)
def tex_rubber(w=1024, h=512):
    """u: 1/12 of the circumference, v: outer sidewall 0-.3, tread .3-.7, inner sidewall .7-1."""
    u, v = np.meshgrid(np.arange(w) / w, np.arange(h) / h); H = np.ones((h, w))
    q = (v - .5) / .2; a = np.abs(q); tread = a < 1
    for k in range(3):  # angled shoulder slots and short sipes across the inner ribs
        c = (u * 3 + .16 * np.sin(np.clip(a, 0, 1) * 2.2) * np.sign(q) + (.5 if k == 1 else 0)) % 1; d = np.abs(c - .5) / 3
        if k == 0: H = np.where(tread & (a > .62) & (d < .012), 0, H)
        if k == 1: H = np.where(tread & (a > .27) & (a < .52) & (d < .0065), .15, H)
    side = np.minimum(v, 1 - v) / .3
    H = np.where(~tread & (side > .10) & (side < .14), .55 + .45 * (np.sin(u * TAU * 60) > 0), H)
    for r in (.22, .78, .86): H = np.where(~tread & (np.abs(side - r) < .012), .6, H)
    H = np.where(~tread & (side > .90), .5 + .5 * (np.abs((u * 24) % 1 - .5) > .12), H)
    for _ in range(2): H = (H + np.roll(H, 1, 0) + np.roll(H, -1, 0) + np.roll(H, 1, 1) + np.roll(H, -1, 1)) / 5
    return _normal_from_height(H, 1.6)

LIN = lambda h: tuple(((int(h[i:i + 2], 16) / 255 + .055) / 1.055) ** 2.4 if int(h[i:i + 2], 16) > 10 else int(h[i:i + 2], 16) / 255 / 12.92 for i in (1, 3, 5))
MATERIALS = {  # base colour (linear), metallic, roughness, extras
    'Paint': ((.8, .1, 0), .15, .34, dict(coat=1, coat_rough=.03)), 'Carbon': ((.03, .03, .032), 0, .38, dict(coat=1, coat_rough=.05, tex='carbon', nrm=.35)),
    'Glass': ((.010, .013, .015), 0, .02, dict(alpha=.52)), 'Rubber': ((.017, .017, .018), 0, .82, dict(nrm_tex='rubber', nrm=1.)),
    'Rim': ((.20, .205, .215), 1, .26, dict(coat=.6, coat_rough=.08)), 'Chrome': ((.72, .73, .75), 1, .10, {}), 'Interior': ((.016, .016, .018), 0, .58, dict(nrm_tex='grain', nrm=.22)),
    'Alcantara': ((.022, .022, .025), 0, .96, dict(nrm_tex='suede', nrm=.35)), 'Disc': ((.20, .20, .205), .75, .36, {}), 'Caliper': ((.85, .16, 0), 0, .35, dict(coat=1, coat_rough=.06)),
    'Underbody': ((.010, .010, .011), 0, .66, {}), 'Grille': ((.008, .008, .009), .2, .36, {}), 'Plate': ((.72, .72, .70), 0, .45, {}),
    'LightHead': ((.9, .93, 1), 0, .3, dict(emit=((.86, .93, 1), 6))), 'LightTail': ((.45, .004, .004), 0, .25, dict(emit=((1, .006, .004), 1.6))),
    'LightBrake': ((.40, .006, .006), 0, .22, dict(emit=((1, .012, .008), .10))), 'LightReverse': ((.75, .75, .75), 0, .2, dict(emit=((1, 1, 1), .04))),
    'LightIndicator': ((.75, .24, .02), 0, .25, dict(emit=((1, .32, .01), .06))), 'LightLens': ((.55, .58, .60), 0, .02, dict(alpha=.10)),
    'Screen': ((.004, .004, .005), 0, .12, dict(tex='screen'))}
CONTRACT_MATERIALS = [m for m in MATERIALS if m != 'Screen']
def mats(paint='#ff5a00', **over):
    """Build all materials. over: Name=dict(color=.., metallic=.., rough=.., + any extras key) to restyle one for a car."""
    imgs = {}
    def img(k):
        if k not in imgs:
            if k == 'carbon': c, n = tex_carbon(); imgs['carbon'] = _image('carbon_albedo', c, True); imgs['carbon_n'] = _image('carbon_normal', n, False)
            elif k == 'rubber': imgs[k] = _image('tyre_normal', tex_rubber(), False)
            elif k == 'grain': imgs[k] = _image('grain_normal', _normal_from_height(_tileable_noise(256, (32, 64, 128), 5), 1.6), False)
            elif k == 'suede': imgs[k] = _image('suede_normal', _normal_from_height(_tileable_noise(256, (64, 128), 9), 2.2), False)
            elif k == 'screen': imgs[k] = _image('screen', tex_screen(), True)
        return imgs[k]
    for name, (col, metal, rough, ex) in MATERIALS.items():
        ex = {**ex, **over.get(name, {})}; col = ex.get('color', col); metal = ex.get('metallic', metal); rough = ex.get('rough', rough)
        if name == 'Paint': col = LIN(paint)
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = next(x for x in nt.nodes if x.type == 'BSDF_PRINCIPLED'); I = b.inputs
        I['Base Color'].default_value = (*col, 1); I['Metallic'].default_value = metal; I['Roughness'].default_value = rough
        I['Coat Weight'].default_value = ex.get('coat', 0); I['Coat Roughness'].default_value = ex.get('coat_rough', .03)
        def tn(im): n = nt.nodes.new('ShaderNodeTexImage'); n.image = im; return n
        if ex.get('tex') == 'carbon': nt.links.new(tn(img('carbon')).outputs[0], I['Base Color']); ex['nrm_tex'] = 'carbon_n'
        if ex.get('tex') == 'screen': nt.links.new(tn(img('screen')).outputs[0], I['Emission Color']); I['Emission Strength'].default_value = 1
        if ex.get('nrm_tex'):
            q = nt.nodes.new('ShaderNodeNormalMap'); q.inputs['Strength'].default_value = ex.get('nrm', 1); nt.links.new(tn(img(ex['nrm_tex'])).outputs[0], q.inputs['Color']); nt.links.new(q.outputs[0], I['Normal'])
        if 'emit' in ex: I['Emission Color'].default_value = (*ex['emit'][0], 1); I['Emission Strength'].default_value = ex['emit'][1]
        if 'alpha' in ex: I['Alpha'].default_value = ex['alpha']; m.surface_render_method = 'BLENDED'
        m.use_backface_culling = False; m.diffuse_color = (*col, 1)

# 5x7 pixel font is enough for a dash cluster that is a few hundred pixels wide in game
def tex_screen(w=1024, h=512):
    """Left half: driver cluster (tacho arc, gear, speed). Right half: centre display (map, media, climate)."""
    im = np.zeros((h, w, 3)); im[:] = (.012, .014, .018); y, x = np.mgrid[0:h, 0:w].astype(float)
    def put(m, c, a=1.): im[:] = np.where((m * a)[..., None] > 0, im * (1 - (m * a)[..., None]) + np.array(c) * (m * a)[..., None], im)
    aa = lambda d: np.clip(.5 - d, 0, 1)
    def rect(x0, y0, x1, y1, c, r=6, a=1.):
        qx = np.abs(x - (x0 + x1) / 2) - (x1 - x0) / 2 + r; qy = np.abs(y - (y0 + y1) / 2) - (y1 - y0) / 2 + r
        put(aa(np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r), c, a)
    seg7 = {'0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abfgcd', 'N': 'efabc', '-': 'g'}
    def digit(ch, cx, cy, s, c):
        t = s * .13; w2, h2 = s * .28, s * .5
        S = dict(a=(-w2, -h2, w2, -h2 + t), d=(-w2, h2 - t, w2, h2), g=(-w2, -t / 2, w2, t / 2), f=(-w2, -h2, -w2 + t, 0), b=(w2 - t, -h2, w2, 0), e=(-w2, 0, -w2 + t, h2), c=(w2 - t, 0, w2, h2))
        for k in seg7.get(ch, ''): q = S[k]; rect(cx + q[0], cy + q[1], cx + q[2], cy + q[3], c, 1)
    cx, cy = 256, 285; r = np.hypot(x - cx, y - cy); a = (np.degrees(np.arctan2(x - cx, -(y - cy))) + 360) % 360; a = np.where(a > 180, a - 360, a)
    put(aa(np.abs(r - 196) - 13) * (np.abs(a) < 122), (.06, .07, .09)); put(aa(np.abs(r - 196) - 13) * ((a > -122) & (a < -96)), (1, .45, .05)); put(aa(np.abs(r - 196) - 13) * ((a > 92) & (a < 122)), (.75, .02, .02))
    for k in range(10):
        q = -122 + 244 * k / 9; px, py = cx + 160 * math.sin(math.radians(q)), cy - 160 * math.cos(math.radians(q)); digit(str(k), px, py, 24, (.75, .78, .82))
        put(aa(np.abs(a - q) * np.radians(1) * r - 1.6) * ((r > 183) & (r < 214)), (.9, .92, .95))
    digit('N', cx, cy - 20, 130, (1, 1, 1)); digit('0', cx, cy + 105, 60, (.8, .84, .9)); rect(40, 482, 472, 490, (.10, .12, .15)); rect(40, 482, 330, 490, (.95, .55, .1))
    for k, c in enumerate(((.1, .7, .3), (.9, .5, .05), (.2, .45, .9))): rect(40 + k * 34, 28, 62 + k * 34, 50, c, 5)
    rect(532, 20, 1004, 330, (.03, .045, .05), 14)
    for (x0, y0, x1, y1, t) in ((540, 250, 1000, 190, 7), (600, 25, 720, 325, 6), (820, 25, 860, 325, 9), (540, 90, 1000, 120, 5), (720, 190, 960, 325, 5)):
        L = math.hypot(x1 - x0, y1 - y0); q = np.clip(((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / L**2, 0, 1); m = aa(np.hypot(x - x0 - q * (x1 - x0), y - y0 - q * (y1 - y0)) - t); put(m, (.13, .16, .19))
        if t == 9: put(aa(np.hypot(x - x0 - q * (x1 - x0), y - y0 - q * (y1 - y0)) - 4) * (y > 150), (.1, .55, 1.))
    put(aa(np.hypot(x - 838, y - 170) - 11), (1, 1, 1)); put(aa(np.hypot(x - 838, y - 170) - 7), (1, .4, .05))
    for k in range(4): rect(536 + k * 120, 350, 640 + k * 120, 440, (.05, .06, .075), 12); put(aa(np.hypot(x - 588 - k * 120, y - 395) - 20) - aa(np.hypot(x - 588 - k * 120, y - 395) - 14), (.75, .8, .85))
    rect(560, 470, 980, 476, (.2, .22, .25), 3); rect(560, 470, 760, 476, (1, .45, .05), 3)
    return im[::-1] ** (1 / 1.6)  # row 0 is the bottom of a Blender image

# ───────────────────────────── objects ─────────────────────────────
def _merge_materials(p):
    """Every material on an object is a draw call. Fold the lesser of the two near-black trims into the other; far cars collapse trims further."""
    n = {}; tris = [len(f) - 2 for f in p.F]
    for m, t in zip(p.M, tris): n[m] = n.get(m, 0) + t
    mp = {}
    if LOD: mp = {'Chrome': 'Rim' if 'Rim' in n else 'Grille', 'Alcantara': 'Interior', 'Screen': 'Interior', 'Underbody': 'Grille', 'Plate': 'Plate'}
    elif 'Grille' in n and 'Underbody' in n: a, b = ('Grille', 'Underbody') if 'Paint' in n else sorted(('Grille', 'Underbody'), key=n.get); mp = {a: b}  # matt on painted panels, or their shut lines would glint
    for m, t in n.items():
        if m in ('Carbon', 'Paint', 'Interior') and t < (60 if LOD else 0) and 'Grille' in mp.values(): mp[m] = 'Grille'
    return Part(p.V, p.F, [mp.get(m, m) for m in p.M], p.N, p.UV) if mp else p
def emit(name, part, origin=(0, 0, 0), parent=None):
    """Create the exported object. origin is where its pivot sits; vertices are given in car space."""
    o = np.asarray(origin, float); part = _merge_materials(part); me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in part.V - o], [], part.F); used = list(dict.fromkeys(part.M))
    for m in used: me.materials.append(bpy.data.materials.get(m) or bpy.data.materials.new(m))
    mi = {m: i for i, m in enumerate(used)}; me.polygons.foreach_set('material_index', np.array([mi[m] for m in part.M], np.int32))
    me.uv_layers.new(name='UVMap').data.foreach_set('uv', part.UV.astype(np.float32).ravel()); me.shade_smooth()
    if len(me.loops) != len(part.N): raise RuntimeError(f'{name}: degenerate faces were dropped')
    me.normals_split_custom_set([tuple(n) for n in part.N]); me.update()
    ob = bpy.data.objects.new(name, me); ob.location = o; bpy.context.scene.collection.objects.link(ob)
    if parent: ob.parent = parent; ob.matrix_parent_inverse = parent.matrix_world.inverted()
    return ob
def empty(name, loc):
    ob = bpy.data.objects.new(name, None); ob.empty_display_size = .1; ob.location = loc; bpy.context.scene.collection.objects.link(ob); return ob
def pair(name, part, origin):
    """Emit name_L from a left-side part and its mirror as name_R."""
    a = emit(name + '_L', part, origin); b = emit(name + '_R', part.mirror(), (-origin[0], origin[1], origin[2])); return a, b

# ───────────────────────────── preview rig ─────────────────────────────
def environment(kind='studio', w=1024, h=512):
    """Equirectangular light setups. studio: overhead softbox + side strips; zebra: hard stripes for judging surface continuity; sun: open sky."""
    el = (np.arange(h) + .5) / h * math.pi - math.pi / 2; az = (np.arange(w) + .5) / w * TAU - math.pi; A, E = np.meshgrid(az, el); d = np.stack([np.cos(E) * np.cos(A), np.cos(E) * np.sin(A), np.sin(E)], -1)
    if kind == 'zebra': c = (np.sin(E * 2 * 14) > 0).astype(float)[..., None] * [2.2, 2.2, 2.2] * (E > -.3)[..., None]
    elif kind == 'sun':
        k = np.clip(np.sin(E), 0, 1)[..., None]; c = (np.array([.62, .74, .92]) * (1 - k) + np.array([.16, .30, .62]) * k) * 1.25; g = np.array([.17, .165, .155]); c = np.where((E < 0)[..., None], g, c)
        s = unit(np.array([-.55, -.6, .72])); c = c + np.exp((d @ s - 1) * 2600)[..., None] * np.array([1, .94, .82]) * 1500
    else:
        soft = lambda x, a, b, s: smooth(a - s, a + s, x) * (1 - smooth(b - s, b + s, x)); c = np.zeros((h, w, 3)) + .07 + .13 * smooth(-.1, .9, E)[..., None]
        z = np.maximum(d[..., 2], .05); px, py = d[..., 0] / z, d[..., 1] / z  # softbox on a ceiling plane
        c += ((soft(px, -.30, .30, .035) + .8 * soft(np.abs(px), 1.0, 1.5, .06)) * soft(py, -2.4, 2.4, .12) * (d[..., 2] > .06))[..., None] * np.array([1, .985, .96]) * 3.2
        for s in (1, -1): c += (soft(E, .16, .40, .03) * soft(np.abs(A - (0 if s > 0 else 0)) if s > 0 else np.pi - np.abs(A), -1, .95, .10))[..., None] * np.array([.93, .97, 1]) * (2.6 if s > 0 else 1.7)
        c += (soft(E, .05, .55, .1) * (bump(A, -math.pi / 2, .25) + bump(A, math.pi / 2, .25) * .8))[..., None] * 1.0
        c = np.where((E < 0)[..., None], .035, c)
    im = bpy.data.images.new('env', w, h, float_buffer=True); im.pixels.foreach_set(np.dstack([c, np.ones((h, w))]).astype(np.float32).ravel()); im.pack()
    wo = bpy.data.worlds.new('w'); bpy.context.scene.world = wo; wo.use_nodes = True; nt = wo.node_tree; bg = next(n for n in nt.nodes if n.type == 'BACKGROUND'); t = nt.nodes.new('ShaderNodeTexEnvironment'); t.image = im; nt.links.new(t.outputs[0], bg.inputs[0])
def views(s):
    """Named cameras: (location, target, focal length mm on a 36 mm sensor)."""
    H = s.height
    return {'front34': ((4.1, -5.5, 1.15), (.0, -.22, .50), 50), 'rear34': ((3.9, 5.5, 1.35), (0, .16, .52), 50), 'side': ((11, s.front + s.length / 2, .75), (0, s.front + s.length / 2, .60), 72), 'front': ((0, -10.5, .95), (0, 0, .58), 105), 'rear': ((0, 10.5, 1.05), (0, 0, .60), 105),
            'top': ((0.001, s.front + s.length / 2, 12), (0, s.front + s.length / 2, 0), 78), 'high34': ((-3.6, -4.2, 3.1), (0, -.1, .45), 50), 'rearhigh': ((-2.6, 4.6, 2.7), (0, .5, .6), 48),
            'wheel': ((2.3, s.axF - .55, .55), (.8, s.axF, .36), 60), 'wheelr': ((2.4, s.axR + .75, .6), (.8, s.axR, .38), 60), 'lamp': ((1.7, s.front - 1.25, .85), (.55, s.front + .45, .48), 70), 'tail': ((1.35, s.rear + 1.7, .95), (.35, s.rear - .1, .62), 60), 'flank': ((3.0, .9, .85), (.8, .45, .52), 45), 'cockpit': 'Cam_Cockpit', 'low34': ((-2.9, -4.6, .38), (0, -.4, .52), 45)}
def setup_render(engine='cycles', res=(1200, 675), samples=48, light='studio', floor=True):
    sc = bpy.context.scene; r = sc.render; r.resolution_x, r.resolution_y = res; r.resolution_percentage = 100; r.image_settings.file_format = 'PNG'; r.film_transparent = False
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'; sc.view_settings.exposure = .1
    if engine == 'cycles':
        r.engine = 'CYCLES'; p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'METAL'; p.get_devices()
        for d in p.devices: d.use = d.type == 'METAL'
        c = sc.cycles; c.device = 'GPU'; c.samples = samples; c.use_denoising = True; c.max_bounces = 7; c.transparent_max_bounces = 12; c.use_adaptive_sampling = True; c.adaptive_threshold = .03; c.caustics_reflective = False; r.use_persistent_data = True
    else:
        r.engine = 'BLENDER_EEVEE'; e = sc.eevee; e.taa_render_samples = samples; e.use_raytracing = True
    environment(light)
    if floor and not bpy.data.objects.get('_floor'):
        me = bpy.data.meshes.new('_floor'); me.from_pydata([(-600, -600, 0), (600, -600, 0), (600, 600, 0), (-600, 600, 0)], [], [(0, 1, 2, 3)]); o = bpy.data.objects.new('_floor', me); sc.collection.objects.link(o)
        m = bpy.data.materials.new('_floor'); m.use_nodes = True; b = next(x for x in m.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'); b.inputs['Base Color'].default_value = (.045, .046, .05, 1); b.inputs['Roughness'].default_value = .32; me.materials.append(m)
def shoot(s, names, out, prefix='', sheet=None):
    """Render named views (or 'x,y,z,tx,ty,tz,lens' strings) to out/prefix<name>.png; sheet joins them into one image."""
    sc = bpy.context.scene; cd = bpy.data.cameras.new('c'); cam = bpy.data.objects.new('_cam', cd); sc.collection.objects.link(cam); sc.camera = cam; cd.clip_start = .02; V = views(s); files = []
    for i, n in enumerate(names):
        q = V.get(n) or [float(k) for k in n.split(':')]
        if q == 'Cam_Cockpit': loc = bpy.data.objects['Cam_Cockpit'].location; tgt = loc + Vector((-.02, -1, -.16)); lens = 20
        elif isinstance(q, list): loc, tgt, lens = q[:3], q[3:6], q[6] if len(q) > 6 else 50; n = f'v{i}'
        else: loc, tgt, lens = q
        cam.location = loc; d = Vector(tgt) - Vector(loc); cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler(); cd.lens = lens
        f = os.path.join(out, prefix + n + '.png'); sc.render.filepath = f; bpy.ops.render.render(write_still=True); files.append(f); log('rendered', n)
    if sheet:
        ims = []
        for f in files:
            im = bpy.data.images.load(f, check_existing=False); w, h = im.size; a = np.zeros(w * h * 4, np.float32); im.pixels.foreach_get(a); ims.append(a.reshape(h, w, 4)); bpy.data.images.remove(im)
        c = 2 if len(ims) > 1 else 1; rows = [np.hstack((ims[i:i + c] + [np.zeros_like(ims[0])] * c)[:c]) for i in range(0, len(ims), c)][::-1]; a = np.vstack(rows)
        im = bpy.data.images.new('sheet', a.shape[1], a.shape[0], alpha=False); im.pixels.foreach_set(a.ravel()); im.filepath_raw = sheet; im.file_format = 'PNG'; im.save(); log('sheet', sheet)
def zebra_paint():
    for m in bpy.data.materials:
        if m.name in ('Paint', 'Carbon'):
            b = next(x for x in m.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'); [m.node_tree.links.remove(l) for l in list(m.node_tree.links) if l.to_node == b]; b.inputs['Base Color'].default_value = (.6, .6, .6, 1); b.inputs['Metallic'].default_value = 1; b.inputs['Roughness'].default_value = .03

def plot_hull(h, f, ax=1, ay=2, size=(1600, 800)):
    """Debug aid: draw the cage lines of a Hull projected on two axes to a PNG (sections in grey, feature lines coloured)."""
    w, hh = size; a = np.ones((hh, w, 4), np.float32); P = [g for g in h.G] + [g for g in h.H]; Q = np.vstack(P)[:, [ax, ay]]; lo, hi = Q.min(0), Q.max(0); k = min((w - 40) / (hi[0] - lo[0]), (hh - 40) / (hi[1] - lo[1]))
    def seg(p, q, c):
        p, q = (np.array(p) - lo) * k + 20, (np.array(q) - lo) * k + 20; n = int(np.abs(q - p).max()) + 1
        for t in np.linspace(0, 1, n): i, j = (p + (q - p) * t).astype(int); a[min(j, hh - 1), min(i, w - 1), :3] = c
    for i, g in enumerate(P):
        for p, q in zip(g[:-1], g[1:]): seg(p[[ax, ay]], q[[ax, ay]], [(.8, 0, 0), (0, .5, 0), (0, 0, .9), (.8, .5, 0), (.6, 0, .7), (0, .6, .7), (0, 0, 0)][i % 7])
    for A in (h.G, np.concatenate([h.G[-1:, len(h.top):len(h.top) + h.H.shape[1]], h.H])):
        for u, v in zip(A[:-1], A[1:]):
            for p, q in zip(u, v): seg(p[[ax, ay]], q[[ax, ay]], (.7, .7, .7))
    im = bpy.data.images.new('plot', w, hh); im.pixels.foreach_set(a.ravel()); im.filepath_raw = f; im.file_format = 'PNG'; im.save()

# ───────────────────────────── contract & export ─────────────────────────────
LR, FR4 = ('L', 'R'), ('FL', 'FR', 'RL', 'RR')
REQUIRED = ['Body', 'Bumper_F', 'Bumper_R', 'Interior', 'SteeringWheel', 'Glass_Windshield', 'Glass_Rear', 'Cam_Cockpit', 'Cam_Hood'] + [f'{n}_{s}' for n in ('Door', 'Mirror', 'Glass_Side', 'Light_Head', 'Light_Tail', 'Light_Brake', 'Light_Reverse', 'Light_Indicator_F', 'Light_Indicator_R', 'Exhaust') for s in LR] + [f'{n}_{w}' for n in ('Wheel', 'Caliper') for w in FR4]
REQUIRED = [re.sub(r'(Light_Indicator_[FR])_([LR])', r'\1\2', n) for n in REQUIRED]
def car_objects(): return [o for o in bpy.data.objects if not o.name.startswith('_')]
def tri_count(o): return sum(len(p.vertices) - 2 for p in o.data.polygons) if o.type == 'MESH' else 0
def bounds(names=None, skip=()):
    lo, hi = np.full(3, 1e9), np.full(3, -1e9)
    for o in car_objects():
        if o.type != 'MESH' or (names and o.name not in names) or o.name.startswith(tuple(skip) or ('\0',)): continue
        v = np.zeros(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get('co', v); v = v.reshape(-1, 3) + np.array(o.location); lo, hi = np.minimum(lo, v.min(0)), np.maximum(hi, v.max(0))
    return lo, hi
def validate(s, strict=True):
    """Check the node contract, materials, dimensions and hub positions. Returns the list of problems."""
    obs = {o.name: o for o in car_objects()}; bad = [f'missing {n}' for n in REQUIRED if n not in obs]
    if not any(n.startswith('Roof') for n in obs): bad.append('missing Roof*')
    for n, o in obs.items():
        if tuple(round(q, 6) for q in o.scale) != (1, 1, 1) or any(abs(q) > 1e-6 for q in o.rotation_euler) and n != 'SteeringWheel': bad.append(f'{n}: transforms not applied')
        if o.type == 'MESH':
            if not len(o.data.polygons): bad.append(f'{n}: empty mesh')
            bad += [f'{n}: material {m.name if m else None} is outside the contract' for m in o.data.materials if not m or m.name not in MATERIALS]
    lo, hi = bounds(skip=('Mirror',)); d = hi - lo
    for lab, got, want in (('width', d[0], max(s.width, s.trackF + s.widthF, s.trackR + s.widthR)), ('length', d[1], s.length), ('height', hi[2], s.height), ('front', lo[1], s.front)):
        if abs(got - want) > .006: bad.append(f'{lab} is {got:.3f}, spec says {want:.3f}')
    for i, w in enumerate(FR4):
        want = np.array([(s.trackF if i < 2 else s.trackR) / 2 * (1 if i % 2 == 0 else -1), s.axF if i < 2 else s.axR, s.radiusF if i < 2 else s.radiusR])
        for k in ('Wheel_', 'Caliper_'):
            if k + w in obs and np.abs(np.array(obs[k + w].location) - want).max() > 1e-4: bad.append(f'{k + w}: hub at {tuple(obs[k + w].location)}, want {want}')
    tris = sum(tri_count(o) for o in obs.values())
    if tris > (18000 if LOD else 72000 if MID else 220000): bad.append(f'{tris} triangles, over budget')
    log('triangles', tris, {k: v for k, v in sorted(((n, tri_count(o)) for n, o in obs.items()), key=lambda q: -q[1])[:14]})
    log('bounds', np.round(lo, 3).tolist(), np.round(hi, 3).tolist())
    for b in bad: log('CONTRACT', b)
    return bad
def write_glb(path_):
    bpy.ops.object.select_all(action='DESELECT')
    for o in car_objects(): o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path_, export_format='GLB', use_selection=True, export_apply=True, export_yup=True, export_attributes=False, export_image_format='WEBP', export_image_quality=88, export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False)
    log('wrote', path_, round(os.path.getsize(path_) / 1e6, 2), 'MB')
def squeeze(budget=17600, protect=('Wheel', 'Hood', 'Door', 'Wing', 'Glass_Windshield', 'Glass_Rear', 'Bumper_F', 'Light_Tail', 'Mirror'), weak=('Interior', 'SteeringWheel')):
    """Bring a LOD build under budget by decimating what is still dense; `protect` prefixes are left as built, `weak` ones pay first."""
    obs = [o for o in car_objects() if o.type == 'MESH']; n = {o.name: tri_count(o) for o in obs}; free = [o for o in obs if not o.name.startswith(protect)]
    w = {o.name: (.45 if o.name.startswith(weak) else 1.) * n[o.name] ** .6 * max(o.dimensions) ** .7 for o in free}; left, pool, tgt = budget - sum(n[o.name] for o in obs if o not in free), dict(w), {}
    while pool:  # water-fill: small meshes that need less than their share give the rest back
        tot = sum(pool.values()); full = [k for k in pool if n[k] <= left * pool[k] / tot]
        if not full: tgt.update({k: left * v / tot for k, v in pool.items()}); break
        for k in full: tgt[k] = n[k]; left -= n[k]; del pool[k]
    for o in free:
        if tgt[o.name] >= n[o.name]: continue
        md = o.modifiers.new('d', 'DECIMATE'); md.ratio = max(tgt[o.name] / n[o.name], .02)
        e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()); me = bpy.data.meshes.new_from_object(e); o.modifiers.clear(); a = me.attributes.get('custom_normal')
        if a: me.attributes.remove(a)
        me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(45)); old = o.data; o.data = me; bpy.data.meshes.remove(old)
    log('lod triangles', sum(n.values()), '->', sum(tri_count(o) for o in obs), {o.name: tri_count(o) for o in obs if tri_count(o) > 350})
def thin_out(budget=70000, weak=('Caliper', 'Exhaust', 'Glass_Side')):
    """Decimate the full build to `budget` and give every corner the normal of the original surface under it."""
    obs = [o for o in car_objects() if o.type == 'MESH']; n = {o.name: tri_count(o) for o in obs}
    # big calm panels need their share least for shape and most for the outline; what is small, dense and dark pays first
    w = {o.name: (.4 if o.name.startswith(weak) else 1.25 if o.name.startswith('Wheel') else 1.) * n[o.name] ** .72 * max(o.dimensions) ** .35 for o in obs}; left, pool, tgt = budget, dict(w), {}
    while pool:
        tot = sum(pool.values()); full = [k for k in pool if n[k] <= left * pool[k] / tot]
        if not full: tgt.update({k: left * v / tot for k, v in pool.items()}); break
        for k in full: tgt[k] = n[k]; left -= n[k]; del pool[k]
    for o in obs:
        if tgt[o.name] >= n[o.name]: continue
        src = o.data; src.calc_loop_triangles(); V = np.zeros(len(src.vertices) * 3); src.vertices.foreach_get('co', V); V = V.reshape(-1, 3); CN = np.zeros(len(src.loops) * 3); src.corner_normals.foreach_get('vector', CN); CN = CN.reshape(-1, 3)
        TV = [tuple(t.vertices) for t in src.loop_triangles]; TL = [tuple(t.loops) for t in src.loop_triangles]; bvh = BVHTree.FromPolygons([tuple(p) for p in V], TV)
        md = o.modifiers.new('d', 'DECIMATE'); md.ratio = max(tgt[o.name] / n[o.name], .02); md.use_collapse_triangulate = True
        me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); o.modifiers.clear(); a = me.attributes.get('custom_normal')
        if a: me.attributes.remove(a)
        for v in me.vertices:  # collapsing can throw a corner far off; back to the surface it came from
            hit, _, _, dist = bvh.find_nearest(v.co)
            if dist > .004: v.co = hit
        me.shade_smooth(); me.update(); out = [(0, 0, 1)] * len(me.loops)
        for p in me.polygons:
            c = np.array(p.center); fn = np.array(p.normal)
            for li in p.loop_indices:
                q = np.array(me.vertices[me.loops[li].vertex_index].co); q = q + (c - q) * .12  # a little inside the face, to stay on its side of an edge
                hit, _, i, _ = bvh.find_nearest(Vector(q)); h = np.array(hit); ls = TL[i]; k = 1 / (((V[list(TV[i])] - h) ** 2).sum(1) + 1e-12); m = (k / k.sum()) @ CN[list(ls)]; l = np.linalg.norm(m)
                m = m / l if l > 1e-6 else fn; out[li] = tuple(m if m @ fn > .2 else fn)
        # corners that meet in a point and agree to within some 20 degrees share one normal, and with it one vertex on the graphics card
        at = {}
        for li, l in enumerate(me.loops): at.setdefault(l.vertex_index, []).append(li)
        for ls in at.values():
            groups = []
            for li in ls:
                v = np.array(out[li])
                for g in groups:
                    if g[0] @ v > .94 * np.linalg.norm(g[0]): g[0] = g[0] + v; g[1].append(li); break
                else: groups.append([v, [li]])
            for m, members in groups:
                m = tuple(m / np.linalg.norm(m))
                for li in members: out[li] = m
        me.normals_split_custom_set(out); me.update(); o.data = me; bpy.data.meshes.remove(src)
    log('mid triangles', sum(n.values()), '->', sum(tri_count(o) for o in obs), {o.name: f'{n[o.name]}>{tri_count(o)}' for o in obs if n[o.name] > 3000})
def options():
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []; o = dict(views='', res='1200x675', engine='eevee', samples='48', light='studio', sheet='', out='', prefix='', stage='', export=False, blend='', lod=False, mid=False); i = 0
    while i < len(a):
        k = a[i].lstrip('-')
        if k in ('export', 'lod', 'mid'): o[k] = True; i += 1
        else: o[k] = a[i + 1]; i += 2
    return o
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
def finish(s, o=None):
    """Validate, render, export according to the command line."""
    o = o or options()
    if LOD: squeeze()
    if MID: thin_out()
    bad = validate(s)
    if o['blend']: bpy.ops.wm.save_as_mainfile(filepath=o['blend'])
    if o['views']:
        if o['light'] == 'zebra': zebra_paint()
        setup_render(o['engine'], tuple(int(q) for q in o['res'].split('x')), int(o['samples']), o['light']); out = o['out'] or SHOTS; os.makedirs(out, exist_ok=True); shoot(s, o['views'].split(','), out, o['prefix'], o['sheet'])
    if o['export']:
        if bad: raise SystemExit('contract violations, not exporting: ' + '; '.join(bad))
        write_glb(os.path.join(MODELS, s.id + ('_lod1' if LOD else '_mid' if MID else '') + '.glb'))
