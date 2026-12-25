"""Builds a two-box or three-box civilian car (sedan, taxi, SUV, van) from a style sheet. See styles.py for the numbers."""
import math
import numpy as np
from geo import *


class Shell:
    """The painted skin as one implicit function: a lower body and a glasshouse, blended where the C-pillar flows into the flank."""

    def __init__(s, S):
        s.S = S; d = S['dims']; s.W2 = d['W'] / 2; s.r = d['r']; s.za = d['WB'] / 2
        c = lambda k, sm=0.05: Curve(S[k], sm)
        s.plan, s.crease, s.sect = c('plan', 0.12), c('crease', 0.15), c('section', 0.022)
        s.top, s.front, s.rear, s.bottom = c('top', 0.05), c('front', 0.03), c('rear', 0.022), c('bottom', 0.06)
        s.gplan, s.tumble, s.roof = c('gplan', 0.12), c('tumble', 0.05), c('roof', S.get('roof_smooth', 0.07))
        s.grear = c('grear', 0.03) if 'grear' in S else None
        s.Ra = S['arch']

    def body(s, P):
        S = s.S; x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
        yc = s.crease(z); y0 = S['sill']
        q = np.where(y > yc, y - yc, (y - yc) / (yc - y0))
        hw = s.plan(z) - s.sect(q)
        for za in (s.za, -s.za):  # a rolled lip around each wheel arch
            hw = hw + S.get('lip', 0.012) * (1 - step01(np.hypot(z - za, y - s.r), s.Ra + 0.015, s.Ra + S.get('lip_w', 0.10)))
        side = x - hw
        dome = S.get('dome', 0.012) * (1 - step01(x, S.get('dome_x', 0.42) - 0.13, S.get('dome_x', 0.42) + 0.10)) * step01(z, S['cowl_z'] - 0.3, S['cowl_z'])
        top = y - (s.top(z) + dome - S.get('crown', 0.06) * x * x)
        b1, b2 = S['bow_f']; front = z - (s.front(y) - b1 * x**2 - b2 * x**4)
        r1, r2 = S['bow_r']; rear = -z - (s.rear(y) - r1 * x**2 - r2 * x**4)
        b = smax(side, top, S.get('k_shoulder', 0.12))
        b = smax(b, front, S.get('k_front', 0.22)); b = smax(b, rear, S.get('k_rear', 0.16))
        return smax(b, s.bottom(z) - y, 0.05)

    def house(s, P):
        S = s.S; x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
        side = x - (s.gplan(z) - s.tumble(y - S['belt_y']))
        f, r = S['wrap']; zf, zr = S['wrap_z']
        zz = z + x * x * (f * step01(z, zf - 0.35, zf + 0.15) - r * (1 - step01(z, zr - 0.15, zr + 0.35)))
        roof = y - (s.roof(zz) - S.get('roof_crown', 0.07) * x * x)
        g = smax(side, roof, S.get('k_roof', 0.13))
        if s.grear: g = smax(g, -z - (s.grear(y) - S['bow_g'] * x * x), S.get('k_grear', 0.12))
        return np.maximum(g, S['belt_y'] - S.get('house_floor', 0.10) - y)  # the roof curve keeps falling beyond both screens; stop it from re-emerging under the bonnet or boot

    def __call__(s, P):
        k0, k1, z0, z1 = s.S['fillet']
        k = k1 + (k0 - k1) * step01(P[:, 2], z1, z0)
        return smin(s.body(P), s.house(P), k)


def mir(seg):
    return np.asarray(seg)[::-1] * A(-1, 1, 1)


def full(seg):
    """Half curve that starts on the centre line → whole curve."""
    seg = np.array(seg); seg[0, 0] = 0
    return np.vstack([mir(seg)[:-1], seg])


class Car:
    def __init__(c, S, lod=0):
        c.S, c.lod = S, lod
        c.F = Shell(S); d = S['dims']; c.d = d
        c.r, c.za, c.W2, c.H = d['r'], d['WB'] / 2, d['W'] / 2, d['H']
        c.zn, c.zt = d['WB'] / 2 + d['FO'], d['WB'] / 2 + d['FO'] - d['L']
        c.edge = S.get('edge', 0.113) if not lod else S.get('edge1', 0.30); c.tol = S.get('tol', 0.004) if not lod else 0.02
        c.turn = 0.23 if not lod else 0.5
        c.soft = 0.02 if not lod else 0.07
        c.gap = 0.003 if not lod else 0.0; c.flange = 0.02 if not lod else 0.0
        y0 = S.get('axis_y', 0.62)
        c.SIDE, c.TOP = Planar((1, 0, 0), (0, 0, 0)), Planar((0, 1, 0), (0, 0.4, 0))
        c.FV, c.RV = Planar((0, 0, 1), (0, 0, 0)), Planar((0, 0, -1), (0, 0, 0))
        c.BAR = Barrel(y0); c.FT = Turret(S.get('turret_f', 1.15), 1); c.RT = Turret(S.get('turret_r', -1.2), -1)
        c.HC = Planar((0, 1, 0.35), (0, 0.4, 0)); c.WS = Planar((0, 0.8, 0.6), (0, 0.8, 0)); c.RG = Planar(S.get('rg_dir', (0, 0.8, -0.6)), (0, 0.8, S.get('rg_z', -0.6)))
        c.TR = Planar(S.get('trunk_dir', (0, 0.7, -0.7)), (0, 0.4, -1.4))
        c.parts = {}

    def P(c, name, origin=None):
        if name not in c.parts: c.parts[name] = Part(name, (0, 0, 0) if origin is None else origin)
        return c.parts[name]

    # single points on the shell, addressed the way a drawing would: side view (z, y), front/rear view (x, y), plan (x, z)
    def sp(c, z, y): return c.SIDE.lift(c.F, c.SIDE.to2d(np.array([[1.0, y, z]])))[0]
    def fp(c, x, y): return c.FV.lift(c.F, c.FV.to2d(np.array([[x, y, 1.0]])))[0]
    def rp(c, x, y): return c.RV.lift(c.F, c.RV.to2d(np.array([[x, y, -1.0]])))[0]
    def tp(c, x, z): return c.TOP.lift(c.F, c.TOP.to2d(np.array([[x, 1.0, z]])))[0]

    def side(c, pts, spline=True): return on(c.F, c.SIDE, [(1.0, y, z) for z, y in pts], spline)
    def frontv(c, pts, spline=False): return on(c.F, c.FV, [(x, y, 1.0) for x, y in pts], spline)
    def rearv(c, pts, spline=False): return on(c.F, c.RV, [(x, y, -1.0) for x, y in pts], spline)
    def plan(c, pts, spline=True): return on(c.F, c.TOP, [(x, 1.0, z) for x, z in pts], spline)
    def via(c, chart, pts, spline=False): return on(c.F, chart, pts, spline)

    def arch(c, za, a0, a1):
        t = np.radians(np.linspace(a0, a1, 90))
        return on(c.F, c.SIDE, np.stack([np.ones(90), c.r + c.F.Ra * np.sin(t), za + c.F.Ra * np.cos(t)], 1))

    def foot(c, y): return math.degrees(math.asin((y - c.r) / c.F.Ra))

    def pan(c, part, chart, outer, mat='Paint', holes=(), seam=True, **k):
        k.setdefault('edge', c.edge); k.setdefault('tol', c.tol); k.setdefault('turn', c.turn if mat == 'Paint' or c.lod else 0.42); k.setdefault('soft', c.soft)
        if mat == 'Paint' and 'clad' in c.S: k.setdefault('flange_mat', 'Grille')
        if chart is c.BAR and mat == 'Paint': k.setdefault('rows', c.flank_rows())
        if chart in (c.FT, c.RT) and mat == 'Paint' and c.lod: k.setdefault('rows', c.bumper_rows(chart is c.FT))
        if chart is c.TR and mat == 'Paint': k.setdefault('rows', c.tail_rows())
        if chart is c.HC and mat == 'Paint': k.setdefault('rows', c.hood_rows())
        return panel(part, c.F, chart, outer, holes, mat, gap=c.gap if seam else 0, flange=k.pop('flange', c.flange if seam else 0), passes=k.pop('passes', 3 if not c.lod else 1), **k)

    def flank_rows(c):
        """Mesh rows along the flank: evenly spread between sill and shoulder crease, bunched where the shoulder rolls over."""
        S = c.S; e = c.edge * (1.12 if not c.lod else 1.0); z = np.arange(c.zt - 0.2, c.zn + 0.2, 0.05)
        v = lambda y: c.BAR.to2d(c.SIDE.lift(c.F, c.SIDE.to2d(np.stack([0 * z, y, z], 1))))[:, 1]
        hi, lo = v(c.F.crease(z)), v(np.full_like(z, S['sill'])); out = []
        below, above = S.get('rows', ((-0.90, -0.76, -0.60, -0.41, -0.22, -0.07), (0.0, 0.035, 0.075, 0.125, 0.18))) if not c.lod else S.get('rows1', ((-0.86, -0.72, -0.48, -0.22), (0.0, 0.055, 0.12)))
        for i, (t, d) in enumerate([(t, 0) for t in below] + [(0, d) for d in above]):
            g = np.arange(z[0] + e * 0.5 * (i % 2) * (not c.lod), z[-1], e); out.append(np.stack([g, np.interp(g, z, hi + t * (hi - lo) + d)], 1))
        return out

    def hood_rows(c):
        """Bonnet rows run front to back between nose and cowl, closer together where the leading edge rolls over."""
        K = c.K; f, b = np.vstack([K['nose'], K['lampAB'], K['hood_side']]), K['cowl']; m = np.maximum.accumulate(f[:, 0]) <= f[:, 0]; m[len(K['nose']) + len(K['lampAB']):] = False
        t = np.array(c.S.get('hood_t', (0, 0.22, 0.42, 0.58, 0.72, 0.86, 0.96))) if not c.lod else np.array((0, 0.55, 0.85)); w = f[m][-1, 0]
        s = np.array((0.965, 0.91, 0.84, 0.75, 0.65, 0.55, 0.45, 0.35, 0.25, 0.15, 0.06)) if not c.lod else np.array((0.88, 0.5)); out = []
        for i, a in enumerate(sorted({q * g for q in t for g in (-1, 1)})):
            x = abs(a) * w; z0, z1 = np.interp(x, b[:, 0], b[:, 2]), np.interp(x, f[m][:, 0], f[m][:, 2]); q = s.copy()
            if i % 2: q[1:-1] = (q[1:-1] + q[2:]) / 2
            p = np.stack([np.full_like(q, math.copysign(x, a)), 0 * q + 1, z0 + (z1 - z0) * q], 1); out.append(c.HC.to2d(c.TOP.lift(c.F, c.TOP.to2d(p))))
        return out

    def bumper_rows(c, front):
        """At distance a bumper gets its few vertices where it turns the corner; an even grid would cut the corner off."""
        ch, end, lo, hi = (c.FT, c.zn, c.S['chin'][0], c.S['L']['E'][1]) if front else (c.RT, c.zt, c.S['tail_chin'][0], c.S['T']['E'][1])
        a = ch.R * math.atan2(float(c.F.plan(end)), abs(end - ch.z0)); u = np.array([0, 0.5, 0.82, 0.98, 1.12, 1.4]) * a; u = np.r_[-u[:0:-1], u]
        return [np.stack([u, 0 * u + lo + (hi - lo) * t], 1) for t in (0.36, 0.72)]

    def tail_rows(c):
        """Level rows across the boot face or tailgate, half a step apart in turn."""
        S = c.S; e = c.edge * 1.1 if not c.lod else 0.45; x = np.arange(-c.W2, c.W2, e); out = []
        for i, y in enumerate(S['tail_y'] if not c.lod else S.get('tail_y1', S['tail_y'][::3])):
            out.append(c.TR.to2d(c.RV.lift(c.F, c.RV.to2d(np.stack([x - x.mean() + e / 2 * (i % 2), 0 * x + y, 0 * x - 1], 1)))))
        return out

    def clad(c, where):
        """Unpainted plastic round the arches and along the sills, cut out of the painted panels as another material."""
        k = c.S.get('clad')
        if not k: return []
        R = c.F.Ra + k['ring']; yf, ym, yr = k['y']; low = c.S['sill'] - 0.2; deg = lambda y: math.asin(min(1, (y - c.r) / R))
        ring = lambda za, a0, a1: [(za + R * math.cos(t), c.r + R * math.sin(t)) for t in np.linspace(a0, a1, 30)]
        even = lambda uv: resample(np.c_[uv, 0 * uv[:, 0]], c.edge, c.turn)[:, :2]
        if where == 'side':
            u = c.BAR.to2d(c.side([(c.zn, yf)] + ring(c.za, deg(yf), math.pi - deg(ym)) + ring(-c.za, deg(ym), math.pi - deg(yr)) + [(c.zt, yr)], False)); v = u[:, 1].min() - 0.5
            return [(even(np.vstack([u, [[u[-1, 0], v], [u[0, 0], v]], u[:1]]))[:-1], k.get('mat', 'Grille'))]
        ch, u = (c.FT, ring(c.za, math.pi / 2, deg(yf))) if where == 'front' else (c.RT, ring(-c.za, math.pi / 2, math.pi - deg(yr)))
        u = ch.to2d(c.side(u, False)); m = u[::-1] * A(-1, 1)
        return [(even(np.vstack([u, m, [[m[-1, 0], low], [u[0, 0], low]], u[:1]]))[:-1], k.get('mat', 'Grille'))]

    def ribbon(c, part, path, depth=0.02, half=0.016, mat='Underbody'):
        """Dark backing behind a shut line, so no daylight or paint shows through the gap."""
        if c.lod: return
        p = resample(path, c.edge * 2.2, 0.5); n = normal(c.F, p); t = unit(np.gradient(p, axis=0)); b = unit(np.cross(n, t)); q = p - n * depth
        V = np.vstack([q - b * half, q + b * half]); N = np.vstack([n, n]); k = len(p); i = np.arange(k - 1)
        part.add(V, N, orient(V, N, np.vstack([np.stack([i, i + 1, i + 1 + k], 1), np.stack([i, i + 1 + k, i + k], 1)])), mat)

    # ───────── build ─────────
    def build(c):
        c.curves(); c.skin(); c.glass(); c.front_end(); c.rear_end(); c.trim(); c.under(); c.wheels(); c.cabin()
        for n in list(c.parts):  # everything authored on the left is mirrored to the right
            if n.endswith('L') and n[:-1] + 'R' not in c.parts: c.parts[n[:-1] + 'R'] = c.parts[n].mirrored(n[:-1] + 'R')
        if 'extra' in c.S: c.S['extra'](c)
        return c

    def both(c, part, make):
        """Run make(tmp) once and add the result plus its mirror image to a centre part."""
        t = Part('tmp'); make(t)
        if t.n: part.take(t); part.take(t.mirrored('tmp'))

    def curves(c):
        S, K = c.S, {}; c.K = K; sp, fp, rp, tp = c.sp, c.fp, c.rp, c.tp; L = S['L']
        A_, B, C, D, E_ = fp(*L['A']), fp(*L['B']), sp(*L['C']), sp(*L['D']), fp(*L['E'])
        K['lampAB'] = c.via(c.FT, [A_, B]); K['lampBC'] = c.via(c.FT, [B] + [sp(*p) for p in L.get('BC', [])] + [C], True)
        K['lampCD'] = c.via(c.FT, [C] + [sp(*p) for p in L.get('CD', [])] + [D], True); K['lampDE'] = c.via(c.FT, [D] + [fp(*p) for p in L.get('DE', [])] + [E_], True); K['lampEA'] = c.via(c.FT, [E_, A_])
        K['nose'] = c.via(c.FT, [fp(0, S['nose_y'][0]), fp(L['A'][0] * 0.55, S['nose_y'][1]), A_], True)
        H = tp(*S['cowl'][-1])
        K['hood_side'] = c.via(c.HC, [B] + [tp(*p) for p in S['hood_side']] + [H], True)
        K['cowl'] = c.plan(S['cowl'])
        K['ws_low'], K['ws_top'] = c.via(c.WS, [tp(*p) for p in S['ws_low']], True), c.via(c.WS, [tp(*p) for p in S['ws_top']], True)
        W1, W2 = K['ws_low'][-1], K['ws_top'][-1]
        K['ws_side'] = c.via(c.WS, [W1] + [tp(*p) for p in S.get('ws_side', [])] + [W2], True)
        Q = sp(*S['door_f'][0])
        K['cowl_w'] = c.via(c.BAR, [H, W1]); K['cowl_q'] = c.via(c.BAR, [H, Q])
        K['door_f'], K['door_r'], K['door_b'], K['belt1'] = c.side(S['door_f']), c.side(S['door_r']), c.side([S['door_f'][-1], S['door_r'][-1]], False), c.side(S['belt'][0])
        if 'door2_r' in S:
            K['door2_r'], K['door2_b'], K['belt2'] = c.side(S['door2_r']), c.side([S['door_r'][-1], S['door2_r'][-1]], False), c.side(S['belt'][1])
        yb, yt = S['foot_y'], S['door_f'][-1][1]
        K['archF_front'] = c.arch(c.za, c.foot(S['nose_foot']), S['seam_f']); K['archF_mid'] = c.arch(c.za, S['seam_f'], 180 - c.foot(yt)); K['archF_foot'] = c.arch(c.za, 180 - c.foot(yt), 180 - c.foot(yb))
        K['archR_main'] = c.arch(-c.za, c.foot(yb), 180 - S['seam_r']); K['archR_rear'] = c.arch(-c.za, 180 - S['seam_r'], 180 - c.foot(S['tail_foot']))
        K['seam_f'] = c.via(c.FT, [D] + [sp(*p) for p in S.get('seam_f_via', [])] + [K['archF_front'][-1]], True)
        K['sill_f'] = c.via(c.SIDE, [K['archF_mid'][-1], K['door_f'][-1]]); K['sill_b'] = c.via(c.SIDE, [K['archF_foot'][-1], K['archR_main'][0]])
        K['chin'] = c.via(c.FT, [fp(0, S['chin'][0])] + [fp(x, y) for x, y in S['chin'][1]] + [K['archF_front'][0]], True)
        # rear
        T = S['T']; TA, TB, TC, TD, TE = rp(*T['A']), rp(*T['B']), sp(*T['C']), sp(*T['D']), rp(*T['E'])
        via = lambda k: [rp(*p) if len(p) == 2 else sp(*p[1:]) for p in T.get(k, [])]
        K['tailAB'] = c.via(c.RT, [TA] + via('AB') + [TB], True); K['tailBC'] = c.via(c.RT, [TB] + via('BC') + [TC], True)
        K['tailCD'] = c.via(c.RT, [TC] + via('CD') + [TD], True); K['tailDE'] = c.via(c.RT, [TD] + via('DE') + [TE], True); K['tailEA'] = c.via(c.RT, [TE, TA])
        K['seam_r'] = c.via(c.RT, [TD] + [sp(*p) for p in S.get('seam_r_via', [])] + [K['archR_rear'][0]], True)
        G = c.rp(*S['gate_low'][-1]); K['gate_low'] = c.rearv(S['gate_low']); K['gate_leg'] = c.via(c.RT, [G, TE])
        K['tail_chin'] = c.via(c.RT, [rp(0, S['tail_chin'][0])] + [rp(x, y) for x, y in S['tail_chin'][1]] + [K['archR_rear'][-1]], True)
        if S['body'] == 'notch':
            K['rg_top'], K['rg_low'] = c.via(c.RG, [tp(*p) for p in S['rg_top']], True), c.via(c.RG, [tp(*p) for p in S['rg_low']], True)
            R2, R1 = K['rg_top'][-1], K['rg_low'][-1]
            K['roof_side'] = c.plan([(W2[0], W2[2])] + S['roof_side'] + [(R2[0], R2[2])]); K['rg_side'] = c.via(c.RG, [R2, R1])
            K['deck'] = c.via(c.TR, [tp(*p) for p in S['deck']], True); T1 = K['deck'][-1]
            K['deck_c'] = c.via(c.TR, [R1, T1]); K['trunk_side'] = c.via(c.TR, [T1] + [tp(*p) for p in S['trunk_side']] + [TB], True)
        else:  # a gate that stands between the roof's rear edge and the bumper
            K['gate_top'] = c.via(c.TR, [c.TR.lift(c.F, c.TR.to2d(np.array([p])))[0] for p in S['gate_top']], True); R2 = K['gate_top'][-1]
            K['roof_side'] = c.via(c.BAR, [W2] + [tp(*p) for p in S['roof_side']] + [R2], True)
            K['gate_side'] = c.via(c.TR, [R2] + [rp(*p) for p in S['gate_side']] + [TB], True)

    def skin(c):
        K, S, P, F = c.K, c.S, c.P, c.F; zf = S['door_f'][1][0]
        hood = P('Hood', (0, K['cowl'][0][1], K['cowl'][0][2]))
        c.pan(hood, c.HC, [full(K['nose']), K['lampAB'], K['hood_side'], full(K['cowl']), mir(K['hood_side']), mir(K['lampAB'])])
        roof = P('Roof'); body = P('Body')
        back = K['rg_top'] if S['body'] == 'notch' else K['gate_top']
        c.pan(roof, S.get('roof_chart', c.TOP), [full(K['ws_top']), K['roof_side'], full(back), mir(K['roof_side'])], **(S.get('roof_kw', {}) if not c.lod else {}))
        two = 'door2_r' in S
        ring = [K['cowl_w'], K['ws_side'], K['roof_side']] + ([K['rg_side'], K['deck_c'], K['trunk_side']] if S['body'] == 'notch' else [K['gate_side']]) + \
               [K['tailBC'], K['tailCD'], K['seam_r'], K['archR_main'], K['sill_b'], K['archF_foot'], K['sill_f'], K['door_b']] + ([K['door2_b'], K['door2_r'], K['belt2']] if two else [K['door_r']]) + [K['belt1'], K['cowl_q']]
        c.dlo = [c.side(S['dlo'][0], False), c.side(S['dlo'][1])]
        inl = c.clad('side')

        def flank(t):
            c.pan(t, c.BAR, ring, holes=[c.dlo], hole_flange=0.012, inlays=inl)
            c.pan(t, c.BAR, [K['hood_side'], K['cowl_q'], K['door_f'], K['sill_f'], K['archF_mid'], K['seam_f'], K['lampCD'], K['lampBC']], inlays=inl)
            if two: c.pan(t, c.BAR, [K['belt2'], K['door_r'], K['door2_b'], K['door2_r']], inlays=inl)
        c.both(body, flank)
        door = P('Door_L', c.sp(zf, 0.6) - A(0.03, 0, 0))
        c.pan(door, c.BAR, [K['belt1'], K['door_f'], K['door_b'], K['door_r']], inlays=inl)
        seams = P('Body_Seams')

        def dark(t):
            for k in ('hood_side', 'door_f', 'door_r', 'door_b', 'seam_f', 'seam_r', 'roof_side') + (('door2_r', 'door2_b') if two else ()) + (('trunk_side',) if S['body'] == 'notch' else ('gate_side',)) + ('gate_leg', 'tailEA', 'tailDE', 'tailAB', 'tailBC', 'tailCD', 'lampDE', 'lampCD', 'lampEA'): c.ribbon(t, K[k])
        c.both(seams, dark)
        if not c.lod:
            for k in ('nose', 'cowl', 'gate_low'): c.ribbon(seams, full(K[k]))
        c.pan(P('Body_Trim'), c.HC, [full(K['cowl']), K['cowl_w'], full(K['ws_low']), mir(K['cowl_w'])], 'Grille', seam=False, off=-0.006)

    def glass(c):
        K, S, P = c.K, c.S, c.P; trim = P('Body_Trim')
        ws = P('Glass_Windshield', K['ws_low'][0])
        outer = [full(K['ws_low']), K['ws_side'], full(K['ws_top']), mir(K['ws_side'])]
        # ceramic frit: a black border that belongs to the body and stays when the pane breaks
        loop = chain(outer, 0.05); u = c.WS.to2d(loop); inner, _ = inset(c.F, loop, u * A(handedness(c.WS, c.F, u), 1), S.get('frit', 0.035))
        inner = snap(c.F, inner); inner = np.vstack([inner, inner[:1]])
        if not c.lod: c.pan(trim, c.WS, outer, 'Grille', holes=[[inner]], seam=False, off=-0.003, edge=0.16)
        c.pan(ws, c.WS, [inner] if not c.lod else outer, 'Glass', seam=False, off=-0.004, edge=0.17 if not c.lod else 0.6)
        side = P('Glass_Side_L', c.sp(*S['panes'][0][0]))
        panes = [[c.side(p + [p[0]], False)] for p in S['panes']]
        if not c.lod: c.both(trim, lambda t: c.pan(t, c.BAR, c.dlo, 'Grille', holes=panes, seam=False, off=-0.004, edge=0.16))
        for p in panes if not c.lod else [c.dlo]: c.pan(side, c.BAR, p, 'Glass', seam=False, off=-0.006, edge=0.17 if not c.lod else 0.6)
        back = P('Glass_Rear', (0, *(c.rp(0, S['rg_mid'])[1:] if S['body'] != 'notch' else K['rg_top'][0][1:])))
        if S['body'] == 'notch':
            outer = [full(K['rg_top']), K['rg_side'], full(K['rg_low']), mir(K['rg_side'])]
            loop = chain(outer, 0.05); u = c.RG.to2d(loop); inner, _ = inset(c.F, loop, u * A(handedness(c.RG, c.F, u), 1), 0.035); inner = snap(c.F, inner); inner = np.vstack([inner, inner[:1]])
            if not c.lod: c.pan(trim, c.RG, outer, 'Grille', holes=[[inner]], seam=False, off=-0.003, edge=0.16)
            c.pan(back, c.RG, [inner] if not c.lod else outer, 'Glass', seam=False, off=-0.004, edge=0.17 if not c.lod else 0.6)
            c.pan(trim, c.TR, [full(K['rg_low']), K['deck_c'], full(K['deck']), mir(K['deck_c'])], 'Grille', seam=False, off=-0.005)

    def recess(c, part, chart, segs, depth, side_mat, back_mat, edge=0.14):
        """Pocket behind an opening: walls plus a floor that follows the skin at `depth`."""
        if c.lod: c.pan(part, chart, segs, back_mat, seam=False, off=-0.01, passes=0); return
        loop = chain(segs, c.edge, c.turn); u = chart.to2d(loop); _, m = inset(c.F, loop, u * A(handedness(chart, c.F, u), 1), 0.0)
        skirt(part, c.F, loop, m, depth, side_mat)
        c.pan(part, chart, segs, back_mat, seam=False, off=-depth, edge=edge, passes=0)

    def slats(c, part, view, rows, depth, h, w, mat='Grille', edge=0.24):
        """Horizontal bars across an opening: rows of (y, half width) or (y, x0, x1) as seen from the front."""
        if c.lod: return
        for r in rows:
            y, x0, x1 = r if len(r) == 3 else (r[0], -r[1], r[1])
            bar(part, c.F, view([(x0, y), (x1, y)]), w, h, mat, edge, off=-depth, turn=0.4)

    def front_end(c):
        K, S, P = c.K, c.S, c.P; G = S['grille']
        bump = P('Bumper_F', (0, 0.42, c.zn - 0.15))
        openings = [([c.frontv(o['pts'] + [o['pts'][0]], o.get('spline', False))], o) for o in G]
        both = []
        for seg, o in openings:
            both.append((seg, o))
            if o.get('pair'): both.append(([mir(seg[0])], o))
        c.pan(bump, c.FT, [full(K['nose']), K['lampEA'], K['lampDE'], K['seam_f'], K['archF_front'], full(K['chin']), mir(K['archF_front']), mir(K['seam_f']), mir(K['lampDE']), mir(K['lampEA'])],
              holes=[s for s, _ in both] if not c.lod else (), hole_flange=0.0, inlays=c.clad('front') + ([] if not c.lod else [(s, 'Grille') for s, _ in both] + c.plate_inlay(S['plate_f'], 1)))
        if not c.lod:
            for seg, o in both: c.recess(bump, c.FT, seg, o.get('depth', 0.05), o.get('wall', 'Grille'), o.get('back', 'Underbody'))
            for o in G:
                if o.get('pair'):
                    p = np.array(o['pts']); lo, hi = p[:, 1].min(), p[:, 1].max(); x0, x1 = np.sort(p[:, 0])[[1, 2]]
                    c.both(bump, lambda q: [bar(q, c.F, c.frontv([(x0 - 0.012, lo + (hi - lo) * t), (x1 + 0.012, lo + (hi - lo) * t)]), 0.02, 0.012, 'Grille', 0.24, off=-0.016, turn=0.5) for t in ((0.36, 0.66) if hi - lo < 0.15 else (0.28, 0.5, 0.72))])
            for y, x in S['slats_f']: c.slats(bump, c.frontv, [(y, x)], 0.02, 0.012, 0.022)
            if 'chrome_f' in S:
                for pts, w in S['chrome_f']: bar(bump, c.F, c.frontv(pts, True), w, 0.008, 'Chrome', 0.14)
        c.plate(bump, c.fp(0, S['plate_f'])[2] + 0.012, S['plate_f'], 1, S.get('plate_tilt', 0.06))
        c.lamp()

    def plate_inlay(c, y, s, size=(0.42, 0.11)):
        w, h = size[0] / 2, size[1] / 2; f = c.frontv if s > 0 else c.rearv
        return [([f([(-w, y - h), (w, y - h), (w, y + h), (-w, y + h), (-w, y - h)])], 'Plate')] if c.lod else []

    def plate(c, part, z, y, s, tilt=0.0, size=(0.42, 0.11)):
        if c.lod: return
        w, h = size[0] / 2, size[1] / 2
        quad(part, (-w * s, y - h, z), (w * s, y - h, z), (w * s, y + h, z - s * tilt * 2 * h), (-w * s, y + h, z - s * tilt * 2 * h), 'Plate')
        if not c.lod: cbox(part, (size[0] + 0.02, size[1] + 0.02, 0.012), (0, y, z - s * 0.008 - s * tilt * h), 0.004, 'Grille')

    def lamp(c):
        """Head lamp: dark pocket, light guide along the brow, projector lenses, indicator below, clear cover flush with the skin."""
        K, S, P, F = c.K, c.S, c.P, c.F; L = S['L']
        seg = [K['lampAB'], K['lampBC'], K['lampCD'], K['lampDE'], K['lampEA']]
        head = P('Light_Head_L', chain(seg, 0.1).mean(0)); ind = P('Light_Indicator_FL', chain(seg, 0.1).mean(0))
        if c.lod:
            c.pan(head, c.FT, seg, 'LightHead', seam=False, passes=0)
        else:
            c.recess(head, c.FT, seg, 0.045, 'Grille', 'Grille')
        FT = c.FT
        drl = np.vstack([K['lampAB'], K['lampBC'][1:]]); low = K['lampDE'][::-1]
        ctr = chain(seg, 0.05).mean(0)
        pull = lambda s, t: snap(F, s + (ctr - s) * t)
        if not c.lod:
            bar(head, F, pull(drl, 0.16)[2:-6], 0.013, 0.008, 'LightHead', 0.09, off=-0.024)
            for t in S.get('projectors', (0.35, 0.62)):
                q = FT.to2d(np.array([K['lampEA'].mean(0), K['lampCD'].mean(0)])); p = FT.lift(F, (q[:1] + (q[1:] - q[:1]) * t)); n = normal(F, p)[0]; n = unit(n * A(0.45, 0.3, 1)); at = p[0] - n * 0.04
                disc(head, at, n, S.get('proj_r', 0.034), 0.016, 'Chrome', 'LightHead')
        bar(ind, F, pull(low, 0.18), 0.012 if not c.lod else 0.02, 0.008 if not c.lod else 0.004, 'LightIndicator', 0.12 if not c.lod else 0.6, off=-0.022 if not c.lod else 0.002)
        if not c.lod: c.pan(head, FT, seg, 'LightLens', seam=False, off=-0.002, edge=0.16, passes=1)

    def rear_end(c):
        K, S, P, F = c.K, c.S, c.P, c.F
        bump = P('Bumper_R', (0, 0.45, c.zt + 0.15)); body = P('Body')
        holes = [[c.rearv(S['valance'] + [S['valance'][0]])]] if 'valance' in S else []
        c.pan(bump, c.RT, [full(K['gate_low']), K['gate_leg'], K['tailDE'], K['seam_r'], K['archR_rear'], full(K['tail_chin']), mir(K['archR_rear']), mir(K['seam_r']), mir(K['tailDE']), mir(K['gate_leg'])],
              inlays=[(h, 'Grille') for h in holes] + c.clad('rear') + (low := c.plate_inlay(S['plate_r'][0], -1) if S['plate_r'][0] < S['gate_low'][0][1] else []))
        c.gate_plate = [] if low or not c.lod else c.plate_inlay(S['plate_r'][0], -1)
        leg = [K['tailAB'], K['tailEA'], K['gate_leg']]
        if S['body'] == 'notch': c.pan(body, c.TR, [full(K['deck']), K['trunk_side']] + leg + [full(K['gate_low'])] + [mir(s) for s in leg[::-1]] + [mir(K['trunk_side'])], inlays=c.gate_plate)
        else: c.gate(leg)
        # tail lamps are split into zones in the rear chart
        seg = [K['tailAB'], K['tailBC'], K['tailCD'], K['tailDE'], K['tailEA']]; loop = chain(seg, 0.04); u = c.RT.to2d(loop); at = loop.mean(0)
        zones = S['tail_zones']; lo, hi = u.min(0), u.max(0)
        for name, mat, a, b, y0, y1 in zones:
            z = clip_poly(u, lo[0] + (hi[0] - lo[0]) * a, lo[0] + (hi[0] - lo[0]) * b, lo[1] + (hi[1] - lo[1]) * y0, lo[1] + (hi[1] - lo[1]) * y1)
            if len(z) < 3: continue
            z = np.vstack([a_ + (b_ - a_) * np.linspace(0, 1, max(2, int(np.linalg.norm(b_ - a_) / 0.03) + 1), endpoint=False)[:, None] for a_, b_ in zip(z, np.roll(z, -1, 0))])  # or the outline would cut the corner as a chord
            pts = c.RT.lift(F, z); p = P(name, at)
            panel(p, F, c.RT, [np.vstack([pts, pts[:1]])], (), mat, edge=0.12 if not c.lod else 0.6, gap=0.0015 if not c.lod else 0, flange=0.02 if not c.lod else 0, passes=2 if not c.lod else 1, tol=0.004 if not c.lod else 0.012, turn=0.42, off=0 if not c.lod else 0.006)
        if S.get('plate_r'):
            y, tilt = S['plate_r']; c.plate(bump if y < S['gate_low'][0][1] else body, c.rp(0, y)[2] - 0.010, y, -1, tilt)

    def gate(c, leg):
        """Tailgate of a hatch or the twin rear doors of a van, with its window."""
        K, S, P, F = c.K, c.S, c.P, c.F; body, trim, glass = P('Body'), P('Body_Trim'), P('Glass_Rear')
        wins = S['gate_glass']; holes, rings = [], []
        for w in wins:
            holes.append([c.rearv(w + [w[0]])])
        c.pan(body, c.TR, [full(K['gate_top']), K['gate_side']] + leg + [full(K['gate_low'])] + [mir(s) for s in leg[::-1]] + [mir(K['gate_side'])], holes=holes, hole_flange=0.012, inlays=c.gate_plate)
        for h in holes:
            loop = chain(h, 0.06, 0.2); u = c.RV.to2d(loop); inner, _ = inset(F, loop, u * A(handedness(c.RV, F, u), 1), 0.03); inner = snap(F, inner); inner = np.vstack([inner, inner[:1]])
            if not c.lod: c.pan(trim, c.RV, h, 'Grille', holes=[[inner]], seam=False, off=-0.004, edge=0.16)
            c.pan(glass, c.RV, [inner] if not c.lod else h, 'Glass', seam=False, off=-0.005, edge=0.17 if not c.lod else 0.6)

    def trim(c):
        K, S, P, F = c.K, c.S, c.P, c.F; t = P('Body_Trim')
        if not c.lod:
            def side(q):
                for k in ('belt1', 'belt2') if S.get('belt_trim', True) else ():
                    if k in K: bar(q, F, K[k], 0.018, 0.007, S.get('belt_mat', 'Chrome'), 0.26, turn=0.5)
                if S.get('dlo_chrome', True): bar(q, F, c.dlo[1], 0.012, 0.005, S.get('belt_mat', 'Chrome'), 0.22, turn=0.42)
            c.both(t, side)
            for z, y in S['handles'][1:]: c.both(t, lambda q, z=z, y=y: c.handle(q, z, y))
            c.handle(P('Door_L'), *S['handles'][0])
            c.strips()
            w = P('Body_Trim')
            for a in S['wipers']:
                n = normal(F, a_ := c.via(c.WS, [c.tp(*p) for p in a])); bar(w, F, a_, 0.016, 0.012, 'Rubber', 0.2, off=0.004)
        if 'rail' in S: c.both(t, c.rail)
        m = S['mirror']; c.mirror_(P('Mirror_L', c.sp(*m['at'])), m)

    def strips(c):
        """Loose lines from the style sheet: (view, points, width, height, material[, mirrored])."""
        for view, pts, w, h, mat, *both in c.S.get('strips', []):
            f = {'side': c.side, 'rear': c.rearv, 'front': c.frontv}[view]
            put = lambda q: bar(q, c.F, f(pts, False), w, h, mat, 0.24, off=0.0008, turn=0.5)
            if view == 'side' or both: c.both(c.P('Body_Trim'), put)
            else: put(c.P('Body_Trim'))

    def rail(c, q):
        """Roof rail on a middle foot, bowed like the roof; its highest point sets the overall height of the car."""
        z0, z1, x, mat = c.S['rail']; z = np.linspace(z0, z1, 7 if not c.lod else 4); p = np.array([c.tp(x, v) for v in z]); f = np.minimum(1, np.minimum(z0 - z, z - z1) / 0.15)
        p[:, 1] += np.where(f > 0, c.H - 0.012 - p[:, 1].max(), -0.004)
        tube(q, p, 0.012, mat, 5 if not c.lod else 3, flat=(1.4, 1), caps=False)
        if not c.lod: v = (z0 + z1) / 2; g = c.tp(x, v); box(q, (0.03, 0.05, 0.10), (x, g[1] + 0.012, v), mat)

    def handle(c, q, z, y):
        p = c.side([(z + 0.10, y), (z - 0.10, y + 0.004)], False); n = normal(c.F, p[len(p) // 2][None])[0]
        bar(q, c.F, p, 0.026, 0.010, c.S.get('handle_mat', 'Paint'), 0.07, off=0.002, taper=True)
        cup = np.array([[1, y + 0.028 * math.sin(t), z + 0.065 * math.cos(t)] for t in np.linspace(0, 2 * math.pi, 11)])
        panel(q, c.F, c.SIDE, [on(c.F, c.SIDE, cup)], (), 'Grille', edge=0.06, off=0.0015, passes=0, turn=0.7)

    def mirror_(c, part, m):
        at = c.sp(*m['at']); w, h, d = m['size']
        def shape(V):
            f = V[:, 2] / (d / 2); V = V.copy()
            k = 1 - 0.30 * step01(f, -0.2, 1.0); V[:, 1] *= k; V[:, 0] = V[:, 0] * k + 0.0
            V[:, 2] -= 0.18 * (V[:, 0] + w / 2) + 0.0
            V[:, 1] += 0.10 * V[:, 0]
            return V
        ctr = at + A(*m['off'])
        q = Part('t'); (cbox if c.lod else rbox)(q, (w, h, d), (0, 0, 0), min(w, h, d) * (0.3 if c.lod else 0.42), 'Paint', fn=shape, cuts=(0, 0, 0) if c.lod else (1, 0, 1)); part.take(q, ctr)
        g = [(-w * 0.44, -h * 0.40), (w * 0.44, -h * 0.40), (w * 0.44, h * 0.40), (-w * 0.44, h * 0.40)]
        z = lambda x: ctr[2] - d / 2 - 0.004 - 0.18 * (x + w / 2)
        pts = [(ctr[0] + x, ctr[1] + y + 0.10 * x, z(x)) for x, y in g]
        quad(part, pts[1], pts[0], pts[3], pts[2], 'Chrome')
        if not c.lod: tube(part, [at + A(-0.03, 0, 0), at * 0.5 + ctr * 0.5 + A(0, -h * 0.30, 0), ctr + A(-w * 0.15, -h * 0.35, 0)], [0.022, 0.020, 0.020], m.get('stalk', 'Grille'), 6, flat=(1.5, 0.8), caps=False)

    def under(c):
        """Arch liners, belly pan and exhaust: dark, but they stop daylight showing under the car."""
        S, P, F, r = c.S, c.P, c.F, c.r; u = P('Body_Under'); yb = S['foot_y'] - 0.01; Ra = F.Ra
        segs = 12 if not c.lod else 5
        def side(q):
            for za, a0, a1, xi in ((c.za, c.foot(S['nose_foot']), 180 - c.foot(S['foot_y']), S.get('liner_x', 0.52)), (-c.za, c.foot(S['foot_y']), 180 - c.foot(S['tail_foot']), S.get('liner_x', 0.52))):
                t = np.radians(np.linspace(a0, a1, segs + 1)); y, z = r + (Ra + 0.002) * np.sin(t), za + (Ra + 0.002) * np.cos(t)
                o = on(F, c.SIDE, np.stack([0 * t + 1, r + Ra * np.sin(t), za + Ra * np.cos(t)], 1))
                o = c.SIDE.lift(F, c.SIDE.to2d(np.stack([0 * t + 1, r + Ra * np.sin(t), za + Ra * np.cos(t)], 1))) - A(0.004, 0, 0)
                i = np.stack([0 * t + xi, y, z], 1); n = np.stack([0 * t, -np.sin(t), -np.cos(t)], 1); k = len(t); j = np.arange(k - 1)
                V, N = np.vstack([o, i]), np.vstack([n, n]); q.add(V, N, orient(V, N, np.vstack([np.stack([j, j + 1, j + 1 + k], 1), np.stack([j, j + 1 + k, j + k], 1)])), 'Underbody')
                V = np.vstack([i, [[xi, r, za]]]); N = np.tile(A(1, 0, 0), (k + 1, 1)); q.add(V, N, orient(V, N, np.array([(m, m + 1, k) for m in range(k - 1)])), 'Underbody')
        c.both(u, side)
        W = c.W2 - 0.05; zf, zr = c.za, -c.za; xi = S.get('liner_x', 0.52); n0, t0 = c.zn - 0.10, c.zt + 0.08
        for x, z0, z1, x1 in ((W, zr + Ra, zf - Ra, W), (xi, zf - Ra, zf + Ra, xi), (xi, zr - Ra, zr + Ra, xi), (W, zf + Ra * 0.97, n0, W * 0.80), (W, zr - Ra * 0.97, t0, W * 0.86)):
            quad(u, (x, yb, z0), (-x, yb, z0), (-x1, yb, z1), (x1, yb, z1), 'Underbody') if z1 < z0 else quad(u, (-x, yb, z0), (x, yb, z0), (x1, yb, z1), (-x1, yb, z1), 'Underbody')
        flip_down(u)
        if not c.lod:
            for x in S['exhaust']:
                e = c.rp(abs(x), S['exhaust_y'])[2]
                lathe(u, [(0.036, 0.05), (0.036, -0.02), (0.029, -0.02), (0.0, 0.03)], 10, 'Chrome', 'z', (x, S['exhaust_y'], e), flip=False, mats=['Chrome', 'Chrome', 'Underbody'])
        c.exhaust = [(0.55, yb, c.zt + 0.3)] * 2 if not S['exhaust'] else [(abs(S['exhaust'][-1]), S['exhaust_y'], c.zt), (-abs(S['exhaust'][-1]) if len(S['exhaust']) > 1 else abs(S['exhaust'][-1]) - 0.08, S['exhaust_y'], c.zt)]

    def wheels(c):
        for n, z, t in (('FL', c.za, c.d['TF']), ('RL', -c.za, c.d['TR'])):
            at = (t / 2, c.r, z); w = c.P(f'Wheel_{n}', at); q = Part('w'); wheel(q, c.r, c.d['w'], c.S['wheel'], c.lod); w.take(q, at)
            cal = c.P(f'Caliper_{n}', at); s = 1 if n == 'RL' else -1
            if c.lod or c.S['wheel']['kind'] == 'steel': box(cal, (0.05, 0.12, 0.06), (at[0] - 0.03, at[1] + 0.03, at[2] + s * c.r * 0.42), 'Caliper')
            else:
                q = Part('k'); cbox(q, (0.07, c.r * 0.62, 0.075), (0, 0, 0), 0.012, 'Caliper', lambda V: V + np.stack([0 * V[:, 0], 0 * V[:, 1], -s * 1.6 * V[:, 1] ** 2], 1), (0, 1, 0)); cal.take(q, A(*at) + A(0.02, 0.02, s * c.r * 0.46))

    def cabin(c):
        S, P = c.S, c.P; I = S['cabin']; p = P('Interior'); fy, x = I['floor'], I['half']
        z0, z1 = I['z']; yb = I['belt']
        # tub: floor and side cards, facing inwards
        q = Part('tub'); V = [(-x, fy, z1), (x, fy, z1), (x, fy, z0), (-x, fy, z0)]; quad(q, *V, 'Interior')
        for s in (1, -1):
            a, b, d, e = (s * x, fy, z0), (s * x, fy, z1), (s * (x - 0.02), yb, z1), (s * (x - 0.02), yb, z0)
            quad(q, *((a, b, d, e) if s > 0 else (b, a, e, d)), 'Interior')
        quad(q, (x, fy, z0), (-x, fy, z0), (-x, yb, z0), (x, yb, z0), 'Interior'); inward(q, A(0, (fy + yb) / 2, (z0 + z1) / 2)); p.take(q)
        if I.get('shelf'): zs, ys, zs1 = I['shelf']; quad(p, (-x * 0.9, ys, zs), (x * 0.9, ys, zs), (x * 0.86, ys + 0.02, zs1), (-x * 0.86, ys + 0.02, zs1), 'Interior')
        if 'bulkhead' in I:
            z, w, y = I['bulkhead']
            for s in (1, -1): quad(p, (-w * s, fy, z), (w * s, fy, z), (w * s * 0.9, y, z), (-w * s * 0.9, y, z), 'Interior')
            quad(p, (x, fy, z), (-x, fy, z), (-x, fy, c.zt + 0.12), (x, fy, c.zt + 0.12), 'Interior')
        dz, dy = I['dash']
        slope = lambda V: V + np.stack([0 * V[:, 0], -0.25 * np.maximum(V[:, 2], 0), -0.12 * V[:, 0] ** 2], 1)
        if c.lod: box(p, (x * 1.9, 0.20, 0.42), (0, dy - 0.10, dz), 'Interior', slope)
        else: cbox(p, (x * 1.9, 0.20, 0.42), (0, dy - 0.10, dz), 0.05, 'Interior', slope, (3, 0, 0))
        if not c.lod: cbox(p, (0.30, 0.06, 0.12), (I['driver'], dy + 0.02, dz - 0.10), 0.02, 'Interior')
        for sx, sz in I['seats']: seat(p, sx, I['seat_y'], sz, I.get('seat_w', 0.50), c.lod)
        for bz, w, y in I.get('bench', []): seat(p, 0, y, bz, w, c.lod, bench=True)
        sw = P('SteeringWheel', (I['driver'], dy + 0.03, dz - 0.33)); sw.rot = I.get('column', 0.42)
        q = Part('sw'); n = 8 if c.lod else 14; a = np.arange(n) * 2 * math.pi / n
        tube(q, np.stack([0.18 * np.cos(a), 0.18 * np.sin(a), 0 * a], 1), 0.014, 'Interior', 3 if c.lod else 4, close=True)
        if not c.lod:
            cbox(q, (0.13, 0.09, 0.04), (0, 0, 0.012), 0.015, 'Interior')
            for v in ((0.17, 0.0), (-0.17, 0.0), (0, -0.17)): tube(q, [(v[0] * 0.3, v[1] * 0.3, 0.012), (v[0], v[1], 0)], 0.014, 'Interior', 4, caps=False)
        k, s = math.cos(sw.rot), math.sin(sw.rot); R = np.array([[1, 0, 0], [0, k, -s], [0, s, k]])
        q.V = [v @ R.T for v in q.V]; q.N = [v @ R.T for v in q.N]; sw.take(q, sw.origin)
        driver(p, I['driver'], I['seat_y'], I['seats'][0][1], sw.origin, sw.rot, c.lod)
        if not c.lod and 'bulkhead' not in I:
            z = c.S['ws_top'][0][1] + 0.20; y = float(c.F.roof(z)) - 0.085; m = Part('m'); cbox(m, (0.24, 0.065, 0.03), (0, 0, 0), 0.012, 'Interior')
            quad(m, (0.108, -0.025, -0.0165), (-0.108, -0.025, -0.0165), (-0.108, 0.025, -0.0165), (0.108, 0.025, -0.0165), 'Chrome'); p.take(m, (0, y, z)); box(p, (0.02, 0.07, 0.02), (0, y + 0.05, z + 0.02), 'Interior')
        c.empties = {'Cam_Cockpit': (I['driver'], I['eye'], I['seats'][0][1] + 0.12), 'Cam_Hood': (0, c.F.top(c.S['cowl_z'] + 0.25) + 0.22, c.S['cowl_z'] + 0.25), 'Exhaust_L': c.exhaust[0], 'Exhaust_R': c.exhaust[1]}


# ───────── shared components ─────────
def flip_down(part):
    """The most recent pan quads must face the road."""
    for i in range(len(part.N)):
        if len(part.V[i]) == 4 and abs(part.N[i][0][1]) > 0.9 and part.N[i][0][1] > 0:
            part.N[i] = -part.N[i]; part.T[i] = part.T[i][:, ::-1]


def inward(part, ctr):
    for i in range(len(part.V)):
        if ((ctr - part.V[i].mean(0)) * part.N[i][0]).sum() < 0: part.N[i] = -part.N[i]; part.T[i] = part.T[i][:, ::-1]


def clip_poly(u, x0, x1, y0, y1):
    """Sutherland–Hodgman against an axis-aligned box."""
    def cut(p, ax, v, s):
        out = []
        for i in range(len(p)):
            a, b = p[i], p[(i + 1) % len(p)]; da, db = s * (a[ax] - v), s * (b[ax] - v)
            if da >= 0: out.append(a)
            if da * db < 0: out.append(a + (b - a) * da / (da - db))
        return np.array(out) if out else np.zeros((0, 2))
    for ax, v, s in ((0, x0, 1), (0, x1, -1), (1, y0, 1), (1, y1, -1)):
        if len(u): u = cut(u, ax, v, s)
    if len(u): u = u[np.linalg.norm(u - np.roll(u, 1, 0), axis=1) > 1e-4]
    return u


def disc(P, at, n, r, depth, rim, face):
    """A projector lens facing along n: bezel plus slightly domed face."""
    n = unit(A(*n)); s = unit(np.cross(A(0, 1, 0), n)); u = np.cross(n, s); q = Part('d')
    lathe(q, [(r * 1.25, 0), (r * 1.18, depth), (r, depth * 0.8)], 10, rim, 'z', flip=True); lathe(q, [(r, depth * 0.8), (r * 0.55, depth * 1.15), (0, depth * 1.25)], 10, face, 'z', angle=80, flip=True)
    R = np.stack([s, u, n], 1)
    for i in range(len(q.V)): q.V[i] = q.V[i] @ R.T; q.N[i] = q.N[i] @ R.T
    P.take(q, at)


def seat(P, x, y, z, w, lod, bench=False):
    """Cushion, reclined back and head restraints. y is the top of the cushion, z the hip point."""
    if lod:
        box(P, (w, 0.16, 0.50), (x, y - 0.08, z + 0.14)); box(P, (w, 0.74, 0.13), (x, y + 0.33, z - 0.13), fn=lambda V: V - np.stack([V[:, 0] * (0.24 if bench else 0.4) * (V[:, 1] > 0), 0 * V[:, 0], 0.36 * V[:, 1]], 1)); return
    cu = (0, 0, 0) if bench else (2, 0, 0); sculpt = 0 if bench else 1
    hollow = lambda V: sculpt * np.maximum(0, 1 - (V[:, 0] / (w * 0.36)) ** 2)
    cbox(P, (w, 0.16, 0.50), (x, y - 0.08, z + 0.14), 0.045, 'Interior', lambda V: V - np.stack([0 * V[:, 0], 0.03 * hollow(V) * (V[:, 1] > 0), 0 * V[:, 0]], 1), cu)

    def back(V):
        return np.stack([V[:, 0] * (1 - (0 if bench else 0.22) * step01(V[:, 1], 0.0, 0.32)), V[:, 1], V[:, 2] - 0.035 * hollow(V) * (V[:, 2] > 0) - 0.36 * (V[:, 1] + 0.3)], 1)
    cbox(P, (w, 0.60, 0.13), (x, y + 0.26, z - 0.10), 0.045, 'Interior', back, cu)
    for hx in ((x,) if not bench else (x - w * 0.32, x + w * 0.32)): cbox(P, (0.26, 0.17, 0.09), (hx, y + 0.63, z - 0.32), 0.035, 'Interior')


def driver(P, x, y, z, rim, tilt, lod, size=0.18):
    """Somebody at the wheel. y is the top of the cushion, z the hip point, rim the centre of the steering wheel and tilt its rake."""
    lean = lambda V: np.stack([V[:, 0] * (0.80 + 0.55 * (V[:, 1] + 0.23)) * (1 - 0.35 * step01(V[:, 1], 0.12, 0.23)), V[:, 1], V[:, 2] * (1 - 0.5 * step01(V[:, 1], 0.05, 0.23)) - 0.30 * (V[:, 1] + 0.23)], 1)
    (box if lod else cbox)(P, (0.42, 0.46, 0.22), (x, y + 0.24, z + 0.04), *(('Cloth', lean) if lod else (0.05, 'Cloth', lean, (0, 1, 0))))
    head = [(0.0, -0.118), (0.046, -0.108), (0.070, -0.045), (0.078, 0.02), (0.070, 0.075), (0.0, 0.112)]; hy, hz, n = y + 0.625, z - 0.045, 9 if not lod else 6
    if lod: head = [head[0], head[2], head[4], head[5]]
    q = Part('head'); lathe(q, head, n, 'Skin', 'y', angle=80)
    lathe(q, [(0.083, 0.012), (0.080, 0.072), (0.050, 0.110), (0.0, 0.122)] if not lod else [(0.085, 0.01), (0.075, 0.09), (0.0, 0.122)], n, 'Interior', 'y', (0, 0, -0.014), angle=80, flip=False)
    if not lod: lathe(q, [(0.078, -0.055), (0.083, 0.014)], 5, 'Interior', 'y', (0, 0, -0.012), angle=80, arc=(math.pi * 0.55, math.pi * 1.45), flip=False); lathe(q, [(0.052, -0.19), (0.047, -0.09)], 6, 'Skin', 'y', (0, 0, -0.012), angle=80, flip=False)
    box(q, (0.142, 0.030, 0.03), (0, 0.012, 0.064), 'Grille', lambda V: np.stack([V[:, 0] * (1 - 0.35 * (V[:, 2] > 0)), V[:, 1], V[:, 2]], 1))  # sunglasses: the one feature that reads through a windscreen
    for i in range(len(q.V)): q.V[i] = q.V[i] * A(1, 1, 1.22)
    P.take(q, (x, hy, hz))
    for s in (1, -1):
        hand = A(*rim) + A(s * size * 0.93, size * 0.42 * math.cos(tilt), size * 0.42 * math.sin(tilt)); path = [(x + s * 0.17, y + 0.40, z - 0.05), (x + s * 0.24, y + 0.17, z + 0.12 + 0.3 * max(0.0, hand[2] - z - 0.5)), hand - A(0, 0, 0.02)]
        tube(P, path, [0.052, 0.044, 0.032], 'Cloth', 5 if not lod else 3, caps=False)
        if not lod: box(P, (0.05, 0.075, 0.07), hand, 'Skin')


def wheel(P, r, w, style, lod=0):
    """Tyre, alloy or steel rim and disc, spinning about X; the outboard face looks along +X."""
    n = 24 if not lod else 12; h = w / 2; rr = r * style.get('rim', 0.68)
    if lod:
        lathe(P, [(rr, -h * 0.8), (r * 0.97, -h), (r, -h * 0.7), (r, h * 0.7), (r * 0.97, h), (rr, h * 0.92)], n, 'Rubber', 'x')
        lathe(P, [(rr, h * 0.92), (rr * 0.90, h * 0.74)], n, 'Rim', 'x', angle=60, flip=True)
        # spokes and gaps as alternating sectors of one shallow dish
        k = style['n'] * 2; a = (np.arange(k) - 0.5) * 2 * math.pi / k; a = a + np.where(np.arange(k) % 2, 1, -1) * math.pi / k * (0.18 if style['kind'] == 'twin' else 0.0)
        V = np.vstack([np.stack([0 * a + h * 0.74, rr * 0.91 * np.cos(a), rr * 0.91 * np.sin(a)], 1), [[h * 0.66, 0, 0]]]); N = unit(np.vstack([np.stack([0 * a + 1, -0.15 * np.cos(a), -0.15 * np.sin(a)], 1), [[1, 0, 0]]]))
        P.add(V, N, orient(V, N, np.array([(i, (i + 1) % k, k) for i in range(k)])), None, mats=['Underbody' if i % 2 else 'Rim' for i in range(k)]); return P
    tyre = [(rr, -h + 0.012), (r * 0.95, -h), (r, -h + 0.035), (r, h - 0.04), (r * 0.98, h - 0.014), (r * 0.90, h), (rr, h - 0.012)]
    lathe(P, tyre, n, 'Rubber', 'x', angle=50, flip=True)
    # barrel seen between the spokes, and the lip
    lathe(P, [(rr + 0.002, h - 0.007), (rr - 0.020, h - 0.016), (rr - 0.03, -h + 0.02)], n, 'Rim', 'x', angle=50, flip=True)
    lathe(P, [(rr, -h + 0.014), (rr * 0.35, -h + 0.02)], 14, 'Underbody', 'x', flip=True)
    kind = style['kind']; rd = rr * 0.80
    if kind != 'steel': lathe(P, [(rd, 0.004), (rd, 0.022), (rd * 0.52, 0.022)], 18, 'Disc', 'x', flip=True)
    face = h - style.get('dish', 0.022); hub = rr * 0.24
    if kind == 'steel':  # pressed steel wheel with a plastic cover: ring of vents
        lathe(P, [(rr - 0.012, face - 0.006), (rr * 0.80, face + 0.008), (rr * 0.72, face - 0.004)], n, 'Rim', 'x', angle=70, flip=True); lathe(P, [(rr * 0.52, face - 0.002), (rr * 0.45, face + 0.012), (hub, face + 0.016), (hub * 0.8, face + 0.03), (0, face + 0.032)], 14, 'Rim', 'x', angle=50, flip=True)
        count, tw = style['n'], 0
        for i in range(count): spoke(P, 2 * math.pi * i / count, rr * 0.48, rr * 0.75, 0.030, 0.034, face + 0.002, face + 0.002, 0.03)
        return P
    lathe(P, [(hub * 1.05, face - 0.05), (hub, face - 0.002), (hub * 0.55, face + 0.002), (hub * 0.45, face + 0.010), (0, face + 0.012)], 12, 'Rim', 'x', angle=40, flip=True)
    for i in range(style['n']):
        a = 2 * math.pi * i / style['n']
        for d in ((-1, 1) if kind == 'twin' else (0,)):
            spoke(P, a, hub * 0.7, rr - 0.014, style['w0'], style['w1'], face - 0.004, h - 0.016, 0.034, d * style.get('split', 0.0))
    return P


def spoke(P, a, r0, r1, w0, w1, x0, x1, depth, split=0.0):
    """One tapered spoke with chamfered sides; `split` fans a twin pair apart towards the rim (radians)."""
    k = 3; t = np.linspace(0, 1, k); R = r0 + (r1 - r0) * t; W = (w0 + (w1 - w0) * t) / 2; X = x0 + (x1 - x0) * t + 0.008 * np.sin(t * math.pi); ang = a + split * (0.25 + 0.75 * t)
    d, s = np.stack([0 * t, np.cos(ang), np.sin(ang)], 1), np.stack([0 * t, -np.sin(ang), np.cos(ang)], 1); ex = A(1, 0, 0)
    c = d * R[:, None] + ex * X[:, None]
    rows = [c - s * W[:, None] * 1.15 - ex * depth, c - s * W[:, None], c + s * W[:, None], c + s * W[:, None] * 1.15 - ex * depth]
    i = np.arange(k - 1)
    for p, q, n in ((rows[0], rows[1], -s), (rows[1], rows[2], np.tile(ex, (k, 1))), (rows[2], rows[3], s)):
        V, N = np.vstack([p, q]), np.vstack([n, n]); P.add(V, N, orient(V, N, np.vstack([np.stack([i, i + 1, i + 1 + k], 1), np.stack([i, i + 1 + k, i + k], 1)])), 'Rim')
