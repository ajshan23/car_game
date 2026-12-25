"""MERIDIAN M8-T. Run: blender -b --python-exit-code 1 -P blender/cars/meridian.py -- --views front34 [--export]
--light stage is this car's own photo studio: a dark room with hard-edged boxes, so highlights draw the surfaces."""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit
from kit import *

O = options(); reset(); s = spec('meridian')
mats(s.paint, Paint=dict(metallic=.35, rough=.40), Rim=dict(color=(.40, .405, .415), rough=.24))
F, R = s.axF, s.axR   # axle stations, -1.335 / +1.335
yF, yR = -1.98, 1.98  # where the flank turns into nose and tail
NC, TC = yF - 1, yR + 1

studio = kit.environment
def environment(kind='studio', w=2048, h=1024):
    if kind != 'stage': return studio(kind)
    el = (np.arange(h) + .5) / h * math.pi - math.pi / 2; az = (np.arange(w) + .5) / w * TAU - math.pi; A, E = np.meshgrid(az, el); d = np.stack([np.cos(E) * np.cos(A), np.cos(E) * np.sin(A), np.sin(E)], -1)
    soft = lambda x, a, b, k: smooth(a - k, a + k, x) * (1 - smooth(b - k, b + k, x)); z = np.maximum(d[..., 2], .03); px, py = d[..., 0] / z, d[..., 1] / z; up = d[..., 2] > .03
    c = np.zeros((h, w, 3)) + (.030 + .05 * smooth(-.05, .5, E))[..., None]
    c += (soft(px, -.42, .42, .02) * soft(py, -1.9, 1.9, .05) * (1 - .45 * np.abs(px) / .42) * up)[..., None] * np.array([1, .985, .96]) * 4.2      # overhead box
    c += (soft(np.abs(px), 1.25, 1.75, .03) * soft(py, -2.8, 2.8, .08) * up)[..., None] * np.array([.95, .98, 1]) * 3.0                                # strips along the shoulders
    side = np.abs(np.cos(A)); c += (soft(E, .10, .19, .012) * smooth(.55, .75, side))[..., None] * np.array([.93, .97, 1]) * 1.7                       # low horizon strip
    c += (soft(E, .02, .42, .10) * (bump(A, -math.pi / 2, .34) + .8 * bump(A, math.pi / 2, .34)))[..., None] * .28
    c = np.where((E < 0)[..., None], .022, c)
    im = bpy.data.images.new('env', w, h, float_buffer=True); im.pixels.foreach_set(np.dstack([c, np.ones((h, w))]).astype(np.float32).ravel()); im.pack()
    wo = bpy.data.worlds.new('w'); bpy.context.scene.world = wo; wo.use_nodes = True; nt = wo.node_tree; bg = next(n for n in nt.nodes if n.type == 'BACKGROUND'); t = nt.nodes.new('ShaderNodeTexEnvironment'); t.image = im; nt.links.new(t.outputs[0], bg.inputs[0])
    v = bpy.context.scene.view_settings; v.look = 'None'; v.view_transform = 'Khronos PBR Neutral'; v.exposure = .25
kit.environment = environment


# ── feature lines ──
PLAN = [(0, s.front), (.32, -2.340), (.60, -2.248), (.80, -2.080), (.902, -1.86), (.950, -1.62), (s.hw, F), (.950, -1.02), (.918, -.62), (.900, -.2), (.905, .2), (.930, .62), (.956, 1.0), (s.hw, R), (.958, 1.62), (.932, 1.84), (.850, 2.030), (.760, 2.105), (.55, 2.166), (.28, 2.196), (0, s.rear)]
COLS = [yF, -1.82, -1.66, -1.50, -1.335, -1.17, -1.0, -.82, -.62, -.4, -.16, .1, .34, .56, .76, .96, 1.15, 1.335, 1.52, 1.70, 1.85, yR]
T10 = (NC, yF, F, -.8, 0, .6, 1.0, R, yR, TC)
K = lambda *v: list(zip(T10, v))
HA, HZ = (.046, .026, .002, .010, .010, .006, .003, .003, .024, .046), (.398, .492, .655, .645, .678, .724, .765, .790, .800, .810)
D = lambda v, d: [a + b for a, b in zip(v, d if isinstance(d, tuple) else (d,) * 10)]
SIDE = [
    Line('floor', K(.075, .06, .05, .06, .055, .05, .05, .06, .11, .17), K(.118, .118, .115, .115, .115, .115, .125, .16, .235, .285)),
    Line('sill', K(.030, .022, .008, .008, .006, .004, .004, .010, .06, .11), K(.150, .162, .195, .185, .185, .190, .21, .26, .36, .385)),
    Line('low', K(.034, .022, .002, .008, .010, .006, .002, .002, .030, .050), K(.205, .245, .335, .285, .295, .315, .35, .42, .50, .51), crease=[(NC, 0), (-1.3, 0), (-.9, .6), (.9, .6), (1.3, 0)]),
    Line('mid', K(.044, .028, .0, .012, .014, .008, .002, .0, .018, .036), K(.280, .345, .49, .455, .475, .50, .54, .60, .63, .635)),
    Line('tuck', K(.056, .034, .0, .012, .013, .008, .002, .0, .020, .050), K(.345, .430, .600, .580, .610, .650, .69, .705, .715, .725)),
    Line('under', K(*D(HA, (.010, .008, -.001, .001, .001, .001, -.001, -.002, -.003, .003))), K(*D(HZ, (-.016, -.016, -.026, -.016, -.016, -.016, -.020, -.045, -.045, -.040)))),
    Line('high', K(*HA), K(*HZ)),
    Line('edge', K(*D(HA, (.002, .002, .003, .001, .001, .001, .002, .005, .004, -.006))), K(*D(HZ, (.010, .010, .020, .010, .010, .010, .013, .028, .026, .024)))),
    Line('shoulder', K(.072, .060, .026, .030, .026, .024, .026, .028, .036, .028), K(.434, .550, .745, .718, .740, .790, .850, .876, .876, .885)),
    Line('crest', K(.130, .150, .125, .118, .102, .112, .118, .120, .095, .012) + [(yR + .25, .042), (yR + .55, .018)], K(.462, .608, .805, .775, .788, .850, .915, .945, .930, .940), crease=[(NC, .3), (yF, .3), (F, .30), (-.6, .10), (.4, .10), (R, .30), (1.8, .8), (TC, .9)]),
]
LOW, UNDER, HIGH, EDGE = 2, 5, 6, 7  # line indices: the hollow runs from LOW to UNDER, the shoulder blade overhangs it at HIGH
TOP = [
    Line('fender', [(-1.8, .66), (F, .700), (-.8, .71), (0, .71), (.6, .70), (R, .70), (1.8, .66)], [(-1.8, .672), (F, .822), (-.8, .793), (0, .793), (.6, .862), (R, .960), (1.8, .936)]),
    Line('valley', [(-1.8, .52), (F, .560), (-.8, .58), (0, .58), (.6, .57), (R, .56), (1.8, .53)], [(-1.8, .612), (F, .740), (-.8, .76), (0, .775), (.6, .83), (R, .905), (1.8, .918)]),
    Line('crease', [(-1.8, .36), (F, .42), (-.8, .45), (0, .45), (.6, .42), (R, .40), (1.8, .36)], [(-1.8, .594), (F, .710), (-.8, .765), (0, .78), (.6, .82), (R, .875), (1.8, .913)], crease=[(-2.1, .55), (-1.3, .55), (-.9, .2), (0, 0)]),
    Line('mid', [(-1.8, .18), (F, .21), (0, .22), (R, .19), (1.8, .17)], [(-1.8, .594), (F, .713), (-.8, .772), (0, .79), (.6, .82), (R, .870), (1.8, .912)]),
    Line('centre', [(-1.8, 0), (R, 0)], [(-1.8, .596), (F, .715), (-.8, .775), (0, .79), (.6, .82), (R, .870), (1.8, .912)]),
]
cage = Hull(PLAN, yF, yR, COLS, [0, .24, .47, .69, .86], [0, .24, .47, .69, .86], SIDE, TOP); hull = cage.build()

# ── canopy: teardrop glasshouse, own hull that dives into the body ──
cF, cR = -.80, 1.20
CPLAN = [(0, -1.27), (.24, -1.245), (.45, -1.155), (.605, -.99), (.678, -.77), (.705, -.45), (.708, -.1), (.697, .25), (.668, .6), (.620, .95), (.56, 1.25), (.48, 1.55), (.36, 1.78), (.20, 1.90), (0, 1.94)]
CCOLS = [cF, -.50, -.20, .08, .36, .64, .92, cR]
CSIDE = [
    Line('base', 0, [(cF - 1, .66), (cF, .69), (0, .70), (cR, .78), (cR + 1, .80)]),
    Line('belt', [(cF - 1, 0), (cF, .030), (0, .030), (cR, .030), (cR + 1, 0)], [(cF - 1, .745), (cF, .785), (0, .81), (cR, .895), (cR + 1, .865)], y=[(cF - 1, .14), (cF, .10), (0, .01), (cR, -.03), (cR + 1, -.10)]),
    Line('glass', [(cF - 1, 0), (cF - .5, .03), (cF, .100), (0, .120), (.8, .100), (cR, .080), (cR + 1, 0)], [(cF - 1, .940), (cF, .940), (-.4, .955), (0, .97), (.8, .985), (cR, .968), (cR + 1, .905)], y=[(cF - 1, .47), (cF, .27), (-.4, .13), (0, .05), (.6, -.05), (cR, -.08), (cR + 1, -.20)]),
    Line('cant', [(cF - 1, 0), (cF - .5, .07), (cF, .205), (-.4, .235), (0, .240), (.8, .205), (cR, .170), (cR + 1, 0)], [(cF - 1, 1.118), (cF - .5, 1.104), (cF, 1.068), (-.5, 1.086), (-.1, 1.100), (.36, 1.098), (.8, 1.074), (cR, 1.032), (cR + 1, .945)], y=[(cF - 1, .84), (cF - .5, .76), (cF, .47), (-.5, .31), (-.2, .17), (.08, .07), (.6, -.05), (cR, -.16), (cR + 1, -.34)]),
]
CTOP = [
    Line('r1', [(.05, .345), (.4, .340), (.75, .325), (1.0, .30)], [(-.25, 1.138), (-.10, 1.151), (.05, 1.1555), (.25, 1.152), (.4, 1.144), (.75, 1.113), (1.0, 1.080)]),
    Line('r2', [(.05, .18), (.4, .175), (.75, .17), (1.0, .155)], [(-.25, 1.163), (-.10, 1.181), (.05, 1.186), (.25, 1.180), (.4, 1.166), (.75, 1.105), (1.0, 1.055)]),
    Line('r3', [(0, 0), (.2, 0)], [(-.25, 1.174), (-.10, 1.193), (.02, 1.196), (.25, 1.189), (.4, 1.172), (.75, 1.098), (1.0, 1.042)]),
]
canopy_cage = Hull(CPLAN, cF, cR, CCOLS, [0, .27, .55], [0, .34, .68], CSIDE, CTOP, blend=.5); canopy = canopy_cage.build(); canopy2 = canopy_cage.build(2)

# ── door channel: one hollow face between two crisp lines, deepening into the side intake; the haunch starts at the lip ──
def channel(S, top=None):
    zl, zh = cage.side[LOW].z(S.t), cage.side[HIGH].z(S.t); w = np.clip((S.P[:, 2] - zl) / (zh - zl), 0, 1); v = S.v
    prof = (1 - (1 - w) ** 1.75) * (1 - (smooth(UNDER, HIGH, v) if top is None else smooth(HIGH, top, v))) * (v >= LOW - .01)
    return -X * (DEPTH(np.clip(S.P[:, 1], -1.05, 1.4)) * prof)[:, None]
DEPTH = Curve([(-1.05, .036), (-.88, .050), (-.6, .068), (-.2, .092), (.2, .122), (.55, .165), (.9, .225), (1.15, .24), (1.4, 0)], mono=True)
blade = Curve([(.18, -.590), (.29, -.655), (.40, -.730), (.50, -.812), (.58, -.892), (.64, -.965), (.68, -1.02)])  # trailing edge of the front fender, raked like the intake lip; the door skin comes out from under it
SLOT = Curve([(.27, .0), (.33, .010), (.42, .038), (.52, .066), (.60, .084), (.68, .092)], mono=True)
lip = Curve([(.20, .935), (.33, .895), (.50, .80), (.65, .655), (.76, .50), (.9, .36)])
behind = lambda S: lip(S.P[:, 2]) - S.P[:, 1]
past = lambda S: S.P[:, 1] - blade(S.P[:, 2])               # < 0 on the fender
inside = lambda S: np.maximum(LOW - .02 - S.v, S.v - HIGH) / 8
duct = hull.displace(channel)
w_ = np.where(hull.v > HIGH - .01, np.maximum(smooth(-.01, .07, -behind(hull)), smooth(-.01, .07, -past(hull))), np.where(hull.v < LOW + .01, np.maximum(smooth(-.12, -.02, -behind(hull)), smooth(-.05, .0, -past(hull))), 0))[:, None]
duct.N = unit(duct.N * (1 - w_) + hull.N * w_)  # fender and haunch must not remember the hollow they border on
MOUTHW = Curve([(.2, .10), (.5, .20), (.72, .15)])
dark = lambda S: behind(S) - MOUTHW(S.P[:, 2])           # < 0 where the duct is black, ahead of the lip
gill = lambda S: past(S) - SLOT(np.clip(S.P[:, 2], .27, .68))  # < 0 under the fender and in the slot that vents the front wheel house
DU = (.050, .025, .046)  # panel mesh size; the dense hull still supplies the normals
def score(S, f, sel):
    """Cut the selected faces along f = 0 without removing anything; faces next to the cut take the new points, so sheets scored alike share every seam vertex."""
    d = f(S); d[np.abs(d) < 4e-4] = 0; hit = sel(centres(S)); ed = {}
    for q, h in zip(S.F, hit):
        if h:
            for a, b in zip(q[-1:] + q[:-1], q):
                if d[a] * d[b] < 0: ed.setdefault((min(a, b), max(a, b)), len(ed))
    if not ed: return S
    a, b = np.array(list(ed)).T; sw = d[a] > 0; a, b = np.where(sw, b, a), np.where(sw, a, b); lo, hi = np.zeros(len(a)), np.ones(len(a))
    for _ in range(14): w = (lo + hi) / 2; m = f(S._mix(a, b, w)) < 0; lo = np.where(m, w, lo); hi = np.where(m, hi, w)
    q_ = S._mix(a, b, (lo + hi) / 2); n = len(S.P); dd = np.r_[d, np.zeros(len(a))]; F, T = [], []
    for q, h, g in zip(S.F, hit, S.tag):
        r = []
        for a, b in zip(q[-1:] + q[:-1], q): k = ed.get((min(a, b), max(a, b))); r += ([n + k] if k is not None else []) + [b]
        z = [i for i, p in enumerate(r) if dd[p] == 0]
        if h and len(z) == 2 and 1 < z[1] - z[0] < len(r) - 1: F += [tuple(r[z[0]:z[1] + 1]), tuple(r[z[1]:] + r[:z[0] + 1])]; T += [g, g]
        else: F.append(tuple(r)); T.append(g)
    return Surf(np.vstack([S.P, q_.P]), F, np.vstack([S.N, q_.N]), np.r_[S.t, q_.t], np.r_[S.v, q_.v], T)
def centres(S): m = lambda a: np.array([a[list(q)].mean(0) for q in S.F]); return Surf(m(S.P), [], m(S.N), m(S.t), m(S.v))
def pick(S, f): k = f(centres(S)) < 0; return Surf(S.P, [q for q, o in zip(S.F, k) if o], S.N, S.t, S.v, [g for g, o in zip(S.tag, k) if o]).compact()
lo_, up_ = cage.reduce(duct, *DU), cage.reduce(hull, *DU)
for f in (past, gill, behind, dark): lo_, up_ = score(lo_, f, lambda c: inside(c) < 0), score(up_, f, lambda c: inside(c) < 0)
skin = pick(lo_, inv(both(either(dark, gill), inside))).weld(pick(up_, both(either(behind, past), inside)), renormal=False)
tunnel = cage.reduce(duct, .06, .03).clip(both(dark, inside, lambda S: S.P[:, 1] - lip(S.P[:, 2]) - .30)).clip(lambda S: .425 - np.hypot(S.P[:, 1] - R, S.P[:, 2] - s.radiusR))  # stops short of the wheel
tunnel = tunnel.displace(lambda S: -X * (.030 * smooth(-.012, .012, -behind(S)))[:, None])

tunnelF = cage.reduce(duct, .04, .03).clip(both(gill, inside, lambda S: -.11 - past(S)))
tunnelF = tunnelF.displace(lambda S: -X * (.004 + .034 * smooth(.0, .07, -gill(S)))[:, None])

def at(t, v, d=0.):
    """Point of the uncut hull at line coordinates (t along the car, v across the feature lines), d metres under the skin."""
    q = ((hull.t - t) / .06) ** 2 + ((hull.v - v) / .18) ** 2 + 1e6 * (hull.P[:, 0] < 0); i = np.argsort(q)[:8]; w = np.exp(-q[i] * 4) + 1e-9; w /= w.sum(); return w @ hull.P[i] - unit(w @ hull.N[i]) * d
nose_t = lambda x: float(np.interp(x, cage._q[cage._t < yF, 0], cage._t[cage._t < yF]))  # line coordinate of a point x off the nose centre
line_z = lambda S, l: np.where(S.v > 9.01, -1., cage.side[l].z(S.t) - S.P[:, 2])                                                     # > 0 below feature line l

# ── openings ──
rAF, rAR = s.radiusF + .044, s.radiusR + .045
archF, archR = arch(F, s.radiusF + .004, rAF, .6), arch(R, s.radiusR + .004, rAR, .6)
ahead = lambda S: S.P[:, 1] + 1.7
high = lambda S: .60 - S.P[:, 2]
EYE = outline([(.40, -2.6), (.462, -2.232), (.60, -2.085), (.705, -1.92), (.762, -1.74), (.800, -1.585), (.850, -1.60), (.905, -1.86), (1.3, -2.0), (1.3, -2.6)], .022)
eye = both(poly(EYE, X, Y), lambda S: line_z(S, EDGE), lambda S: S.P[:, 1] + 1.4)
INT = outline([(.458, .184), (.846, .192, .03), (.884, .318, .06), (.872, .446, .012), (.812, .402, .05), (.690, .352, .06), (.524, .318, .025)], .016)
intake = both(poly(INT, X, Z), ahead)
MOUTH = outline([(-.385, .184), (.385, .184), (.452, .300), (.30, .312), (-.30, .312), (-.452, .300)], .018); mouth = both(poly(MOUTH, X, Z), ahead)
REARM = outline([(-1, .474), (-.835, .462), (-.755, .548), (-.50, .535), (.50, .535), (.755, .548), (.835, .462), (1, .474), (1, .902), (-1, .902)], .024)  # its lower corners vent the wheel houses
rake = lambda S: 1.90 + (S.P[:, 2] - .6) * .35 - S.P[:, 1]
rearhole = both(poly(REARM, X, Z), rake)
under = poly(np.vstack([CPLAN, [(-x, y) for x, y in CPLAN[::-1]]]) * 1.0, X, Y); gap = both(near(canopy, .005), high, grow(under, .03))
VENT = outline([(.416, -1.925), (.436, -1.440), (.408, -1.392), (.305, -1.485), (.292, -1.590)], .018); vent = both(poly(VENT, X, Y), high)
DECK = outline([(-.585, 1.335), (.585, 1.335), (.655, 1.500), (.690, 1.800), (.40, 1.768), (-.40, 1.768), (-.690, 1.800), (-.655, 1.500)], .035); slot = both(poly(DECK, X, Y), high)  # mesh well around the canopy tail, ahead of the wing
S1 = skin
for f in (archF, archR, eye, intake, mouth, rearhole, gap, vent, slot):
    if f in (eye, vent, slot, intake): S1 = S1.refine(f)
    S1 = S1.clip(inv(f))

# ── shut lines ──
DOOR = outline([(float(blade(z) + SLOT(max(z, .27)) / 2), z, r) for z, r in ((.652, .03), (.60, 0), (.55, 0), (.50, 0), (.45, 0), (.40, 0), (.34, 0), (.226, .045))] + [(.700, .226), (.790, .360, 0), (1.3, .36), (1.3, .68), (.405, .700), (.340, .86), (-.655, .86), (-.715, .795)], .035); door = both(poly(DOOR), lambda S: .04 - behind(S))
HOOD = outline([(-.500, -2.7), (.500, -2.7), (.478, -2.20), (.468, -1.62), (.55, -1.10), (.0, -.8), (-.55, -1.10), (-.468, -1.62), (-.478, -2.20)], .05); hood = both(poly(HOOD, X, Y), lambda S: line_z(S, EDGE), lambda S: S.P[:, 1] + .9)
bumperF = both(lambda S: -line_z(S, EDGE), lambda S: S.P[:, 1] + 1.45)
bumperR = poly(outline([(1.40, .47), (1.655, .565, .03), (1.790, .770, .07), (1.90, .800, .05), (3, .800), (3, 0), (1.40, 0)], .01))
WINGP = outline([(-.79, 1.868), (-.40, 1.829), (.40, 1.829), (.79, 1.868), (.79, 3), (-.79, 3)], .02); wingf = both(poly(WINGP, X, Y), lambda S: .900 - S.P[:, 2])
sillf = both(lambda S: S.P[:, 2] - .188 - .03 * smooth(.6, .93, S.P[:, 1]), lambda S: np.abs(S.P[:, 1]) - 1.05)
lipf = both(lambda S: S.P[:, 2] - .160, lambda S: S.P[:, 1] + 1.60)
valance = both(lambda S: S.P[:, 2] - .395 - .03 * smooth(.45, .85, S.P[:, 0]), lambda S: 1.55 - S.P[:, 1])
FUEL = np.array([(.690 + .066 * math.cos(a), .98 + .066 * math.sin(a)) for a in np.linspace(0, TAU, 40, endpoint=False)]); fuel = both(poly(FUEL, X, Y), high)
S1 = S1.refine(lambda S: np.where(np.min([np.hypot(S.P[:, 1] - y, S.P[:, 2] - z) for y, z in ((float(blade(.226)), .226), (.700, .226))], axis=0) < .06, poly(DOOR)(S), 1.))  # rounder door corners
P = split_panels(S1, [('Skirt', sillf), ('Splitter', lipf), ('Bumper_F', bumperF), ('Hood', hood), ('Door', door), ('Diffuser', valance), ('Bumper_R', bumperR), ('Wing', wingf)])
Pf = split_panels(P[''].refine(fuel), [('cap', fuel)], gap=.003)

# ── canopy panels ──
LOUV = outline([(-.185, 1.27), (.185, 1.27), (.175, 1.58), (-.175, 1.58)], .03); louv = both(poly(LOUV, X, Y), high)
C1 = canopy_cage.reduce(canopy, .042, .034, .042).clip(either(inv(near(hull, -.012)), both(inv(near(hull, -.052)), poly(DECK, X, Y))))
half = path([(.505, -.46), (.462, -.335), (.400, -.372), (.30, -.402), (.15, -.418), (0, -.422)][1:], 22); WTOP = np.vstack([[(.680, -.94)], half, half[-2::-1] * [-1, 1], [(-.680, -.94)]])
WS = both(poly(np.vstack([[(-.61, -1.5), (.61, -1.5)], WTOP]), X, Y), lambda S: S.P[:, 1] + .1)
SG = poly(outline([(-.85, .75, 0), (-.46, .950, .3), (-.245, 1.062, .05), (0, 1.086, .3), (.25, 1.086, .3), (.62, 1.050, .3), (1.02, .968, .03), (.72, .82, .2), (0, .74)], .02))
RG = both(poly(outline([(-.205, .53), (.205, .53), (.190, 1.215), (-.190, 1.215)], .04), X, Y), lambda S: .3 - S.P[:, 1])
C1b = C1.refine(either(WS, SG, RG, louv)).clip(inv(louv))
C = split_panels(C1b, [('Glass_Windshield', WS), ('Glass_Side', SG), ('Glass_Rear', RG)], gap=.005)

# ═════════════ assembly ═════════════
soft = lambda d: cage.reduce(hull, .12, .09, .12).offset(-d).displace(lambda S: channel(S, 9.), False)  # liner d metres inside, its hollow soft-topped because the crisp shelf would fold at this density
lipedge = lambda S: np.where(inside(S) < .002, np.minimum(np.abs(behind(S)), np.abs(past(S))), 1.)
E = lambda q, d=.014, m='Paint', r=.0016: q.hem(d, r, 'Underbody', (archF, archR, lipedge, eye)).part(m)
def nose_place(off):
    """Bend a flat (x, z) pattern onto the uncut nose, off metres inside the skin."""
    def f(a, b, c):
        out = np.array([hull.nose(min(abs(x), .86), z, k - off) for x, z, k in zip(a, b, c)]); out[:, 0] = a; bad = np.isnan(out[:, 1])
        if bad.any(): out[bad, 1] = np.nanmean(out[:, 1])
        return out
    return f
shut = S1.clip(lambda S: np.abs(bumperF(S)) - .016).offset(-.019)  # closes the line beside the wheel house, where the inner shell stops short
body = both_sides(shut.part('Underbody')) + E(P['']).mirror() + E(Pf['']) + E(Pf['cap'])  # the filler flap is on the left only
body = body + both_sides(tunnel.part('Underbody') + tunnelF.part('Underbody'))
for z0 in (.405, .515):  # carbon strakes turn the channel's air into the side intake
    y1 = float(lip(z0)) + .02; y0 = y1 - float(MOUTHW(z0)) + .004; sr = []
    for k in np.linspace(0, 1, 7):
        y = lerp(y0, y1, k); z = z0 + (y - y0) * .16; xi = tunnel.flank(min(y, y1 - .03), z)[0] - .02; xo = lerp(duct.flank(y0 - .012, z0)[0], hull.flank(y1, z)[0], k) - .030
        sr.append([(xi, y, z - .005), (xo - .004, y, z - .0045), (xo, y, z), (xo - .004, y, z + .0045), (xi, y, z + .005)])
    body = body + both_sides(loft(sr, 'Grille', angle=40))
for y, r0, w, rw in ((F, rAF, s.trackF, s.widthF), (R, rAR, s.trackR, s.widthR)): body = body + both_sides(arch_liner(y, (s.radiusF if y < 0 else s.radiusR) + .004, r0 + .012, w / 2 - rw / 2 - .10, .890))
inner = soft(.045).clip(lambda S: -both(lambda S: S.t + 1.80, lambda S: 5.5 - S.v)(S))
for f in (grow(archF, .012), grow(archR, .012), grow(eye, .03), grow(intake, .02), mouth, both(poly(REARM, X, Z), lambda S: 1.75 - S.P[:, 1]), sillf, lipf, valance, both(near(canopy, .02), high, grow(under, .05)), grow(vent, .01), slot, both(dark, inside)): inner = inner.clip(inv(f))
body = body + both_sides(inner.part('Underbody'))
# dark deck slot ahead of the wing, tray under it
tray = cage.reduce(hull, .08, .06, .08).clip(both(poly(WINGP, X, Y), lambda S: .90 - S.P[:, 2])).offset(-.026); body = body + both_sides(tray.part('Underbody'))
sl = hull.clip(slot).flange(.050, .0).part('Grille'); well = cage.reduce(hull, .08, .06, .08).clip(grow(slot, .004)).offset(-.080).part('Underbody'); body = body + both_sides(sl + well)
lou = None  # louvres climb the valley between haunch and buttress; each blade shows a lit top and a dark gap
for y in np.linspace(1.405, 1.735, 6):
    x1 = float(np.interp(y, [1.335, 1.500, 1.800], [.585, .655, .690])) - .016; q = [hull.drop(x, y, -.012) for x in np.linspace(.10, x1, 14)]
    b = tube(q, 0, 'Carbon', section=[(-.026, .009), (-.024, .013), (.024, -.012), (.026, -.017)], up=(0, 0, 1)); lou = b if lou is None else lou + b
body = body + both_sides(lou)

def flat(y0, y1, x, z0, z1, m='Underbody', n=2): return Part([(-x, y0, z0), (x, y0, z0), (x, y1, z1), (-x, y1, z1)], [(0, 1, 2, 3)], [m], [(0, 0, -1)] * 4).flip()
body = body + flat(-2.12, -1.72, .62, .114, .112) + flat(-1.72, -.95, .60, .112, .112) + flat(-.95, .95, .88, .112, .112) + flat(.95, 1.62, .58, .112, .125)

# ── front end ──
bf = P['Bumper_F'].hem(.014, .0016, 'Underbody', (archF, intake, mouth), .036, .008).part('Paint')  # both openings turn in over a soft painted lip
lp = np.array([hull.nose(x, z) for x, z in INT]); it = recess(lp, (-.10, 1, 0), [(1, .012), (.95, .10), (.90, .17)], 'Grille', 'Underbody')
it = it + honeycomb(np.minimum(INT, [.826, 9]), .046, .0046, .012, 'Grille', nose_place(.085), .72, -.020)  # kept clear of the painted return, which leans inboard at the corner
VANE = [hull.nose(lerp(.758, .818, t), lerp(.168, .460, t), -.009) for t in np.linspace(0, 1, 11)]  # painted turning vane: splits the brake duct from the air curtain that runs out to the wheel
it = it + loft([[p_ + [-.007, .006, 0], p_ + [0, 0, 0], p_ + [.007, .006, 0], p_ + [.012, .030, 0], p_ + [.014, .056, 0], p_ + [.011, .058, 0], p_ + [.000, .030, 0]] for p_ in VANE], 'Paint', sub=1, angle=50)
for k in (.34, .67):  # two carbon planes across the duct
    q = [hull.nose(lerp(lerp(.468, .512, k), lerp(.762, .802, k), t), lerp(lerp(.186, .318, k), lerp(.190, .378, k), t), -.022 - .010 * math.sin(math.pi * t)) for t in np.linspace(.0, 1., 8)]
    it = it + loft([[p_ + [0, 0, .0050], p_ + [0, .004, -.0050], p_ + [0, .070, -.004], p_ + [0, .070, .010]] for p_ in q], 'Carbon', bevel=.0012)
lm = np.array([hull.nose(abs(x), z) * [np.sign(x) or 1, 1, 1] for x, z in MOUTH])
bf = both_sides(bf + it) + recess(lm, Y, [(1, .012), (.97, .11)], 'Grille', 'Underbody') + honeycomb(MOUTH, .046, .0046, .012, 'Grille', nose_place(.075), .72, -.006)
q = [hull.nose(abs(x), .246, -.022) * [np.sign(x) or 1, 1, 1] for x in np.linspace(-.40, .40, 17)]; bf = bf + loft([[p_ + [0, 0, .0045], p_ + [0, .003, -.0045], p_ + [0, .055, -.002], p_ + [0, .055, .010]] for p_ in q], 'Grille', bevel=.0012)
emit('Bumper_F', bf, (0, s.front + .35, .35))
badge = lambda k=1.: extrude(outline([(-.052 * k, .006 * k), (-.030 * k, .016 * k), (0, .004 * k), (.030 * k, .016 * k), (.052 * k, .006 * k), (.030 * k, .006 * k), (0, -.012 * k), (-.030 * k, .006 * k)], .0015 * k, 3), .003, mat='Chrome', bevel=.0008)
hoodp = E(P['Hood'], .016); lv = hull.project(VENT, X, Y, Z); hoodp = hoodp + recess(lv, unit(np.array([0, .55, -.8])), [(1, .012), (.94, .060)], 'Grille', 'Underbody')
for y in np.linspace(-1.80, -1.45, 6):  # carbon slats step down the outlet
    x0 = float(np.interp(y, [-1.925, -1.590, -1.485, -1.392], [.416, .292, .305, .408])) + .006; x1 = float(np.interp(y, [-1.925, -1.440], [.416, .436])) - .004
    hoodp = hoodp + tube([hull.drop(x, y + (x - x0) * .10, -.006) for x in np.linspace(x0, x1, 5)], 0, 'Grille', section=[(-.020, .004), (-.018, .008), (.018, -.013), (.016, -.017)])
hoodp = both_sides(hoodp) + badge().xf(cam_xf(hull.drop(0, -2.13) + [0, 0, -.0008], (0, -.42, .9), (0, .9, .42)))
emit('Hood', hoodp, (0, -1.02, .76))
sr = []  # splitter: one swept blade whose rear corners curl up into the wheel-arch fences
for t in np.r_[np.linspace(NC, yF, 23), np.linspace(yF + .03, -1.722, 9)]:
    (o,), (n,) = [q[:1] for q in cage.at(np.array([t]))]; c = .062 * smooth(-1.92, -1.722, t) ** 1.5; w = .020 * smooth(-1.92, -1.722, t); f = lambda d, z: (max(o[0] + n[0] * d, 0) if t > NC + 1e-6 else 0., o[1] + n[1] * d, z)
    sr.append([f(.050, .1555), f(.006, .1290 + c), f(.0, .1240 + c), f(.0, .1200 + c), f(.006, .1120 + c * .9 - .001), f(.060, .1060 + w * .4), f(.20, .1060), f(.20, .150)])
split = both_sides(loft(sr, 'Carbon', angle=28) + E(P['Splitter'], .02, 'Carbon'))
emit('Splitter', split, (0, s.front + .3, .11))

# ── headlights: LED blades and projector cells inside the eye socket ──
sock = cage.reduce(hull, .05, .03, .05).refine(eye).clip(eye); pit = sock.offset(-.078); org = tuple(np.round(at(-1.98, 8.1, .03), 3))
collar = hull.clip(eye); nf = len(collar.F); collar = collar.flange(.032, 0, steps=0); collar = Surf(collar.P, collar.F[nf:], collar.N, collar.t, collar.v).clip(lambda S: np.abs(hood(S)) - .03)  # closes the slit the hood line cuts through the socket's lip
hl = pit.part('Grille') + collar.part('Grille') + hull.clip(both(eye, lambda S: -.02 - eye(S))).offset(-.03).flange(.050, 0).part('Grille')
T0, T1 = nose_t(.52), -1.665
ey = lambda k, v, d: at(lerp(T0, T1, k), v, d)
drl = [ey(k, v, .026) for k, v in ((.0, 7.45), (.18, 7.42), (.38, 7.42), (.58, 7.48), (.76, 7.62), (.90, 7.95), (.985, 8.50))]
hl = hl + led(drl, .013, .010, 'LightHead', 40, taper=(.35, .35)) + ledge(hull, drl, .070, .008, .030, 'Grille', 26)
top = [ey(k, v, .034) for k, v in ((.10, 8.42), (.30, 8.62), (.52, 8.80), (.74, 8.90), (.93, 8.92))]
hl = hl + led(top, .006, .005, 'LightHead', 26, taper=(.3, .3)) + ledge(hull, top, .074, .005, .038, 'Carbon', 20)
for i, k in enumerate((.20, .345, .49, .63)):  # four projector cells step back between the blades, each in its own bezel
    c = ey(k, 7.98 + .10 * i, .052); f = unit(np.array([.20 + .10 * i, -.95, .16])); w, h = .050 - .005 * i, .034 - .002 * i; M = cam_xf(c, f, (0, 0, 1)); rr_ = lambda a, b, r=.008: outline([(-a / 2, -b / 2), (a / 2, -b / 2), (a / 2, b / 2), (-a / 2, b / 2)], r, 3)
    cell = extrude(rr_(w + .010, h + .010, .011), .050, (0, 0, -.052), mat='Grille', bevel=.002, seg=1) + extrude(rr_(w, h), .0025, (0, 0, -.0015), mat='Chrome', bevel=.001, seg=1) + revolve([(.0, h * .40), (.004, h * .37), (.0085, h * .22), (.010, 0)], 20, 'LightHead', 60).xf(Matrix(((0, 1, 0, 0), (0, 0, 1, 0), (1, 0, 0, .001), (0, 0, 0, 1))))
    hl = hl + cell.xf(M)
hl = hl + sock.clip(grow(eye, -.004)).offset(-.016).flange(.003, .001).part('LightLens')
pair('Light_Head', hl, org)
q = led([ey(k, v, .030) for k, v in ((.56, 7.78), (.74, 7.98), (.90, 8.50))], .006, .005, 'LightIndicator', 18, taper=(.4, .4)); org = tuple(np.round(ey(.74, 8.0, .03), 3)); emit('Light_Indicator_FL', q, org); emit('Light_Indicator_FR', q.mirror(), (-org[0], org[1], org[2]))

# ── doors ──
hinge = (.80, -.62, .66)
dp = E(P['Door'], .030); card = soft(.052).clip(both(door, lambda S: (S.v - 9.4) * .05)).clip(inv(both(grow(dark, .02), lambda S: np.maximum(1. - S.v, S.v - HIGH) / 8))).flip(); dp = dp + card.part('Interior')
hd = lambda y, d: np.array([duct.flank(y, float(cage.side[UNDER].z(y)) - .012)[0] - d, y, float(cage.side[UNDER].z(y)) - .012])
dp = dp + loft([[hd(y, -.006 * k) + [0, 0, .008 * k], hd(y, -.020 * k) + [0, 0, .002 * k], hd(y, -.018 * k) + [0, 0, -.006 * k], hd(y, .004) + [0, 0, -.010 * k]] for y, k in zip(np.linspace(-.02, .20, 9), (.15, .7, 1, 1, 1, 1, 1, .7, .15))], 'Carbon', bevel=.001)  # pull handle hidden under the shoulder blade
pair('Door', dp, hinge)
# mirror: slim head on a broad aerofoil arm growing out of the shoulder
mr = hull.drop(.815, -.615, -.012); mp = np.array([.985, -.655, .892]); e_ = mp + [-.050, .006, -.026]
arm = [(mr, .050, .0085), (lerp(mr, e_, .40) + [0, 0, -.006], .036, .0065), (lerp(mr, e_, .78) + [0, 0, -.004], .032, .006), (e_, .036, .0065)]
foil = lambda c, l, h: [c + [0, a * l, b * h] for a, b in ((-1, 0), (-.72, .75), (-.1, 1), (.55, .5), (1, 0), (.55, -.45), (-.1, -.8), (-.72, -.65))]
SEC = [(-1., -.02), (-.86, .26), (-.45, .44), (.10, .50), (.20, .44), (.20, -.40), (.10, -.50), (-.50, -.46), (-.88, -.26)]  # (y, z) blunt nose, flat glass side
head = []
for u in np.linspace(-1, 1, 11):
    k = max(1 - abs(u) ** (6 if u < 0 else 3.4), .0) ** .5 * .72 + .28; dd, hh = .070 * lerp(k, 1, .25), .088 * k; head.append([mp + [u * .098, a * dd + .022 * max(u, 0) ** 2, b * hh + .006 * u] for a, b in SEC])
mir = loft(head, 'Carbon', sub=1, angle=50)
gl = outline([(-.078, -.026), (.072, -.026), (.076, .032), (-.080, .032)], .014, 4); mir = mir + extrude(gl * 1.07, .004, tuple(mp + [0, .0135, 0]), -X, Z, 'Grille', .0015) + extrude(gl, .002, tuple(mp + [0, .0172, 0]), -X, Z, 'Chrome', .0006)
mir = mir + loft([foil(*q) for q in arm], 'Carbon', sub=1, angle=50)
pair('Mirror', mir, tuple(np.round(mr, 3)))

# ── glasshouse ──
G = lambda k: C[k].flange(.004, .001).part('Glass')
ws = both_sides(G('Glass_Windshield') + frit(C['Glass_Windshield'], either(both(WS, inv(near(hull, .045)))), .034) + C['Glass_Windshield'].clip(near(hull, .045)).offset(-.003).part('Grille'))
ws = ws + wiper(canopy, (.12, -1.165), (-.20, -1.035), ((.34, -1.085), (-.44, -1.000)))
emit('Glass_Windshield', ws, (0, -.75, .9))
sg = G('Glass_Side') + frit(C['Glass_Side'], SG, .022) + C['Glass_Side'].clip(near(hull, .022)).offset(-.003).part('Grille') + C['Glass_Side'].clip(lambda S: np.abs(S.P[:, 1] - .42 + (S.P[:, 2] - .9) * .35) - .030).offset(-.003).part('Grille')
pair('Glass_Side', sg, (.6, .1, .9))
emit('Glass_Rear', both_sides(G('Glass_Rear') + frit(C['Glass_Rear'], RG, .03)), (0, .87, 1.06))
slash = lambda S: .36 + (1.16 - S.P[:, 2]) * 2.6 - S.P[:, 1]  # painted buttresses start behind this plane, the visor in front is carbon
rs = split_panels(C[''].clip(inv(near(hull, .010))), [('front', inv(slash))], gap=.004); seal = C[''].clip(near(hull, .010)).offset(-.002).part('Grille')
lining = canopy2.clip(both(inv(grow(WS, -.016)), inv(grow(SG, -.016)), inv(grow(RG, -.006)), inv(near(hull, .02)), lambda S: S.P[:, 1] - 1.22)).offset(-.018).flip().part('Alcantara')
lvp = recess(np.array([canopy.drop(abs(x), y) * [np.sign(x) or 1, 1, 1] for x, y in LOUV]), -Z, [(1, .012), (.94, .06)], 'Grille', 'Underbody')
for k in range(5):
    y = 1.310 + k * .058; w = lerp(.180, .172, k / 4); q = [canopy.drop(abs(x), y, -.013) * [np.sign(x) or 1, 1, 1] for x in np.linspace(-w, w, 9)]; lvp = lvp + tube(q, 0, 'Carbon', section=[(-.021, .012), (-.019, .015), (.021, -.008), (.019, -.012)])
emit('Roof', both_sides(E(rs['front'], .012, 'Carbon') + lining), (0, 0, 1.15)); emit('Roof_Rear', both_sides(E(rs[''], .012) + seal) + lvp, (0, 1.1, 1.0))

# ── tail ──
br = both_sides(E(P['Bumper_R'], .016)); yback = Curve([(x, y) for x, y in PLAN[-6:]][::-1], mono=True)
def tailp(x, z, d=0.): p = hull.nose(min(abs(x), .90), z, 0, True); return np.array([x, (p[1] if not np.isnan(p[1]) else yback(abs(x))) - d, z])
mesh = honeycomb(REARM * .985 + [0, .010], .056, .0060, .022, 'Grille', lambda a, b, c: np.array([tailp(x, z, .085) + [0, k, 0] for x, z, k in zip(np.clip(a, -.875, .875), b, c)]), .80, -.014)
emit('Body_Mesh', mesh, (0, 2.0, .7))
back = Part([(-.90, 1.82, .43), (.90, 1.82, .43), (.80, 1.82, .905), (-.80, 1.82, .905)], [(1, 0, 3, 2)], ['Underbody'], [(0, 1, 0)] * 4) + Part([(-.88, 1.82, .445), (.88, 1.82, .445), (.60, 2.08, .445), (-.60, 2.08, .445)], [(0, 1, 2, 3)], ['Underbody'], [(0, 0, 1)] * 4)
# exhausts: two big pipes in a carbon bezel standing proud of the mesh
ez, ey_ = .690, s.rear
bz = lambda k, a=0.: outline([(-.188 * k - a, ez - .078 * k), (.188 * k + a, ez - .078 * k), (.214 * k + a, ez + .078 * k), (-.214 * k - a, ez + .078 * k)], .045)
ex = loft([[(x, y, z) for x, z in bz(k)] for k, y in ((1.0, 2.040), (1.0, 2.140), (.975, 2.152), (.90, 2.152), (.865, 2.143), (.84, 2.080))], 'Carbon', caps=False, angle=30) + Part([(x, 2.085, z) for x, z in bz(.85)], [tuple(range(len(bz(.85))))[::-1]], ['Underbody'], [(0, 1, 0)] * len(bz(.85)))
for x in (-.084, .084): ex = ex + exhaust((x, ey_, ez), .0585, .11, mat='Chrome') + revolve([(-.070, .0645), (-.020, .0635), (-.018, .0585)], 40, 'Rim').xf(Matrix(((0, 1, 0, x), (1, 0, 0, ey_), (0, 0, 1, ez), (0, 0, 0, 1))))
if (ex.N[:4] @ np.array([0, 1, 0])).sum() < -3: ex = ex.flip()
txt = text('MERIDIAN', .034, .004, 'Chrome', 2, 2.1).xf(cam_xf((0, tailp(0, .822, .040)[1], .822), (0, 1, 0)))
pz = .468; emit('Bumper_R', br + ex + plate('M8 T750', (0, tailp(0, pz, -.010)[1], pz), (0, 1, 0), (.36, .076)), (0, 1.9, .5))
body = body + back + txt
side_ = lambda z, k=0.: hull.flank(1.914 + (z - .6) * .35 + k, z, -.012)  # just inside the edge where the opening turns round the corner
TAIL = [tailp(x, .884 - .012 * (x / .8) ** 2, .012) for x in np.linspace(.004, .72, 9)] + [tailp(.785, .868, .012), hull.flank(2.030, .855, -.012), side_(.826, .008), side_(.78), side_(.72), side_(.66), side_(.60), side_(.535)]
pair('Light_Tail', led(TAIL, .018, .013, 'LightTail', 80, taper=(1, .4)), (.45, 2.12, .87))
LOW_ = lambda a, b, n=8, z0=.852, z1=.842: [tailp(x, lerp(z0, z1, (x / .8) ** 2), .020) for x in np.linspace(a, b, n)]
pair('Light_Brake', led(LOW_(.30, .655), .013, .0085, 'LightBrake', 24), (.5, 2.12, .84))
q = led(LOW_(.667, .775), .013, .0085, 'LightIndicator', 14); emit('Light_Indicator_RL', q, (.74, 2.06, .84)); emit('Light_Indicator_RR', q.mirror(), (-.74, 2.06, .84))
pair('Light_Reverse', led(LOW_(.235, .288), .013, .0085, 'LightReverse', 8), (.26, 2.13, .84))
cheek = cage.reduce(hull, .09, .06, .09).clip(both(lambda S: 1.82 - S.P[:, 1], lambda S: .43 - S.P[:, 2], inv(rearhole))).offset(-.019)  # hides painted backs behind the mesh
body = body + both_sides(cheek.part('Underbody') + ledge(hull, TAIL, .075, .010, .006) + ledge(hull, LOW_(.235, .775, 12), .060, .006, n=18))
wing = both_sides(E(P['Wing'], .020, r=.003)); ct = path(np.vstack([cage.G[-1][-6:], (cage.G[-1][-6:-1] * [-1, 1, 1])[::-1]]), 61); wg = ct[np.abs(ct[:, 0]) < .775]
wing = wing + tube([p_ + [0, -.012, .003] for p_ in wg], 0, 'Carbon', section=[(-.018, -.004), (.011, -.004), (.013, .012), (.008, .013)], scale=np.clip((.79 - np.abs(wg[:, 0])) / .10, .25, 1))
emit('Wing', wing, (0, 1.85, .90))

# ── diffuser: carbon valance, a venturi ramp boxed in by fences, six strakes and the rain light ──
df = both_sides(E(P['Diffuser'], .016, 'Carbon')); dw = lambda y: .600 - .035 * smooth(1.75, 2.15, y); RAMP = Curve([(1.60, .116), (1.72, .128), (1.88, .178), (2.02, .245), (2.150, .322)])
df = df + loft([[(-dw(y), y, RAMP(y)), (dw(y), y, RAMP(y)), (dw(y), y, RAMP(y) + .010), (-dw(y), y, RAMP(y) + .010)] for y in np.linspace(1.60, 2.150, 9)], 'Underbody', bevel=0, angle=40)
BOT = lambda y: .108 + .046 * smooth(1.84, 2.16, y)
FIN = outline([(1.66, .122), (1.80, BOT(1.80)), (1.96, BOT(1.96)), (2.118, BOT(2.118)), (2.146, .200), (2.152, .330), (2.02, .252), (1.88, .186), (1.74, .140)], .010, 2)
for x in (-.41, -.255, -.12, .12, .255, .41): df = df + extrude(FIN, .008, (x - .004, 0, 0), Y, Z, 'Carbon', .0015, 1)
for i in (1, -1):  # outer fences run from the ramp up to the valance, so the diffuser reads as one piece with the tail
    df = df + loft([[(i * (dw(y) - .003), y, BOT(y)), (i * (dw(y) + .006), y, BOT(y)), (i * (dw(y) + .022), y, RAMP(y) + .075), (i * (dw(y) + .008), y, RAMP(y) + .075)] for y in np.linspace(1.64, 2.140, 9)], 'Carbon', bevel=.0015)
df = df + tube([(x, tailp(x, .345)[1] + .004 - .020, .336) for x in np.linspace(-.60, .60, 25)], 0, 'Carbon', section=[(-.030, -.006), (.024, -.004), (.026, .004), (-.030, .008)])
df = df + box((.034, .022, .110), (0, 2.150, .262), 'LightTail', .005) + box((.050, .030, .128), (0, 2.139, .262), 'Grille', .006)
emit('Diffuser', df, (0, 1.7, .15))
rr = []
for y_ in np.linspace(-.955, .945, 28):  # carbon sill blade: grows out of the sill, widens amidships and kicks up ahead of the rear wheel
    o = cage.at(y_)[0][0][0]; k = min(smooth(-.96, -.70, y_) * .030, s.hw - .004 - o); u = .075 * smooth(.60, .945, y_) ** 1.4; g = lambda z: lerp(.166, z, .12 + .88 * smooth(-.965, -.80, y_))  # the leading end grows out of the sill
    rr.append([(o - .012, y_, .168), (o - .004 + k * .55, y_, g(.134) + u * .7), (o + k, y_, g(.117) + u), (o + k, y_, g(.111) + u), (o + k - .008, y_, g(.104) + u * .7), (o - .06, y_, g(.102)), (o - .12, y_, g(.106)), (o - .12, y_, .160)])
pair('Skirt', E(P['Skirt'], .016, 'Carbon') + loft(rr, 'Carbon', angle=28), (.88, 0, .12))
emit('Body', body, (0, 0, 0))

# ── cockpit ──
if O['stage'] != 'noint':
    IN = both_sides(seat((.355, .10, .125), belts='Interior'))
    tub = box((1.30, 1.75, .02), (0, -.18, .135), 'Interior', .004) + both_sides(box((.13, 1.55, .27), (.665, -.15, .265), 'Carbon', .03, 4)) + box((1.36, .03, .55), (0, .66, .42), 'Alcantara', .01, rot=(-.25, 0, 0)) + box((1.30, .03, .55), (0, -1.02, .40), 'Interior', .01)
    X13 = np.linspace(-.63, .63, 17); dash = []
    for x in X13:
        e = abs(x) / .66; b = bump(x, .355, .19) * .030; o = .05 * e ** 3; w = .27 * e ** 3  # the ends sweep back inside the windscreen corners
        dash.append([(x, -1.00 + w, .60), (x, -1.02 + w, .735 - .02 * e), (x, -.86 + w * .6, .775 + b * .6 - .015 * e), (x, -.66 + o, .790 + b - .015 * e), (x, -.560 + o, .775 + b - .015 * e), (x, -.545 + o, .735 + b * .5), (x, -.575 + o, .690), (x, -.555 + o, .640), (x, -.62 + o, .560), (x, -.80, .52)])
    IN = IN + tub + loft(dash, 'Alcantara', sub=1, angle=50)
    for x0, x1 in ((-.50, -.10), (.50, .575), (.10, .18)):  # air vents
        y0 = .05 * abs((x0 + x1) / 2 / .63) ** 3; IN = IN + box((x1 - x0, .02, .020), ((x0 + x1) / 2, y0 - .553, .712), 'Grille', .004) + box((x1 - x0 - .01, .012, .0025), ((x0 + x1) / 2, y0 - .540, .712), 'Chrome', .0006)
    IN = IN + box((.40, .012, .010), (-.30, -.535, .688), 'Carbon', .002)
    def screen(loc, fwd, w, h, uv, up=(0, 0, 1)):
        M = cam_xf(loc, fwd, up); q = extrude(outline([(-w / 2 - .007, -h / 2 - .007), (w / 2 + .007, -h / 2 - .007), (w / 2 + .007, h / 2 + .007), (-w / 2 - .007, h / 2 + .007)], .010), .012, (0, 0, -.0125), mat='Grille', bevel=.002)
        p_ = Part([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [(0, 1, 2, 3)], ['Screen'], [(0, 0, 1)] * 4, [(uv[0], uv[1]), (uv[2], uv[1]), (uv[2], uv[3]), (uv[0], uv[3])]); return (q + p_).xf(M)
    IN = IN + screen((.355, -.575, .872), (0, .97, .22), .235, .125, (0.02, .12, .48, 1.)) + screen((.015, -.520, .690), (.16, .93, .32), .150, .150, (.5, 0, 1, 1))
    con = [[(-w, y, z0), (w, y, z0), (w, y, z1 - .02), (w * .82, y, z1), (-w * .82, y, z1), (-w, y, z1 - .02)] for y, w, z0, z1 in ((-.62, .080, .14, .60), (-.50, .085, .14, .56), (-.36, .095, .14, .44), (-.15, .105, .14, .385), (.12, .11, .14, .375), (.42, .11, .14, .40), (.62, .11, .14, .46))]
    IN = IN + loft(con, 'Interior', bevel=.008, seg=3) + box((.12, .44, .006), (0, -.09, .386), 'Carbon', .002, rot=(-.03, 0, 0)) + cyl(.020, .010, (0, -.24, .397), Z, 'Caliper', 28, .003) + cyl(.026, .006, (0, -.24, .394), Z, 'Chrome', 28, .002)
    for i, y in enumerate((-.16, -.11, -.06)): IN = IN + box((.055, .032, .014), (0, y, .396), 'Grille', .004) + box((.03, .003, .0145), (0, y, .3965), 'Chrome', .0005)
    IN = IN + cyl(.036, .004, (0, .08, .392), Z, 'Chrome', 32, .001, hole=.031) + cyl(.031, .003, (0, .08, .388), Z, 'Underbody', 32) + cushion((.19, .24, .05), (0, .30, .405), 'Alcantara', .5)
    for x, w in ((.300, .075), (.425, .045)): IN = IN + box((w, .012, .10), (x, -.955, .295), 'Chrome', .004, rot=(-.5, 0, 0)) + box((.018, .012, .20), (x, -.985, .40), 'Grille', .003, rot=(-.2, 0, 0))
    IN = IN + both_sides(tube(path([(.60, .58, .30), (.57, .60, .62), (.46, .60, .88), (.32, .57, 1.000), (0, .56, 1.040)], 18), .021, 'Carbon', 10)) + box((1.0, .02, .20), (0, .60, .74), 'Alcantara', .02, rot=(-.2, 0, 0))
    IN = IN + box((.20, .045, .062), (0, -.285, 1.085), 'Grille', .02, 3, rot=(.35, 0, 0)) + box((.182, .003, .046), (0, -.260, 1.083), 'Chrome', .002, rot=(.35, 0, 0))
    # engine bay seen through the rear screen
    IN = IN + box((.62, .75, .02), (0, .98, .70), 'Underbody', .004) + both_sides(box((.10, .46, .07), (.115, .93, .765), 'Carbon', .02, 3, rot=(0, .28, 0))) + box((.055, .44, .03), (0, .93, .795), 'Caliper', .008, 3) + both_sides(join([tube(path([(.16, .76 + .11 * k, .755), (.20, .76 + .11 * k, .775), (.245, .76 + .11 * k, .735)], 6), .017, 'Chrome', 10) for k in range(4)]))
    IN = IN + text('V8 TWIN TURBO', .024, .002, 'Chrome', 1).xf(cam_xf((0, .93, .8115), (0, 0, 1), (1, 0, 0)))
    emit('Interior', IN, (0, 0, .3))
    t = math.radians(24); sw = steering_wheel() + badge(.5).move(0, 0, .010)
    ob = emit('SteeringWheel', sw.rot('X', math.pi / 2)); ob.location = (.355, -.405, .775); ob.rotation_euler = Matrix(((-1, 0, 0), (0, -math.cos(t), -math.sin(t)), (0, -math.sin(t), math.cos(t)))).to_euler()
empty('Cam_Cockpit', (.355, .24, .968)); empty('Cam_Hood', (0, -1.02, .86)); empty('Exhaust_L', (.084, s.rear, ez)); empty('Exhaust_R', (-.084, s.rear, ez))

# ── wheels ──
capb = badge(.36)
for w, x, y, r, wd, rr, dish, dr, ang in (('FL', s.trackF / 2, F, s.radiusF, s.widthF, .2413, .048, .195, 1.30), ('RL', s.trackR / 2, R, s.radiusR, s.widthR, .2540, .084, .190, -1.30)):
    a = wheel(r, wd, rr, disc_r=dr, disc_x=-.016, badge=capb, dish=dish, hub=.066, w=(.050, .032, .026, .030, .062), depth=(.050, .044, .036, .032, .036), face=.55, edge='Chrome'); c = caliper(dr, -.016, ang, 1.15 if y < 0 else .95)
    emit('Wheel_' + w, a.move(x, y, r), (x, y, r)); emit('Wheel_' + w.replace('L', 'R'), turn(a).move(-x, y, r), (-x, y, r))
    emit('Caliper_' + w, c.move(x, y, r), (x, y, r)); cr = turn(caliper(dr, -.016, -ang, 1.15 if y < 0 else .95)); emit('Caliper_' + w.replace('L', 'R'), cr.move(-x, y, r), (-x, y, r))
finish(s, O)
