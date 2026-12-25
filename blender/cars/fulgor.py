"""FULGOR VX-12. Run: blender -b --python-exit-code 1 -P blender/cars/fulgor.py -- --views front34 [--export]

The body is not a kit Hull: subdivision rounds everything it touches, and this car is made of taut facets. Shell (below) stretches a crowned
strip between neighbouring feature lines and joins the strips with a fillet whose radius is given per line and may change along the car, so a
crease can start as a knife edge and dissolve into a soft shoulder. Everything downstream (clip, hem, split_panels, ..) is the kit's."""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
from kit import _from_mesh

O = options(); reset(); s = spec('fulgor')
mats(s.paint, Rim=dict(color=(.175, .172, .168), rough=.28), Caliper=dict(color=(.62, .30, .0)))
F, R = s.axF, s.axR   # axle stations, -1.3895 / +1.3895

# ───────────────────────────── surface builder ─────────────────────────────
class Plan:
    """Plan-view outline from nose centre to tail centre; t = y along the flank, yF - 1 .. yF round the nose, yR .. yR + 1 round the tail."""
    def __init__(s, pts, yF, yR):
        p = np.array(pts, float); s.yF, s.yR = yF, yR; full = np.vstack([(-p[1:4][::-1]) * [1, -1], p, (-p[-4:-1][::-1]) * [1, -1]])
        k = np.r_[0, np.cumsum(np.linalg.norm(np.diff(full, axis=0), axis=1))]; q = Curve([(a, tuple(b)) for a, b in zip(k, full)])(np.linspace(k[3], k[-4], 6000)); q[0, 0] = q[-1, 0] = 0
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]; i, j = np.argmax(q[:, 1] >= yF), len(q) - 1 - np.argmax(q[::-1, 1] <= yR)
        t = q[:, 1].copy(); t[:i] = yF - 1 + arc[:i] / arc[i]; t[j:] = yR + (arc[j:] - arc[j]) / (arc[-1] - arc[j]); s.t = np.maximum.accumulate(t + np.arange(len(t)) * 1e-12)
        g = unit(np.gradient(q, axis=0)); s.q, s.n = q, np.c_[-g[:, 1], g[:, 0]]; s.n[0], s.n[-1] = [0, 1], [0, -1]
    def __call__(s, t):
        t = np.asarray(t, float); return np.c_[np.interp(t, s.t, s.q[:, 0]), np.interp(t, s.t, s.q[:, 1])], unit(np.c_[np.interp(t, s.t, s.n[:, 0]), np.interp(t, s.t, s.n[:, 1])])

class Rib:
    """Feature line. fn(t) -> (n, 3). r: fillet run-out in metres on both sides of the line (.004 = knife). c: crown of the strip that starts here."""
    def __init__(s, name, fn, r=.005, c=.0): s.name, s.fn, s.r, s.c = name, fn, Curve(r, True), Curve(c, True)
def inset(plan, a, z, y=0.):
    a, z, y = Curve(a), Curve(z), Curve(y)
    def f(t): q, n = plan(t); p = np.c_[q + n * a(t)[:, None], z(t)]; p[:, 1] += y(t); p[(t <= plan.t[0] + 1e-9) | (t >= plan.t[-1] - 1e-9), 0] = 0; return p
    return f
def space(knots):
    """Line through 3D knots [(t, (x, y, z))], mirrored about both ends so that it crosses the centre line square."""
    k = [(t, tuple(p)) for t, p in knots]; flip = lambda q, t0: (2 * t0 - q[0], (-q[1][0], *q[1][1:])); c = Curve([flip(q, k[0][0]) for q in k[1:3]] + k + [flip(q, k[-1][0]) for q in k[-3:-1]]); return lambda t: c(np.asarray(t, float))

class Shell:
    def __init__(s, side, top, tF, tR, wF, wR, blend=.9, du=.044, dw=.05, knob=(.010, .010), nose_n=None):
        """side: Ribs bottom to top, the last one is the crest where the top patch starts. top: [(name, [(y, x, z)..], r, c)..] towards x = 0.
        wF, wR: where each top line meets the crest round nose and tail (0 = corner, 1 = centre)."""
        s.side, s.tF, s.tR, s.blend = side, tF, tR, blend; s.wF, s.wR = np.r_[0, wF], np.r_[0, wR]; s.nt = len(top)
        if LOD: du, dw = max(du * 2.6, .11), max(dw * 1.3, .065)
        crest = side[-1].fn; s.crest = crest; s.top = []
        s.y0, s.y1 = crest(np.array([tF]))[0, 1], crest(np.array([tR]))[0, 1]; s.ends = []
        for j, (nm, k, r, c) in enumerate(top):
            e0, e1 = crest(np.array([tF - s.wF[j + 1]]))[0], crest(np.array([tR + s.wR[j + 1]]))[0]; k = [q for q in k if e0[1] + .02 < q[0] < e1[1] - .02]
            s.ends.append((e0[1], e1[1])); s.top.append((nm, Curve([(e0[1], (e0[0], e0[2]))] + [(q[0], (q[1], q[2])) for q in k] + [(e1[1], (e1[0], e1[2]))]), Curve(r, True), Curve(c, True)))
        L = len(side); n = max(4, int(math.ceil((tR - tF) / du))); st = np.linspace(tF, tR, n + 1); st = np.r_[tF + knob[0], st[1:-1], tR - knob[1]]; s.st = st
        def wd(a, b, t): return np.maximum(np.linalg.norm(b(t) - a(t), axis=1), 1e-5)
        # top grid -------------------------------------------------------------
        cols, fq = [], []
        for j in range(s.nt):
            w = np.linalg.norm(s.line(j, st) - s.line(j - 1, st), axis=1); k = max(1, int(math.ceil(np.percentile(w, 85) / dw))); last = j == s.nt - 1
            r0 = (side[-1].r if j == 0 else s.top[j - 1][2])(st); r1 = np.zeros_like(st) if last else s.top[j][2](st); f0, f1 = np.minimum(r0 / w, .42), 1 - np.minimum(r1 / w, .42)
            if LOD: f0, f1 = f0 * 0, f1 * 0 + 1
            cols.append([(j, f0 + (f1 - f0) * i / k) for i in range(k + 1)])
        rows = []  # each: (P, N, v)
        for j, c in enumerate(cols):
            for i, (jj, f) in enumerate(c):
                P, N = s.topN(jj, st, f); rows.append((P, N, L - 1 + jj + f, (jj + f, jj)))
            if j < s.nt - 1:
                fa, fb = c[-1][1], cols[j + 1][0][1]; a, b = rows[-1], s.topN(j + 1, st, fb); C = s.line(j, st); at_ = np.full(len(st), j + 1.); lv = np.full(len(st), L + j + 0.)
                if LOD: rows.append((C, unit(a[1] + b[1]), lv, (at_, j)))
                else: rows += [(s.bez(a[0], C, b[0], q), unit(a[1] * (1 - q) + b[1] * q), lv, (j + fa + (1 - fa + fb) * q, j)) for q in s.fil(s.top[j][2])]
        if LOD:  # neighbouring strips share their boundary row
            keep, k = [], 0
            for j, c in enumerate(cols):
                n_ = len(c); block = rows[k:k + n_]; k += n_
                if j < s.nt - 1: keep += block[:-1] + ([] if j else []) ; extra = rows[k]; k += 1; keep.append(extra)
                else: keep += block
                if j: del keep[-(len(block) + (1 if j < s.nt - 1 else 0))]
            rows = keep
        Pt = np.array([r[0] for r in rows]); Nt = np.array([r[1] for r in rows]); vt = np.array([r[2] for r in rows]); q0 = np.array([r[3][0][0] for r in rows]); q1 = np.array([r[3][0][-1] for r in rows]); nq = len(rows)
        wa = np.interp(q0, np.arange(s.nt + 1), s.wF); wb = np.interp(q1, np.arange(s.nt + 1), s.wR); wa[0] = wb[0] = 0; wa[-1] = wb[-1] = 1
        loop = [(q, 0) for q in range(nq - 1, -1, -1)] + [(0, i) for i in range(1, len(st) - 1)] + [(q, len(st) - 1) for q in range(nq)]
        T = np.r_[(tF - wa)[::-1], st[1:-1], tR + wb]; s.T = T
        # side grid ------------------------------------------------------------
        srows = []
        for k in range(L - 1):
            a, b = side[k], side[k + 1]; w = wd(a.fn, b.fn, T); m = max(1, int(math.ceil(np.percentile(w, 80) / dw)))
            f0 = np.zeros_like(T) if k == 0 else np.minimum(a.r(T) / w, .42); f1 = 1 - np.minimum(b.r(T) / w, .42)
            if LOD: f0, f1 = f0 * 0, f1 * 0 + 1
            block = [(*s.sideN(k, T, f0 + (f1 - f0) * i / m), k + f0 + (f1 - f0) * i / m) for i in range(m + 1)]
            if k:
                p, C = srows[-1], a.fn(T)
                if LOD: srows[-1] = (C, unit(p[1] + block[0][1]), np.full(len(T), float(k))); block = block[1:]
                else:
                    for q in s.fil(a.r): srows.append((s.bez(p[0], C, block[0][0], q), unit(p[1] * (1 - q) + block[0][1] * q), np.full(len(T), float(k))))
            srows += block
        A = srows[-1]; C = crest(T); B = (np.array([Pt[l] for l in loop]), np.array([Nt[l] for l in loop]))
        if LOD: srows[-1] = (C, unit(A[1] + B[1]), np.full(len(T), L - 1.))
        else:
            for q in s.fil(side[-1].r): srows.append((s.bez(A[0], C, B[0], q), unit(A[1] * (1 - q) + B[1] * q), np.full(len(T), L - 1.)))
        # assemble -------------------------------------------------------------
        nT = len(T); ns = len(srows); V = [r[0] for r in srows]; N = [r[1] for r in srows]; t = [T] * ns; v = [r[2] for r in srows]; F_ = []; b0 = ns * nT; tid = b0 + np.arange(nq * len(st)).reshape(nq, len(st))
        if LOD:
            for i, l in enumerate(loop): tid[l] = (ns - 1) * nT + i
        g = [np.arange(nT) + r * nT for r in range(ns)] + ([] if LOD else [np.array([tid[l] for l in loop])])
        for a, b in zip(g[:-1], g[1:]): F_ += [(a[i], a[i + 1], b[i + 1], b[i]) for i in range(nT - 1)]
        for q in range(nq - 1): F_ += [(tid[q, i], tid[q, i + 1], tid[q + 1, i + 1], tid[q + 1, i]) for i in range(len(st) - 1)]
        V = np.vstack(V + [Pt.reshape(-1, 3)]); N = np.vstack(N + [Nt.reshape(-1, 3)]); t = np.r_[tuple(t) + (np.tile(st, nq),)]; v = np.r_[tuple(v) + (vt.ravel(),)]
        V[np.abs(V[:, 0]) < 1e-4, 0] = 0; N[V[:, 0] == 0, 0] = 0; S = Surf(V, [tuple(int(q) for q in f) for f in F_], unit(N), t, v); s.S = S.compact()
        log('shell', len(s.S.F), 'quads', nT, 'columns', ns + nq, 'rows')
    @staticmethod
    def bez(a, c, b, q): return a * (1 - q) ** 2 + c * 2 * q * (1 - q) + b * q * q
    @staticmethod
    def fil(r):
        m = r.v.max(); return [.5] if m < .012 or LOD else [1 / 3, 2 / 3] if m < .03 else [.2, .4, .6, .8]
    def line(s, j, st):
        """Top line j (-1 = crest) at stations st. Stations lean with the nose and tail so that every line starts and ends on the crest."""
        if j < 0: return s.crest(st)
        nm, c, _, _ = s.top[j]; e0, e1 = s.ends[j]; y = s.crest(st)[:, 1]
        yy = y + (e0 - s.y0) * np.clip(1 - (y - s.y0) / s.blend, 0, 1) ** 2 + (e1 - s.y1) * np.clip(1 - (s.y1 - y) / s.blend, 0, 1) ** 2
        q = c(yy); return np.c_[q[:, 0] if j < s.nt - 1 else q[:, 0] * 0, yy, q[:, 1]]
    def ruled(s, j, st, f): a, b = s.line(j - 1, st), s.line(j, st); return a + (b - a) * f[:, None]
    def crowned(s, base, c, f, t):
        e = 1e-3; P = base(t, f); d1 = base(t + e, f) - base(t - e, f); d2 = base(t, np.minimum(f + e, 1)) - base(t, np.maximum(f - e, 0)); return P + unit(np.cross(d1, d2)) * (c(t) * 4 * f * (1 - f))[:, None]
    def normal(s, g, t, f):
        e = 5e-4; d1 = g(t + e, f) - g(t - e, f); d2 = g(t, np.minimum(f + e, 1)) - g(t, np.maximum(f - e, 0)); return unit(np.cross(d1, d2))
    def topP(s, j, st, f):
        c = side_c = s.side[-1].c if j == 0 else s.top[j - 1][3]; P = s.crowned(lambda t, q: s.ruled(j, t, q), c, f, st)
        for t0, w, d in ((s.tF, s.wF, -1), (s.tR, s.wR, 1)):  # settle onto the crest curve at both ends
            k = np.clip(1 - np.abs(st - t0) / .5, 0, 1) ** 3
            if (k > 0).any(): te = np.full(len(st), t0); P = P + (s.crest(t0 + d * (w[j] + (w[j + 1] - w[j]) * f)) - s.crowned(lambda t, q: s.ruled(j, t, q), c, f, te)) * k[:, None]
        return P
    def topN(s, j, st, f): g = lambda t, q: s.topP(j, t, q); return s.topP(j, st, f), s.normal(g, st, f)
    def sideP(s, k, t, f): a, b = s.side[k], s.side[k + 1]; return s.crowned(lambda q, h: a.fn(q) + (b.fn(q) - a.fn(q)) * h[:, None], a.c, f, t)
    def sideN(s, k, t, f): g = lambda q, h: s.sideP(k, q, h); return s.sideP(k, t, f), s.normal(g, t, f)

# ───────────────────────────── the wedge ─────────────────────────────
yF, yR = -2.00, 2.12; NC, TC = yF - 1, yR + 1
PLAN = Plan([(0, s.front), (.24, -2.474), (.50, -2.400), (.75, -2.292), (.872, -2.180), (.942, -2.00), (.975, -1.78), (.991, -1.58), (.995, F), (.985, -1.12), (.962, -.80), (.944, -.45), (.936, -.1), (.944, .3), (.968, .7), (.998, 1.05), (s.hw, R), (1.012, 1.72), (.984, 2.00), (.950, 2.185), (.918, 2.258), (.850, 2.306), (.60, 2.366), (.30, 2.418), (0, s.rear)], yF, yR)
SIDE = [  # bottom to top. rocker, char and crest are the knife creases; scoop is the hollow between them that feeds the side intake
    Rib('floor', inset(PLAN, [(NC, .05), (yF, .05), (F, .06), (.6, .06), (R, .07), (yR, .15), (TC, .24)], [(NC, .120), (F, .115), (.6, .115), (R, .16), (1.8, .285), (yR, .385), (TC, .415)])),
    Rib('sill', inset(PLAN, [(NC, 0), (yF, 0), (F, .01), (-.4, .022), (.6, .016), (R, .02), (yR, .07), (TC, .13)], [(NC, .160), (yF, .165), (F, .17), (-.4, .160), (.6, .17), (R, .24), (1.8, .365), (yR, .450), (TC, .478)]), .004),
    Rib('rocker', inset(PLAN, [(NC, .025), (yF, .008), (F, 0), (-.9, .012), (-.4, .006), (.1, 0), (.6, -.004), (R, 0), (yR, .022), (TC, .035)], [(NC, .205), (yF, .225), (F, .26), (-.9, .235), (-.4, .225), (.1, .225), (.6, .24), (1.0, .28), (R, .35), (1.8, .452), (yR, .532), (TC, .560)]), .005),
    Rib('scoop', inset(PLAN, [(NC, .06), (yF, .03), (F, .01), (-.9, .055), (-.4, .095), (.1, .135), (.6, .165), (1.0, .06), (R, .005), (yR, .012), (TC, .045)], [(NC, .325), (yF, .39), (F, .46), (-.9, .40), (-.4, .40), (.1, .43), (.6, .50), (1.0, .56), (R, .60), (yR, .665), (TC, .685)]), [(-1.4, .012), (-.5, .018), (.6, .03), (1.4, .02), (2.2, .008)], .0),
    Rib('char', inset(PLAN, [(NC, .014), (yF, 0), (F, 0), (-.9, .004), (-.4, .010), (.1, .012), (.6, .004), (1.0, 0), (R, 0), (yR, .035), (TC, .085)], [(NC, .425), (yF - .5, .460), (yF, .556), (-1.7, .662), (F, .762), (-.9, .706), (-.4, .682), (.1, .708), (.6, .762), (1.0, .812), (R, .850), (yR, .862), (TC, .862)]), .005, .006),
    Rib('crest', inset(PLAN, [(NC, 0), (yF - .5, 0), (yF, .040), (-1.7, .085), (F, .105), (-.9, .125), (-.4, .140), (.1, .145), (.6, .125), (1.0, .10), (R, .095), (1.8, .085), (yR, .045), (TC, 0)], [(NC, .470), (yF - .5, .518), (yF, .636), (-1.7, .738), (F, .807), (-.9, .805), (-.4, .811), (.1, .836), (.6, .882), (1.0, .928), (R, .956), (1.8, .964), (yR, .960), (TC, .952)]), .007, .004),
]
TOP = [  # fender plateau, its inner wall, the bonnet facet and the raised spine
    ('fin', [(-1.85, .725, .700), (F, .745, .794), (-.9, .725, .802), (0, .69, .80), (.6, .70, .852), (1.0, .73, .898), (R, .745, .924), (1.8, .73, .938)], .006, .002),
    ('valley', [(-1.85, .600, .628), (F, .618, .698), (-.9, .64, .768), (0, .55, .77), (.6, .55, .80), (R, .60, .846), (1.8, .60, .892)], [(-1.8, .010), (-.8, .010), (.8, .005)], .002),
    ('hood', [(-1.85, .300, .672), (F, .395, .752), (-1.0, .50, .796), (0, .45, .80), (R, .45, .80), (1.8, .43, .86)], .004, .002),
    ('mid', [(-1.85, 0, .644), (F, 0, .714), (-1.0, 0, .774), (0, 0, .80), (R, 0, .80), (1.8, 0, .86)], .005, 0),
]
body_shell = Shell(SIDE, TOP, yF, yR, [.22, .42, .82, 1], [.25, .5, .75, 1]); hull = body_shell.S

# ── canopy: windscreen, roof and buttresses in one arc ──
BELT = [(0, (0, -1.24, .728)), (.5, (.37, -1.170, .735)), (1, (.655, -.94, .762)), (1.5, (.742, -.45, .785)), (2, (.748, .05, .80)), (2.5, (.712, .60, .835)), (3, (.632, 1.15, .865)), (3.5, (.530, 1.60, .876)), (3.9, (.440, 1.960, .886)), (4, (.402, 2.030, .888)), (4.12, (.345, 2.068, .889)), (5, (0, 2.195, .892))]
CANT = [(0, (0, -.235, 1.130)), (.5, (.28, -.215, 1.120)), (1, (.475, -.10, 1.087)), (1.5, (.528, .14, 1.076)), (2, (.530, .42, 1.056)), (2.5, (.500, .85, 1.015)), (3, (.460, 1.25, .984)), (3.5, (.402, 1.60, .962)), (3.9, (.345, 1.890, .945)), (4, (.318, 1.945, .942)), (4.12, (.272, 1.978, .941)), (5, (0, 2.090, .938))]
CSIDE = [Rib('base', space([(t, (p[0] * 1.02, p[1], p[2] - .10)) for t, p in BELT])), Rib('belt', space(BELT), .01, [(0, .012), (1, .010), (2, .008), (4, .004)]), Rib('cant', space(CANT), [(0, .02), (.8, .015), (1.2, .007), (5, .006)], .003)]
CTOP = [('ridge', [(0, .33, 1.151), (.5, .305, 1.134), (1.2, .30, 1.045), (1.9, .272, .964)], .008, .002), ('mid', [(0, 0, 1.138), (.5, 0, 1.105), (1.2, 0, 1.0), (1.9, 0, .94)], .01, 0)]
can_shell = Shell(CSIDE, CTOP, 1, 4, [.42, 1], [.4, 1], blend=.25, du=.075); canopy = can_shell.S
def hexarch(y, z, r, lift=.0, k=.35):
    """Wheel opening with six soft corners: a circle pulled towards the hexagon around it."""
    a = np.radians(np.arange(6) * 60 + 30 + 0); V = [(y + math.cos(q) * r * (1 + .1547 * k), z + math.sin(q) * r * (1 + .1547 * k) + lift) for q in a]; p = outline([(*v, r * (1 - k * .62)) for v in V], seg=14)
    f = poly(p); return lambda S: np.max([f(S), .55 - S.P[:, 0], (S.v - 5.4) * .2], axis=0)  # flank only: the inner fender wall is lower than the arch
rAF, rAR = s.radiusF + .043, s.radiusR + .043
archF, archR = hexarch(F, s.radiusF + .004, rAF), hexarch(R, s.radiusR + .004, rAR)

if O['stage'] == 'shape':
    b = hull.clip(inv(archF)).clip(inv(archR))
    emit('Body', both_sides(b.part('Paint'))); emit('Roof', both_sides(canopy.part('Grille')))
    for w, x, y, r, wd in (('FL', s.trackF / 2, F, s.radiusF, s.widthF), ('RL', s.trackR / 2, R, s.radiusR, s.widthR)):
        a = tyre(r, wd, r * .73, 48, letters=None) + rim(r * .73, wd); emit('Wheel_' + w, a.move(x, y, r), (x, y, r)); emit('Wheel_' + w.replace('L', 'R'), turn(a).move(-x, y, r), (-x, y, r))
    finish(s, O); sys.exit()

# ───────────────────────────── drawing on the shells ─────────────────────────────
def on(t, v, d=0., sh=body_shell):
    """Point at line coordinate (t, v) of a shell, d metres under the skin. Shapes drawn in (t, v) follow the creases by themselves."""
    k = min(int(v), len(sh.side) - 2); p, n = sh.sideN(k, np.array([float(t)]), np.array([v - k])); return p[0] - n[0] * d
def shape(pts, U, V=Z, sh=body_shell, seg=5, vs=.16, step=.05, close=True):
    """Outline drawn in (t, v[, radius]) laid on the shell and projected on the plane (U, V), where kit fields can use it."""
    q = outline([(a[0], a[1] * vs, *(a[2:] or (.02,))) for a in pts], seg=seg); out = []
    for a, b in list(zip(q, np.roll(q, -1, 0)))[:None if close else -1]: n = max(1, int(np.linalg.norm(b - a) / step)); out += [a + (b - a) * i / n for i in range(n)]
    return np.array([(lambda p: (p @ unit(U), p @ unit(V)))(on(a, b / vs, 0, sh)) for a, b in out])
def seam(pts):
    """Close a half outline (x > 0, starting and ending near x = 0) with its mirror image."""
    p = np.asarray(pts, float); p = p[p[:, 0] > .004]; return np.vstack([p, (p * [-1, 1])[::-1]])
def pocket(piece, rings, wall='Grille', floor='Grille', thin=None, axis=None):
    """Recess whose floor runs parallel to the skin it was cut from. rings: [(depth, shrink)].
    axis: sink straight along this direction instead of along the normals, where those would drive the floor through a thin edge."""
    if not len(piece.F): return Part([], [], [], [])  # the coarse LOD sheet can miss a small opening altogether
    c, closed = max(piece.chains(), key=lambda q: len(q[0])); P0, N0 = piece.P[c], piece.N[c]; o = piece.rim(c, closed)
    if axis is not None: N0 = np.tile(np.asarray(axis, float), (len(c), 1)); o = unit(o - (o * N0).sum(1)[:, None] * N0)
    R_ = [P0] + [P0 - N0 * d - o * k for d, k in rings]
    for r in R_: r[np.abs(P0[:, 0]) < 1e-5, 0] = 0
    w = None
    for i, (a, b) in enumerate(zip(R_[:-1], R_[1:])): q = loft([b, a], wall, closed, False, angle=40); w = q if w is None else w + q
    k = piece.offset(-rings[-1][0] + .001) if axis is None else piece.displace(lambda S: np.tile(-np.asarray(axis, float) * (rings[-1][0] - .001), (len(S.P), 1)), False); k = k.thin(thin) if thin and not LOD else k; w = facing(w, P0.mean(0)); return w + k.part(floor) if floor else w
def facing(p, c):
    """Orient open walls so that they look towards the point c."""
    f = np.array([p.V[list(q)].mean(0) for q in p.F]); i = np.r_[0, np.cumsum([len(q) for q in p.F])[:-1]]; n = p.N[i]; return p if ((np.asarray(c) - f) * n).sum() > 0 else p.flip()
def slat(fn, a, b, hole, U, V, section, margin=.003, n=40):
    """Louvre along fn(t), a..b, cut to the outline it sits in."""
    q = np.array([fn(t) for t in np.linspace(a, b, n)]); k = np.where(sdf2(np.c_[q @ unit(U), q @ unit(V)], hole) < margin)[0]
    if len(k) < 3: return Part([], [], [], [])
    q = q[k[0]:k[-1] + 1]; return tube(q[np.unique(np.linspace(0, len(q) - 1, 8).astype(int))], 0, 'Carbon', section=section)
def lamp(pts, w, h, mat, n=20, taper=None): return led(pts, w, h, mat, n, taper=taper)

# ── front openings ──
UF = unit(np.array([.72, .69, 0]))  # looking at the front corner: outline from nose to flank is monotonic along this axis
nosey = lambda S: S.P[:, 1] + 1.6
MASK = shape([(-2.80, 3.62, .02), (-2.45, 3.80, .05), (-2.05, 3.84, .05), (-1.875, 3.84, .015), (-1.865, 2.95, .03), (-1.92, 2.24, .02), (-2.50, 2.20, .02), (-2.60, 2.58, .02)], UF); mask = both(poly(MASK, UF, Z), nosey, lambda S: S.v - 4.02)
EYE = shape([(-2.44, 4.26, .008), (-2.05, 4.20, .05), (-1.74, 4.26, .008), (-1.79, 4.66, .02), (-2.03, 4.74, .05), (-2.34, 4.66, .012)], UF); eye = both(poly(EYE, UF, Z), nosey, lambda S: np.maximum(4.05 - S.v, S.v - 4.95) * .1)
CHIN = seam([(0, .185), (.245, .185), (.315, .285), (.215, .325), (0, .325)]); chin = both(poly(CHIN, X, Z), lambda S: S.P[:, 1] + 2.2)
# ── side intake: the hollow of the door ends in it ──
INTAKE = shape([(.33, 2.30, .02), (.50, 3.86, .02), (.90, 3.90, .02), (.915, 3.10, .04), (.80, 2.24, .02)], Y); intake = both(poly(INTAKE), lambda S: .6 - S.P[:, 0])
# ── tail ──
back = lambda S: 1.9 - S.P[:, 1]
RM = [(2.30, 4.02, .02), (2.222, 3.66, .02), (2.265, 2.95, .02), (2.43, 2.24, .02)]
TAILM = seam(shape([(3.11, 4.04, 0)] + RM + [(3.11, 2.24, 0)], X, close=False)); tailm = both(poly(TAILM, X, Z), back, lambda S: S.v - 4.2)
DIFF = seam([(.01, .10), (.80, .10), (.755, .400), (.690, .462), (.01, .462)]); diffz = both(poly(DIFF, X, Z), back)
# ── bay, canopy seat ──
BAY = seam([(0, .66), (.262, .66), (.282, .80), (.282, 1.72), (.150, 2.03), (0, 2.03)]); high = lambda S: .62 - S.P[:, 2]; bay = both(poly(BAY, X, Y), high)
GILL = shape([(1.905, 3.62, .012), (2.045, 3.66, .012), (2.085, 2.95, .02), (2.035, 2.28, .012), (1.955, 2.24, .012), (1.985, 2.90, .02)], Y); gill = both(poly(GILL), lambda S: .6 - S.P[:, 0])
CPLAN = np.vstack([[p[:2] for p in Curve(BELT)(np.linspace(0, 5, 60))]]); under = poly(np.vstack([CPLAN, (CPLAN * [-1, 1])[::-1]]), X, Y); seat_ = lambda S: .003 + .007 * (1 - smooth(.55, .75, S.P[:, 1])); near_h = near(hull); above = lambda S: near_h(S) - seat_(S); gap = both(near(canopy, .004), high, grow(under, .03))
# ── bonnet outlet in the inner fender wall ──
VENT = lambda S: np.max([(6.10 - S.v) * .1, (S.v - 6.86) * .1, -1.62 - S.P[:, 1] + (S.v - 6) * .10, S.P[:, 1] + 1.13 + (S.v - 6) * .06], axis=0)
S1 = hull
for f, fine in ((archF, 0), (archR, 0), (mask, 1), (eye, 1), (chin, 1), (intake, 1), (tailm, 1), (gill, 1), (diffz, 0), (gap, 0), (VENT, 1)):
    if fine: S1 = S1.refine(f)
    S1 = S1.clip(inv(f))
cut = lambda f: hull.refine(f).clip(f)

# ── shut lines ──
DOOR = outline([(-.86, .86), (-.70, .60), (-.735, .270), (.24, .270), (.44, .80), (.46, .95), (-.86, .95)], .030); door = both(poly(DOOR), lambda S: .5 - S.P[:, 0])
HOODP = seam([(0, -2.30), (.22, -2.275), (.44, -2.11), (.60, -1.85), (.615, -1.39), (.64, -1.0), (.60, -.6), (0, -.6)]); hood = both(poly(HOODP, X, Y), lambda S: .5 - S.P[:, 2], lambda S: (6.95 - S.v) * .1)
sillf = both(lambda S: (S.v - 1.985) * .07, lambda S: np.abs(S.P[:, 1]) - 1.25)
lipf = both(lambda S: (S.v - 1.985) * .05, lambda S: S.P[:, 1] + 1.6)
bumperF = both(lambda S: np.max([S.P[:, 1] + 1.6, (S.P[:, 1] + 1.93 - np.clip(S.P[:, 2] - .60, 0, 1) * -1.1) - 10 * (S.v < 4.0)], axis=0), lambda S: (S.v - 4.98) * .1)
valance = both(lambda S: 1.66 - S.P[:, 1], lambda S: (S.v - 1.985) * .1)
bumperR = both(lambda S: 1.60 - S.P[:, 1], lambda S: (S.v - 3.98) * .1)
WINGP = seam([(0, 2.215), (.50, 2.215), (.86, 2.155), (.98, 2.12), (.98, 3), (0, 3)]); wingf = both(poly(WINGP, X, Y), lambda S: (4.55 - S.v) * .1)
P = split_panels(S1, [('Skirt', sillf), ('Splitter', lipf), ('Bumper_F', bumperF), ('Hood', hood), ('Door', door), ('Diffuser', valance), ('Bumper_R', bumperR), ('Wing', wingf)])
FUEL = outline([(.80 + .062 * math.cos(a), 1.02 + .062 * math.sin(a)) for a in np.radians(np.arange(6) * 60)], .012); fuel = both(poly(FUEL, X, Y), high)
Pf = split_panels(P[''].refine(fuel), [('cap', fuel)], gap=.003)

# ── canopy panels ──
cv = lambda pts, U, V, **k: shape(pts, U, V, can_shell, vs=.35, **k)
C1 = canopy.clip(inv(near(hull, -.025)))
WS = seam(np.vstack([[(.01, -1.40), (.66, -1.10)], cv([(.86, 1.02, 0), (.91, 1.5, 0), (.945, 1.93, .02), (.45, 1.94, .1), (.01, 1.945, 0)], X, Y, close=False)])); ws = both(poly(WS, X, Y), lambda S: (S.v - 2.05) * .3)
SG = cv([(1.025, .93, 0), (1.075, 1.905, .015), (1.9, 1.90, .2), (2.42, 1.64, .05), (2.66, 1.22, .02), (2.58, .93, 0)], Y, Z); sg = both(poly(SG), lambda S: .3 - S.P[:, 0])
SCOOP = cv([(2.74, 1.20, .02), (2.55, 1.66, .02), (2.72, 1.80, .02), (3.10, 1.72, .02), (3.02, 1.24, .02)], Y, Z); scoop = both(poly(SCOOP), lambda S: .3 - S.P[:, 0], lambda S: .5 - S.P[:, 1])
C1b = C1.refine(either(ws, sg, scoop, bay)).clip(inv(bay)).clip(inv(scoop)); C = split_panels(C1b, [('Glass_Windshield', ws), ('Glass_Side', sg)], gap=.005)
ROOF = seam([(0, -.33), (.27, -.31), (.318, .0), (.294, .5), (.294, .70), (0, .70)]); roofc = both(poly(ROOF, X, Y), lambda S: (2.99 - S.v) * .1)
VISOR = lambda S: np.minimum(np.maximum((S.v - 1.99) * .3, (S.t - 1.12) * .5), np.maximum(sg(S) - .016, (S.v - 1.99) * .3))  # pillars, header and a border round the side window
Cr = split_panels(C[''].clip(inv(above)), [('mid', roofc), ('visor', VISOR)], gap=.004)

# ═════════════ body assembly ═════════════
WIDE = (archF, archR, intake)
E = lambda q, d=.014, m='Paint', r=.0016: q.hem(d, r, 'Underbody', WIDE).part(m)
body = E(P['']).mirror() + E(Pf['']) + E(Pf['cap'])
for y, r0, w, rw, rt in ((F, rAF, s.trackF, s.widthF, s.radiusF), (R, rAR, s.trackR, s.widthR, s.radiusR)): body = body + both_sides(arch_liner(y, rt + .004, r0 + .020, .700 if y < 0 else w / 2 - rw / 2 - .10, .895))
coarse = Shell(SIDE, TOP, yF, yR, [.22, .42, .82, 1], [.25, .5, .75, 1], du=.13, dw=.12).S.offset(-.05)
for f in (grow(archF, .012), grow(archR, .012), grow(mask, .025), grow(eye, .025), grow(chin, .02), grow(intake, .02), grow(tailm, .02), diffz, grow(gap, .02), grow(VENT, .02), lambda S: (S.v - 1.0) * .1, lambda S: np.maximum(2.0 - S.P[:, 1], (3.7 - S.v) * .1)): coarse = coarse.clip(inv(f))
body = body + both_sides(coarse.part('Underbody'))
for f_, k_ in ((bumperR, .018), (bumperF, .018), (valance, .018)): body = body + both_sides(S1.clip(lambda S, f_=f_, k_=k_: np.abs(f_(S)) - k_).offset(-.0195).part('Underbody'))
def flat(y0, y1, x, z0, z1, m='Underbody'): return Part([(-x, y0, z0), (x, y0, z0), (x, y1, z1), (-x, y1, z1)], [(0, 1, 2, 3)], [m], [(0, 0, -1)] * 4).flip()
body = body + flat(-2.40, -1.80, .62, .116, .114) + flat(-1.80, -.98, .60, .114, .114) + flat(-.98, .98, .90, .114, .114) + flat(.98, 1.72, .60, .114, .124)

# ── side intake: deep duct, vertical vanes, mesh ──
duct = pocket(cut(intake), [(.05, .004), (.12, .02), (.19, .045)], 'Underbody', 'Grille')
for a, b in ((.44, .50), (.57, .62), (.70, .74)): duct = duct + loft([[on(lerp(a, b, q) + e, 2.34 + 1.5 * q, .06 + 2.2 * abs(e) * 0) + np.array([k, 0, 0]) for e, k in ((-.004, 0), (.004, 0), (.045, -.10), (.037, -.10))] for q in np.linspace(0, 1, 7)], 'Carbon', bevel=.001)
body = body + both_sides(duct)
# floating blade: the rocker crease peels off the body, crosses the mouth of the intake and lands on the haunch. Folded once along its length.
def blade():
    Lw = path([(.00, .248), (.16, .250), (.27, .270), (.50, .452), (.72, .634), (.90, .762), (1.10, .816)], 36); Up = path([(.00, .248), (.24, .400), (.50, .580), (.72, .728), (.90, .806), (1.10, .826)], 36); out = []
    face = lambda y, z: PLAN(np.array([y]))[0][0, 0] - np.interp(z, [.16, .24, .55, .78, .815, .84], [.012, -.001, .006, .000, .000, .012])
    for i, (l, u) in enumerate(zip(Lw, Up)):
        q = i / 35; k = smooth(0, .22, q) * (1 - .92 * smooth(.62, 1, q)); r = []
        for e, h in ((0, -.012 * k - .001), (.06, 0), (.66, .012 * k), (.985, -.010 * k), (1, -.020 * k - .001), (.8, -.030 * k - .002), (.2, -.030 * k - .002)): y, z = l + (u - l) * e; r.append((face(y, z) + h - .010 * smooth(.80, 1, q), y, z))
        out.append(r)
    p = loft(out, 'Paint', angle=15); n = 7; return Part(p.V, p.F, ['Carbon' if len(f) == 4 and {i % n for i in f} & {5, 6} and not {i % n for i in f} & {1, 2, 3} else 'Paint' for f in p.F], p.N)
def bisect(p, co, n, angle=15):
    """Half of a closed part on the far side of a plane from its normal, capped."""
    names = list(dict.fromkeys(p.M)); me = bpy.data.meshes.new('b'); me.from_pydata([tuple(v) for v in p.V], [], p.F); me.polygons.foreach_set('material_index', np.array([names.index(m) for m in p.M], np.int32)); bm = bmesh.new(); bm.from_mesh(me); bpy.data.meshes.remove(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-6); r = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=Vector(co), plane_no=Vector(n), clear_outer=True); ed = [e for e in r['geom_cut'] if isinstance(e, bmesh.types.BMEdge) and e.is_boundary]
    bmesh.ops.holes_fill(bm, edges=ed, sides=0); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); me = bpy.data.meshes.new('b'); bm.to_mesh(me); bm.free(); return _from_mesh(me, names, angle)
# the scissor door swings up through the blade's root, so that part of the blade belongs to the door and the shut line runs across it
DN = unit(np.array([0, .538, -.200])); DC = np.array([0, .24, .262]); bl = blade(); body = body + both_sides(bisect(bl, DC + DN * .002, -DN)); blade_door = bisect(bl, DC - DN * .002, DN)

# ── front bumper ──
bf = E(P['Bumper_F'])
mk = pocket(cut(mask), [(.020, .002), (.085, .010), (.15, .035)], 'Grille', 'Underbody', thin=.5)
def field_place(U, W, off):
    """Bend a flat (u, z) pattern onto the uncut skin, off metres inside it. W points out of the car."""
    U, W = unit(U), unit(W)
    def f(a, b, c):
        out = []
        for x, z, k in zip(a, b, c): h = hull.hit(U * x + Z * z + W * 6, -W); out.append(h - W * (off - k) if h is not None else np.full(3, np.nan))
        out = np.array(out); bad = np.isnan(out[:, 0]); good = np.where(~bad)[0]
        for j in np.where(bad)[0]: out[j] = out[good[np.argmin((a[good] - a[j]) ** 2 + (b[good] - b[j]) ** 2)]]
        return out
    return f
mk = mk + honeycomb(MASK, .046, .0050, .012, 'Grille', field_place(UF, (.69, -.72, 0), .085), .80, -.012)
bf = bf + mk
def arm(a, b, c, w0, w1, d0, d1, n=9, m='Carbon', th=.016):
    """Tapering plate from (t, v) a over b to c, floating d under the skin: the backing of a lamp blade."""
    q = np.array([on(*p, 0) for p in path([a, b, c], n)]); nn = np.array([on(*p, 0) - on(*p, .01) for p in path([a, b, c], n)]) * 100; e = unit(np.cross(unit(np.gradient(q, axis=0)), nn)); r = []
    for i in range(n): k = i / (n - 1); w = lerp(w0, w1, k) / 2; o = q[i] - nn[i] * lerp(d0, d1, k); r.append([o - e[i] * w - nn[i] * th, o - e[i] * w * .82, o + e[i] * w * .82, o + e[i] * w - nn[i] * th])
    return loft(r, m, bevel=0, angle=25)
NODE = (-2.115, 3.02); ARMS = [((-1.905, 3.70), (-2.0, 3.40)), ((-2.70, 3.56), (-2.40, 3.40)), ((-2.03, 2.26), (-2.08, 2.66))]
def yblade(d, w, h, mat, sub=lambda p: p, n=16, tip=.35): return join([lamp([on(*sub(NODE), d), on(*sub(m_), d), on(*sub(e_), d)], w, h, mat, n, (1, tip)) for e_, m_ in ARMS])
bf = bf + join([arm(NODE, m_, e_, .058, .022, .026, .012) for e_, m_ in ARMS])
nb = on(*NODE, .020); nn_ = unit(on(*NODE, 0) - on(*NODE, .01)); bf = bf + extrude(outline([(.034 * math.cos(a), .034 * math.sin(a)) for a in np.radians(np.arange(6) * 60 + 30)], .003), .012, (0, 0, -.004), mat='Carbon', bevel=.002).xf(cam_xf(nb, nn_))
pc = cut(chin); ch = both_sides(pocket(pc, [(.015, .002), (.10, .012)], 'Grille', 'Underbody')) + honeycomb(CHIN, .046, .0050, .012, 'Grille', lambda a, b, c: np.array([[x, hull.nose(abs(x), z)[1] + .050 - k, z] for x, z, k in zip(a, b, c)]), .80, -.012)
for z0 in (.232, .272): ch = ch + tube([[x, hull.nose(abs(x), z0)[1] + .022, z0] for x in np.linspace(-.262, .262, 9)], 0, 'Carbon', section=[(-.030, -.003), (.004, -.0045), (.008, 0), (.004, .0045), (-.030, .003)])
badge = lambda k=1.: (extrude(outline([(-.034 * k, .024 * k), (.034 * k, .024 * k), (.020 * k, .002 * k), (.008 * k, .002 * k), (0, -.034 * k), (-.006 * k, .004 * k), (-.020 * k, .004 * k)], .0012 * k, 2), .0035 * k, mat='Chrome', bevel=.0008 * k, seg=1)
    + extrude(outline([(.048 * k * math.cos(a), .048 * k * math.sin(a)) for a in np.radians(np.arange(6) * 60 + 30)], .004 * k, 2), .0025 * k, (0, 0, -.0015 * k), mat='Grille', bevel=.0008 * k, seg=1))
bf = both_sides(bf) + ch; c0 = hull.drop(0, -2.40); c1 = hull.drop(0, -2.36); bf = bf + badge(.8).xf(cam_xf(c0 + [0, 0, .0015], np.cross(X, unit(c1 - c0)), unit(c1 - c0)))
emit('Bumper_F', bf, (0, s.front + .35, .35))
# splitter
ts = np.linspace(NC, -1.80, 24); lipo = np.array([on(t, .95)[:2] for t in ts]); nrm = PLAN(ts)[1]; tip = lipo - nrm * (.012 + .030 * smooth(-2.9, -2.2, ts) * (1 - smooth(-2.0, -1.8, ts)))[:, None]; tip[0, 0] = 0
tip[:, 1] = np.maximum(tip[:, 1], s.front + .001)
sp2 = seam(np.vstack([tip, [(.62, -1.80), (.55, -2.05), (.01, -2.10)]]))
split = extrude(sp2, .012, (0, 0, .108), mat='Carbon', bevel=.003) + both_sides(E(P['Splitter'], .02, 'Carbon'))
fence = [(q, on(q, .95), PLAN(np.array([q]))[1][0]) for q in np.linspace(-2.30, -1.80, 14)]; fr = []
for q, c, n_ in fence: h = .052 * smooth(-2.30, -1.86, q); o = np.array([*(c[:2] - n_ * (.012 + .030 * (1 - smooth(-2.0, -1.8, q)))), .110]); i_ = np.array([n_[0], n_[1], 0]); fr.append([o, o + [0, 0, .010 + h], o + i_ * .005 + [0, 0, .010 + h], o + i_ * .007 + [0, 0, .010]])
split = split + both_sides(loft(fr, 'Carbon', angle=25))
emit('Splitter', split, (0, s.front + .3, .11))

# ── bonnet ──
lv = cut(VENT); hv = pocket(lv, [(.012, .001), (.055, .006)], 'Grille', 'Underbody')
for k in range(5): y0 = lerp(-1.555, -1.21, k / 4); hv = hv + tube([hull.snap([body_shell.topP(1, np.array([y0 + .055 * q]), np.array([.12 + .72 * q]))[0]], -.012)[0] for q in np.linspace(0, 1, 7)], 0, 'Carbon', section=[(-.022, -.012), (-.020, -.014), (.022, .006), (.020, .009)])
body = body + both_sides(hv)
emit('Hood', both_sides(E(P['Hood'], .016)), (0, -1.05, .76))

# ── headlights: a slot under the fender crease with three hexagon projectors ──
pe = cut(eye); hl = pocket(pe, [(.010, .001), (.045, .006), (.090, .020)], 'Grille', 'Grille', thin=.5); el = pe.P.mean(0)
def hexlamp(c, f, r, up=Z):
    M = cam_xf(c, f, up); H = lambda k, q=0: outline([(k * math.cos(a), k * math.sin(a) * .82) for a in np.radians(np.arange(6) * 60 + q)], k * .10, 2)
    p = extrude(H(r * .78), .010, (0, 0, -.004), mat='LightHead', bevel=.003, seg=1); ring = [np.c_[H(k), np.full(len(H(k)), z)] for k, z in ((r * .80, .002), (r * .92, .010), (r * 1.06, .008), (r * 1.08, -.04))]
    return (p + loft(ring, 'Chrome', True, False, angle=30)).xf(M)
fw = unit(np.array([.16, -.96, .10]))
for t_, v_, r_ in ((-2.24, 4.45, .0215), (-2.09, 4.46, .0215), (-1.95, 4.47, .020)): c = on(t_, v_, .040); hl = hl + hexlamp(c, fw, r_)
hl = hl + lamp([on(-2.41, 4.30, .010), on(-2.06, 4.26, .010), on(-1.76, 4.30, .010)], .008, .005, 'LightHead', 22, (.5, .5)) + tube([on(q, 4.36, .040) for q in np.linspace(-2.34, -1.84, 10)], 0, 'Carbon', section=[(-.026, -.002), (.026, -.002), (.024, .002), (-.024, .002)])
hl = hl + yblade(.012, .015, .008, 'LightHead') + E(pe.clip(grow(eye, -.004)).offset(-.003), .003, 'LightLens', .0008)
pair('Light_Head', hl, tuple(np.round(el, 3)))
q = lamp([on(-2.34, 4.58, .016), on(-2.05, 4.63, .016), on(-1.83, 4.56, .016)], .007, .005, 'LightIndicator', 18, (.5, .5)); org = tuple(np.round(on(-2.05, 4.63, .016), 3)); emit('Light_Indicator_FL', q, org); emit('Light_Indicator_FR', q.mirror(), (-org[0], org[1], org[2]))

# ── doors ──
hinge = (.84, -.70, .62)
dp = E(P['Door'], .030) + P['Door'].offset(-.055).flip().thin(.4).part('Interior')
h0, h1 = hull.flank(.20, .600, -.002), hull.flank(.33, .640, -.002); dp = dp + extrude(outline([(-.062, -.010), (.052, -.010), (.066, .010), (-.044, .010)], .004), .004, (0, 0, -.001), mat='Grille', bevel=.001).xf(cam_xf((h0 + h1) / 2, np.cross(unit(h1 - h0), unit(np.array([-.25, 0, 1]))), (0, 0, 1)))
pair('Door', dp + blade_door, hinge)
mr = hull.drop(.80, -.76, -.008)
def mirror():
    """Faceted arrow-head pod on a two-legged carbon stalk."""
    c = np.array([.985, -.80, .925]); rings = []
    for u, k, sw in ((-.100, .78, .0), (-.088, .95, .0), (0, 1., .014), (.080, .86, .040), (.118, .42, .068)): rings.append([(c[0] + u, c[1] + sw + a * k * .080, c[2] + b * k * .040 + .012 * u / .1) for a, b in ((-1.05, -.15), (-.45, .60), (.34, 1.0), (.62, .94), (.66, -.70), (.30, -.92), (-.50, -.62))])
    p = loft(rings, 'Paint', bevel=.002, angle=25); i0 = np.r_[0, np.cumsum([len(f) for f in p.F])]; p = Part(p.V, p.F, ['Carbon' if p.N[a:b, 2].mean() < -.2 or p.N[a:b, 1].mean() > .8 else m for a, b, m in zip(i0[:-1], i0[1:], p.M)], p.N); g = [(c[0] + u, c[1] + sw + .645 * .080 * k + .0012, c[2] + b) for u, sw, k, b in ((-.084, 0, .95, -.029), (.064, .032, .89, -.013), (.082, .041, .85, .036), (-.080, 0, .95, .024))]; bm = bmesh.new(); bm.faces.new([bm.verts.new(q) for q in g]); p = p + facing(from_bm(bm, 'Chrome'), (c[0], 5, c[2]))
    for dy, z_ in ((-.034, -.030), (.022, -.034)): p = p + tube(path([mr + [0, dy * 1.5, 0], lerp(mr, c, .5) + [0, dy, -.004], c + [-.04, dy, z_]], 7), 0, 'Carbon', section=[(-.017, 0), (-.006, -.0045), (.010, -.003), (.017, 0), (.010, .003), (-.006, .0045)], up=(1, 0, .4))
    return p
mp_ = mirror(); pair('Mirror', mp_.mat('Paint', 'Carbon') if LOD else mp_, tuple(np.round(mr, 3)))  # the coarse build folds thinly used materials into black trim

# ── glasshouse ──
G = lambda k: C[k].flange(.004, .001).part('Glass')
wsg = both_sides(G('Glass_Windshield') + frit(C['Glass_Windshield'], ws, .030) + C['Glass_Windshield'].clip(near(hull, .050)).offset(-.003).part('Grille')) + wiper(canopy, (.015, -1.185), (.33, -1.045), ((.05, -1.125), (.60, -.955)), .010)
emit('Glass_Windshield', wsg, (0, -.75, .9))
g = G('Glass_Side') + frit(C['Glass_Side'], sg, .020) + C['Glass_Side'].clip(near(hull, .024)).offset(-.003).part('Grille') + C['Glass_Side'].clip(lambda S: np.abs(S.P[:, 1] - .43 - (S.P[:, 2] - .9) * .5) - .030).offset(-.003).part('Grille')
pair('Glass_Side', g, (.6, .1, .9))
seal = C[''].clip(above).offset(-.002).part('Grille')
lining = Shell(CSIDE, CTOP, 1, 4, [.42, 1], [.4, 1], blend=.25, du=.16, dw=.12).S.clip(both(inv(grow(ws, -.006)), inv(grow(sg, -.006)), inv(near(hull, .02)), lambda S: S.P[:, 1] - .70)).offset(-.020).flip().part('Alcantara')
emit('Roof', both_sides(E(Cr['mid'], .012, 'Carbon') + E(Cr['visor'], .008, 'Carbon', .0012) + lining), (0, 0, 1.14))
sc = pocket(C1.refine(scoop).clip(scoop), [(.012, .002), (.075, .012)], 'Grille', 'Underbody')
for k in range(3): v0 = 1.34 + .15 * k; sc = sc + slat(lambda q: on(q, v0 + .02 * (q - 2.8), .016, can_shell), 2.45, 3.2, SCOOP, Y, Z, [(-.020, -.010), (-.018, -.013), (.020, .006), (.018, .009)])
emit('Roof_Rear', both_sides(E(Cr[''], .012) + seal + sc), (0, 1.1, 1.0))
# upright rear window between roof and engine bay
def pane(y0, z0, y1, z1, w0, w1, th, m, inset_=0.): return loft([[(-w, y + dy, z), (w, y + dy, z), (w, y + dy + th, z), (-w, y + dy + th, z)] for y, z, w, dy in ((lerp(y0, y1, inset_), lerp(z0, z1, inset_), w0 - inset_ * .3, 0), (lerp(y0, y1, 1 - inset_), lerp(z0, z1, 1 - inset_), w1 - inset_ * .3, 0))], m, bevel=.001)
rg = pane(.668, 1.092, .735, .845, .243, .252, .005, 'Glass'); q = [(-.243, .667, 1.092), (.243, .667, 1.092), (.252, .734, .845), (-.252, .734, .845)]; rg = rg + tube(np.array([np.array(a) * [.965, 1, 1] + [0, .001, 0] for a in q]), .009, 'Grille', 6, closed=True)
emit('Glass_Rear', rg, (0, .70, .97))

# ── engine bay ──
piece = canopy.refine(bay).clip(bay); c, _ = max(piece.chains(), key=lambda q: len(q[0])); top = piece.P[c]; top = top[::2] if not LOD else top[::4]
rings = [top, top * [1, 1, 1] - [0, 0, .016], np.c_[top[:, 0] * .985, top[:, 1], np.minimum(top[:, 2] - .05, .90)], np.c_[top[:, 0] * .94, 1.35 + (top[:, 1] - 1.35) * .985, np.full(len(top), .60)]]
wall = facing(loft(rings[::-1], 'Carbon', False, False, angle=35), (0, 1.35, .9)); bayp = both_sides(wall) + box((.56, 1.42, .01), (0, 1.35, .60), 'Underbody', 0)
def runner(y, k):  # polished intake runner from plenum to head, with a flange at each end
    q = path([(.050, y, .905), (.105, y + .004 * k, .925), (.155, y + .006 * k, .895), (.178, y + .006 * k, .835)], 11); p = tube(q, .0205, 'Chrome', 12, up=(0, 1, 0)); d = unit(q[-1] - q[-2])
    return p + cyl(.027, .007, q[-1] - d * .012, d, 'Rim', 14, .001) + cyl(.025, .008, q[0] + [.010, 0, .002], unit(q[1] - q[0]), 'Rim', 14, .001)
hd = extrude(outline([(-.052, 0), (.052, 0), (.058, .022), (.040, .052), (-.040, .052), (-.058, .022)], .006, 2), .640, (0, 0, 0), X, Z, 'Caliper', .003, 1).move(0, .640, 0)  # extruded along -Y
head = hd + join([cyl(.0155, .010, (0, .640 / 6 * (i + .5), .055), Z, 'Grille', 6, .002) for i in range(6)]) + join([box((.090, .004, .004), (0, .640 / 6 * i, .0535), 'Caliper', .001, 1) for i in range(1, 6)])
head = head.rot('Y', math.radians(32)).move(.192, .855, .775)
eng = both_sides(join([runner(.905 + .108 * i, 1) for i in range(6)]) + head + box((.10, .66, .16), (.17, 1.175, .70), 'Grille', .02, 2, rot=(0, .5, 0)))
ple = [[(x * w, y, z) for x, z in ((-1, .880), (-.94, .918), (-.52, .944), (.52, .944), (.94, .918), (1, .880), (.7, .852), (-.7, .852))] for y, w in ((.835, .030), (.850, .056), (1.18, .060), (1.485, .056), (1.505, .030))]
eng = eng + loft(ple, 'Carbon', bevel=.002, angle=20) + text('FULGOR V12', .040, .003, 'Chrome', 2, 1.15).xf(cam_xf((0, 1.18, .9455), (0, 0, 1), (1, 0, 0)))
eng = eng + both_sides(cyl(.034, .07, (.036, .800, .895), Y, 'Rim', 24, .003) + cyl(.030, .004, (.036, .764, .895), Y, 'Grille', 24)) + box((.20, .26, .10), (0, 1.66, .715), 'Chrome', .02, 3, taper=(.8, .9)) + both_sides(tube(path([(.21, .74, .66), (.225, .80, .78), (.20, .80, .86), (.10, .775, .895)], 14), .017, 'Rubber', 10) + tube(path([(.13, 1.50, .72), (.16, 1.58, .77), (.12, 1.66, .74)], 10), .024, 'Chrome', 10))
hx = lambda r, q=30: [(r * math.cos(a), r * math.sin(a)) for a in np.radians(np.arange(6) * 60 + q)]
brace = extrude(outline(hx(.052), .006, 2), .012, (0, 1.18, .962), mat='Carbon', bevel=.002) + cyl(.020, .006, (0, 1.18, .976), Z, 'Chrome', 6, .0015)
for y1, z1, x1 in ((.735, .995, .246), (1.63, .900, .266)): brace = brace + both_sides(tube([(.030, 1.18 + (y1 - 1.18) * .09, .968), (x1 * .55, lerp(1.18, y1, .56), lerp(.970, z1, .5)), (x1, y1, z1)], 0, 'Carbon', section=[(-.016, -.006), (-.010, .006), (.010, .006), (.016, -.006)], bevel=.001) + cyl(.011, .012, (x1 - .008, y1, z1 + .006), Z, 'Chrome', 6, .001))
slats = []
for k in range(4):  # chevron slats over the silencer
    y_ = 1.735 + .080 * k; w = np.interp(y_ + .045, [1.72, 2.03], [.282, .150]) * .985 + .006; z_ = canopy.drop(.12, y_ + .03)[2] - .012; slats.append(tube([(-w, y_ + .045, z_), (-w * .35, y_, z_), (w * .35, y_, z_), (w, y_ + .045, z_)], 0, 'Carbon', section=[(-.026, -.014), (-.024, -.018), (.026, .008), (.024, .012)]))
emit('Body_Engine', bayp + eng.move(0, 0, .022) + brace.move(0, 0, .018) + join(slats), (0, 1.2, .8))

# ── tail ──
tp = cut(tailm); br = both_sides(E(P['Bumper_R'], .016) + pocket(tp, [(.018, .002), (.07, .010), (.15, .025)], 'Grille', 'Underbody', thin=.4, axis=(0, 1, 0))); tailhit = lambda x, z, d=0.: hull.nose(min(abs(x), .95), z, 0, True) * [np.sign(x) or 1, 1, 1] - [0, d, 0]
gl = pocket(cut(gill), [(.010, .001), (.060, .008)], 'Grille', 'Underbody')
for k in range(4): v0 = 2.50 + .32 * k; gl = gl + slat(lambda q: on(q, v0 + (q - 1.95) * 1.2, .014), 1.88, 2.11, GILL, Y, Z, [(-.016, -.010), (-.014, -.012), (.016, .003), (.014, .006)])
br = br + both_sides(gl)
br = br + honeycomb(TAILM, .058, .0062, .016, 'Grille', lambda a, b, c: np.array([tailhit(x, min(z, .86), .092 - k) for x, z, k in zip(a, b, c)]), .80, -.014)
RN = (2.440, 3.25); RA = [((2.292, 3.84), (2.360, 3.56)), ((2.382, 2.52), (2.405, 2.88)), ((2.745, 3.36), (2.60, 3.30))]
br = br + both_sides(join([arm(RN, m_, e_, .092, .044, .022, .012) for e_, m_ in RA]) + extrude(outline(hx(.050), .004), .012, (0, 0, -.004), mat='Carbon', bevel=.002).xf(cam_xf(on(*RN, .016), unit(on(*RN, 0) - on(*RN, .01)))))
def hexpipe(c, r, L=.092):
    """Hexagonal tail pipe with a folded lip and a perforated liner."""
    H = lambda k, y: np.array([(c[0] + a, c[1] + y, c[2] + b) for a, b in outline(hx(k, 0), k * .13, 3)])
    p = loft([H(r - .004, -L), H(r, -.006), H(r - .001, 0), H(r - .005, .001), H(r - .009, -.004)], 'Chrome', True, False, angle=30) + loft([H(r - .009, -.004), H(r - .013, -L + .01)], 'Rim', True, False, angle=30) + loft([H(r - .013, -L + .01), H(.004, -L + .008)], 'Underbody', True, False)
    return p
EXZ, EXY, EXR, EXX = .708, 2.420, .082, .118
def holed(outer, holes, depth, o, ax, ay, mat):
    """Flat plate with openings: front face plus outer and inner walls."""
    ax, ay = np.asarray(ax, float), np.asarray(ay, float); n = np.cross(ax, ay); at = lambda q, d: np.asarray(o) + q[:, :1] * ax + q[:, 1:] * ay + n * d; bm = bmesh.new(); ed = []; loops = [np.asarray(outer)] + [np.asarray(h) for h in holes]
    for l in loops: vs = [bm.verts.new(q) for q in at(l, depth)]; ed += [bm.edges.new((vs[i - 1], vs[i])) for i in range(len(vs))]
    bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=False, edges=ed); me = bpy.data.meshes.new('h'); bm.to_mesh(me); bm.free(); p = _from_mesh(me, mat, 30); p = p if p.N[0] @ n > 0 else p.flip()
    g = loops[0]; g = (g - g.mean(0)) * [1.14, 1.0] + g.mean(0); w = loft([at(loops[0], depth), at(g, 0)], mat, True, False, angle=30); w = w if ((w.V[list(w.F[0])].mean(0) - at(loops[0], 0).mean(0)) @ w.N[0]) > 0 else w.flip(); p = p + w
    for l in loops[1:]: p = p + facing(loft([at(l, depth), at(l, 0)], mat, True, False, angle=30), at(l, depth / 2).mean(0))
    return p
bez = holed(outline([(-.292, EXZ), (-.232, EXZ + .096), (.232, EXZ + .096), (.292, EXZ), (.232, EXZ - .096), (-.232, EXZ - .096)][::-1], .008), [np.array(outline(hx(EXR + .0015, 0), .010, 3)) + [x, EXZ] for x in (-EXX, EXX)], .07, (0, 2.325, 0), -X, Z, 'Carbon')
br = br + bez + join([hexpipe((x, EXY, EXZ), EXR) for x in (-EXX, EXX)]) + plate('VX 12', (0, hull.nose(.001, .535, 0, True)[1] - .002, .490), (0, 1, -.06), (.36, .072)) + text('FULGOR', .030, .004, 'Chrome', 2, 1.9).xf(cam_xf((0, tailhit(0, .840, .024)[1], .838), (0, 1, 0)))
emit('Bumper_R', br, (0, 1.9, .5))
sub = lambda p, k: (p[0], p[1] + k)
pair('Light_Tail', join([lamp([on(*RN, .006), on(*m_, .006), on(*e_, .004)], .021, .010, 'LightTail', 18, (1, .35)) for e_, m_ in RA]) + lamp([on(q, 4.30, -.009 if LOD else -.002) for q in np.linspace(3.119, 2.24, 14)], .009, .007, 'LightTail', 30, (1, .3)), (.55, 2.3, .72))
def offs(a, b, k, d=.010): return [on(*sub(p, k), d) for p in (a, b)]
pair('Light_Brake', lamp([on(2.72, 3.52, .010), on(2.56, 3.47, .010), on(2.45, 3.49, .010), on(2.390, 3.70, .010), on(2.335, 3.93, .008)], .012, .006, 'LightBrake', 26, (.5, .4)), (.55, 2.3, .75))
q = lamp([on(2.60, 3.10, .010), on(2.475, 3.02, .010), on(2.440, 2.78, .010), on(2.420, 2.50, .010)], .010, .006, 'LightIndicator', 20, (.5, .4)); emit('Light_Indicator_RL', q, (.62, 2.28, .64)); emit('Light_Indicator_RR', q.mirror(), (-.62, 2.28, .64))
pair('Light_Reverse', lamp([on(2.73, 3.17, .010), on(2.64, 3.13, .010)], .011, .006, 'LightReverse', 5), (.35, 2.36, .67))
wing = both_sides(E(P['Wing'], .020, r=.002)); wl = [on(t_, 4.93, .008) for t_ in np.linspace(3.119, 2.14, 24)]; wing = wing if LOD else wing + both_sides(tube(wl, 0, 'Carbon', section=[(-.010, -.004), (.006, -.004), (.008, .008), (.004, .009)]))
emit('Wing', wing, (0, 2.2, .93))
df = both_sides(E(P['Diffuser'], .016, 'Carbon')); ramp = [(1.60, .124, .62), (1.85, .155, .66), (2.05, .235, .69), (2.22, .345, .70), (2.325, .450, .68), (2.335, .520, .67)]
df = df + loft([[(-w, y, z), (w, y, z), (w, y, z + .008), (-w, y, z + .008)] for y, z, w in ramp], 'Carbon', angle=20)
FIN = outline([(1.70, .135), (1.98, .104), (2.26, .128), (2.415, .232), (2.392, .452), (2.31, .425), (2.20, .340), (2.02, .232), (1.84, .155)], .006, 2)
for x, k in ((.120, .94), (.320, .98), (.520, 1.)): df = df + both_sides(extrude((FIN - [1.70, .10]) * [k, 1] + [1.70, .10], .007, (0, 0, 0), Y, Z, 'Carbon', .0018, 1).warp(lambda V, x=x: V + np.c_[x + (V[:, 1] - 1.7) * .05 * x / .5 + (V[:, 2] - .10) * .16 * x, V[:, 0] * 0, V[:, 0] * 0]))
df = df + both_sides(extrude(outline([(1.90, .150), (2.335, .315), (2.335, .520), (2.10, .520), (1.76, .420), (1.74, .150)], .008, 2), .008, (.676, 0, 0), Y, Z, 'Carbon', .0015, 1))
df = df + extrude(outline(hx(.034), .004, 2), .02, (0, 2.372, .330), -X, Z, 'LightTail', .003) + extrude(outline(hx(.044), .005, 2), .09, (0, 2.295, .330), -X, Z, 'Grille', .003)
emit('Diffuser', df, (0, 1.7, .15))
sk = []
for y_ in np.linspace(-.99, .955, 28):  # carbon blade under the sill with a kick ahead of the rear wheel
    o = PLAN(np.array([y_]))[0][0, 0]; k = min(smooth(-1.0, -.70, y_) * (1 - smooth(.86, .955, y_)) * .022, s.hw + .004 - o); u = .060 * smooth(.60, .955, y_)
    sk.append([(o - .11, y_, .113), (o - .03 + k, y_, .096), (o - .004 + k, y_, .097 + u * .4), (o - .004 + k, y_, .105 + u), (o - .03, y_, .118 + u * .5), (o - .11, y_, .124)])
pair('Skirt', E(P['Skirt'], .016, 'Carbon') + loft(sk, 'Carbon', angle=25), (.88, 0, .12))
emit('Body', body, (0, 0, 0))

# ── cockpit: hexagon theme, twin-spar console, three displays ──
EYEP = (.362, .20, .952)
def bucket(loc):
    """Angular shell seat: folded carbon sides, chevron pads."""
    prof = path([(-.30, .175), (-.10, .135), (.08, .128), (.185, .180), (.245, .32), (.315, .52), (.375, .70), (.415, .84), (.430, .905)], 19); d = unit(np.gradient(prof, axis=0)); n = np.c_[-d[:, 1], d[:, 0]]; n = np.where((n[:, 1:] < 0) & (np.arange(19)[:, None] < 7), -n, n)
    hw = Curve([(0, .200), (.3, .235), (.5, .250), (.68, .275), (.80, .235), (.88, .150), (1, .105)], True); wg = Curve([(0, .030), (.2, .100), (.42, .120), (.62, .125), (.80, .070), (.88, .030), (1, .018)], True); rows = []
    for i, (y, z) in enumerate(prof):
        q = i / 18; w, h = hw(q), wg(q); sec = [(-w, h), (-w * .93, h * .55), (-w * .72, 0), (w * .72, 0), (w * .93, h * .55), (w, h), (w * .985, h - .014), (w * .74, -.022), (-w * .74, -.022), (-w * .985, h - .014)]
        rows.append([(a, y + n[i, 0] * b, z + n[i, 1] * b) for a, b in sec])
    p = loft(rows, 'Carbon', bevel=.003, angle=22, seg=1)
    def pad(i0, i1, w0, w1, th, m, v=.35, x0=0., rise=0.):
        r = []
        for k in np.linspace(0, 1, 7):
            e = 1 - (2 * k - 1) ** 6; row = []
            for a, b in ((-1, 0), (-.93, .7), (-.45, 1), (0, .86), (.45, 1), (.93, .7), (1, 0)):
                i = np.clip(lerp(i0, i1, k) - v * (1 - abs(a)) * 1.4, 0, 17.99); j = int(i); f = i - j; c = prof[j] * (1 - f) + prof[j + 1] * f; nn = unit(n[j] * (1 - f) + n[j + 1] * f); w = lerp(w0, w1, k); h = th * b * e + .001 + rise * abs(a) * .5; row.append((x0 + a * w, c[0] + nn[0] * h, c[1] + nn[1] * h))
            r.append(row)
        q = loft(r, m, False, False, sub=1, angle=50); return facing(q, (x0, prof[9][0] - .9, prof[9][1] + .3))
    for i0, i1, w0, w1, th in ((1.0, 3.0, .140, .160, .040), (3.1, 5.4, .160, .165, .044), (7.0, 8.8, .165, .175, .040), (8.9, 10.7, .175, .180, .038), (10.8, 12.6, .180, .170, .036), (14.6, 17.2, .105, .085, .046)): p = p + pad(i0, i1, w0, w1, th, 'Alcantara')
    for sg in (1, -1):  # side bolsters lie on the folded wings
        for i0, i1, th in ((1.4, 6.0, .020), (7.4, 12.4, .024)):
            r = []
            for k in np.linspace(0, 1, 7):
                i = min(int(round(lerp(i0, i1, k))), 18); q = i / 18; w, h = hw(q), wg(q); e = max(1 - (2 * k - 1) ** 6, .02) * th; a, b = np.array([w * .76, .010]), np.array([w * .985, h * .96]); t_ = unit(b - a); m_ = np.array([-t_[1], t_[0]])
                r.append([(sg * c[0], prof[i, 0] + n[i, 0] * c[1], prof[i, 1] + n[i, 1] * c[1]) for c in (a, lerp(a, b, .15) + m_ * e, lerp(a, b, .8) + m_ * e, b)])
            p = p + facing(loft(r, 'Interior', False, False, sub=1, angle=50), (0, -.4, .6))
    q = prof[15] + n[15] * .050; p = p + extrude(outline(hx(.026), .003, 2), .004, mat='Paint', bevel=.001).xf(cam_xf((0, *q), (0, *n[15]), (1, 0, 0)))
    if not LOD:
        for x in (-.085, .085): p = p + tube(path([(x * (1 + .3 * k), *(prof[i] + n[i] * h)) for k, (i, h) in enumerate(((13, .010), (12, .040), (10, .046), (8, .050), (7, .052), (6, .052)))], 14), 0, 'Paint', section=[(-.022, -.001), (.022, -.001), (.022, .001), (-.022, .001)], up=(0, -.8, .6))
        q = prof[6] + n[6] * .056; p = p + extrude(outline(hx(.030), .004, 2), .012, (0, 0, -.006), mat='Chrome', bevel=.002).xf(cam_xf((0, *q), (0, *n[6]), (1, 0, 0)))
    return p.move(*loc)
def fwheel():
    """Cut-off wheel in its own frame: +Z to the driver, +Y up. Y-shaped spokes, hexagonal boss, long fixed paddles."""
    a = np.linspace(0, TAU, 60, endpoint=False); r = .172 / np.maximum(np.maximum(np.abs(np.cos(a)) * .985, np.abs(np.sin(a)) * 1.06), (np.abs(np.cos(a)) + np.abs(np.sin(a)) * 1.02) * .80 ) * .93; k = np.minimum(r, .180); x, y = np.cos(a) * k, np.sin(a) * k; q = np.c_[x, y, np.zeros(60)]; q = (np.roll(q, 1, 0) + q * 2 + np.roll(q, -1, 0)) / 4
    grip = 1 + .16 * np.clip(np.abs(np.cos(a)) * 1.4 - .4, 0, 1); p = tube(q, .0140, 'Alcantara', 10, closed=True, scale=grip); top = q[np.argsort(-q[:, 1])[:5]]; top = top[np.argsort(top[:, 0])]; p = p + tube(top[1:4], .0147, 'Paint', 10)
    p = p + extrude(outline(hx(.062, 0), .010, 3) * [1.05, .82], .026, (0, 0, -.018), mat='Interior', bevel=.006, seg=2) + badge(.62).move(0, 0, .0095)
    for sg in (1, -1):
        p = p + loft([[(sg * u, v0, w), (sg * u, v1, w), (sg * u, v1, w - .012), (sg * u, v0, w - .012)] for u, v0, v1, w in ((.050, -.026, .022, .004), (.090, -.012, .024, -.002), (.130, -.004, .028, -.004), (.166, -.006, .034, -.002))], 'Carbon', bevel=.002)
        p = p + tube([(sg * .030, -.040, -.006), (sg * .046, -.085, -.008), (sg * .066, -.148, -.004)], 0, 'Carbon', section=[(-.012, -.005), (.012, -.005), (.010, .004), (-.010, .004)], up=(0, 0, 1))
        p = p + extrude(outline([(sg * .064, -.050), (sg * .118, -.020), (sg * .160, .070), (sg * .146, .104), (sg * .112, .098), (sg * .080, .030)][::sg], .008), .0035, (0, 0, -.044), mat='Carbon', bevel=.001)
        for vx, vy, m in ((.079, .012, 'Paint'), (.079, -.014, 'Chrome')): p = p + cyl(.0105, .012, (sg * vx, vy, .006), Z, 'Grille', 6, .001) + cyl(.0075, .003, (sg * vx, vy, .0130), Z, m, 14, .0008)
        p = p + box((.022, .010, .005), (sg * .118, .012, .0), 'Grille', .002) + box((.022, .010, .005), (sg * .118, .000, .0), 'Chrome', .002)
    return p + extrude(outline(hx(.036, 0), .004, 2), .15, (0, 0, -.185), mat='Interior', bevel=.003)
if O['stage'] != 'noint':
    IN = both_sides(bucket((.362, .04, .115)))
    tub = box((1.34, 1.80, .02), (0, -.22, .130), 'Interior', .004) + both_sides(box((.13, 1.24, .26), (.690, -.28, .262), 'Carbon', .02, 2)) + box((1.40, .03, .62), (0, .635, .44), 'Alcantara', .01, rot=(-.10, 0, 0)) + box((1.34, .03, .52), (0, -1.06, .38), 'Interior', .01)
    W13 = np.linspace(-.66, .66, 23); dash = []
    for x in W13:  # folded planes: a wing-shaped upper with a notch over the driver, a lower deck set back
        e = abs(x) / .66; w = .24 * e ** 2.6; h = .026 * np.clip(1 - abs(x - .362) / .20, 0, 1) ** .7; o = .05 * e ** 2; c = .035 * np.clip(1 - abs(x) / .16, 0, 1)
        dash.append([(x, -1.06 + w, .58), (x, -1.07 + w, .715), (x, -.88 + w * .7, .752 + h * .5 - .01 * e), (x, -.655 + o, .770 + h - .008 * e), (x, -.590 + o - c * .3, .752 + h - .008 * e), (x, -.650 + o, .722 + h * .3), (x, -.640 + o - c, .690), (x, -.575 + o - c, .640), (x, -.600 + o - c, .585), (x, -.70, .50)])
    IN = IN + tub + loft(dash, 'Alcantara', angle=24)
    cowl = [(lambda b: [b - [0, 0, .010], np.array([b[0] * .97, np.interp(b[0], W13, [d[2][1] for d in dash]) + .03, .744])])(on(q, 1.16, .016, can_shell)) for q in np.linspace(0, .98, 14)]; cl = loft(cowl, 'Grille', False, False, angle=40); IN = IN + both_sides(facing(cl, (0, -.9, 3)))
    IN = IN + tube([(x, -.572 + .05 * (abs(x) / .66) ** 2 - .035 * np.clip(1 - abs(x) / .16, 0, 1), .640) for x in W13], 0, 'Carbon', section=[(-.004, -.030), (.004, -.026), (.004, .024), (-.004, .030)])
    for x in (-.55, -.17, .17, .585):  # hexagonal vents
        y0 = -.612 + .05 * (abs(x) / .66) ** 2; H = np.array(outline(hx(.031, 0), .004, 2)); M = cam_xf((x, y0, .707), (0, .98, .18)); v = loft([np.c_[H * 1.12, np.full(len(H), z)] if z < .005 else np.c_[H, np.full(len(H), z)] for z in (-.02, .004, .008)] + [np.c_[H * .90, np.full(len(H), .006)], np.c_[H * .86, np.full(len(H), -.012)]], 'Chrome', True, False, angle=30)
        IN = IN + (v + extrude(H * .87, .002, (0, 0, -.012), mat='Underbody', bevel=0) + join([box((.050 - abs(k) * .9, .0025, .010), (0, k, 0), 'Grille', .0008, 1) for k in (-.014, 0, .014)])).xf(M)
    def screen(loc, fwd, w, h, uv, up=(0, 0, 1), cutc=.014):
        M = cam_xf(loc, fwd, up); o = lambda a, b, c: outline([(-a + c, -b), (a - c, -b), (a, -b + c), (a, b - c), (a - c, b), (-a + c, b), (-a, b - c), (-a, -b + c)], .002, 1)
        q = extrude(o(w / 2 + .008, h / 2 + .008, cutc), .013, (0, 0, -.0135), mat='Grille', bevel=.002, seg=1); g = Part([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [(0, 1, 2, 3)], ['Screen'], [(0, 0, 1)] * 4, [(uv[0], uv[1]), (uv[2], uv[1]), (uv[2], uv[3]), (uv[0], uv[3])]); return (q + g).xf(M)
    IN = IN + screen((.362, -.600, .838), (0, .97, .22), .270, .118, (.02, .10, .48, 1.)) + screen((-.362, -.592, .722), (0, .99, .12), .235, .040, (.52, .02, .98, .15))
    # console: two spars run from the dash to the bulkhead and hold the upright display between them
    con = [[(-w, y, .14), (-w, y, z1 - .035), (-w * .74, y, z1), (w * .74, y, z1), (w, y, z1 - .035), (w, y, .14)] for y, w, z1 in ((-.70, .115, .640), (-.60, .110, .610), (-.44, .108, .470), (-.30, .112, .420), (0, .118, .400), (.30, .118, .405), (.62, .120, .520))]
    IN = IN + loft(con, 'Interior', bevel=.004, seg=2, angle=25) + screen((0, -.500, .600), (0, .86, .52), .132, .172, (.5, 0, 1, 1))
    IN = IN + both_sides(tube(path([(.088, -.640, .705), (.090, -.500, .545), (.092, -.380, .458), (.096, -.10, .420), (.100, .28, .424)], 18), 0, 'Carbon', section=[(-.013, -.008), (-.008, .012), (.008, .012), (.013, -.008)], bevel=0))
    IN = IN + extrude(outline(hx(.036, 0), .004, 2), .008, (0, -.255, .418), mat='Chrome', bevel=.002) + extrude(outline(hx(.028, 0), .004, 2), .016, (0, -.255, .418), mat='Caliper', bevel=.003) + tube([(-.030, -.292, .436), (-.026, -.262, .452), (.026, -.262, .452), (.030, -.292, .436)], .0035, 'Caliper', 6)
    for y in (-.170, -.125, -.080):
        for x in (-.030, .030): IN = IN + extrude(outline(hx(.019, 0), .003, 2), .009, (x, y, .404), mat='Grille', bevel=.002) + box((.012, .0025, .002), (x, y, .4135), 'Chrome', .0004, 1)
    IN = IN + box((.120, .080, .006), (0, .000, .405), 'Carbon', .002) + cushion((.19, .26, .045), (0, .27, .425), 'Alcantara', .3) + text('VX 12', .022, .002, 'Chrome', 1, 1.3).xf(cam_xf((0, .005, .4095), (0, 0, 1), (0, -1, 0)))
    for x, w in ((.305, .070), (.425, .045)): IN = IN + box((w, .010, .095), (x, -.985, .290), 'Chrome', .003, 1, rot=(-.5, 0, 0)) + join([box((w * .8, .003, .006), (x, -.976 + .010 * k, .270 + .018 * k), 'Grille', .001, 1, rot=(-.5, 0, 0)) for k in range(3)]) + box((.018, .012, .22), (x, -1.02, .40), 'Grille', .003, rot=(-.2, 0, 0))
    IN = IN + both_sides(tube(path([(.64, .57, .30), (.62, .59, .62), (.50, .60, .88), (.34, .585, 1.030), (0, .575, 1.075)], 16), .020, 'Carbon', 8)) + both_sides(tube([(.60, .59, .64), (.06, .60, .86)], .015, 'Carbon', 8))
    IN = IN + extrude(outline([(-.105, .0), (-.088, .030), (.088, .030), (.105, .0), (.088, -.026), (-.088, -.026)], .006), .030, mat='Grille', bevel=.006).xf(cam_xf((0, -.300, 1.052), (0, .93, -.35))) + extrude(outline([(-.096, .001), (-.082, .024), (.082, .024), (.096, .001), (.082, -.020), (-.082, -.020)], .004), .002, (0, 0, .0300), mat='Chrome', bevel=.0005).xf(cam_xf((0, -.300, 1.052), (0, .93, -.35))) + cyl(.006, .03, (0, -.300, 1.077), Z, 'Grille', 10)
    emit('Interior', IN, (0, 0, .3))
    q = math.radians(23); ob = emit('SteeringWheel', fwheel().rot('X', math.pi / 2)); ob.location = (.362, -.400, .765); ob.rotation_euler = Matrix(((-1, 0, 0), (0, -math.cos(q), -math.sin(q)), (0, -math.sin(q), math.cos(q)))).to_euler()
empty('Cam_Cockpit', EYEP)

# ── wheels: five forged Ys, hexagonal centre lock ──
def yrim(rr, W, dish=.045, hub=.066, split=.36, spread=.262, lip=.455):
    e = W * lip; xh = e - dish; r0, r1 = hub * .80, rr - .012; sg = 60 if not LOD else 72
    bar = [(e - .006, rr + .010), (e + .001, rr + .009), (e + .004, rr + .005), (e + .004, rr - .003), (e - .002, rr - .009), (e - .014, rr - .012), (e - .034, rr - .018), (W * .10, rr - .028), (-W * .25, rr - .026), (-e + .02, rr - .012), (-e, rr - .003), (-e - .002, rr + .010)]
    if LOD: bar = [bar[i] for i in (0, 3, 6, 7, 10)]
    p = revolve(bar, sg, 'Rim', 40); K = [0, .12, .24, split - .02, split + .04, split + .12, split + .20, .72, .86, 1.] if not LOD else [0, split, 1.]
    # every spoke is a ridge with two flat flanks; past the fork the ridge splits and each half becomes an arm with its own
    half = Curve([(0, .036), (.14, .027), (split, .0225), (split + .12, .0165), (.72, .0155), (.88, .0170), (1, .025)], True); dep = Curve([(0, .050), (.4, .038), (1, .032)], True); rings = []
    for k in K:
        r = r0 + (r1 - r0) * k; x = xh + (e - .008 - xh) * k ** 1.5; c_ = spread * r1 * max(k - split, 0) / (1 - split); w = half(k); a = max(c_ - w, 0.); b = c_ + w; d = dep(k); ch = .0105; q = min(c_ / w, 1)
        sec = [(x - d, a + .002 * (a > .002)), (x - ch * q, a), (x, max(c_ - .0016, 0)), (x, c_ + .0016), (x - ch, b), (x - d, b - .003)] if not LOD else [(x - .022, a), (x - ch * q, a), (x, c_), (x - ch, b), (x - .022, b)]
        rings.append([(X_, Y_, math.sqrt(max(r * r - Y_ * Y_, 1e-6))) for X_, Y_ in sec])
    one = loft(rings, 'Rim', True, False, angle=16); one = one + one.xf(np.diag([1., -1, 1, 1]))
    p = p + join([one.rot('X', i * TAU / 5) for i in range(5)]); p = p + revolve([(xh - .052, hub * .9), (xh - .034, hub), (xh - .006, hub), (xh - .001, hub - .005), (xh - .001, .044), (xh - .007, .040), (xh - .007, .012)], 40, 'Rim', 28)
    H = lambda k, x, n=3: [(x, a, b) for a, b in outline(hx(k, 0), k * .10, n)]
    if LOD: return p + loft([H(.034, xh - .01), H(.030, xh + .016)], 'Chrome', True, True)
    p = p + loft([H(.0375, xh - .012), H(.0375, xh + .010), H(.0350, xh + .015), H(.0225, xh + .0155), H(.0215, xh + .010)], 'Caliper', True, False, angle=28) + revolve([(xh + .010, .024), (xh + .010, 0)], 24, 'Grille')
    p = p + join([cyl(.0052, .006, (xh + .0005, math.sin(a) * .0535, math.cos(a) * .0535), X, 'Chrome', 6, .001) for a in (np.arange(5) + .5) * TAU / 5])
    a = .55; return p + tube([(e - .014, math.sin(a) * (rr - .020), math.cos(a) * (rr - .020)), (e + .012, math.sin(a) * (rr - .024), math.cos(a) * (rr - .024))], .0035, 'Rubber', 8)
capb = extrude(outline([(-.012, .009), (.012, .009), (.007, .001), (.003, .001), (0, -.013), (-.002, .002), (-.007, .002)], .0005, 1), .0015, mat='Chrome', bevel=0)
for w, x, y, r, wd, rr, dish, dr, ang in (('FL', s.trackF / 2, F, s.radiusF, s.widthF, .2540, .040, .205, 1.25), ('RL', s.trackR / 2, R, s.radiusR, s.widthR, .2667, .070, .196, -1.25)):
    xh = wd * .455 - dish; a = tyre(r, wd, rr, letters='FULGOR  STRADA', grooves=(.09, .26)) + yrim(rr, wd, dish) + disc(dr, -.022, bell=.080) + capb.xf(Matrix([[0, 0, 1, xh + .010], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 1]])); kw = dict(name='FULGOR', pistons=4 if y < 0 else 3, width=.096)
    emit('Wheel_' + w, a.move(x, y, r), (x, y, r)); emit('Wheel_' + w.replace('L', 'R'), turn(a).move(-x, y, r), (-x, y, r)); c = caliper(dr, -.022, ang, 1.25 if y < 0 else .95, **kw); cr = turn(caliper(dr, -.022, -ang, 1.25 if y < 0 else .95, **kw))
    emit('Caliper_' + w, c.move(x, y, r), (x, y, r)); emit('Caliper_' + w.replace('L', 'R'), cr.move(-x, y, r), (-x, y, r))
empty('Cam_Hood', (0, -1.05, .88)); empty('Exhaust_L', (EXX, EXY, EXZ)); empty('Exhaust_R', (-EXX, EXY, EXZ))
finish(s, O)
