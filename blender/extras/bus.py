"""A twelve-metre low-floor city bus. Same shell-and-panel method as car.py, but the skin is a rounded box whose glazing is one black band
running from the windscreen round both flanks. Doors are on the right (−X); the left side carries an emergency exit in their place, because the
damage model knocks out whatever is called Door_* and hangs beside the middle of the vehicle."""
import math
import numpy as np
from geo import *
from car import Car, disc, driver, seat, flip_down, full, mir
import display

R, L, W, H = 0.48, 11.8, 2.55, 3.05
ZN, ZT, ZA = 5.65, -6.15, 2.95
Y0, WAIST, BAND, SPLIT = 0.30, 1.06, 2.44, 2.76      # skirt edge, glass band, and the line where the flanks hand over to the roof
ZF, ZR, ZE = 4.92, -5.80, -5.25                      # front seam, rear seam, end of the glass band
DOOR, FRONT_DOOR = (0.72, -0.62), (4.92, 3.62)
PILLARS = [4.92, 3.62, 2.17, 0.72, -0.62, -2.10, -3.62, -5.25]


class Shell:
    Ra = 0.56

    def __init__(s):
        s.side = Curve([(0.2, 1.240), (0.34, 1.258), (0.5, 1.268), (0.8, 1.271), (1.5, 1.271), (2.0, 1.262), (2.45, 1.240), (2.8, 1.212)], 0.06)
        s.front = Curve([(0.2, 5.50), (0.34, 5.59), (0.5, 5.635), (0.7, 5.648), (1.0, 5.648), (1.3, 5.632), (1.8, 5.575), (2.3, 5.49), (2.7, 5.40), (3.0, 5.32)], 0.05)
        s.rear = Curve([(0.2, 6.06), (0.35, 6.12), (0.5, 6.146), (0.8, 6.148), (1.6, 6.146), (2.2, 6.125), (2.6, 6.09), (3.0, 6.05)], 0.05)

    def __call__(s, P):
        x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
        b = smax(x - s.side(y), y - (2.86 - 0.028 * x * x), 0.35)
        b = smax(b, z - (s.front(y) - 0.07 * x**2 - 0.03 * x**4), 0.52)
        b = smax(b, -z - (s.rear(y) - 0.012 * x**2 - 0.012 * x**4), 0.24)
        return smax(b, 0.265 - y, 0.05)

    def top(s, z): return 2.86


def rr(x0, x1, y0, y1, r, n=4):
    """Closed rounded rectangle as rough drawing points; r = 0 keeps plain corners."""
    if r <= 0: return [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]
    sx = 1 if x1 > x0 else -1; out = []
    for cx, cy, a0 in ((x1 - sx * r, y0 + r, -90), (x1 - sx * r, y1 - r, 0), (x0 + sx * r, y1 - r, 90), (x0 + sx * r, y0 + r, 180)):
        for a in np.radians(np.linspace(a0, a0 + 90, n + 1)): out.append((cx + sx * r * math.cos(a), cy + r * math.sin(a)))
    return out + [out[0]]


class Bus(Car):
    def __init__(c, lod):
        c.lod = lod; c.F = Shell(); c.r, c.za, c.W2, c.H, c.zn, c.zt = R, ZA, W / 2, H, ZN, ZT
        c.d = dict(TF=2.1, TR=1.9, w=0.28)
        c.S = {'foot_y': Y0, 'slats_f': [], 'cloth': (0.10, 0.17, 0.30)}
        c.edge = 0.12 if not lod else 0.5; c.wide = 0.46 if not lod else 1.0; c.tol = 0.006 if not lod else 0.03; c.turn = 0.35 if not lod else 0.8; c.soft = 0.012 if not lod else 0.05
        c.gap = 0.0035 if not lod else 0.0; c.flange = 0.025 if not lod else 0.0; c.round = 1 if not lod else 0
        c.SIDE, c.TOP = Planar((1, 0, 0), (0, 0, 0)), Planar((0, 1, 0), (0, 0.4, 0))
        c.FV, c.RV = Planar((0, 0, 1), (0, 0, 0)), Planar((0, 0, -1), (0, 0, 0))
        c.FT, c.RT = Turret(4.40, 1), Turret(-4.95, -1)
        c.parts = {}

    def pan(c, part, chart, outer, mat='Paint', holes=(), seam=True, **k):
        k.setdefault('edge', c.edge); k.setdefault('tol', c.tol); k.setdefault('turn', c.turn); k.setdefault('soft', c.soft)
        return panel(part, c.F, chart, outer, holes, mat, gap=k.pop('gap', c.gap if seam else 0), flange=k.pop('flange', c.flange if seam else 0), passes=k.pop('passes', 2 if not c.lod else 1), **k)

    # the turret charts are addressed as (degrees off the centre line, height)
    def turret(c, ch, pts, spline=False): return ch.lift(c.F, polyline([(ch.R * math.radians(a), y) for a, y in pts], spline))
    def ft(c, pts, spline=False): return c.turret(c.FT, pts, spline)
    def rt(c, pts, spline=False): return c.turret(c.RT, pts, spline)
    def across(c, ch, z, y0, pts, y1, spline=True):
        """Half a line round one end of the bus: from the centre at y0 through (degrees, y) to the seam at z, y1."""
        e = ch.to2d(c.sp(z, y1)[None])[0]; k = math.degrees(e[0] / ch.R)
        return c.turret(ch, [(0, y0)] + [(a * k, y) for a, y in pts] + [(k, y1)], spline)

    def ribbon(c, part, path, depth=0.02, half=0.016, mat='Underbody'):
        """The seams of a bus are long and straight, so their dark backing gets by with few points."""
        e, c.edge = c.edge, 0.32; super().ribbon(part, path, depth, half, mat); c.edge = e

    def right(c, part, make):
        """Author on the left, keep the mirror image: how the door side is made."""
        t = Part('tmp'); make(t)
        if t.n: part.take(t.mirrored('tmp'))
    def left(c, part, make):
        t = Part('tmp'); make(t)
        if t.n: part.take(t)

    def build(c):
        c.curves(); c.front(); c.flanks(); c.rear(); c.roof(); c.under(); c.wheels(); c.saloon(); c.cab(); c.mirrors()
        for n in list(c.parts):
            if n.endswith('L') and n[:-1] + 'R' not in c.parts: c.parts[n[:-1] + 'R'] = c.parts[n].mirrored(n[:-1] + 'R')
        c.screen = display.bus()
        c.empties = {'Cam_Cockpit': (0.62, 1.90, 4.30), 'Cam_Hood': (0, 1.55, 5.70), 'Exhaust_L': (0.815, 0.36, -6.13), 'Exhaust_R': (0.785, 0.36, -6.13)}
        return c

    def lit(c, part, chart, uv, rect, flip=False, edge=0.5, off=0.001):
        """A display on the skin: chart rectangle (u0, v0, u1, v1) showing part of the screen picture."""
        u0, v0, u1, v1 = uv; g = np.array([(u, v) for v in (v0, v1) for u in np.linspace(u0, u1, 7 if not c.lod else 5)]); n = len(g) // 2
        V = chart.lift(c.F, g); N = normal(c.F, V); i = np.arange(n - 1); s = (g[:, 0] - u0) / (u1 - u0); s = 1 - s if flip else s
        q = np.stack([rect[0] + (rect[2] - rect[0]) * s, rect[1] + (rect[3] - rect[1]) * (g[:, 1] - v0) / (v1 - v0)], 1)
        part.add(V + N * (off if not c.lod else 0.008), N, orient(V, N, np.vstack([np.stack([i, i + 1, i + 1 + n], 1), np.stack([i, i + 1 + n, i + n], 1)])), 'Screen', q)

    # ───────── skin ─────────
    def curves(c):
        K = c.K = {}; seam = lambda z, y0, y1: c.side([(z, y0), (z, y1)], False)
        K['f_low'] = c.across(c.FT, ZF, Y0, [], Y0); K['f_bump'] = c.across(c.FT, ZF, 0.655, [(0.35, 0.655), (0.6, 0.64)], 0.60)
        K['f_mask0'] = c.across(c.FT, ZF, 1.12, [(0.5, 1.12), (0.85, 1.075)], WAIST); K['f_mask1'] = c.across(c.FT, ZF, 2.715, [(0.45, 2.71), (0.7, 2.67), (0.88, 2.52)], BAND)
        K['f_top'] = c.across(c.FT, ZF, SPLIT, [], SPLIT)
        for n, a, b in (('fs0', Y0, 0.60), ('fs1', 0.60, WAIST), ('fs2', WAIST, BAND), ('fs3', BAND, SPLIT)): K[n] = seam(ZF, a, b)
        K['r_low'] = c.across(c.RT, ZR, Y0, [], Y0); K['r_bump'] = c.across(c.RT, ZR, 0.70, [], 0.70); K['r_mid'] = c.across(c.RT, ZR, 1.60, [], 1.60); K['r_top'] = c.across(c.RT, ZR, SPLIT, [], SPLIT)
        for n, a, b in (('rs0', Y0, 0.70), ('rs1', 0.70, WAIST), ('rs2', WAIST, 1.60), ('rs3', 1.60, SPLIT)): K[n] = seam(ZR, a, b)
        f = c.foot(Y0); K['archF'], K['archR'] = c.arch(ZA, f, 180 - f), c.arch(-ZA, f, 180 - f)

    def columns(c, ch, y0, y1, step):
        """Upright mesh lines round both corners, so the silhouette there is a stack of straight edges and not a random zigzag."""
        a = (42.5, 45.5, 48.5, 51.5) if ch is c.RT else (36, 43, 49, 55, 61)
        if c.lod: a, step = a[::2] if ch is c.FT else (44, 51), 1.0
        y = np.linspace(y0, y1, max(3, int((y1 - y0) / step) + 2))[1:-1]
        return [np.stack([0 * y + s * ch.R * math.radians(k), y], 1) for k in a for s in (1, -1)]

    def ring(c, a, side, b):
        """Loop across the whole front or rear: lower line, both seams, upper line."""
        s = np.vstack(side) if isinstance(side, list) else side
        return [full(a), s, full(b), mir(s)]

    def front(c):
        K, P, F = c.K, c.P, c.F; lod = c.lod
        bump = P('Bumper_F', (0, 0.48, ZN - 0.35)); body = P('Body'); trim = P('Body_Trim'); glass = P('Body_Glass')
        intake = [c.ft(rr(-24, 24, 0.385, 0.50, 0.03 * 0), False)]
        fog = c.ft([(33, 0.47), (46, 0.47), (46, 0.40), (33, 0.40), (33, 0.47)])
        c.pan(bump, c.FT, c.ring(K['f_low'], K['fs0'], K['f_bump']), holes=[intake] if not lod else (), hole_flange=0.0, inlays=[([intake[0]], 'Grille')] if lod else [([fog], 'Grille'), ([mir(fog)], 'Grille')], rows=c.columns(c.FT, 0.42, 0.62, 0.1) if lod else ())
        if not lod:
            c.recess(bump, c.FT, intake, 0.05, 'Grille', 'Underbody')
            for y in (0.415, 0.442, 0.47): bar(bump, F, c.ft([(-23.5, y), (23.5, y)]), 0.014, 0.012, 'Grille', 0.3, off=-0.022, turn=0.5)
        # lower mask with the lamp apertures
        lamp = c.ft([(29, 0.955), (45, 0.965), (57.5, 0.945), (60, 0.875), (57, 0.775), (43, 0.735), (30.5, 0.740), (27, 0.80), (29, 0.955)])
        c.pan(body, c.FT, c.ring(K['f_bump'], K['fs1'], K['f_mask0']), holes=[[lamp], [mir(lamp)]], hole_flange=0.02, edge=c.edge)
        c.lamp_front(lamp)
        # black mask: frit behind, one sheet of glass in front of it, windscreen as a pane of its own
        wind = [c.ft(rr(-57, 57, 1.175, 2.345, 0.0), False)] if lod else [c.ft([(-55, 1.175), (0, 1.175), (55, 1.175), (58, 1.23), (58.5, 1.75), (57, 2.28), (53, 2.345), (0, 2.345), (-53, 2.345), (-57, 2.28), (-58.5, 1.75), (-58, 1.23), (-55, 1.175)])]
        ring = c.ring(K['f_mask0'], K['fs2'], K['f_mask1'])
        c.pan(trim, c.FT, ring, 'Grille', holes=[wind], seam=False, off=-0.012, edge=0.3 if not lod else 0.8, flange=0)
        if not lod: c.pan(glass, c.FT, ring, 'Glass', holes=[wind], gap=0.004, flange=0, off=-0.002, edge=0.3)
        c.pan(P('Glass_Windshield', (0, 1.175, 5.62)), c.FT, wind, 'Glass', gap=0.004 * c.round, flange=0, off=-0.002, edge=0.24 if not lod else 0.8)
        c.pan(body, c.FT, c.ring(K['f_mask1'], K['fs3'], K['f_top']), edge=0.2 if not lod else 0.6, flange=0, gap=0, rows=c.columns(c.FT, 2.5, SPLIT, 0.10))
        ra = c.FT.R * math.radians(1); c.lit(trim, c.FT, (-44 * ra, 2.40, 44 * ra, 2.635), display.FRONT, off=0.002)
        if not lod:
            for k in ('f_bump', 'f_mask0'): c.ribbon(P('Body_Seams'), full(K[k]))
            c.plate(bump, c.fp(0, 0.575)[2] + 0.012, 0.575, 1, 0.0, (0.46, 0.105))
            for s in (1, -1):  # parked wipers, pivoting below the screen and meeting near the middle
                blade = c.ft([(s * 49, 1.215), (s * 25, 1.26), (s * 3, 1.275)], True); bar(trim, F, blade, 0.02, 0.014, 'Rubber', 0.3, off=0.006)
                bar(trim, F, c.ft([(s * 30, 1.10), (s * 28, 1.18), (s * 25, 1.262)], True), 0.03, 0.012, 'Grille', 0.2, off=0.016)
        else: c.plate_quad(bump, 0.575, 1)

    def plate_quad(c, part, y, s):
        z = (c.fp(0, y) if s > 0 else c.rp(0, y))[2] + s * 0.012; quad(part, (-0.23 * s, y - 0.052, z), (0.23 * s, y - 0.052, z), (0.23 * s, y + 0.052, z), (-0.23 * s, y + 0.052, z), 'Plate')

    def lamp_front(c, lamp):
        P, F = c.P, c.F; at = lamp.mean(0); head, ind = P('Light_Head_L', at), P('Light_Indicator_FL', at)
        if c.lod:
            c.pan(head, c.FT, [lamp], 'Grille', seam=False, off=-0.004, edge=0.5)
            for a0, a1, y0, y1 in ((31, 36.5, 0.785, 0.885), (41, 46.5, 0.785, 0.885), (31, 56, 0.918, 0.942)): p = c.ft([(a0, y0), (a1, y1)]); q = c.ft([(a1, y0), (a0, y1)]); quad(head, *[v + normal(F, v[None])[0] * 0.012 for v in (p[0], q[0], p[-1], q[-1])], 'LightHead', False)
            bar(ind, F, c.ft([(31, 0.76), (55, 0.79)]), 0.03, 0.006, 'LightIndicator', 0.5, off=0.002); return
        c.recess(head, c.FT, [lamp], 0.06, 'Grille', 'Grille')
        bar(head, F, c.ft([(30.5, 0.93), (45, 0.94), (55.5, 0.925), (57.5, 0.875), (55, 0.80)]), 0.016, 0.010, 'LightHead', 0.10, off=-0.026)
        for a, y, r in ((33.5, 0.835, 0.050), (43.5, 0.840, 0.050)):
            p = c.ft([(a, y), (a + 0.1, y)])[0]; n = unit(normal(F, p[None])[0] * A(0.35, 0.2, 1)); disc(head, p - n * 0.055, n, r, 0.024, 'Chrome', 'LightHead')
        bar(ind, F, c.ft([(31, 0.765), (43, 0.762), (52.5, 0.785)]), 0.018, 0.010, 'LightIndicator', 0.12, off=-0.026)
        c.pan(head, c.FT, [lamp], 'LightLens', seam=False, off=-0.003, edge=0.2, passes=1)

    def flanks(c):
        K, P, F, lod = c.K, c.P, c.F, c.lod; S = lambda *p: c.side(list(p), False); body, trim, glass, seams = P('Body'), P('Body_Trim'), P('Body_Glass'), P('Body_Seams')
        d0, d1 = DOOR; low = 1.10; top = 2.38; r = 0.05 * c.round; fw = 0.042
        hole = lambda a, b, y0=low + 0.03: [S(*rr(a - fw, b + fw, y0, top, r, 3))]
        pane = lambda a, b, y0=WAIST + 0.006, y1=BAND - 0.006: [S(*rr(a - 0.005, b + 0.005, y0, y1, 0))]
        af, ar = K['archF'], K['archR']
        clad = lambda z0, z1: [([S((z0 + 1, 0.42), (z1 - 1, 0.42), (z1 - 1, 0.1), (z0 + 1, 0.1), (z0 + 1, 0.42))], 'Grille')]
        stripe = c.stripes()

        def skirt_front(z):
            return lambda t: c.pan(t, c.SIDE, [S((z, Y0), (af[0][2], Y0)), af, S((af[-1][2], Y0), (d0, Y0)), S((d0, Y0), (d0, WAIST)), S((d0, WAIST), (z, WAIST)), S((z, WAIST), (z, Y0))], inlays=clad(z, d0), flange=0)
        def skirt_rear(t):
            c.pan(t, c.SIDE, [S((d1, Y0), (ar[0][2], Y0)), ar, S((ar[-1][2], Y0), (ZR, Y0)), S((ZR, Y0), (ZR, WAIST)), S((ZR, WAIST), (d1, WAIST)), S((d1, WAIST), (d1, Y0))], inlays=clad(d1, ZR) + stripe, flange=0)
        def cant(t):  # everything above the band, and the corner behind it
            q = 0.16
            c.pan(t, c.SIDE, [S((ZF, BAND), (ZE + q, BAND)), S(*[(ZE + q - q * math.sin(a), BAND - q + q * math.cos(a)) for a in np.linspace(0, math.pi / 2, 7)]), S((ZE, BAND - q), (ZE, WAIST)), S((ZE, WAIST), (ZR, WAIST)), S((ZR, WAIST), (ZR, SPLIT)), S((ZR, SPLIT), (ZF, SPLIT)), S((ZF, SPLIT), (ZF, BAND))],
                  edge=0.36 if not lod else 0.9, tol=0.010 if not lod else 0.03, gap=0, flange=0, inlays=stripe, hug=0.1,
                  rows=[np.stack([-np.arange(ZF - 0.3 - 0.2 * (i % 2), ZR + 0.15, -0.72 if not lod else -1.8), 0 * np.arange(ZF - 0.3 - 0.2 * (i % 2), ZR + 0.15, -0.72 if not lod else -1.8) + y], 1) for i, y in enumerate((2.55, 2.67) if not lod else (2.62,))])
        def band(z0, z1, holes, end=False):
            q = 0.16; tail = [S((z1 + q, BAND), *[(z1 + q - q * math.sin(a), BAND - q + q * math.cos(a)) for a in np.linspace(0, math.pi / 2, 7)][1:], (z1, WAIST))] if end else [S((z1, BAND), (z1, WAIST))]
            loop = [S((z0, BAND), (z1 + (q if end else 0), BAND))] + tail + [S((z1, WAIST), (z0, WAIST)), S((z0, WAIST), (z0, BAND))]
            return lambda t: c.pan(t, c.SIDE, loop, 'Grille', holes=holes, seam=False, off=-0.012, edge=0.5 if not lod else 1.5, passes=1)
        def panes(spans):
            return lambda t: [c.pan(t, c.SIDE, pane(a, b, *y), 'Glass', seam=False, off=-0.002, edge=0.45 if not lod else 1.5, passes=1) for a, b, *y in spans]
        def vents(spans):
            return lambda t: [bar(t, F, S((a - fw, 2.02), (b + fw, 2.02)), 0.04, 0.008, 'Grille', 0.8, off=-0.001) for a, b in spans]

        wins = list(zip(PILLARS[:-1], PILLARS[1:])); fore, aft = [w for w in wins if w[1] >= d0], [w for w in wins if w[0] <= d1]
        driver = (4.92, 3.62)
        c.left(body, skirt_front(ZF)); c.right(body, skirt_front(FRONT_DOOR[1])); c.both(body, skirt_rear); c.both(body, cant)
        c.left(trim, band(ZF, d0, [hole(4.86, 3.62, 1.14)] + [hole(*w) for w in fore[1:]])); c.right(trim, band(FRONT_DOOR[1], d0, [hole(*w) for w in fore[1:]]))
        c.both(trim, band(d1, ZE, [hole(*w) for w in aft[:-1]] + [hole(aft[-1][0], ZE + 0.10)], True))
        c.left(glass, panes(fore)); c.right(glass, panes(fore[1:])); c.both(glass, panes(aft[:-1])); c.both(glass, panes([(aft[-1][0], ZE + 0.16)]))
        # emergency exit opposite the middle door
        dl, dr = P('Door_L', c.sp(d0, 1.2)), P('Door_R', c.sp(d0, 1.2) * A(-1, 1, 1))
        c.left(dl, lambda t: c.pan(t, c.SIDE, [S(*rr(d0, d1, Y0, WAIST, 0))], inlays=clad(d0, d1))); c.left(dl, band(d0, d1, [hole(d0, d1)]))
        c.left(P('Glass_Side_L', c.sp(d0, 1.2)), panes([(d0, d1)]))
        c.right(dr, lambda t: c.leaves(t, *DOOR)); c.right(P('Body_Door'), lambda t: c.leaves(t, *FRONT_DOOR))
        sheet = lambda z0, z1: lambda t: [c.pan(t, c.SIDE, [S(*rr(a, b, Y0 + 0.07, BAND - 0.03, 0))], 'Glass', seam=False, off=-0.003, edge=0.5 if not lod else 1.5, passes=1) for a, b in ((z0 - 0.02, (z0 + z1) / 2 + 0.02), ((z0 + z1) / 2 - 0.02, z1 + 0.02))]
        c.right(P('Glass_Side_R', c.sp(d0, 1.2) * A(-1, 1, 1)), sheet(*DOOR)); c.right(glass, sheet(*FRONT_DOOR))
        # side display in the top of the first window behind the front door; the picture reads forwards on the door side
        t = Part('tmp'); c.lit(t, c.SIDE, (-3.54, 2.13, -2.36, 2.27), display.SIDE, flip=True)
        quad(t, *[c.side([(z, y)] * 2, False)[0] - A(0.006, 0, 0) for z, y in ((2.36, 2.13), (3.54, 2.13), (3.54, 2.27), (2.36, 2.27))], 'Grille', False); trim.take(t.mirrored('tmp'))
        if lod: return
        c.left(trim, vents(fore[1:] + aft[:-1])); c.right(trim, vents(fore[2:] + aft[:-1]))
        c.left(trim, lambda t: bar(t, F, S((4.24, 1.15), (4.24, 2.37)), 0.035, 0.008, 'Grille', 0.8, off=-0.001))  # sliding half of the driver's window
        for z in (1.72, -1.0, -1.62, -4.12, -4.78):  # skirt flaps
            c.both(trim, lambda t, z=z: bar(t, F, S((z, 0.31), (z, 1.045)), 0.007, 0.0010, 'Underbody', 0.4, off=0.0006))
        c.left(trim, lambda t: bar(t, F, S((4.30, 0.31), (4.30, 1.045)), 0.007, 0.0010, 'Underbody', 0.4, off=0.0006))
        c.both(trim, lambda t: [bar(t, F, p, 0.034, 0.003, 'Grille', 0.4, off=0.0005, turn=0.27) for p in (af, ar)])
        for z in (4.1, 1.9, -0.95, -2.2, -4.45, -5.6):
            if z != 4.1: c.both(trim, lambda t, z=z: bar(t, F, S((z + 0.05, 0.50), (z - 0.05, 0.50)), 0.035, 0.006, 'Reflector', 0.2))
        def dark(t):
            for a in (d0, d1): c.ribbon(t, S((a, Y0), (a, BAND)), half=0.03)
            c.ribbon(t, S((ZF, Y0), (ZF, SPLIT)), half=0.03); c.ribbon(t, S((ZR, Y0), (ZR, SPLIT)), half=0.03); c.ribbon(t, S((ZF, WAIST), (ZR, WAIST)), half=0.02, depth=0.03)
        c.both(seams, dark); c.right(seams, lambda t: c.ribbon(t, S((FRONT_DOOR[1], Y0), (FRONT_DOOR[1], BAND)), half=0.03))

    def stripes(c):
        """Livery: two slanted bands that climb over the rear quarter."""
        out = []
        for z, w in ((-4.98, 0.34), (-5.46, 0.13)):
            q = [(z, 0.42), (z - w, 0.42), (z - w - 1.15, 3.0), (z - 1.15, 3.0)]
            out.append((np.array([(-a, b) for a, b in q]), 'Livery'))
        return out

    def leaves(c, t, z0, z1):
        """Two glazed door leaves in a black frame, with a rubber joint in the middle and grab rails behind the glass."""
        F, lod = c.F, c.lod; S = lambda *p: c.side(list(p), False); m = (z0 + z1) / 2; r = 0.05 * c.round
        for a, b in ((z0, m), (m, z1)):
            c.pan(t, c.SIDE, [S(*rr(a, b, Y0 + 0.02, BAND, 0))], 'Grille', holes=[[S(*rr(a - 0.075, b + 0.075, 0.47, 2.33, r, 3))]], off=-0.012, edge=0.22 if not lod else 1.2, turn=0.5, hole_flange=0.02 * c.round, passes=1)
        if lod: return
        bar(t, F, S((m, Y0 + 0.03), (m, BAND - 0.01)), 0.045, 0.010, 'Rubber', 0.6, off=-0.006)
        for z in (z0 - 0.13, z1 + 0.13): x = 1.16; tube(t, [(x + 0.03, 0.86, z), (x - 0.03, 0.95, z), (x - 0.03, 1.72, z), (x + 0.03, 1.81, z)], 0.015, 'Handrail', 4, caps=False)

    def rear(c):
        K, P, F, lod = c.K, c.P, c.F, c.lod; bump = P('Bumper_R', (0, 0.5, ZT + 0.3)); body, trim = P('Body'), P('Body_Trim')
        V = lambda pts: c.rearv(pts); step = [([V(rr(-0.99, 0.99, 0.56, 0.665, 0))], 'Grille')]
        c.pan(bump, c.RT, c.ring(K['r_low'], K['rs0'], K['r_bump']), rows=c.columns(c.RT, Y0, 0.70, 0.13), inlays=step + [([c.rt([(-80, 0.42), (80, 0.42), (80, 0.1), (-80, 0.1), (-80, 0.42)])], 'Grille')])
        vent = V(rr(-0.66, 0.66, 0.90, 1.48, 0.04 * c.round)); stack = V(rr(0.86, 1.075, 0.80, 1.56, 0.06 * c.round)); inl = [([stack], 'Grille'), ([mir(stack)], 'Grille')]
        c.pan(body, c.RT, c.ring(K['r_bump'], [K['rs1'], K['rs2'][1:]], K['r_mid']), holes=[[vent]] if not lod else (), hole_flange=0.0, rows=c.columns(c.RT, 0.70, 1.60, 0.13), inlays=inl + ([([vent], 'Grille')] if lod else []))
        if not lod:
            c.recess(body, c.RV, [vent], 0.05, 'Grille', 'Underbody', edge=0.5)
            for y in np.linspace(0.945, 1.435, 9): bar(body, F, V([(-0.655, y), (0.655, y)]), 0.040, 0.014, 'Grille', 0.7, off=-0.024, turn=0.6)
        win = V(rr(-1.0, 1.0, 1.70, 2.46, 0.07 * c.round, 3)); inner = V(rr(-0.94, 0.94, 1.76, 2.38, 0.05 * c.round, 3))
        c.pan(body, c.RT, c.ring(K['r_mid'], K['rs3'], K['r_top']), holes=[[win]], rows=c.columns(c.RT, 1.60, SPLIT, 0.24), hug=0.1, edge=0.30 if not lod else 0.9, hole_flange=0.015 * c.round)
        c.pan(trim, c.RV, [win], 'Grille', holes=[[inner]], seam=False, off=-0.012, edge=0.5, passes=1); c.pan(P('Glass_Rear', (0, 2.46, -6.1)), c.RV, [win], 'Glass', seam=False, off=-0.002, edge=0.4 if not lod else 1.2, passes=1)
        w = 0.24 / 1; t = Part('tmp'); c.lit(t, c.RV, *((( -w / 1, 2.515, w / 1, 2.70), display.NUMBER))); trim.take(t)
        for y, mat, name in ((1.475, 'LightIndicator', 'Light_Indicator_RL'), (1.315, 'LightBrake', 'Light_Brake_L'), (1.155, 'LightTail', 'Light_Tail_L'), (0.995, 'LightReverse', 'Light_Reverse_L')):
            at = c.rp(0.967, y); n = normal(F, at[None])[0]; p = P(name, at)
            if lod: q = Part('q'); quad(q, (0.06, -0.06, 0), (-0.06, -0.06, 0), (-0.06, 0.06, 0), (0.06, 0.06, 0), mat); p.take(q, at + n * 0.012)
            else: disc(p, at - n * 0.004, n, 0.058, 0.012, 'Chrome' if y < 1 else 'Grille', mat)
        if lod: c.plate_quad(bump, 0.475, -1); return
        for k in ('r_bump', 'r_mid'): c.ribbon(P('Body_Seams'), full(K[k]))
        c.plate(bump, c.rp(0, 0.485)[2] - 0.012, 0.485, -1, 0.0, (0.46, 0.105))
        third = V([(-0.28, 2.735), (0.28, 2.735)]); q = P('Light_Brake_L'); bar(q, F, third[len(third) // 2:], 0.022, 0.008, 'LightBrake', 0.3, off=0.001)
        for s in (0.93,): c.both(trim, lambda t: bar(t, F, V([(s, 0.865), (s + 0.075, 0.865)]), 0.055, 0.008, 'Reflector', 0.2))
        for x in (0.30, -0.30): bar(trim, F, V([(x - 0.05, 0.80), (x + 0.05, 0.80)]), 0.03, 0.014, 'Grille', 0.3)  # hatch latches
        lathe(P('Body_Under'), [(0.045, 0.10), (0.045, -0.02), (0.037, -0.02), (0.0, 0.05)], 10, 'Chrome', 'z', (0.80, 0.36, -6.11), flip=False, mats=['Chrome', 'Chrome', 'Underbody'])

    def roof(c):
        K, P, lod = c.K, c.P, c.lod; roof = P('Roof'); side = c.side([(ZF, SPLIT), (ZR, SPLIT)], False)
        rows = []
        for k, d in ((0.90, 0.13), (0.78, 0.29)) if not lod else ((0.86, 0.18),):  # follow the outline inwards, where the roof still curves
            f, b = full(K['f_top']), full(K['r_top']); m = lambda q, s: np.stack([-np.clip(q[:, 0], -W / 2 * k, W / 2 * k), q[:, 2] + s * d], 1)[::max(1, len(q) // 14)]
            rows += [m(f, -1), m(b, 1)] + [np.stack([0 * z + s * W / 2 * k, z], 1) for s in (1, -1) for z in (np.arange(-5.7, 4.7, 0.8 if not lod else 2.0),)]
        c.pan(roof, c.TOP, [full(K['f_top']), side, full(K['r_top']), mir(side)], rows=rows, hug=0.1, edge=c.wide, tol=0.03 if not lod else 0.04, turn=0.5 if not lod else 0.8, gap=0, flange=0)
        y = 2.83; top = H - 0.014 if not lod else H
        def pod(size, z, mat, r=0.05, x=0.0, taper=0.12):
            h, l = size[1], size[2]; sh = lambda V: np.stack([V[:, 0] * (1 - 0.10 * (V[:, 1] > 0)), V[:, 1], V[:, 2] * (1 - taper / l * 2 * (V[:, 1] > 0))], 1)
            (box if lod else cbox)(roof, size, (x, y + h / 2, z), *((mat, sh) if lod else (r, mat, sh)))
        pod((1.86, top - y, 2.5), 2.55, 'Shroud'); pod((1.70, top - y - 0.03, 2.9), -1.25, 'Paint'); pod((1.86, top - y - 0.01, 1.7), -4.35, 'Shroud')
        if lod: return
        for x, z, r, h in ((0.42, 3.1, 0.25, H), (-0.42, 3.1, 0.25, H), (0.42, 2.1, 0.25, H), (-0.42, 2.1, 0.25, H), (0.42, -4.35, 0.25, H - 0.01), (-0.42, -4.35, 0.25, H - 0.01)):
            lathe(roof, [(r, h - 0.02), (r * 0.94, h - 0.002), (0.0, h - 0.006)], 14, 'Underbody', 'y', (x, 0, z), flip=True, mats=['Grille', 'Underbody'])
            for a in (0, math.pi / 2): d = A(math.cos(a), 0, math.sin(a)) * r * 0.95; e = A(-d[2], 0, d[0]) * 0.05; p = A(x, h - 0.0001, z); quad(roof, p - d + e, p + d + e, p + d - e, p - d - e, 'Grille', False)
        for x in (0.45, 0.0, -0.45): quad(roof, *[A(x + a, H - 0.0425, -1.25 + b) for a, b in ((0.012, -1.15), (-0.012, -1.15), (-0.012, 1.15), (0.012, 1.15))], 'Grille', False)
        for z in (0.72, -2.98): cbox(roof, (0.72, 0.07, 0.62), (0, 2.875, z + 0.0), 0.02, 'Shroud')
        cbox(roof, (0.10, 0.05, 0.16), (0.0, 2.88, 4.45), 0.015, 'Grille')

    def under(c):
        """Wheel boxes and belly pan: they also carry the saloon floor."""
        u = c.P('Body_Under'); Ra = c.F.Ra; f = c.foot(Y0); n = 14 if not c.lod else 5
        def side(q):
            for za, xi in ((ZA, 0.66), (-ZA, 0.52)):
                t = np.radians(np.linspace(f, 180 - f, n + 1)); y, z = R + (Ra + 0.002) * np.sin(t), za + (Ra + 0.002) * np.cos(t)
                o = c.SIDE.lift(c.F, c.SIDE.to2d(np.stack([0 * t + 1, y, z], 1))) - A(0.004, 0, 0); i = np.stack([0 * t + xi, y, z], 1); N = np.stack([0 * t, -np.sin(t), -np.cos(t)], 1); k = len(t); j = np.arange(k - 1)
                V, M = np.vstack([o, i]), np.vstack([N, N]); q.add(V, M, orient(V, M, np.vstack([np.stack([j, j + 1, j + 1 + k], 1), np.stack([j, j + 1 + k, j + k], 1)])), 'Underbody')
                V = np.vstack([i, [[xi, R, za]]]); M = np.tile(A(1, 0, 0), (k + 1, 1)); q.add(V, M, orient(V, M, np.array([(m, m + 1, k) for m in range(k - 1)])), 'Underbody')
        c.both(u, side); y = Y0 + 0.012; e = Ra * math.cos(math.radians(f))
        for x, a, b, x1 in ((1.24, ZA + e, 5.05, 1.24), (1.20, 5.05, 5.45, 0.75), (0.66, ZA - e, ZA + e, 0.66), (1.24, -ZA + e, ZA - e, 1.24), (0.52, -ZA - e, -ZA + e, 0.52), (1.24, -6.02, -ZA - e, 1.24)):
            quad(u, (-x, y, a), (x, y, a), (x1, y, b), (-x1, y, b), 'Underbody')
        flip_down(u)
        if not c.lod:
            for z in (ZA, -ZA): tube(u, [(-0.75, R, z), (0.75, R, z)], 0.09, 'Underbody', 6, caps=False)

    def wheels(c):
        for n, z, t, dual in (('FL', ZA, 2.1, False), ('RL', -ZA, 1.9, True)):
            at = (t / 2, R, z); q = Part('w'); wheel(q, dual, c.lod); c.P(f'Wheel_{n}', at).take(q, at)
            k = Part('k'); (box if c.lod else cbox)(k, (0.08, 0.30, 0.10), (0, 0, 0), *(('Caliper',) if c.lod else (0.015, 'Caliper'))); s = 1 if dual else -1; c.P(f'Caliper_{n}', at).take(k, A(*at) + A(-0.11 if not dual else -0.02, 0.02, s * 0.19))

    # ───────── inside ─────────
    def saloon(c):
        p, lod = c.P('Interior'), c.lod; fy = 0.37; I = lambda *q, m='Lining': quad(p, *q, m, False)
        # 'Interior' within reach of a side impact: the damage shader cuts that material away where the skin is pushed through it
        for x0, x1, z0, z1, m in [(-0.5, 0.5, 5.3, -3.55, 'Lining')] + [(*sorted((s * u, s * v)), a, b, m) for s in (1, -1) for u, v, a, b, m in ((0.5, 0.9, 5.3, 3.55, 'Lining'), (0.5, 0.64, 3.55, 2.35, 'Lining'), (0.5, 0.9, 2.35, -2.35, 'Lining'), (0.9, 1.2, 5.3, 3.55, 'Interior'), (0.9, 1.2, 2.35, -2.35, 'Interior'))]:
            I((x0, fy, z0), (x1, fy, z0), (x1, fy, z1), (x0, fy, z1), m=m)
        I((-1.2, 0.74, -3.55), (1.2, 0.74, -3.55), (1.2, 0.74, -6.05), (-1.2, 0.74, -6.05))
        I((-1.2, fy, -3.55), (1.2, fy, -3.55), (1.2, 0.74, -3.55), (-1.2, 0.74, -3.55))
        I((-1.16, 2.62, -6.0), (1.16, 2.62, -6.0), (1.16, 2.62, 4.95), (-1.16, 2.62, 4.95))
        for s in (1, -1):  # lower wall lining, open where the doors and the wheels are
            for a, b in (((4.9, 3.56),) if s > 0 else ()) + ((2.34, 0.74), (-0.64, -2.34), (-3.56, -5.95)):
                q = [(s * 1.225, fy, a), (s * 1.225, fy, b), (s * 1.225, WAIST + 0.05, b), (s * 1.225, WAIST + 0.05, a)]; I(*(q if s < 0 else q[::-1]), m='Interior')
        I((-1.2, 0.74, -6.0), (1.2, 0.74, -6.0), (1.2, 1.72, -6.0), (-1.2, 1.72, -6.0))
        for s in (1, -1):  # light lines along the ceiling
            V = np.array([(s * 0.62 - 0.05, 2.612, -5.8), (s * 0.62 + 0.05, 2.612, -5.8), (s * 0.62 + 0.05, 2.612, 4.7), (s * 0.62 - 0.05, 2.612, 4.7)]); u0, v0, u1, v1 = display.WHITE
            p.add(V, np.tile(A(0, -1, 0), (4, 1)), orient(V, np.tile(A(0, -1, 0), (4, 1)), np.array([(0, 1, 2), (0, 2, 3)])), 'Screen', [(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
        for s in (1, -1):
            for za, xi in ((ZA, 0.64), (-ZA, 0.50)):  # hollow housings over the wheels
                y, a, b, o = 1.065, za - 0.60, za + 0.60, 1.215; f = lambda *q: I(*(q if s > 0 else q[::-1]), m='Interior')
                f((s * xi, y, a), (s * xi, y, b), (s * o, y, b), (s * o, y, a)); f((s * xi, fy, b), (s * xi, y, b), (s * xi, y, a), (s * xi, fy, a))
                f((s * xi, fy, b), (s * o, fy, b), (s * o, y, b), (s * xi, y, b)); f((s * xi, fy, a), (s * xi, y, a), (s * o, y, a), (s * o, fy, a))
        rows = [(-1, 3.00, 0.72), (1, 1.85, fy), (-1, 1.85, fy), (1, 1.05, fy), (1, 0.25, fy), (1, -0.55, fy), (-1, -1.25, fy), (1, -1.35, fy), (1, -2.05, fy), (-1, -2.05, fy)]
        rows += [(s, z, 0.72) for s in (1, -1) for z in (-2.85, )] + [(s, z, 0.74) for s in (1, -1) for z in (-3.95, -4.7)]
        for s, z, y in rows: c.bench(p, s * 0.78, y, z, 0.86)
        c.bench(p, 0, 0.74, -5.55, 2.3)
        if lod: return
        rail = lambda *q: tube(p, q, 0.017, 'Handrail', 4, caps=False)
        for s, z in ((1, 2.10), (-1, 2.10), (1, 0.45), (1, -0.95), (-1, -0.80), (-1, 0.90), (1, -2.30), (-1, -2.30), (1, -4.2), (-1, -4.2), (-1, 3.45)): rail((s * 0.40, fy, z), (s * 0.40, 2.60, z))
        for s in (1, -1): rail((s * 0.40, 1.98, 3.4), (s * 0.40, 1.98, -5.2))
        for z in (0.86, -0.76): I((-1.2, 0.5, z), (-0.45, 0.5, z), (-0.45, 1.25, z), (-1.2, 1.25, z), m='Interior'); I((-0.45, 0.5, z), (-1.2, 0.5, z), (-1.2, 1.25, z), (-0.45, 1.25, z), m='Interior')

    def bench(c, p, x, y, z, w):
        """A row of moulded seats: y is the floor it stands on, z its hip point."""
        n = max(1, round(w / 0.43))
        if c.lod: box(p, (w, 0.10, 0.42), (x, y + 0.43, z + 0.1), 'Seat'); box(p, (w, 0.66, 0.08), (x, y + 0.80, z - 0.14), 'Seat', lambda V: V - np.stack([0 * V[:, 0], 0 * V[:, 0], 0.2 * V[:, 1]], 1)); return
        box(p, (0.10, 0.40, 0.30), (x, y + 0.2, z + 0.05), 'Interior')
        box(p, (w, 0.09, 0.42), (x, y + 0.44, z + 0.10), 'Seat')
        for i in range(n):
            sx = x + (i - (n - 1) / 2) * w / n; h = w / n / 2 - 0.012; prism(p, [(-h, 0.44), (h, 0.44), (h * 0.96, 1.02), (h * 0.62, 1.16), (-h * 0.62, 1.16), (-h * 0.96, 1.02)], 0.06, lambda V: np.stack([sx + V[:, 0], y + V[:, 1], z - 0.05 + V[:, 2] - 0.2 * (V[:, 1] - 0.44)], 1), 'Seat')

    def cab(c):
        p, lod = c.P('Interior'), c.lod; x = 0.62
        slope = lambda V: V + np.stack([0 * V[:, 0], -0.2 * np.maximum(V[:, 2], 0), -0.10 * V[:, 0] ** 2], 1)
        (box if lod else cbox)(p, (2.2, 0.55, 0.42), (0, 0.88, 5.22), *(('Interior', slope) if lod else (0.05, 'Interior', slope, (3, 0, 0))))
        box(p, (1.0, 0.24, 1.6), (0.72, 0.49, 4.45), 'Interior')
        seat(p, x, 1.06, 4.02, 0.50, lod)
        for z0, z1, y0, y1, m in ((3.60, 3.60, 0.4, 2.05, 'Interior'),):  # cab bulkhead behind the driver
            q = [(0.14, y0, z0), (1.21, y0, z0), (1.21, y1, z0), (0.14, y1, z0)]; quad(p, *q, m, False); quad(p, *q[::-1], m, False)
        q = [(0.14, 0.4, 3.60), (0.14, 0.4, 4.75), (0.14, 1.30, 4.75), (0.14, 1.42, 3.60)]; quad(p, *q, 'Interior', False); quad(p, *q[::-1], 'Interior', False)
        if not lod:
            cbox(p, (0.52, 0.16, 0.14), (x, 1.20, 5.10), 0.03, 'Interior'); cbox(p, (0.22, 0.34, 0.20), (0.06, 1.25, 4.72), 0.03, 'Shroud')
            m = Part('m'); cbox(m, (0.40, 0.14, 0.04), (0, 0, 0), 0.015, 'Interior'); quad(m, (0.18, -0.055, -0.022), (-0.18, -0.055, -0.022), (-0.18, 0.055, -0.022), (0.18, 0.055, -0.022), 'Chrome'); p.take(m, (0.09, 2.235, 5.22))
        sw = c.P('SteeringWheel', (x, 1.27, 4.72)); sw.rot = 1.05; q = Part('sw'); n = 9 if lod else 14; a = np.arange(n) * 2 * math.pi / n
        tube(q, np.stack([0.225 * np.cos(a), 0.225 * np.sin(a), 0 * a], 1), 0.015, 'Interior', 3 if lod else 4, close=True)
        if not lod:
            cbox(q, (0.13, 0.11, 0.04), (0, 0, 0.012), 0.015, 'Interior')
            for v in ((0.21, 0.0), (-0.21, 0.0), (0, -0.21)): tube(q, [(v[0] * 0.25, v[1] * 0.25, 0.012), (v[0], v[1], 0)], 0.014, 'Interior', 4, caps=False)
            tube(p, [(x, 1.24, 4.76), (x, 0.62, 5.10)], 0.035, 'Interior', 6, caps=False)
        k, s = math.cos(sw.rot), math.sin(sw.rot); M = np.array([[1, 0, 0], [0, k, -s], [0, s, k]]); q.V = [v @ M.T for v in q.V]; q.N = [v @ M.T for v in q.N]; sw.take(q, sw.origin); driver(p, x, 1.06, 4.02, sw.origin, sw.rot, lod, 0.22)

    def mirrors(c):
        """Heads that hang ahead of the front corners on curved arms."""
        root = c.ft([(52, 2.62), (52.1, 2.62)])[0]; m = c.P('Mirror_L', root); at = A(1.395, 1.96, 5.62); w, h, d = 0.24, 0.44, 0.13
        if c.lod: box(m, (w, h, d), at, 'Grille'); tube(m, [root - A(0.02, 0, 0.02), (1.36, 2.42, 5.68), at + A(0, h / 2 - 0.02, 0)], 0.022, 'Grille', 3, caps=False)
        else:
            sh = lambda V: np.stack([V[:, 0] * (1 - 0.22 * step01(V[:, 2], 0.0, d / 2)), V[:, 1] * (1 - 0.14 * step01(V[:, 2], 0.0, d / 2)), V[:, 2]], 1); rbox(m, (w, h, d), at, 0.05, 'Grille', 1, sh, (0, 0, 1))
            tube(m, [root - A(0.02, 0, 0.02), (1.20, 2.60, 5.56), (1.335, 2.47, 5.67), (1.385, 2.30, 5.66), at + A(0, h / 2 - 0.03, 0)], [0.028, 0.026, 0.024, 0.022, 0.022], 'Grille', 6, caps=False)
        z = at[2] - d / 2 - 0.004
        for y0, y1 in ((-0.41, 0.10), (0.16, 0.42)) if not c.lod else ((-0.42, 0.42),): quad(m, (at[0] + w * 0.40, at[1] + y0 * h, z), (at[0] - w * 0.40, at[1] + y0 * h, z), (at[0] - w * 0.40, at[1] + y1 * h, z), (at[0] + w * 0.40, at[1] + y1 * h, z), 'Chrome')


def prism(P, outline, depth, place, mat):
    """A plate with the given outline (counter-clockwise from the front), without its bottom edge: a seat back for 18 triangles."""
    o = np.array(outline); k = len(o); fan = [(0, i, i + 1) for i in range(1, k - 1)]
    for zz, nz in ((0.0, 1), (-depth, -1)):
        V = place(np.c_[o, np.full(k, zz)]); N = np.tile(unit(A(0, 0.2, 1)) * nz, (k, 1)); P.add(V, N, orient(V, N, np.array(fan)), mat)
    j = np.arange(1, k); V = place(np.vstack([np.c_[o, np.zeros(k)], np.c_[o, np.full(k, -depth)]])); c = o.mean(0); q = unit(np.c_[o - c, np.zeros(k)]); N = np.vstack([q, q]); n = (j + 1) % k
    P.add(V, N, orient(V, N, np.vstack([np.stack([j, n, n + k], 1), np.stack([j, n + k, j + k], 1)])), mat)


def wheel(P, dual, lod):
    """22.5-inch steel wheels: dished outwards in front, deep-dished with twin tyres behind. Outboard face along +X."""
    n = 22 if not lod else 12; rr_ = 0.286; r = R
    tyres = [(-0.14, 0.14)] if not dual else [(0.025, 0.30), (-0.30, -0.025)]
    if lod and dual: tyres = [(-0.30, 0.30)]
    for a, b in tyres:
        back = dual and a < 0 and not lod
        prof = [(rr_, a + 0.01), (r * 0.95, a), (r, a + 0.03), (r, b - 0.03), (r * 0.955, b), (rr_, b - 0.015)] if not lod else [(r * 0.96, a), (r, a + 0.03), (r, b - 0.03), (r * 0.955, b), (rr_, b - 0.02)]
        lathe(P, prof[:4] if back else prof, n if not back else 14, 'Rubber', 'x', angle=50, flip=True)
    e = 0.30 if dual else 0.14; face = 0.07 if dual else 0.105
    if lod:
        lathe(P, [(rr_, e - 0.02), (rr_ * 0.9, face), (rr_ * 0.42, face + 0.01), (rr_ * 0.36, face + 0.06), (0, face + 0.07)] if dual else [(rr_, e - 0.02), (rr_ * 0.9, face - 0.03), (rr_ * 0.42, face - 0.01), (0, face + 0.025)], n, 'Rim', 'x', angle=45, flip=True, mats=['Rim', 'Rim', 'Rim', 'Rim'] if dual else None); return P
    if dual: lathe(P, [(rr_ + 0.002, e - 0.016), (rr_ - 0.012, e - 0.022), (rr_ - 0.022, face + 0.03), (rr_ * 0.86, face + 0.004), (rr_ * 0.56, face), (rr_ * 0.50, face + 0.02), (rr_ * 0.44, face + 0.13), (rr_ * 0.36, face + 0.15), (0, face + 0.152)], n, 'Rim', 'x', angle=40, flip=True)
    else: lathe(P, [(rr_ + 0.002, e - 0.016), (rr_ - 0.012, e - 0.022), (rr_ - 0.024, e - 0.075), (rr_ * 0.80, face - 0.012), (rr_ * 0.60, face), (rr_ * 0.40, face - 0.008), (rr_ * 0.38, face + 0.022), (rr_ * 0.30, face + 0.034), (0, face + 0.035)], n, 'Rim', 'x', angle=40, flip=True)
    x = lambda q: (face + 0.004 if dual else face - 0.004) + q
    for i in range(10):  # wheel nuts, and hand holes between them
        a = 2 * math.pi * (i + 0.5) / 10; q = rr_ * 0.50 if not dual else rr_ * 0.54
        lathe(P, [(0.017, x(0.0)), (0.012, x(0.024)), (0, x(0.026))], 4, 'Chrome', 'x', (0, q * math.cos(a), q * math.sin(a)), angle=40, flip=True)
        if i % 2: continue
        b = a + math.pi / 10; t = np.arange(8) * math.pi / 4; o = rr_ * 0.72; cy, cz = o * math.cos(b), o * math.sin(b)
        V = np.stack([0 * t + x(0.004), cy + 0.030 * np.cos(t), cz + 0.030 * np.sin(t)], 1); P.add(V, np.tile(A(1, 0, 0), (8, 1)), orient(V, np.tile(A(1, 0, 0), (8, 1)), np.array([(0, j, j + 1) for j in range(1, 7)])), 'Underbody')
    lathe(P, [(rr_, -e + 0.012), (rr_ * 0.4, -e + 0.03)], 14, 'Underbody', 'x', flip=True)
    return P


def build(lod): return Bus(lod).build()
