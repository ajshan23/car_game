"""STAHL GT-6R. Run: blender -b --python-exit-code 1 -P blender/cars/stahl.py -- --views front34 [--export]"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
from kit import _from_mesh

O = options(); reset(); s = spec('stahl')
mats(O.get('paint') or s.paint, Rim=dict(color=(.30, .185, .085), rough=.30), Caliper=dict(color=(.92, .52, .01)))
F, R = s.axF, s.axR   # axle stations, -1.2285 / +1.2285
yF, yR = -1.93, 2.02  # where the flank turns into nose and tail
NC, TC = yF - 1, yR + 1

# ═════════════ shape: one skin from nose to tail. Its upper half is a height field z = top(x, y), so every highlight is a smooth function ═════════════
def smax(a, b, k): return .5 * (a + b + np.sqrt((a - b) ** 2 + k * k))
def smin(a, b, k): return .5 * (a + b - np.sqrt((a - b) ** 2 + k * k))
FLY = Curve([(-2.30, .38), (-2.16, .570), (-2.11, .616), (-2.05, .653), (-1.97, .690), (-1.8, .746), (-1.55, .800), (-1.23, .850), (-1.02, .886), (-.90, .925), (-.80, .978), (-.68, 1.047), (-.54, 1.118), (-.40, 1.178), (-.28, 1.219), (-.15, 1.252), (0, 1.276), (.12, 1.284), (.25, 1.282), (.45, 1.263), (.70, 1.214), (.95, 1.146), (1.20, 1.068), (1.45, .988), (1.70, .920), (1.90, .884), (2.05, .876), (2.20, .888), (2.40, .92)])  # centreline: bonnet, screen, roof and the unbroken run down to the ducktail
DECK = Curve([(-2.30, .38), (-2.16, .570), (-2.11, .616), (-2.05, .653), (-1.97, .690), (-1.8, .746), (-1.55, .800), (-1.23, .850), (-1.02, .882), (-.8, .895), (-.3, .88), (.5, .84), (1.2, .835), (1.6, .825), (1.9, .822), (2.05, .834), (2.2, .856), (2.4, .89)])  # body without the greenhouse
FEND = Curve([(-2.25, .41), (-2.10, .545), (-2.02, .632), (-1.945, .722), (-1.875, .796), (-1.80, .845), (-1.70, .874), (-1.58, .888), (-1.45, .893), (-1.3, .896), (-1.15, .896), (-.9, .892), (-.5, .890), (0, .899), (.4, .914), (.8, .936), (1.1, .948), (1.3, .945), (1.6, .920), (1.85, .889), (2.05, .868), (2.2, .862), (2.4, .86)])
FENX = Curve([(-2.2, .66), (-1.9, .72), (-1.5, .765), (-1.2, .785), (-.6, .80), (.4, .80), (1.0, .815), (1.4, .81), (1.9, .74), (2.2, .68)])
FENW = Curve([(-2.2, .20), (-1.8, .185), (-1.2, .175), (-.6, .12), (.4, .12), (1.0, .165), (1.6, .20), (2.2, .30)])
ROLL = Curve([(-2.1, 14), (-1.9, 17), (-1.6, 13), (F, 13), (-.7, 22), (0, 25), (.7, 22), (R, 15.5), (1.8, 14)])
BELTW = Curve([(-1.2, .70), (-.7, .742), (-.4, .756), (0, .757), (.4, .737), (.8, .690), (1.1, .635), (1.4, .570), (1.7, .52), (2.0, .49), (2.4, .47)])
BELTZ = Curve([(-1.2, .90), (-.7, .905), (0, .912), (.5, .925), (.9, .930), (1.4, .890), (1.9, .81), (2.4, .72)])
def deck(x, y):
    f = FENX(y); roll = ROLL(y) * np.maximum(x - f + .04, 0) ** 3  # wings round over into the flank
    return DECK(y) - .05 * x * x + (FEND(y) - DECK(y) + .05 * f * f) * np.exp(-((x - f) / np.where(x > f, .30, FENW(y))) ** 2) - roll
def dome(x, y): return FLY(y - .60 * x * x * (1 - smooth(-.45, .25, y))) - smooth(-.95, -.10, y) * (.09 * x * x + .20 * x ** 4) * (1 + .9 * smooth(.6, 1.6, y))
def side(x, y): e = np.clip(BELTW(y) - x, -.4, .8); return BELTZ(y) + e * lerp(2.05, 1.35, smooth(.3, 1.4, y)) - 1.2 * e * e
def raw(x, y): return smax(deck(x, y), smin(dome(x, y), side(x, y), lerp(.055, .10, smooth(.4, 1.5, y))), .018 + .10 * smooth(.35, 1.5, y) + .02 * smooth(-.6, -1.1, y))
def top(x, y): x = np.abs(x); return lerp(raw(x, y) + (FLY(y) - raw(np.zeros_like(y), y)) * np.exp(-(x / .5) ** 2), FLY(y) - .045 * x ** 2 - .055 * x ** 4, smooth(1.66, 2.12, y))  # ends in one clean arc
def cant(y):
    """Half width at which screen or roof turns into the side of the greenhouse."""
    lo, hi = 0., .8
    for _ in range(40): m = (lo + hi) / 2; lo, hi = (m, hi) if dome(m, y) < side(m, y) else (lo, m)
    return lo

PLAN = [(0, -2.210), (.30, -2.198), (.54, -2.150), (.73, -2.045), (.855, -1.88), (.922, -1.66), (.945, -1.42), (.947, F), (.938, -1.03), (.915, -.80), (.890, -.50), (.878, -.15), (.881, .2), (.903, .55), (.934, .85), (.953, 1.08), (.9555, R), (.952, 1.45), (.936, 1.72), (.900, 1.95), (.81, 2.145), (.62, 2.265), (.34, 2.326), (0, s.rear)]
COLS = [yF, -1.84, -1.74, -1.62, -1.49, -1.36, F, -1.09, -.97, -.86, -.75, -.63, -.50, -.36, -.21, -.05, .12, .30, .48, .66, .83, .98, 1.11, R, 1.35, 1.48, 1.61, 1.74, 1.88, yR]
SIDE = [  # bottom to top; towards the tail LEDGE and SHOULDER part to form the shelf that carries the light bar under the ducktail
    Line('floor', [(NC, .055), (yF, .05), (F, .05), (-.6, .06), (.6, .055), (R, .05), (yR, .08), (TC, .14)], [(NC, .128), (yF, .122), (F, .116), (.6, .114), (R, .15), (yR, .235), (TC, .262)]),
    Line('sill', [(NC, .014), (yF, .012), (F, .006), (-.6, .028), (.6, .020), (R, .006), (yR, .035), (TC, .055)], [(NC, .178), (yF, .182), (F, .20), (-.6, .186), (.6, .195), (R, .25), (yR, .335), (TC, .352)]),
    Line('low', [(NC, .0), (yF, .0), (F, .0), (-.6, .030), (.6, .018), (R, .0), (yR, .006), (TC, .008)], [(NC, .285), (yF, .295), (F, .33), (-.6, .31), (.6, .33), (R, .40), (yR, .47), (TC, .49)]),
    Line('mid', [(NC, .002), (yF, .0), (F, .0), (-.6, .020), (.6, .009), (R, .0), (yR, .0), (TC, .0)], [(NC, .400), (yF, .425), (F, .49), (-.6, .465), (.6, .49), (R, .55), (yR, .570), (TC, .572)]),
    Line('waist', [(NC, .018), (yF, .010), (F, .003), (-.6, .008), (.6, .003), (R, .002), (yR, .006), (TC, .012)], [(NC, .488), (yF, .525), (F, .632), (-.6, .620), (.6, .650), (R, .685), (yR, .664), (TC, .662)]),
    Line('ledge', [(NC, .036), (yF, .016), (-1.7, .008), (F, .005), (-.6, .004), (.6, .003), (R, .004), (1.7, .008), (yR, .022), (TC, .040)], [(NC, .536), (yF, .596), (-1.7, .702), (F, .735), (-.6, .748), (.6, .768), (R, .795), (1.7, .765), (yR, .738), (TC, .738)], crease=[(1.6, 0), (yR, .55), (TC, .7)], mono=True),
    Line('shoulder', [(NC, .062), (yF, .036), (-1.7, .026), (F, .025), (-.6, .018), (.6, .018), (R, .023), (1.7, .030), (yR, .085), (TC, .160)], [(NC, .577), (yF, .664), (-1.7, .790), (F, .823), (-.6, .836), (.6, .862), (R, .875), (1.7, .838), (yR, .766), (TC, .760)], crease=[(1.6, 0), (yR, .5), (TC, .6)], mono=True),
    Line('crest', [(NC, .100), (yF, .090), (-1.7, .082), (F, .080), (-.6, .053), (.6, .054), (R, .073), (1.7, .076), (yR, .085), (TC, .150)], [(NC, .62), (TC, .83)], crease=[(1.55, 0), (1.85, .45), (yR, .8), (TC, .9)]),
]
TOP = [Line(n, x, [(0, 0)]) for n, x in (
    ('t0', [(-1.75, .745), (-1.4, .775), (F, .785), (-.7, .800), (0, .800), (.6, .795), (1.0, .795), (R, .79), (1.6, .745), (1.9, .69)]),
    ('t1', [(-1.75, .655), (-1.4, .685), (F, .70), (-.8, .745), (-.6, .756), (0, .765), (.4, .748), (.8, .715), (R, .690), (1.6, .645), (1.9, .60)]),
    ('t2', [(-1.75, .565), (-1.4, .595), (F, .615), (-.9, .700), (-.6, .728), (0, .735), (.4, .718), (.8, .665), (R, .600), (1.6, .555), (1.9, .51)]),
    ('t3', [(-1.75, .475), (-1.4, .505), (F, .525), (-.9, .620), (-.6, .683), (-.3, .675), (0, .668), (.4, .650), (.8, .600), (R, .515), (1.6, .465), (1.9, .425)]),
    ('t4', [(-1.75, .380), (-1.4, .410), (F, .43), (-.9, .520), (-.6, .610), (-.3, .605), (0, .592), (.4, .575), (.8, .520), (R, .43), (1.6, .38), (1.9, .345)]),
    ('t5', [(-1.75, .280), (-1.4, .300), (F, .32), (-.9, .385), (-.6, .46), (-.3, .475), (0, .470), (.4, .455), (.8, .400), (R, .325), (1.6, .285), (1.9, .26)]),
    ('t6', [(-1.75, .145), (-1.4, .155), (F, .165), (-.9, .200), (-.5, .245), (0, .255), (.4, .245), (.8, .21), (R, .17), (1.6, .15), (1.9, .135)]),
    ('t7', [(-1.75, 0), (R, 0)]))]
WR = [0, .15, .30, .44, .57, .70, .81, .91]
cage = Hull(PLAN, yF, yR, COLS, WR, WR, SIDE, TOP, blend=.55); L0 = len(SIDE)
k = cage.vv >= L0 - 1; cage.V[k, 2] = top(cage.V[k, 0], cage.V[k, 1])
# ledge and shoulder sit on the arc that leaves the flank upright and meets the height field at the crest with its own slope; the tail keeps its shelf
O2, N2 = cage.at(cage.T); C0 = len(cage.T); ins = SIDE[7].a(cage.T)[:, None]; cr_ = O2 + N2 * ins; zc = top(cr_[:, 0], cr_[:, 1]); q = cr_ + N2 * .008; mc = np.clip((top(q[:, 0], q[:, 1]) - zc) / .008, .05, 2.5)
wst = cage.V[4 * C0:5 * C0]; aw = SIDE[4].a(cage.T); z1 = np.maximum(zc - mc * (ins[:, 0] - aw), lerp(wst[:, 2], zc, .35)); keep = smooth(1.58, 1.98, cage.T)
for l, u in ((5, .40), (6, .72)):
    a_ = aw + u * u * (ins[:, 0] - aw); z_ = (1 - u) ** 2 * wst[:, 2] + 2 * u * (1 - u) * z1 + u * u * zc; p = np.c_[O2 + N2 * a_[:, None], z_]; p[0, 0] = p[-1, 0] = 0
    cage.V[l * C0:(l + 1) * C0] = lerp(p, cage.V[l * C0:(l + 1) * C0], keep[:, None])
hull = cage.build()
hull = hull.displace(lambda S: Z * ((top(S.P[:, 0], S.P[:, 1]) - S.P[:, 2]) * smooth(L0 - 1, L0 - .4, S.v))[:, None])


# ── sculpture: hard lines are cut into the sheet, so mesh edges run along them, and the skin below steps in with analytic normals ──
rAF, rAR = s.radiusF + .036, s.radiusR + .040
archF, archR = arch(F, s.radiusF + .004, rAF, .6), arch(R, s.radiusR + .004, rAR, .6)
def lips(S):  # rolled arch lips
    d = np.min([np.abs(np.hypot(S.P[:, 1] - y, S.P[:, 2] - z) - r) for y, z, r in ((F, s.radiusF + .004, rAF), (R, s.radiusR + .004, rAR))], axis=0)
    return S.N * (.0065 * np.exp(-(d / .020) ** 2) * (S.v < L0 - 1.5) * smooth(.12, .2, S.P[:, 2]))[:, None]
ledge_ = lambda s_, w, r=.005: (lambda q: 1 - np.exp(-(np.sqrt(q * q + r * r) - r) / w))(np.maximum(s_, 0))  # step under a crease of radius r
CREASE = Curve([(-1.3, .56), (-1.0, .578), (-.76, .600), (-.4, .632), (0, .672), (.4, .722), (.7, .768), (.9, .800), (1.3, .85)])  # from the front cut-out, rising along the door into the top of the hip intake
FOOT = Curve([(-1.2, .13), (-.6, .15), (0, .19), (.45, .27), (.8, .385), (1.3, .43)])  # where the flank is back at full width
DEPTH = Curve([(-1.3, .085), (-.66, .085), (-.3, .062), (.1, .050), (.4, .062), (.62, .092), (.80, .108), (1.3, .108)])
def carve(P): y, z = P[:, 1], P[:, 2]; q = np.clip((z - FOOT(y)) / (CREASE(y) - FOOT(y)), 0, 1); return DEPTH(y) * ledge_(CREASE(y) - z, .026) * (np.sqrt(q * q + .05) - .05 ** .5) / (1.05 ** .5 - .05 ** .5)
BROW, SHELF = (lambda x: .574 - .06 * x * x), (lambda x: .668 - .03 * x * x)  # overhang above the front intakes; line across the tail
def brow(P): x, z = np.abs(P[:, 0]), P[:, 2]; return .016 * ledge_(BROW(x) - z, .014) * smooth(.70, .50, x)
def shelf(P): x, z = np.abs(P[:, 0]), P[:, 2]; return .016 * ledge_(SHELF(x) - z, .014) * smooth(.80, .60, x) * smooth(.36, .50, z)
def sculpt(S, ax, d, line, win, rows):
    """Push the part of a sheet inside win in along -ax by d(P); rows of vertices are laid along line(S) = k for k in rows."""
    for k in rows: f = both(lambda S, k=k: line(S) - k, win); S = S.clip(f).weld(S.clip(inv(f)), renormal=False)
    S = S.copy(); q = (win(S) < 1e-6) & (S.N @ ax > .05); e = 1e-4; P = S.P; g = np.stack([(d(P + e * a) - d(P - e * a)) / (2 * e) for a in np.eye(3)], -1) * q[:, None]
    S.N = unit(S.N + g * (S.N @ ax)[:, None]); S.P = P - ax * (d(P) * q)[:, None]; return S
flankwin, nosewin, tailwin = both(lambda S: S.v - L0 + .5, lambda S: S.P[:, 1] - 1.1, lambda S: -1.25 - S.P[:, 1]), both(lambda S: S.P[:, 1] + 1.80, lambda S: S.v - L0 + .6), both(lambda S: 1.80 - S.P[:, 1], lambda S: S.v - L0 + .6)
rowF, rowN, rowT = (lambda S: S.P[:, 2] - CREASE(S.P[:, 1])), (lambda S: S.P[:, 2] - BROW(np.abs(S.P[:, 0]))), (lambda S: S.P[:, 2] - SHELF(np.abs(S.P[:, 0])))
face = lambda S: Y * (brow(S.P) * (nosewin(S) < 0))[:, None] - Y * (shelf(S.P) * (tailwin(S) < 0))[:, None]
flat_ = hull.displace(lips); hull = flat_.displace(face); door_ = hull.displace(lambda S: -X * (carve(S.P) * (flankwin(S) < 0))[:, None])
lip = Curve([(.38, .87), (.50, .775), (.62, .695), (.74, .655), (.84, .665)])
behind = lambda S: lip(S.P[:, 2]) - S.P[:, 1]
inside = lambda S: np.where(S.v < L0 - .5, np.maximum(FOOT(S.P[:, 1]) - S.P[:, 2], S.P[:, 2] - CREASE(S.P[:, 1])), 1.)
def shell(*res):
    """The whole skin, sculpted; the hip behind the intake lip keeps its full width."""
    q = sculpt(sculpt(cage.reduce(flat_, *res), -Y, brow, rowN, nosewin, (.0, -.010, -.030)), Y, shelf, rowT, tailwin, (.0, -.010, -.030)); hip = both(behind, inside)
    for k in (0, -.012, -.036, -.075): f = both(lambda S, k=k: rowF(S) - k, flankwin); q = q.clip(f).weld(q.clip(inv(f)), renormal=False)
    return sculpt(q.clip(inv(hip)), X, carve, rowF, flankwin, ()).weld(q.clip(hip), renormal=False)
# the cut-out behind the front wheel leaves the arch along its own tangent and runs into the crease
CUT = outline([(-1.20, .10), (-.655, .10, 0), (-.668, .40, .10), (-.752, .592, .07), (F + rAF * math.cos(1.222), s.radiusF + .004 + rAF * math.sin(1.222), 0), (-1.20, .50)], 0)
cutf = both(poly(CUT), lambda S: .6 - S.P[:, 0])

if O['stage'] == 'clay':
    q = shell(.045, .022, .036)
    q = q.clip(inv(archF)).clip(inv(archR)).clip(inv(cutf)); emit('Body', q.full('Paint'))
    emit('Tun', door_.clip(cutf).full('Underbody'))
    for x, y, r, w in ((s.trackF / 2, F, s.radiusF, s.widthF), (s.trackR / 2, R, s.radiusR, s.widthR)): emit('W', both_sides(cyl(r, w, (x, y, r), X, 'Rubber', 48, .02) + cyl(r * .72, w * 1.02, (x, y, r), X, 'Rim', 48)))
    if O['light'] == 'zebra': zebra_paint()
    setup_render('eevee', tuple(int(q) for q in O['res'].split('x')), int(O['samples']), O['light']); shoot(s, O['views'].split(','), O['out'], O['prefix'], O['sheet']); sys.exit()

RES = (.060, .029, .047)
skin = shell(*RES)
scoop = cage.reduce(door_, .06, .03).clip(both(lambda S: behind(S) + .012, inside, lambda S: S.P[:, 1] - lip(S.P[:, 2]) - .16, inv(grow(archR, .016))))  # wall that leads the air in behind the hip lip
washwall = cage.reduce(door_, .05, .03).clip(both(grow(cutf, .010), lambda S: -1.02 - S.P[:, 1])).offset(-.022)

# ── openings ──
def nrm(p): return hull.N[np.argmin(((hull.P - p) ** 2).sum(1))]
LC = hull.drop(.684, -1.888); LN = unit(nrm(LC) + [.04, -.10, 0]); LX = unit(X - LN * LN[0]); LY = np.cross(LN, LX)  # lamp centre and its frame
def lampring(k=1., n=56, a=.104, b=.136, tilt=.05):
    th = np.linspace(0, TAU, 20 if LOD else n, endpoint=False); u, v = a * k * np.sign(np.cos(th)) * np.abs(np.cos(th)) ** .92, b * k * np.sign(np.sin(th)) * np.abs(np.sin(th)) ** .92
    return np.c_[LC @ LX + u * math.cos(tilt) - v * math.sin(tilt), LC @ LY + u * math.sin(tilt) + v * math.cos(tilt)]
EYE = lampring(); eye = both(poly(EYE, LX, LY), lambda S: S.P[:, 1] + 1.6)
ahead = lambda S: S.P[:, 1] + 1.60
MOUTH = outline([(-.555, .180), (.555, .180), (.499, .385), (.440, .447), (-.440, .447), (-.499, .385)], .020); mouth = both(poly(MOUTH, X, Z), ahead)
CH = outline([(.628, .186), (.872, .212), (.897, .462), (.735, .494), (.572, .404)], .022); cheek = both(poly(CH, X, Z), ahead)
sx_ = np.linspace(-1, 1, 11); SLOT = outline([(x * .425, BROW(x * .425) - .046) for x in sx_] + [(x * .478, BROW(x * .478) - .009) for x in sx_[::-1]], .007); slot = both(poly(SLOT, X, Z), ahead)
high = lambda S: .60 - S.P[:, 2]
NOST = outline([(.062, -1.690), (.352, -1.775), (.446, -1.500), (.322, -1.318), (.076, -1.285)], .038); nost = both(poly(NOST, X, Y), high)
LOU = outline([(.672, -1.480), (.832, -1.450), (.848, -1.110), (.690, -1.085)], .022); lou = both(poly(LOU, X, Y), high)
OUT = outline([(.700, .425), (.845, .455), (.868, .648), (.775, .660), (.690, .545)], .020); outlet = both(poly(OUT, X, Z), lambda S: 1.9 - S.P[:, 1])
PL = outline([(-.300, .476), (.300, .476), (.330, .612), (-.330, .612)], .020); platef = both(poly(PL, X, Z), lambda S: 1.9 - S.P[:, 1])
GR = outline([(.10, 1.335), (.345, 1.320), (.375, 1.790), (.10, 1.830)], .022); grille = both(poly(GR, X, Y), high)
OX = outline([(-.146, .292), (.146, .292), (.176, .356), (.140, .420), (-.140, .420), (-.176, .356)], .030); pipes = both(poly(OX, X, Z), lambda S: 1.9 - S.P[:, 1])
S1 = skin
for f in (archF, archR, cutf, eye, mouth, slot, cheek, nost, lou, outlet, platef, grille, pipes):
    S1 = S1.refine(grow(f, .012) if f in (archF, archR) else f)
    S1 = S1.clip(inv(f))

# ── glass: outlines follow the edge where roof turns into side ──
XE = Curve([(y, cant(y)) for y in np.linspace(-.72, 1.45, 24)])
def solve(f, lo, hi):
    """Root of a rising function by bisection."""
    for _ in range(40): m = (lo + hi) / 2; lo, hi = (lo, m) if f(m) > 0 else (m, hi)
    return lo
cowl = Curve([(x, solve(lambda y: dome(x, y) - deck(x, y) - .014, -1.05, -.2)) for x in np.linspace(0, .68, 12)])  # where the screen rises out of the bonnet
sash = Curve([(y, -solve(lambda x: side(-x, y) - deck(-x, y) - .020, -.80, -.3)) for y in np.linspace(-.7, 1.1, 24)])    # where the side window rises out of the shoulder
ztop = lambda x, y: float(top(np.array([float(x)]), np.array([float(y)]))[0])
yA = solve(lambda y: y - cowl(XE(y) - .034), -.80, -.30)  # foot of the screen pillar
yy = np.linspace(yA + .012, -.245, 12); hd = np.linspace(1, 0, 17)[:-1]
half = np.array([(x, cowl(x)) for x in np.linspace(0, XE(yA) - .050, 12)] + [(XE(y) - .034, y) for y in yy] + [((XE(-.245) - .034) * h, -.245 - .030 * (1 - h * h)) for h in hd[1:]])
WSP = np.vstack([half, (half[1:] * [-1, 1])[::-1]]); WS = both(poly(WSP, X, Y), lambda S: S.P[:, 1] + .1)
yB = yA + .055
ys = np.linspace(yB, .80, 24); up = [(y, ztop(XE(y) + .021, y), 0) for y in ys]; dn = [(y, ztop(sash(y), y), 0) for y in np.linspace(.86, yB + .02, 18)]
SG = both(poly(outline(up + [(.930, ztop(XE(.93) + .024, .93), .025)] + dn, .01)), lambda S: S.P[:, 0] - sash(S.P[:, 1]) - .001, lambda S: .3 - S.P[:, 0])
rg = [(XE(y) - lerp(.055, .070, (y - .62) / .62), y) for y in np.linspace(.66, 1.17, 8)]
RGP = outline([(-x, y, 0) for x, y in rg[::-1]] + [(-(XE(.62) - .10), .606, .03), (XE(.62) - .10, .606, .03)] + [(x, y, 0) for x, y in rg] + [(XE(1.24) - .13, 1.262, .05), (-(XE(1.24) - .13), 1.262, .05)], .02); RG = both(poly(RGP, X, Y), lambda S: .4 - S.P[:, 1])
S1 = S1.refine(either(WS, SG, RG)); G_ = split_panels(S1, [('Glass_Windshield', WS), ('Glass_Side', SG), ('Glass_Rear', RG)], gap=.005); S1 = G_['']

# ── shut lines ──
COW = Curve([(x, cowl(x) - .056 - .05 * x) for x in np.linspace(0, .68, 12)]); rb = [(x, COW(x) - .002) for x in (0, .15, .3, .45, .61)]
HOOD = np.vstack([[(.0, -2.3), (.500, -2.3), (.540, -1.98), (.562, -1.75), (.580, -1.5), (.602, -1.2), (.620, -.95)], rb[::-1]]); HOOD = outline(np.vstack([HOOD, (HOOD[1:-1] * [-1, 1])[::-1]]), .03)
cowlf = both(poly(np.vstack([[(x, cowl(abs(x)) - .001) for x in np.linspace(-.66, .66, 25)], [(x, COW(abs(x))) for x in np.linspace(.655, -.655, 25)]]), X, Y), high)
bumperF = both(lambda S: S.P[:, 2] - .630, lambda S: S.P[:, 1] + 1.40)
hood = both(poly(HOOD, X, Y), lambda S: .45 - S.P[:, 2])
splitf = both(lambda S: S.P[:, 2] - .158, lambda S: S.P[:, 1] + 1.45)
DOOR = outline([(-.600, .226), (.395, .226), (.470, .37), (.500, .60), (.470, .84), (.445, 1.1), (-.545, 1.1), (-.565, .84), (-.605, .62)], .05)
door = both(poly(DOOR), lambda S: sash(S.P[:, 1]) + .014 - S.P[:, 0], lambda S: .5 - S.P[:, 0])
sillf = both(lambda S: S.P[:, 2] - .204 - .05 * smooth(.50, .86, S.P[:, 1]), lambda S: np.abs(S.P[:, 1] - .05) - .98)
valance = both(lambda S: S.P[:, 2] - .392 - .048 * smooth(.29, .20, np.abs(S.P[:, 0])), lambda S: 1.50 - S.P[:, 1])
bumperR = both(poly(np.array([(1.40, .55), (1.56, .690), (1.72, .742), (1.86, .749), (3, .749), (3, 0), (1.40, 0)])), lambda S: 1.3 - S.P[:, 1])
band = both(lambda S: (np.abs(S.v - 6.19) - .74) * .06, lambda S: 1.905 + 1.1 * np.maximum(6.4 - S.v, 0) * .10 - S.P[:, 1])
LID = outline([(-.46, 1.292), (.46, 1.292), (.500, 1.70), (.545, 2.085), (-.545, 2.085), (-.500, 1.70)], .05); lid = both(poly(LID, X, Y), high)
roofp = both(poly(outline([(XE(y) - .012, y, .0) for y in np.linspace(-.20, .54, 10)] + [(-(XE(y) - .012), y, .0) for y in np.linspace(.54, -.20, 10)], .03), X, Y), lambda S: 1. - S.P[:, 2])
P = split_panels(S1, [('Skirt', sillf), ('Splitter', splitf), ('Bumper_F', bumperF), ('Hood', hood), ('cowl', cowlf), ('Door', door), ('Diffuser', valance), ('Bumper_R', bumperR), ('band', band), ('lid', lid), ('Roof', roofp)])
FUEL = np.array([(.800 + .054 * math.cos(a), -.905 + .054 * math.sin(a)) for a in np.linspace(0, TAU, 40, endpoint=False)]); fuel = both(poly(FUEL, X, Y), high)
Pf = split_panels(P[''].refine(fuel), [('cap', fuel)], gap=.003)

# ═════════════ assembly ═════════════
lipedge = lambda S: np.where(inside(S) < .002, np.abs(behind(S)), 1.)
E = lambda q, d=.014, m='Paint', r=.0016: q.hem(d, r, 'Underbody', (archF, archR, cutf, lipedge), steps=1).part(m)
def nose_place(off, rear=False, lim=.9):
    """Bend a flat (x, z) pattern onto the uncut nose or tail, off metres inside the skin."""
    def f(a, b, c):
        out = np.array([hull.nose(min(abs(x), lim), z, 0, rear) + [0, (off - k) * (-1 if rear else 1), 0] for x, z, k in zip(a, b, c)]); out[:, 0] = a; bad = np.isnan(out[:, 1])
        if bad.any(): out[bad, 1] = np.nanmean(out[:, 1])
        return out
    return f
def slats(loop, ax0, ax1, n, sec, mat='Carbon', off=-.010, k=9, m0=.1, m1=.9):
    """Louvre blades across a quadrilateral opening: ax0, ax1 are the (x, y) end lines between which each blade spans."""
    r = None
    for i in range(n):
        a = lerp(m0, m1, i / (n - 1)); p, q = lerp(np.array(ax0[0]), np.array(ax0[1]), a), lerp(np.array(ax1[0]), np.array(ax1[1]), a)
        b = tube([hull.drop(*lerp(p, q, t), off) for t in np.linspace(0, 1, k)], 0, mat, section=sec); r = b if r is None else r + b
    return r

body = E(P['']) + E(Pf['']).mirror() + E(Pf['cap']).mirror()  # filler flap on the right front wing only
body = body + both_sides(scoop.part('Underbody') + washwall.part('Underbody'))
for y, r0, w, rw, x1, a1 in ((F, rAF, s.trackF, s.widthF, .925, 1.10), (R, rAR, s.trackR, s.widthR, .930, 1.95)): body = body + both_sides(arch_liner(y, (s.radiusF if y < 0 else s.radiusR) + .004, r0 + .012, w / 2 - rw / 2 - .08, x1, -1.95, a1))
inner = cage.reduce(door_, .11, .07, .11).offset(-.045)
for f in (grow(archF, .012), grow(archR, .012), grow(cutf, .02), grow(eye, .03), mouth, slot, grow(cheek, .02), sillf, splitf, valance, nost, lou, grille, platef, pipes, grow(outlet, .02), grow(WS, .01), grow(SG, .01), grow(RG, .01), grow(cowlf, .02), roofp, both(behind, inside)): inner = inner.clip(inv(f))
body = body + both_sides(inner.part('Underbody'))
def flat(y0, y1, x, z0, z1, m='Underbody'): return Part([(-x, y0, z0), (x, y0, z0), (x, y1, z1), (-x, y1, z1)], [(0, 1, 2, 3)], [m], [(0, 0, -1)] * 4).flip()
body = body + flat(-2.02, -1.62, .60, .114, .112) + flat(-1.62, -.84, .60, .112, .112) + flat(-.84, .82, .86, .112, .112) + flat(.82, 1.58, .55, .112, .122)

# ── badge: a hexagonal bar end with two rolled bars across it ──
def badge(k=1.):
    hx = [(math.cos(a) * .031 * k, math.sin(a) * .031 * k) for a in np.arange(6) * TAU / 6 + TAU / 12]; q = extrude(outline(hx, .004 * k, 2), .003, mat='Chrome', bevel=.0008) + extrude(outline([(x * .84, y * .84) for x, y in hx], .003 * k, 2), .0006, (0, 0, .003), mat='Grille', bevel=0)
    for o in (.0068, -.0068): q = q + extrude(outline([(-.017 * k, (o - .0075) * k), (-.017 * k, (o - .0015) * k), (.017 * k, (o + .0075) * k), (.017 * k, (o + .0015) * k)][::-1], .0006, 1), .0016, (0, 0, .0034), mat='Chrome', bevel=.0004)
    return q

# ── lettering: a stencil face drawn as strokes with cut corners, so the car carries one consistent wordmark ──
GLYPH = dict(S=[[(1, 1), (.2, 1), (0, .84), (0, .66), (.2, .5), (.8, .5), (1, .34), (1, .16), (.8, 0), (0, 0)]], T=[[(0, 1), (1, 1)], [(.5, 1), (.5, 0)]], A=[[(0, 0), (0, .72), (.3, 1), (.7, 1), (1, .72), (1, 0)], [(0, .36), (1, .36)]], H=[[(0, 0), (0, 1)], [(1, 0), (1, 1)], [(0, .5), (1, .5)]], L=[[(0, 1), (0, 0), (.95, 0)]],
             G=[[(1, 1), (.25, 1), (0, .8), (0, .2), (.25, 0), (1, 0), (1, .48), (.52, .48)]], R=[[(0, 0), (0, 1), (.78, 1), (1, .84), (1, .62), (.78, .46), (0, .46)], [(.55, .46), (1, 0)]], **{'6': [[(1, 1), (.25, 1), (0, .8), (0, .2), (.25, 0), (.75, 0), (1, .18), (1, .38), (.75, .56), (0, .56)]], '-': [[(.05, .5), (.6, .5)]]})
def word(s_, h, mat, depth=0., w=.95, bar=.19, gap=.52, shear=0., step=.25):
    """Flat (or raised by depth) lettering of cap height h in the XY plane, centred on the origin and facing +Z."""
    if LOD: return Part([], [], [], [])
    V, F_, x0 = [], [], 0.
    for ch in s_:
        for st in GLYPH.get(ch, []):
            p = np.array(st, float) * [w, 1]; d = unit(np.diff(p, axis=0)); n = np.c_[-d[:, 1], d[:, 0]]; m = np.vstack([n[:1], (n[:-1] + n[1:]) / (1 + (n[:-1] * n[1:]).sum(1))[:, None], n[-1:]]); p[0] -= d[0] * bar / 2; p[-1] += d[-1] * bar / 2
            q, o = [p[0]], [m[0]]
            for a, b, ma, mb in zip(p[:-1], p[1:], m[:-1], m[1:]):
                k = max(1, int(np.ceil(np.linalg.norm(b - a) / step))); q += [lerp(a, b, i / k) for i in range(1, k + 1)]; o += [lerp(ma, mb, i / k) for i in range(1, k + 1)]
            q, o = np.array(q), np.array(o) * bar / 2; b = len(V); n_ = len(q); lay = [np.c_[q + o, np.zeros(n_)], np.c_[q - o, np.zeros(n_)]] + ([np.c_[q + o, np.full(n_, -1.)], np.c_[q - o, np.full(n_, -1.)]] if depth else [])
            for i in range(n_): V += [l_[i] + [x0, 0, 0] for l_ in lay]
            r_ = len(lay)
            for i in range(n_ - 1):
                a, c = b + i * r_, b + (i + 1) * r_; F_.append((a, a + 1, c + 1, c))
                if depth: F_ += [(a + 2, a, c, c + 2), (a + 1, a + 3, c + 3, c + 1)]
            if depth: a, c = b, b + (n_ - 1) * r_; F_ += [(a + 2, a + 3, a + 1, a), (c, c + 1, c + 3, c + 2)]
        x0 += (.62 if ch == '-' else w) + gap - (.12 if ch in 'L-' else 0)
    V = np.array(V); V[:, 0] -= (x0 - gap) / 2; V[:, 1] -= .5; V = V * [h, h, depth]; V[:, 0] += V[:, 1] * shear
    me = bpy.data.meshes.new('w'); me.from_pydata([tuple(v) for v in V], [], F_); return _from_mesh(me, mat, 30)
def tag(s_, M, w=.44, h=.095):
    """Number plate in its holder."""
    r = lambda d: outline([(-w / 2 - d, -h / 2 - d), (w / 2 + d, -h / 2 - d), (w / 2 + d, h / 2 + d), (-w / 2 - d, h / 2 + d)], .010 + d / 2)
    return (extrude(r(0), .003, mat='Plate', bevel=.001) + extrude(r(.008), .004, (0, 0, -.004), mat='Grille', bevel=.001) + word(s_, .056, 'Grille', .001, gap=.55).move(0, 0, .0044)).xf(M)

# ── nose ──
loop = lambda O_, rear=False: np.array([hull.nose(abs(x), z, 0, rear) * [np.sign(x) or 1, 1, 1] for x, z in O_])
bf = E(P['Bumper_F'])
bf = bf + recess(loop(CH), (-.16, 1, 0), [(1, .010), (.92, .085), (.80, .19)], 'Grille', 'Underbody') + honeycomb(CH, .046, .0046, .010, 'Grille', nose_place(.075), .72, -.012)
def inside_x(O_, z, m):  # x range of an outline at height z, m short of its edges
    xs_ = np.linspace(O_[:, 0].min(), O_[:, 0].max(), 400); k = sdf2(np.c_[xs_, np.full(400, z)], O_) < -m; return xs_[k].min(), xs_[k].max()
for z0 in (.300, .388):  # two turning blades stand off the mesh
    x0, x1 = inside_x(CH, z0, .003); q = [hull.nose(x, z0 + .05 * (x - x0), .0) + [0, .014, 0] for x in np.linspace(x0, x1, 9)]; bf = bf + tube(q, 0, 'Carbon', section=[(-.036, -.004), (.008, -.0035), (.013, 0), (.008, .0035), (-.036, .003)], up=(0, 0, 1))
bf = both_sides(bf) + recess(loop(MOUTH), Y, [(1, .010), (.965, .10)], 'Grille', 'Underbody') + honeycomb(MOUTH, .049, .0050, .010, 'Grille', nose_place(.060), .72, -.006) + recess(loop(SLOT), Y, [(1, .006), (.97, .05)], 'Grille', 'Underbody')
q = [hull.nose(abs(x), .296, .0) * [np.sign(x) or 1, 1, 1] + [0, .016, 0] for x in np.linspace(*inside_x(MOUTH, .296, .002), 25)]; bf = bf + tube(q, 0, 'Carbon', section=[(-.030, -.004), (.004, -.011), (.012, 0), (.004, .011), (-.030, .004)], up=(0, 0, 1))
p = hull.nose(.345, .238); bf = bf + tube(path([p + [-.012, .06, 0], p + [-.012, -.004, 0], p + [0, -.014, 0], p + [.012, -.004, 0], p + [.012, .06, 0]], 14), 0, 'Caliper', section=[(-.0015, -.014), (.0015, -.014), (.0015, .014), (-.0015, .014)])
cv = []
for u in np.linspace(0, 1, 13):  # the lower turning blade carries on round the corner as a dive plane, inside the width of the arches
    o, n_ = [k_[0] for k_ in cage.at(lerp(-1.872, -1.628, u))]; z = .3135 + .066 * u ** 1.25; w = min(.056 * min(1, u * 2.2 + .06) ** .7, (.946 - o[0]) / max(-n_[0], .2)); up_ = .014 * smooth(.25, 1, u)
    cv.append([(*(o + n_ * .012), z - .002), (*(o - n_ * w * .86), z - .002), (*(o - n_ * w), z + up_), (*(o - n_ * (w - .003)), z + up_ + .002), (*(o - n_ * w * .84), z + .002), (*(o + n_ * .012), z + .002)])
bf = bf + both_sides(loft(cv, 'Carbon', angle=40))
emit('Bumper_F', bf, (0, s.front + .33, .37))
hp = both_sides(E(P['Hood'], .016))
nl = hull.project(NOST, X, Y, Z); nd = unit(np.array([0, -.45, -1])); nv = recess(nl, nd, [(1, .010), (.93, .07), (.86, .13)], 'Grille', 'Underbody')
nv = nv + honeycomb(NOST, .046, .0046, .008, 'Grille', lambda a, b, c: np.array([hull.drop(x, y) + nd * (.052 - k) for x, y, k in zip(a, b, c)]), .86, -.012)
for u in (.185, .315):  # vanes that split the hot air left and right of the screen
    pts = [(u + .06 * (y + 1.5), y) for y in np.linspace(-1.715, -1.318, 8)]; nv = nv + loft([[hull.drop(*p) + [sx, 0, -.002], hull.drop(*p) + [-sx, 0, -.002], hull.drop(*p) + [-sx, -.02, -.055], hull.drop(*p) + [sx, -.02, -.055]] for p in pts for sx in (.0022,)], 'Carbon', bevel=.0008, seg=1)
lipn = path(np.vstack([nl, nl[:1]]), 60, True); nv = nv + tube(hull.snap(lipn, .0015), 0, 'Carbon', section=[(-.009, -.004), (.006, -.004), (.006, .0005), (.002, .0025), (-.009, .001)], closed=True)
hp = hp + both_sides(nv); c0 = hull.drop(0, -1.985); emit('Hood', hp + badge(1.3).xf(cam_xf(c0 + [0, 0, .0005], nrm(c0), (0, .9, .42))), (0, -.98, .90))

# ── front wing: louvres over the wheel, blade behind it ──
ll = hull.project(LOU, X, Y, Z); fl = recess(ll, -Z, [(1, .012), (.97, .05)], 'Grille', 'Underbody') + slats(LOU, ((.676, -1.476), (.690, -1.092)), ((.834, -1.448), (.846, -1.114)), 6, [(.020, .0105), (.018, .0130), (-.017, -.0130), (-.015, -.0160)], 'Paint', -.0120, 8, .085, .90)
body = body + both_sides(fl)
bl = []; EDGE = Curve([(.18, -.657), (.40, -.668), (.50, -.704), (.592, -.752)])
for z in np.linspace(.200, .580, 11):  # carbon blade that keeps the wheel wash off the door
    w = lerp(.060, .020, ((z - .2) / .38) ** 1.4); yb = EDGE(z) - .8 * w - .008; o = float(cage.at(yb)[0][0][0]) - .006; bl.append([(o - .034, yb - w, z), (o - .030, yb - w - .002, z), (o + .001, yb + w * .8, z), (o - .001, yb + w * .8 + .003, z), (o - .005, yb + w * .8, z)])
body = body + both_sides(loft(bl, 'Carbon', angle=50))

# ── splitter ──
sp = [(x, y) for x, y in zip(*[(cage.at(np.linspace(NC, -1.66, 30))[0] - cage.at(np.linspace(NC, -1.66, 30))[1] * np.linspace(.0185, .010, 30)[:, None])[:, i] for i in (0, 1)])]
spl = np.array(sp + [(.86, -1.62), (.62, -1.62), (.55, -1.90), (0, -1.95)]); sp2 = np.vstack([spl, (spl[1:-1] * [-1, 1])[::-1]])
split = extrude(sp2, .012, (0, 0, .105), mat='Carbon', bevel=.003) + both_sides(E(P['Splitter'], .02, 'Carbon'))
fn = []
for u in np.linspace(0, 1, 9):
    o, n_ = [k_[0] for k_ in cage.at(lerp(-1.96, -1.665, u))]; a_ = o - n_ * lerp(.0135, .009, u); h_ = .044 * smooth(0, 1, u) ** .8; fn.append([(*a_, .108), (*(a_ + n_ * .004), .108), (*(a_ + n_ * .004), .118 + h_), (*a_, .118 + h_)])
split = split + both_sides(loft(fn, 'Carbon', angle=40))
emit('Splitter', split, (0, s.front + .3, .11))

# ── headlamps: clear oval cover, two stacked light bars inside an open ring ──
LM = Matrix([[LX[i], LY[i], LN[i], LC[i]] for i in range(3)] + [[0, 0, 0, 1]]); eyeloop = hull.project(EYE, LX, LY, LN)
OUT_ = .012 if LOD else 0.  # the far model's sheets are coarse, so its lamps stand slightly proud of them
def lampP(u, v, d): p = hull.hit(LC + LX * u + LY * v + LN * .4, -LN); return (p if p is not None else LC + LX * u + LY * v) - LN * d
rg_ = lampring(1., 48) - [LC @ LX, LC @ LY]; bz = [np.array([lampP(*(q * k), d) for q in rg_]) for k, d in ((.985, .004), (.965, .012), (.80, .020), (.775, .030))]
hl = loft(bz, 'Grille', caps=False, angle=50) + recess(bz[-1], -unit(LN + [0, 0, -.25]), [(.97, .05), (.70, .085)], 'Grille', 'Grille'); rg_ = rg_ * .885; cut_ = [i for i in range(len(rg_)) if not (rg_[i][0] < -.03 and abs(rg_[i][1]) < .058)]; st = cut_.index(next(i for i in cut_ if (i - 1) % len(rg_) not in cut_)); cut_ = cut_[st:] + cut_[:st]
if LOD: rr_ = [[lampP(*(q * k), -.004) for q in rg_[::3]] for k in (1.04, .84)]; n_ = len(rr_[0]); hl = hl + Part(np.vstack(rr_), [(i, (i + 1) % n_, n_ + (i + 1) % n_, n_ + i) for i in range(n_)], ['LightHead'] * n_, [LN] * 4 * n_)  # one flat ring reads as the lamp from afar
else: hl = hl + led([lampP(*rg_[i], .0135) for i in cut_], .0075, .012, 'LightHead', 56, up=tuple(LN), taper=(.5, .5))
hl = hl + tube(path([lampP(*(rg_[i] * .895), .0170) for i in cut_[::3]], 56), 0, 'Chrome', section=[(-.0035, -.002), (.0035, -.002), (.0035, .002), (-.0035, .002)], up=tuple(LN))
FW = unit(np.array([.10, -1., .02])); PU = unit(np.cross(FW, X)); PU = PU if PU[2] > 0 else -PU
for v, w_, h_ in ((.030, .098, .030), (-.032, .098, .030)):  # stacked bi-LED bars: lens, bezel, deep carrier
    c = lampP(.006, v, .070); M = cam_xf(c, FW)
    hl = hl + (extrude(outline([(-w_ / 2, -h_ / 2), (w_ / 2, -h_ / 2), (w_ / 2, h_ / 2), (-w_ / 2, h_ / 2)], .012, 4), .010, (0, 0, -.004), mat='LightHead', bevel=.004, seg=3) + extrude(outline([(-w_ / 2 - .007, -h_ / 2 - .007), (w_ / 2 + .007, -h_ / 2 - .007), (w_ / 2 + .007, h_ / 2 + .007), (-w_ / 2 - .007, h_ / 2 + .007)], .017, 4), .060, (0, 0, -.064), mat='Grille', bevel=.003, seg=2) + tube(np.c_[outline([(-w_ / 2 - .003, -h_ / 2 - .003), (w_ / 2 + .003, -h_ / 2 - .003), (w_ / 2 + .003, h_ / 2 + .003), (-w_ / 2 - .003, h_ / 2 + .003)], .014, 4), np.full(20, -.0035)] if not LOD else [(-w_ / 2, 0, -.004), (w_ / 2, 0, -.004)], .0022, 'Chrome', 5, closed=not LOD)
      + join([box((.0022, h_ * .96, .006), (x, 0, .005), 'Grille', .0006) for x in np.linspace(-w_ / 2, w_ / 2, 6)[1:-1]])).xf(M)
hl = hl + (extrude(outline([(-.040, -.004), (.040, -.004), (.040, .004), (-.040, .004)], .002, 2), .03, (0, 0, -.02), mat='Carbon', bevel=.001)).xf(cam_xf(lampP(.006, -.001, .058), FW))
lens = cage.reduce(hull, .026, .018, .026).clip(grow(eye, -.0065)).displace(lambda S: S.N * (.0025 * np.clip(1 - (eye(S) / -.09 - 1) ** 2, 0, 1))[:, None]); hl = hl + (cage.reduce(hull).clip(grow(eye, -.004)) if LOD else lens).part('LightLens')
hl = hl + tube(hull.snap(path(np.vstack([eyeloop, eyeloop[:1]]), 60, True), .0006), 0, 'Grille', section=[(-.0060, -.003), (.0055, -.003), (.0045, .0008), (-.0050, .0008)], closed=True)
pair('Light_Head', hl, tuple(np.round(LC, 3)))
IQ = [hull.nose(x, .4700 - .010 * (x - .735) / .143, -.004) for x in np.linspace(.735, .878, 9)]; q = led(IQ, .007, .009, 'LightIndicator', 18) + ledge(hull, IQ, .06, .014, .003, n=16); org = tuple(np.round(IQ[4], 3)); emit('Light_Indicator_FL', q, org); emit('Light_Indicator_FR', q.mirror(), (-org[0], org[1], org[2]))

# ── doors and mirrors ──
dp = E(P['Door'], .030); card = P['Door'].offset(-.055).clip(lambda S: S.P[:, 2] - .875).flip().thin(.35); dp = dp + card.part('Interior') + tube(path([(.795, -.10, .60), (.770, -.02, .575), (.762, .06, .565), (.772, .14, .575), (.800, .20, .60)], 12), 0, 'Caliper', section=[(-.0015, -.013), (.0015, -.013), (.0015, .013), (-.0015, .013)])
hs = [door_.flank(y, .792 + .05 * (y - .25), .004) for y in np.linspace(.165, .345, 9)]; dp = dp + tube([p + [.012 * math.sin(math.pi * i / 8) ** .5, 0, 0] for i, p in enumerate(hs)], 0, 'Paint', section=[(-.004, -.011), (.004, -.009), (.005, .009), (-.004, .011)], up=(0, 0, 1))  # flush pull bar over a dark cup
dp = dp + strip_on(door_, [door_.flank(y, .792 + .05 * (y - .25)) for y in np.linspace(.160, .350, 6)], .034, .001, 'Grille', 14)
def script(sg):  # model name along the foot of the door, laid on the skin
    def lay(V): P_ = np.array([P['Door'].flank(-.075 + sg * a, .292 + .03 * sg * a + b) for a, b in V[:, :2]]); return np.c_[sg * (P_[:, 0] + .0016), P_[:, 1:]]
    q = word('GT-6R', .074, 'Grille', shear=.20); return q.warp(lay) if q.F else q  # no lettering on the far model
emit('Door_L', dp + script(1), (.80, -.55, .60)); emit('Door_R', dp.mirror() + script(-1), (-.80, -.55, .60))
def mirror_(c, w=.208, h=.112, d=.092):
    """Wedge-shaped pod: flat glass to the driver, drawn-out nose, tapering outboard; dark lower shell on two slim arms."""
    m = 8 if LOD else 22; a = np.linspace(0, TAU, m, endpoint=False) + TAU / m / 2; r = []; T_ = np.linspace(-1, 1, 5) if LOD else np.sin(np.linspace(-1, 1, 15) * math.pi / 2)
    for t in T_:
        e = (t + 1) / 2; k = max((1 - abs(t) ** 4.5), 0) ** .5; k = max(k, .12); hh = h / 2 * lerp(1.02, .66, e ** 1.3); y, z = np.cos(a), np.sin(a)
        r.append(np.c_[np.full(m, c[0] + t * w / 2), c[1] + np.where(y > 0, .024 * np.abs(y) ** .3 * lerp(.25, 1, k), -d * lerp(1, .74, e) * np.abs(y) ** 1.05 * k + .030 * e * e), c[2] + .010 * e + np.sign(z) * np.abs(z) ** .78 * hh * np.where(z < 0, .92, 1.) * lerp(.10, 1, k)])
    p = loft(r, 'Paint', angle=50); a0, b0, c0_ = (p.V[[g_[i] for g_ in p.F]] - c for i in (0, 1, 2)); p = p.flip() if np.einsum('ij,ij', a0, np.cross(b0, c0_)) < 0 else p  # the pinched ends can fool the winding check
    low = {i * m + j for i in range(len(T_)) for j in range(m) if math.sin(a[j]) < -.30}; p.M = ['Carbon' if all(i in low for i in f) and not LOD else q for f, q in zip(p.F, p.M)]
    O_ = outline([(c[0] - w * .425, c[2] - h * .37), (c[0] + w * .405, c[2] - h * .20), (c[0] + w * .405, c[2] + h * .345), (c[0] - w * .425, c[2] + h * .42)], .026, 5)
    g = lambda k: np.c_[(O_ - O_.mean(0)) * k + O_.mean(0)][:, [0, 1]]
    return p + extrude(g(1.06) * [-1, 1], .003, (0, c[1] + .0225, 0), -X, Z, 'Grille', .001, 1) + extrude(g(.97) * [-1, 1], .001, (0, c[1] + .0256, 0), -X, Z, 'Chrome', 0)
mr = hull.drop(.800, -.505, -.004); mc_ = np.array([.952, -.548, .992]); arm = lambda a, b, k: tube(path([a, lerp(a, b, .5) + [0, 0, -.008], b], 9), 0, 'Carbon', section=[(-.020, 0), (-.010, -.0045), (.010, -.004), (.022, 0), (.010, .004), (-.010, .0045)], up=(1, 0, .4), scale=np.linspace(k, .8 * k, 9))
mir = mirror_(mc_) + arm(mr, mc_ + [-.045, -.010, -.040], 1.25); pair('Mirror', mir, tuple(np.round(mr, 3)))

# ── glasshouse ──
G = lambda k_: G_[k_].flange(.004, .001).part('Glass')
ws = both_sides(G('Glass_Windshield') + frit(G_['Glass_Windshield'], WS, .026) + E(P['cowl'], .02, 'Grille'))
for x0, x1 in ((-.50, -.10), (.10, .50)): ws = ws + join([tube([hull.drop(abs(x), COW(abs(x)) + k, .0005) * [np.sign(x), 1, 1] for x in np.linspace(x0, x1, 9)], 0, 'Underbody', section=[(-.004, -.002), (.004, -.002), (.003, .001), (-.003, .001)]) for k in (.016, .028, .040)])
def scr(x, y, d): p = hull.drop(abs(x), y); return p * [np.sign(x) or 1, 1, 1] + nrm(p) * [np.sign(x) or 1, 1, 1] * d
for x0, x1, xt in ((.40, -.34, .02), (-.12, -.60, -.36)):  # two wipers parked along the foot of the screen
    a_, b_ = np.array([x0, cowl(abs(x0)) + .022]), np.array([x1, cowl(abs(x1)) + (.030 if x1 > -.5 else .012)]); m_ = lerp(a_, b_, (x0 - xt) / (x0 - x1)); pv = np.array([x0 + .06, COW(abs(x0 + .06)) + .018])
    ws = ws + tube([scr(*lerp(a_, b_, k), .008) for k in np.linspace(0, 1, 13)], 0, 'Grille', section=[(-.004, -.008), (.004, -.008), (.0035, .002), (0, .0045), (-.0035, .002)]) + tube([scr(*lerp(pv, m_, k), .016 + .010 * math.sin(math.pi * k)) for k in np.linspace(0, 1, 9)], 0, 'Grille', section=[(-.008, -.003), (.008, -.003), (.006, .003), (-.006, .003)], scale=np.linspace(1.4, .7, 9)) + cyl(.013, .022, scr(*pv, .006), (0, 0, 1), 'Grille', 14, .003)
emit('Glass_Windshield', ws, (0, -.66, 1.05))
bar = lambda S: np.abs(S.P[:, 1] - .400 + (S.P[:, 2] - 1.0) * .22) - .030
pair('Glass_Side', G('Glass_Side') + frit(G_['Glass_Side'], SG, .018) + G_['Glass_Side'].clip(bar).offset(-.003).part('Grille'), (.70, .1, 1.05))
emit('Glass_Rear', both_sides(G('Glass_Rear') + frit(G_['Glass_Rear'], RG, .030)) + join([tube([hull.drop(abs(x), y, -.004) * [np.sign(x) or 1, 1, 1] for x in np.linspace(-XE(y) + .11, XE(y) - .11, 9)], 0, 'Grille', section=[(-.0008, -.0005), (.0008, -.0005), (0, .0005)]) for y in np.linspace(.70, 1.14, 8)]) if not LOD else both_sides(G('Glass_Rear')), (0, .93, 1.15))
seal = [hull.drop(sash(y) + .008, y) for y in np.linspace(yB + .01, .88, 26)]; body = body + both_sides(strip_on(hull, seal, .013, .0015, 'Grille', 40))
rp = both_sides(E(P['Roof'], .012, 'Carbon'))
for x in (.355,):  # roof fins straighten the hot air that comes out of the bonnet
    yy_ = np.linspace(-.02, .515, 15); h_ = .030 * np.sin(np.pi * np.clip((yy_ + .02) / .535, 0, 1) ** .75) ** .7; rp = rp + both_sides(loft([[(x + dx - .02 * (y - .2), y, ztop(x, y) + dz) for dx, dz in ((-.006, -.003), (-.0022, .004), (-.0012, h + .001), (.0012, h + .001), (.0022, .004), (.006, -.003))] for y, h in zip(yy_, h_)], 'Carbon', angle=40))
lin = cage.reduce(hull, .075, .045, .075).refine(grow(WS, -.006)).clip(both(inv(grow(WS, -.006)), inv(grow(SG, -.006)), inv(grow(RG, -.006)), lambda S: S.P[:, 1] - 1.24, lambda S: -.70 - S.P[:, 1], lambda S: S.P[:, 0] - sash(S.P[:, 1]) + .004)).offset(-.020).flip()
emit('Roof', rp + both_sides(lin.part('Alcantara')), (0, .15, 1.28))

# ── tail ──
def tailp(x, z, d=0.): return hull.nose(min(abs(x), .86), z, d, True) * [np.sign(x) or 1, 1, 1]
br = E(P['Bumper_R'], .016) + recess(loop(OUT, True), (-.10, -1, 0), [(1, .010), (.94, .07), (.86, .13)], 'Grille', 'Underbody') + honeycomb(OUT, .044, .0042, .010, 'Grille', nose_place(.060, True), .80, -.010)
for u in (.36, .68): q = [hull.nose(lerp(lerp(.690, .845, u), lerp(.775, .868, u), k), z, 0, True) + [0, -.012, 0] for k, z in zip(np.linspace(0, 1, 7), np.linspace(.44, .645, 7))]; br = br + loft([[p + [-.0025, .008, 0], p + [.0025, .008, 0], p + [.0025, -.05, 0], p + [-.0025, -.05, 0]] for p in q], 'Carbon', bevel=.001, seg=1)
br = both_sides(br)
br = br + recess(loop(PL, True), -Y, [(1, .008), (.97, .045)], 'Grille', 'Underbody') + both_sides(honeycomb(outline([(.205, .476), (.300, .476), (.330, .612), (.205, .612)], .015), .042, .0046, .008, 'Grille', nose_place(.034, True), .8, -.004)) + tag('GT6R', cam_xf(tailp(0, .544) + [0, -.014, 0], nrm(tailp(0, .544))))
emit('Bumper_R', br, (0, 1.95, .5))
body = body + both_sides(E(P['band'], .012, 'Grille') + cage.reduce(hull, .10, .04, .08).clip(both(lambda S: np.abs(S.v - 5.5) - .45, lambda S: 1.88 - S.P[:, 1])).offset(-.014).part('Underbody'))
TAIL = [tailp(x, .808, .004 + OUT_) for x in np.linspace(.0, .70, 9)]; cn = [hull.hit((5, y, .808 + .010 * (2.12 - y)), (-1, 0, 0)) + [.004 + OUT_, 0, 0] for y in np.linspace(2.055, 1.935, 5)]; TAIL += cn
pair('Light_Tail', led(TAIL, .010, .013, 'LightTail', 64, taper=(1, .35)), (.45, 2.16, .81))
low = lambda x0, x1, n=10, z=.786, d=.003 + OUT_: [tailp(x, z, d) for x in np.linspace(x0, x1, n)]
pair('Light_Brake', led(low(.20, .52), .007, .008, 'LightBrake', 24), (.4, 2.16, .786))
q = led(low(.545, .70), .007, .008, 'LightIndicator', 14); emit('Light_Indicator_RL', q, (.62, 2.1, .786)); emit('Light_Indicator_RR', q.mirror(), (-.62, 2.1, .786))
pair('Light_Reverse', led(low(.115, .185, 5), .007, .008, 'LightReverse', 8), (.15, 2.17, .786))
if not LOD: body = body + word('STAHL', .021, 'Chrome', .003, gap=.95).warp(lambda V: np.array([tailp(-x, .838 + y, .0005 + z) for x, y, z in V]))
# engine lid: twin louvred vents either side of a painted spine
lidp = both_sides(E(P['lid'], .014)); gl = hull.project(GR, X, Y, Z)
gv = recess(gl, -Z, [(1, .012), (.97, .055)], 'Grille', 'Underbody') + slats(GR, ((.104, 1.338), (.104, 1.828)), ((.350, 1.322), (.372, 1.790)), 9, [(-.026, .013), (-.024, .0155), (.027, -.008), (.025, -.011)], 'Carbon', -.0145, 8, .055, .945)
body = body + lidp + both_sides(gv)

# ── swan-neck wing ──
def foil(c, y, z, a, th=.115, cam=-.055, n=13):
    """Inverted aerofoil section: chord c from leading edge (y, z), pitched up by a at the trailing edge."""
    u = .5 * (1 - np.cos(np.linspace(0, np.pi, n))); th_ = 5 * th * (.2969 * np.sqrt(u) - .1260 * u - .3516 * u ** 2 + .2843 * u ** 3 - .1000 * u ** 4); cl = cam * 4 * u * (1 - u)
    p = np.r_[np.c_[u, cl + th_][::-1], np.c_[u, cl - th_][1:]] * c; return np.c_[y + p[:, 0] * math.cos(a) - p[:, 1] * math.sin(a), z + p[:, 0] * math.sin(a) + p[:, 1] * math.cos(a)]
HS = .868; xs = np.linspace(-HS, HS, 9 if LOD else 21)
def span(c, y, z, a, wash_, th=.115, cam=-.055, mat='Carbon'):
    r = []
    for x in xs: e = abs(x) / HS; q = foil(c * (1 - .05 * e ** 4), y, z - wash_ * smooth(.45, 1, e), a, th, cam, 7 if LOD else 11); r.append(np.c_[np.full(len(q), x), q])
    return loft(r, mat, angle=42)
wg = span(.300, 1.905, 1.226, math.radians(9), .022) + span(.128, 2.196, 1.268, math.radians(23), .012, .10, -.06)
ep = outline([(1.885, 1.090), (1.950, 1.030), (2.215, 1.018), (2.318, 1.060), (2.3435, 1.180), (2.3435, 1.318), (2.262, 1.322), (2.150, 1.284), (1.905, 1.268)], .030)
for sg in (1, -1):
    wg = wg + extrude(ep, .007, (sg * (HS + .0035) - .0035, 0, 0), Y, Z, 'Paint', .002) + word('STAHL', .038, 'Grille', gap=.6).rot('X', math.pi / 2).rot('Z', math.pi / 2 * sg).move(sg * (HS + .0082), 2.115, 1.100)
    wg = wg + extrude(outline([(1.93, 1.052), (2.30, 1.052), (2.31, 1.062), (1.93, 1.060)], 0), .030, (sg * HS - (.030 if sg < 0 else 0), 0, 0), Y, Z, 'Carbon', .001, 1)
P2 = path([(1.775, .860), (1.778, .985), (1.800, 1.105), (1.852, 1.212), (1.930, 1.262), (2.012, 1.272), (2.090, 1.256)], 26); wd = Curve([(0, .125), (.25, .085), (.6, .062), (1, .050)]); dn_ = unit(np.gradient(P2, axis=0)); nn_ = np.c_[-dn_[:, 1], dn_[:, 0]]
def neck(x):
    r = []
    for i, (p, n_) in enumerate(zip(P2, nn_)): w = wd(i / 25) / 2; r.append([(x + dx, *(p + n_ * w * k)) for dx, k in ((0, -1), (-.007, -.80), (-.008, 0), (-.007, .80), (0, 1), (.007, .80), (.008, 0), (.007, -.80))])
    return loft(r, 'Carbon', angle=40)
wg = wg + both_sides(neck(.400) + extrude(outline([(-.022, -.075), (.022, -.075), (.022, .075), (-.022, .075)], .021, 5), .008, (0, 0, 0), mat='Grille', bevel=.003).rot('X', -.19).move(.400, 1.782, ztop(.40, 1.782) - .001) + box((.024, .075, .012), (.400, 2.075, 1.254), 'Grille', .004, rot=(.16, 0, 0))) + both_sides(join([box((.005, .050, .030), (x, 2.198, 1.262), 'Carbon', .0015, rot=(.25, 0, 0)) for x in (.25, .62)]))
wg = wg + tube([(0, 2.02, 1.246), (0, 2.12, 1.262), (0, 2.24, 1.290)], .011, 'Grille', 10)
emit('Wing', wg, (0, 1.80, .90))

# ── diffuser, exhaust, skirts ──
EZ = .357
df = both_sides(E(P['Diffuser'], .016, 'Carbon')); ramp = [(1.56, .116), (1.75, .128), (1.95, .160), (2.12, .206), (2.235, .240)]; dw = lambda y: .640 - .05 * smooth(1.9, 2.25, y); rz = Curve(ramp)
df = df + loft([[(-dw(y), y, z), (dw(y), y, z), (dw(y), y, z + .008), (-dw(y), y, z + .008)] for y, z in ramp], 'Underbody') + loft([[(x, 2.215, .238), (x, yl, .234), (x, yl + .007, .238), (x, yl + .006, .246), (x, yl - .012, .254), (x, yl - .020, .300), (x, 2.17, .300)] for x in np.linspace(-.59, .59, 13) for yl in (2.238 + .016 * (1 - (x / .59) ** 2),)], 'Carbon', angle=30)  # ramp, its trailing lip and the board that closes it to the bumper
cl_ = []
for t_ in np.linspace(1.62, yR + .62, 9):  # closes the floor between the ramp and the foot of the bumper
    o, n_ = [k_[0] for k_ in cage.at(t_)]; a_ = o + n_ * float(SIDE[0].a(t_)); z = float(SIDE[0].z(t_)); y = min(a_[1], 2.23); cl_.append([(dw(y) - .02, y, rz(y) + .006), (*a_, z + .004), (*a_, z + .010), (dw(y) - .02, y, rz(y) + .012)])
df = df + both_sides(loft(cl_, 'Underbody', angle=40))
fin = lambda b, y1: outline([(1.68, rz(1.68) + .004), (1.86, b, .05), (y1 + .004, b, .022), (y1 + .010, rz(2.23) + .004)] + [(y, rz(y) + .004, 0) for y in (2.12, 2.0, 1.88, 1.78)], .01, 5)
for x in (-.42, -.215, .215, .42): df = df + extrude(fin(.146, 2.235), .0085, (x - .00425, 0, 0), Y, Z, 'Carbon', .002, 1)
df = df + both_sides(extrude(fin(.134, 2.205), .009, (.606, 0, 0), Y, Z, 'Carbon', .002, 1) + box((.034, .40, .005), (.622, 1.965, .1365), 'Carbon', .002, 1))
ol = loop(OX, True); ex = recess(ol, -Y, [(1, .012), (.97, .09)], 'Grille', 'Underbody') + tube(hull.snap(path(np.vstack([ol, ol[:1]]), 60, True), .0010), 0, 'Carbon', section=[(-.010, -.004), (.006, -.004), (.006, .0010), (.002, .0035), (-.010, .0015)], closed=True)
for x in (-.070, .070): ex = ex + exhaust((x, s.rear, EZ), .054, .13, 'Chrome')
df = df + ex; emit('Diffuser', df, (0, 1.65, .15))
rr = []
for y_ in np.linspace(-.80, .865, 26):
    o = float(cage.at(y_)[0][0][0]); k = .026 * smooth(-.80, -.62, y_); u = .058 * smooth(.45, .85, y_) ** 1.4; e_ = o - .003 + k  # flat sill board whose outer edge turns up ahead of the rear wheel
    rr.append([(o - .10, y_, .108), (e_ - .010, y_, .093), (e_, y_, .096), (e_ + .001, y_, .102 + u), (e_ - .004, y_, .103 + u), (e_ - .007, y_, .104), (o - .10, y_, .120)])
pair('Skirt', E(P['Skirt'], .016, 'Carbon') + loft(rr, 'Carbon', angle=28), (.86, 0, .12))
emit('Body', body)

def lock(xh):
    """Centre-lock nut: anodised cone, castellated ring and bore."""
    p = revolve([(xh - .012, .040), (xh + .004, .0385), (xh + .013, .034), (xh + .0145, .0325)], 40, 'Caliper', 30) + revolve([(xh + .0145, .0325), (xh + .029, .0305), (xh + .030, .029), (xh + .030, .0205), (xh + .014, .0195), (xh + .013, 0)], 36, 'Rim', 30, mats=['Rim'] * 3 + ['Grille'] * 2)
    if not LOD: p = p + join([box((.016, .0072, .0036), (xh + .0225, 0, .0315), 'Rim', .0010, 1).rot('X', k * TAU / 12) for k in range(12)])
    return p
RIMKW = dict(spokes=7, twin=.150, lugs=0, w=(.034, .020, .0150, .0150, .024), depth=(.050, .036, .027, .022, .024), face=.52, cut=.0035, hub=.066)
# ── cockpit ──
if O['stage'] != 'noint':
    IN = both_sides(seat((.36, .02, .195), 'Carbon', 'Alcantara', 'Caliper', 'Caliper'))
    tub = box((1.36, 1.78, .02), (0, -.10, .135), 'Interior', .004) + both_sides(box((.08, 1.06, .27), (.700, .06, .265), 'Interior', .03, 3)) + box((1.36, .03, .55), (0, -.96, .42), 'Interior', .01) + both_sides(box((.44, .60, .012), (.36, -.52, .150), 'Alcantara', .004))
    shelf = loft([[(-w, y, z), (w, y, z), (w, y, z - .02), (-w, y, z - .02)] for y, w, z in ((.56, .70, .15), (.60, .70, .52), (.68, .68, .66), (.95, .62, .72), (1.18, .52, .86), (1.27, .46, .965))], 'Alcantara', angle=50)
    dash = []
    for x in np.linspace(-.70, .70, 19):  # upright dash with one straight horizontal wing across its whole width
        e = abs(x) / .70; w = .30 * e ** 3; o = .05 * e ** 4; d = -.016 * e ** 2
        dash.append([(x, -.93 + w, .66), (x, -.86 + w, .895 + d), (x, -.72 + w * .7, .926 + d), (x, -.56 + o, .926 + d), (x, -.492 + o, .912 + d), (x, -.478 + o, .885 + d), (x, -.500 + o, .845), (x, -.500 + o, .800), (x, -.470 + o, .790), (x, -.468 + o, .765), (x, -.520 + o, .745), (x, -.535 + o, .640), (x, -.72, .56)])
    IN = IN + tub + shelf + loft(dash, 'Alcantara', sub=1, angle=50) + tube([(x, -.4665 + .05 * (abs(x) / .70) ** 4, .7775) for x in np.linspace(-.66, .66, 15)], 0, 'Carbon', section=[(-.004, -.0105), (.003, -.0085), (.003, .0085), (-.004, .0105)], up=(0, 0, 1))
    for x0, x1 in ((-.62, -.44), (-.12, -.012), (.012, .12), (.555, .635)): y0 = .05 * (abs(x0 + x1) / 1.4) ** 4; IN = IN + box((x1 - x0, .02, .034), ((x0 + x1) / 2, y0 - .505, .822), 'Grille', .006) + join([box((x1 - x0 - .012, .014, .0022), ((x0 + x1) / 2, y0 - .492, z), 'Chrome', .0006, 1, rot=(.3, 0, 0)) for z in (.814, .830)])
    # round rev counter between two small dials, under a stadium-shaped cowl
    IM = cam_xf((.36, -.470, .908), (0, .975, .22)); stad = lambda w, h, z, n=9: np.array([(sx * (w - h) + h * math.sin(a), h * math.cos(a), z) for sx, a0 in ((1, 0), (-1, math.pi)) for a in np.linspace(a0, a0 + math.pi, n)])
    cl = loft([stad(.176, .086, -.05), stad(.180, .090, .045), stad(.176, .086, .048), stad(.166, .077, .040), stad(.163, .074, -.004)], 'Alcantara', caps=False, angle=40) + extrude(stad(.164, .075, 0)[:, :2], .004, (0, 0, -.006), mat='Grille', bevel=0)
    n = 14 if LOD else 40; a = np.arange(n) * TAU / n; c_, s_ = np.cos(a), np.sin(a); rd = .070
    cl = cl + Part(np.c_[c_ * rd, s_ * rd, np.zeros(n)], [tuple(range(n))], ['Screen'], [(0, 0, 1)] * n, np.c_[.25 + c_ * .2148, .4434 + s_ * .4297]) + revolve([(-.002, rd - .001), (.005, rd), (.005, rd + .003), (-.002, rd + .005)], 40, 'Chrome').rot('Y', -math.pi / 2)
    for x in (-.118, .118):
        cl = cl + revolve([(-.001, .038), (.004, .039), (.004, .041), (-.002, .043)], 28, 'Chrome').rot('Y', -math.pi / 2).move(x) + join([box((.0016, .0065, .001), (0, .0325, 0), 'Plate', 0).rot('Z', k) for k in np.linspace(-2.2, 2.2, 9)]).move(x) + box((.0022, .030, .0015), (0, .012, .0015), 'Caliper', 0).rot('Z', .9 if x < 0 else -.5).move(x) + cyl(.0055, .004, (x, 0, .001), Z, 'Grille', 14)
    IN = IN + cl.xf(IM)
    def panel(loc, fwd, w, h, uv):
        q = extrude(outline([(-w / 2 - .008, -h / 2 - .008), (w / 2 + .008, -h / 2 - .008), (w / 2 + .008, h / 2 + .008), (-w / 2 - .008, h / 2 + .008)], .012), .014, (0, 0, -.0145), mat='Grille', bevel=.002)
        return (q + Part([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [(0, 1, 2, 3)], ['Screen'], [(0, 0, 1)] * 4, [(uv[0], uv[1]), (uv[2], uv[1]), (uv[2], uv[3]), (uv[0], uv[3])])).xf(cam_xf(loc, fwd))
    IN = IN + panel((0, -.500, .705), (.10, .95, .20), .212, .116, (.515, .37, .985, .97)) + panel((0, -.468, .604), (.05, .90, .42), .212, .042, (.515, .125, .985, .325))
    con = [[(-w, y, .14), (w, y, .14), (w, y, z1 - .018), (w * .82, y, z1), (-w * .82, y, z1), (-w, y, z1 - .018)] for y, w, z1 in ((-.60, .120, .62), (-.50, .118, .60), (-.40, .105, .50), (-.28, .098, .445), (-.05, .095, .425), (.20, .092, .43), (.46, .090, .44))]
    IN = IN + loft(con, 'Interior', bevel=.008, seg=2) + box((.150, .46, .005), (0, -.09, .433), 'Carbon', .002, rot=(.03, 0, 0))
    # gear lever with a stitched gaiter, rocker switches either side
    IN = IN + loft([[(math.cos(a_) * r_ * 1.0, -.17 + math.sin(a_) * r_ * 1.25 + dy, z) for a_ in np.linspace(0, TAU, 8 if LOD else 16, endpoint=False)] for r_, z, dy in ((.048, .436, 0), (.040, .456, .002), (.026, .480, .005), (.012, .505, .009), (.009, .515, .011))], 'Alcantara', caps=False, angle=60) + cyl(.052, .004, (0, -.17, .437), Z, 'Chrome', 28, .0015)
    IN = IN + tube([(0, -.160, .50), (0, -.154, .545), (0, -.149, .575)], .0065, 'Chrome', 10) + revolve([(-.026, 0), (-.026, .011), (-.012, .020), (.006, .0235), (.018, .0195), (.024, .010), (.0255, 0)], 20, 'Alcantara', 60).rot('Y', -math.pi / 2).rot('X', -.15).move(0, -.146, .595) + cyl(.0105, .002, (0, -.1505, .6205), (0, -.15, 1), 'Caliper', 18)
    for x in (-.058, .058): IN = IN + join([box((.020, .030, .010), (x, y, .4385 + .03 * (y + .09)), 'Grille', .003, 2, rot=(.12, 0, 0)) for y in (-.045, .0, .045)])
    IN = IN + cushion((.15, .22, .035), (0, .21, .452), 'Alcantara', .5)
    for x, w in ((.300, .070), (.390, .055), (.455, .050)): IN = IN + box((w, .010, .085), (x, -.840, .30), 'Chrome', .003, rot=(-.45, 0, 0)) + box((.016, .012, .22), (x, -.865, .42), 'Grille', .003, rot=(-.18, 0, 0))
    # half cage in body colour
    tub_ = lambda pts, r_=.019, n_=16: tube(path(pts, n_), r_, 'Paint', 8)
    IN = IN + both_sides(tub_([(.66, .54, .15), (.665, .545, .55), (.650, .54, .92), (.590, .53, 1.10), (.47, .525, 1.185), (.25, .52, 1.222), (0, .52, 1.232)], n_=22) + tub_([(.560, .54, 1.13), (.53, .85, 1.02), (.50, 1.12, .88)], n_=10) + tub_([(.655, .545, .72), (0, .55, .74)], n_=4)) + tub_([(.60, .545, 1.075), (-.62, .55, .40)], .017, 4) + tub_([(-.60, .545, 1.075), (.62, .55, .40)], .017, 4)
    IN = IN + box((.23, .040, .058), (0, -.255, 1.150), 'Grille', .018, 3, rot=(.30, 0, 0)) + box((.212, .003, .044), (0, -.232, 1.147), 'Chrome', .002, 1, rot=(.30, 0, 0)) + tube([(0, -.27, 1.165), (0, -.31, 1.195)], .008, 'Grille', 8)
    emit('Interior', IN, (0, 0, .3))
    # round-rimmed wheel: three solid carbon spokes, four rotary dials
    def wheel_(r=.176):
        n = 60; a = np.linspace(0, TAU, n, endpoint=False); g = 1 + .16 * (bump(np.abs(np.sin(a)), .38, .16) * (np.sin(a) > 0)); p = tube(np.c_[np.cos(a) * r, np.maximum(np.sin(a) * r, -r * .93), np.zeros(n)], .0148, 'Alcantara', 10, closed=True, scale=g)
        p = p + tube([(math.sin(k) * (r + .0004), math.cos(k) * (r + .0004), 0) for k in np.linspace(-.07, .07, 5)], .0154, 'Caliper', 10)
        p = p + revolve([(-.026, 0), (-.026, .046), (-.010, .056), (.006, .056), (.012, .049), (.014, 0)], 36, 'Interior', 35).rot('Y', -math.pi / 2) + revolve([(.0135, .034), (.0160, .034), (.0160, .031), (.0145, .0305)], 32, 'Chrome').rot('Y', -math.pi / 2) + badge(.80).move(0, 0, .0140)
        for k in (0, math.pi, -math.pi / 2):
            w0, w1 = (.030, .019) if k > -1 else (.026, .015); sp_ = [[(q, -w, z), (q, w, z), (q, w * .8, z - .010), (q, -w * .8, z - .010)] for q, w, z in ((.046, w0, .006), (.085, lerp(w0, w1, .6), -.002), (.130, w1, -.006), (r * (.93 if k < -1 else 1) - .008, w1 * 1.25, -.001))]
            one = loft(sp_, 'Carbon', bevel=.0025)
            if k < -1: one = one + box((.034, .012, .004), (.098, 0, -.002), 'Grille', .001)
            p = p + one.rot('Z', k)
        for sg in (1, -1):
            for x, y in ((.078, .034), (.078, -.034)): p = p + cyl(.0135, .012, (sg * x, y, .004), Z, 'Interior', 20, .003) + cyl(.0100, .012, (sg * x, y, .010), Z, 'Grille', 14, .002) + box((.0018, .009, .001), (sg * x, y + .003, .0163), 'Caliper', 0) + tube([(sg * .060, y * .85, -.002), (sg * x, y, -.002)], .007, 'Carbon', 8)
            for y, m in ((.010, 'Caliper'), (-.010, 'Plate')): p = p + cyl(.0055, .005, (sg * .066, y, .0045), Z, m, 12, .0012)
            p = p + extrude(outline([(sg * .050, -.012), (sg * .118, -.030), (sg * .150, .016), (sg * .140, .074), (sg * .108, .066), (sg * .060, .030)][::sg], .012, 4), .0035, (0, 0, -.044), mat='Carbon', bevel=.0012)
        return p + cyl(.028, .20, (0, 0, -.125), Z, 'Interior', 18, .004)
    tl = math.radians(20); ob = emit('SteeringWheel', wheel_().rot('X', math.pi / 2)); ob.location = (.36, -.315, .828); ob.rotation_euler = Matrix(((-1, 0, 0), (0, -math.cos(tl), -math.sin(tl)), (0, -math.sin(tl), math.cos(tl)))).to_euler()

for w, x, y, r, wd_, rr_, dish, dr, ang in (('FL', s.trackF / 2, F, s.radiusF, s.widthF, .254, .040, .204, 1.30), ('RL', s.trackR / 2, R, s.radiusR, s.widthR, .2667, .070, .195, -1.30)):
    a = wheel(r, wd_, rr_, disc_r=dr, disc_x=-.016, dish=dish, tyre_kw=dict(letters='STAHL  MONTAN', seg=60), **RIMKW) + lock(wd_ * .455 - dish); c = caliper(dr, -.016, ang, 1.15 if y < 0 else .95, 'STAHL')
    emit('Wheel_' + w, a.move(x, y, r), (x, y, r)); emit('Wheel_' + w.replace('L', 'R'), turn(a).move(-x, y, r), (-x, y, r))
    emit('Caliper_' + w, c.move(x, y, r), (x, y, r)); cr = turn(caliper(dr, -.016, -ang, 1.15 if y < 0 else .95, 'STAHL')); emit('Caliper_' + w.replace('L', 'R'), cr.move(-x, y, r), (-x, y, r))
empty('Cam_Cockpit', (.36, .16, 1.085)); empty('Cam_Hood', (0, -1.0, 1.0)); empty('Exhaust_L', (.070, s.rear, EZ)); empty('Exhaust_R', (-.070, s.rear, EZ))
finish(s, O)
