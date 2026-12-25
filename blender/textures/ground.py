"""Ground materials: asphalt, sidewalk, concrete, grass, gravel, roof. Each returns dict(albedo, normal, ao, rough, metal)."""
import numpy as np
from lib import F, TAU, mix, pick, rgb, sat, smooth, tint


def base(T, col):
    return np.broadcast_to(np.asarray(col, F), (T.N, T.N, 3)).copy()


def crack_net(T, seed, size, wobble, cover, jag=0.0016, run=0.25):
    """
    Distance to a warped Voronoi net plus a gate that opens it only in places, so cracks start and stop.
    `run` sets how long an open stretch is, relative to the cell size. The warp is kept gentler than the fold-over limit: a steeper one tears the net into little rings.
    """
    def warp(k):
        return T.noise(seed + k, size * 0.22, size * 1.5, 2.0) * wobble + (T.noise(seed + k + 5, 0.012, 0.10, 1.3) * jag if jag else 0)
    c = T.cells(seed, size, 1.0, warp=(warp(1), warp(2)))
    gate = T.noise(seed + 3, size * run, size * 1.6, 1.2)
    lim = np.quantile(gate[::8, ::8], 1 - cover)
    open_ = smooth(lim, lim + 0.7, gate)
    return c['edge'], open_


def concrete_skin(T, seed, sand=0.0008):
    """Cast cement surface shared by concrete, pavers and precast facades: tone (about 0), height, pore mask."""
    cloud = T.noise(seed, 0.05, 1.6, 1.5)
    mottle = T.noise(seed + 1, 0.008, 0.12, 1.1)
    grit = T.noise(seed + 2, sand, 0.012, 0.6)
    e, _ = T.dots(seed + 3, 0.028, 0.0009, 0.0045, keep=0.5, jitter=0.9)
    pore = 1 - smooth(0.55, 1.05, e)
    speck, sid = T.dots(seed + 4, 0.011, 0.0008, 0.0026, keep=0.55, jitter=0.9)
    speck = (1 - smooth(0.6, 1.1, speck)) * np.random.default_rng(seed).normal(0, 1, sid.max() + 1).astype(F)[sid]
    tone = cloud * 0.022 + mottle * 0.016 + grit * 0.018 + speck * 0.03 - pore * 0.16
    height = cloud * 0.0004 + mottle * 0.00012 + grit * 0.00007 - pore * 0.0012
    return tone, height, pore


def asphalt(T):
    big, bid, be = T.stones(11, 0.0106, 0.0034, 0.0068, keep=0.84, planes=6, power=5, dome=0.44, zvar=0.0012, jitter=0.95)
    mid, mid_id, me = T.stones(12, 0.0058, 0.0018, 0.0036, keep=0.92, planes=5, power=4, dome=0.46, zvar=0.0009, jitter=0.95)
    fine = T.noise(13, 0.0016, 0.006, 0.4)
    lumps = T.noise(14, 0.012, 0.09, 1.0)
    # binder fills the gaps; rolling presses every stone top to one plane
    wear = T.noise(15, 0.12, 1.3, 1.3)
    binder = 0.00052 + lumps * 0.00030 + fine * 0.00016 - 0.00035 * np.clip(wear, -1.5, 1.5)
    roll_top = 0.0027 + fine * 0.00005 + lumps * 0.00010
    st = np.maximum(big, mid)
    is_big = (big >= mid) & (bid >= 0)
    sid = np.where(is_big, bid, mid_id)
    h = np.maximum(np.minimum(st, roll_top), binder)
    show = smooth(-0.00015, 0.00035, np.minimum(st, roll_top) - binder) * (sid >= 0)
    # a few open pits where the fines have ravelled out
    pit_e, _ = T.dots(16, 0.031, 0.0022, 0.0065, keep=0.45, jitter=0.9)
    pit = (1 - smooth(0.5, 1.1, pit_e + fine * 0.12)) * (1 - 0.7 * show)
    h -= pit * 0.0022

    pal = ['#8a8885', '#7b7a78', '#9a968f', '#6d6c6b', '#a9a59d', '#8d8273', '#5b5b5d', '#776a5e', '#bdb9b0', '#4c4d50']
    wt = [5, 5, 4, 4, 2, 1.6, 3, 1, 0.7, 2]
    n1, n2 = bid.max() + 1, mid_id.max() + 1
    c1, c2 = pick(17, n1, pal, wt, 0.035), pick(18, n2, pal, wt, 0.05)
    stone = np.where(is_big[..., None], c1[np.maximum(bid, 0)], c2[np.maximum(mid_id, 0)])
    stone *= (1 + fine * 0.055)[..., None]
    alb = base(T, rgb('#474749'))
    alb *= (1 + fine * 0.075 + lumps * 0.035)[..., None]
    dust = sat(0.5 + 0.35 * T.noise(19, 0.03, 0.5, 1.2))
    tint(alb, rgb('#6d6a65'), 0.34 * dust * (1 - pit))
    # bitumen film still coats part of every stone; traffic wears it off the tops
    film = sat(0.40 - wear * 0.10 + T.noise(20, 0.003, 0.02, 0.8) * 0.17)
    tint(alb, stone, show * (1 - film) * 0.86)
    rough = mix(0.90, 0.78, show) + fine * 0.02

    # grime clouds: weak and broadband so the 4 m period never reads as a pattern
    alb *= (1 + 0.030 * T.noise(21, 0.10, 1.2, 1.1) + 0.022 * T.noise(22, 0.02, 0.2, 1.0))[..., None]
    polish = smooth(0.3, 1.6, T.noise(23, 0.25, 1.1, 1.4))
    alb *= (1 - 0.05 * polish)[..., None]
    rough -= 0.10 * polish * (0.4 + 0.6 * show)

    # hairline cracks with ravelled lips
    d, on = crack_net(T, 30, 0.50, 0.032, 0.30)
    ragged = d + T.noise(33, 0.003, 0.03, 0.9) * 0.0011
    width = 0.0008 + 0.0012 * on
    crack = (1 - smooth(width * 0.5, width * 1.7, ragged)) * smooth(0.05, 0.5, on)
    lip = (1 - smooth(0.002, 0.012, ragged)) * on
    h -= crack * 0.0032 + lip * 0.0005
    alb *= (1 - 0.52 * crack - 0.07 * lip)[..., None]

    # sealed repairs: a poured bitumen band that buries the aggregate and has weathered matt-satin
    d, on = crack_net(T, 410, 0.80, 0.055, 0.30, 0, 0.5)
    half_w = 0.0125 + 0.0035 * T.noise(43, 0.05, 0.4, 1.0)
    edge = d + T.noise(44, 0.004, 0.03, 0.8) * 0.0011
    seal = (1 - smooth(half_w - 0.0022, half_w + 0.0012, edge)) * smooth(0.10, 0.30, on)
    worn = seal * sat(0.93 - 0.30 * smooth(0.2, 1.4, T.noise(45, 0.006, 0.12, 0.9)))
    tar = rgb('#373738') * (1 + 0.05 * T.noise(46, 0.004, 0.06, 0.9))[..., None]
    tint(alb, tar, worn * 0.56)
    h = mix(h, 0.0031 + 0.0006 * np.sqrt(sat(1 - edge / np.maximum(half_w, 1e-3))) + lumps * 0.00012 + (h - 0.0026) * 0.22, worn)
    rough = mix(rough, 0.56 + 0.05 * T.noise(47, 0.004, 0.05, 0.8), worn)

    # oil: small drips everywhere, a few soaked blotches
    e, i = T.dots(50, 0.46, 0.030, 0.095, keep=0.5, jitter=0.95)
    e = e + 0.20 * T.noise(51, 0.01, 0.10, 1.2)
    soak = (1 - smooth(0.25, 1.25, e)) * np.random.default_rng(5).uniform(0.25, 1, i.max() + 1).astype(F)[i]
    e2, _ = T.dots(52, 0.085, 0.0025, 0.008, keep=0.35, jitter=0.95)
    drip = 1 - smooth(0.6, 1.2, e2 + fine * 0.1)
    oil = np.maximum(soak * 0.42, drip * 0.55)
    alb *= (1 - 0.50 * oil)[..., None]
    rough -= oil * 0.20

    ao = T.ao(h, 0.007, 8, 4, 0.85)
    alb *= mix(0.62, 1.04, ao)[..., None]
    return dict(albedo=alb, normal=T.normal(h, 0.85), ao=ao, rough=rough, metal=None)


def sidewalk(T):
    s, joint = 0.4, 0.006
    row = np.floor(T.y / s).astype(np.int32)
    x = T.x + (row % 2) * s / 2
    col = np.floor(x / s).astype(np.int32) % 10
    pid = np.broadcast_to(row % 10 * 10 + col, (T.N, T.N))
    lx = np.broadcast_to(x - np.floor(x / s) * s - s / 2, pid.shape)
    ly = np.broadcast_to(T.y - row * s - s / 2, pid.shape)
    r = np.random.default_rng(3)
    ox, oy, ang = r.normal(0, 0.0009, 100).astype(F), r.normal(0, 0.0009, 100).astype(F), r.normal(0, 0.0018, 100).astype(F)
    qx, qy = lx - ox[pid] + ly * ang[pid], ly - oy[pid] - lx * ang[pid]
    chipn = T.noise(60, 0.003, 0.03, 1.0)
    chip = smooth(0.8, 2.4, T.noise(61, 0.012, 0.08, 1.0))
    dx, dy = s / 2 - joint / 2 - np.abs(qx), s / 2 - joint / 2 - np.abs(qy)
    rr = 0.010
    d = np.minimum(np.minimum(dx, dy), rr - np.hypot(np.maximum(rr - dx, 0), np.maximum(rr - dy, 0)))
    d = d - 0.0005 - chipn * 0.0004 - chip * 0.0065 * smooth(0.02, 0.0, np.minimum(dx, dy))
    face = smooth(-0.0004, 0.0010, d)
    bevel = smooth(0.0, 0.0055, d)

    tone, ch, pore = concrete_skin(T, 62)
    ag_h, ag_i, ag_e = T.stones(66, 0.0075, 0.0012, 0.0034, keep=0.75, planes=5, dome=0.3)
    exposed = sat(0.45 + 0.30 * T.noise(67, 0.05, 0.6, 1.2)) * (ag_i >= 0)
    pc = pick(68, 100, ['#a19c94', '#9c9790', '#a7a299', '#97938b', '#a39d92', '#9d9a95'], None, 0.020, 0.0022)
    alb = pc[pid] * (1 + tone * 1.3)[..., None]
    sc = pick(69, ag_i.max() + 1, ['#77736d', '#8f8a81', '#b9b4aa', '#5f5d5b', '#a08d78', '#cfc9bd'], None, 0.05)
    tint(alb, sc[np.maximum(ag_i, 0)], exposed * 0.42 * smooth(1.0, 0.7, ag_e))
    h = ch + bevel * 0.0045 + np.minimum(ag_h, 0.0006) * 0.35 * exposed
    h += (lx * r.normal(0, 0.0035, 100).astype(F)[pid] + ly * r.normal(0, 0.0035, 100).astype(F)[pid]) * face
    h += r.normal(0, 0.0004, 100).astype(F)[pid] * face
    rough = 0.84 + 0.05 * T.noise(70, 0.004, 0.1, 0.9) * 0.6

    # cracked slabs: one break running across a handful of pavers
    cd, on = crack_net(T, 71, 0.55, 0.034, 0.5)
    broken = (r.random(100) < 0.12)[pid] * face
    ck = (1 - smooth(0.0005, 0.0018, cd + chipn * 0.0004)) * broken
    h -= ck * 0.002
    alb *= (1 - 0.5 * ck)[..., None]

    # sand, dirt and a little moss in the joints
    sand = T.noise(75, 0.0012, 0.01, 0.6)
    jt = 1 - face
    moss = smooth(0.7, 1.5, T.noise(76, 0.04, 0.6, 1.2))
    jc = base(T, rgb('#5d564c')) * (1 + sand * 0.12)[..., None]
    tint(jc, rgb('#4f5a33'), moss * 0.75)
    tint(alb, jc, jt)
    h += jt * (0.0009 + sand * 0.00025 + moss * 0.0008)
    grime = np.exp(-np.maximum(d, 0) / 0.012) * face
    alb *= (1 - 0.20 * grime * sat(0.7 + 0.4 * T.noise(77, 0.02, 0.4, 1.1)))[..., None]

    # foot traffic: blotches, spills with a darker rim, flattened gum
    alb *= (1 + 0.040 * T.noise(78, 0.06, 1.4, 1.4))[..., None]
    e, i = T.dots(79, 0.62, 0.05, 0.17, keep=0.42, jitter=0.95)
    e = e + 0.13 * T.noise(80, 0.012, 0.14, 1.3)
    k = r.uniform(0.3, 1, i.max() + 1).astype(F)[i]
    spill = ((1 - smooth(0.90, 1.06, e)) * 0.45 + np.exp(-((e - 0.97) / 0.06) ** 2) * 0.5) * k
    alb *= (1 - 0.22 * spill * face)[..., None]
    rough -= 0.10 * spill * face
    e, i = T.dots(81, 0.22, 0.008, 0.017, keep=0.33, jitter=0.95)
    e = e + 0.07 * T.noise(82, 0.004, 0.02, 1.0)
    gum = (1 - smooth(0.85, 1.05, e)) * face
    gc = pick(83, i.max() + 1, ['#4a4744', '#55514d', '#3f3d3c', '#7b7570', '#605c57'], [4, 3, 3, 1, 2], 0.02)
    tint(alb, gc[i], gum * 0.82)
    h = mix(h, 0.0052 + (1 - np.minimum(e, 1) ** 4) * 0.0008, gum * 0.75)
    rough = mix(rough, 0.66, gum)

    ao = T.ao(h, 0.02, 10, 5, 0.9)
    alb *= mix(0.68, 1.03, ao)[..., None]
    return dict(albedo=alb, normal=T.normal(h, 1.0, limit=1.6), ao=ao, rough=rough, metal=None)


def concrete(T):
    tone, h, pore = concrete_skin(T, 90)
    alb = base(T, rgb('#a5a19a')) * (1 + tone * 1.5 + 0.045 * T.noise(95, 0.15, 2.0, 1.5))[..., None]
    # board-marked bands and laitance: soft horizontal pours, streaks running down
    pour = T.noise(96, 0.04, 0.9, 1.6, stretch=(4, 1))
    streak = smooth(0.4, 2.6, T.noise(97, 0.012, 0.22, 1.2, stretch=(1, 22)))
    alb *= (1 + 0.012 * pour - 0.07 * streak)[..., None]
    tint(alb, rgb('#c2beb5'), 0.35 * smooth(0.9, 2.2, T.noise(98, 0.01, 0.4, 1.3)))
    tint(alb, rgb('#6f6a61'), 0.30 * smooth(1.0, 2.3, T.noise(99, 0.02, 0.6, 1.4, stretch=(1, 3))))
    big, _ = T.dots(100, 0.12, 0.003, 0.0085, keep=0.42, jitter=0.95)
    hole = 1 - smooth(0.6, 1.05, big + 0.10 * T.noise(101, 0.002, 0.01, 0.8))
    alb *= (1 - 0.42 * hole)[..., None]
    h = h - hole * 0.0035 + pour * 0.00025
    d, on = crack_net(T, 102, 1.3, 0.08, 0.32)
    ck = (1 - smooth(0.0005, 0.0019, d + T.noise(106, 0.003, 0.02, 0.8) * 0.0004)) * smooth(0.1, 0.5, on)
    h -= ck * 0.0022
    alb *= (1 - 0.45 * ck - 0.10 * np.exp(-d / 0.012) * on)[..., None]
    ao = T.ao(h, 0.010, 8, 4, 0.9)
    alb *= mix(0.7, 1.02, ao)[..., None]
    rough = 0.80 + 0.03 * T.noise(107, 0.01, 0.3, 1.1) + 0.08 * pore
    return dict(albedo=alb, normal=T.normal(h, 1.2), ao=ao, rough=rough, metal=None)


def grass(T):
    N, r = T.N, np.random.default_rng(7)
    dry = T.noise(110, 0.10, 1.3, 1.3)
    lush = T.noise(111, 0.05, 0.7, 1.2)
    thin = smooth(1.0, 2.1, T.noise(112, 0.05, 0.7, 1.3) + 0.35 * dry)
    clover_f = smooth(0.95, 1.35, T.noise(113, 0.10, 0.9, 1.4))

    def at(f, x, y):
        return f[(y / T.py).astype(np.int64) % N, (x / T.px).astype(np.int64) % N]

    soil_n = T.noise(114, 0.0015, 0.04, 0.9)
    own = np.full(N * N, -1, np.int32)      # blade index per pixel, painter's order
    tt, ww = np.zeros(N * N, F), np.zeros(N * N, F)
    n_blades = int(T.M * T.M * 15500)
    bx, by = r.random((2, n_blades), F) * T.M
    level = np.sort(r.random(n_blades, F))   # 0 deep thatch .. 1 top of the sward; index order is paint order
    keep = r.random(n_blades) > at(thin, bx, by) * (0.45 + 0.5 * level)
    bx, by, level = bx[keep], by[keep], level[keep]
    nb = len(bx)
    # leaning direction follows a slow field, as mown and trodden grass does
    lean = at(T.noise(115, 0.15, 1.0, 1.3), bx, by)
    ang = (lean * 1.5 + r.normal(0, 1.25, nb)).astype(F)
    length = (0.024 + 0.038 * r.random(nb) ** 1.2).astype(F) * (0.75 + 0.35 * level)
    width = (0.0017 + 0.0015 * r.random(nb)).astype(F)
    bend = r.normal(0, 0.55, nb).astype(F)
    steps = max(8, int(0.055 / T.px * 1.15))
    wn = max(1, int(np.ceil(0.0062 / T.px)))
    ts = ((np.arange(steps) + 0.5) / steps).astype(F)
    ws = (((np.arange(wn) + 0.5) / wn - 0.5) * 2).astype(F) if wn > 1 else np.zeros(1, F)
    chunk = 4000
    for s in range(0, nb, chunk):
        e = slice(s, min(s + chunk, nb))
        a = ang[e][:, None] + bend[e][:, None] * ts[None]
        dl = length[e][:, None] / steps
        cx, cy = bx[e][:, None] + np.cumsum(np.cos(a) * dl, 1), by[e][:, None] + np.cumsum(np.sin(a) * dl, 1)
        taper = width[e][:, None] * (0.55 + 0.45 * np.minimum(ts * 4, 1))[None] * np.sqrt(1 - ts ** 2.6)[None]
        for w in ws:
            px = ((cx - np.sin(a) * taper * w) / T.px).astype(np.int64) % N
            py = ((cy + np.cos(a) * taper * w) / T.py).astype(np.int64) % N
            k = (py * N + px).ravel()
            m = e.stop - e.start
            own[k] = np.repeat(np.arange(s, s + m, dtype=np.int32), steps)
            tt[k] = np.tile(ts, m)
            ww[k] = w
    own, tt, ww = own.reshape(N, N), tt.reshape(N, N), ww.reshape(N, N)
    hit = own >= 0
    o = np.maximum(own, 0)

    fresh = pick(116, nb, ['#5b6f37', '#667a41', '#506532', '#74854c', '#4a5f32', '#7f8d53'], [5, 5, 4, 3, 3, 1.5], 0.035, 0.012)
    straw = pick(117, nb, ['#a8995f', '#b7a771', '#94884f', '#8a8a4a'], [3, 2, 3, 3], 0.04, 0.012)
    dryness = sat(0.12 + 0.24 * at(dry, bx, by) + r.normal(0, 0.24, nb) + 0.20 * (1 - level))
    dryness = np.where(r.random(nb) < 0.075, 1, dryness).astype(F)
    bc = fresh + (straw - fresh) * dryness[:, None]
    bc *= (0.60 + 0.46 * level + 0.05 * at(lush, bx, by))[:, None]
    alb = base(T, rgb('#4a3f2e')) * (1 + soil_n * 0.15)[..., None]
    g = bc[o]
    g = g * (0.80 + 0.30 * tt)[..., None]
    tint(g, rgb('#b8ad78'), 0.30 * smooth(0.82, 1.0, tt) * dryness[o])
    vein = np.exp(-(ww / 0.28) ** 2)
    g *= (1 + 0.10 * vein - 0.06 * np.abs(ww))[..., None]
    tint(alb, g, hit)
    arch = np.sin(np.minimum(tt * 1.25, 1) * np.pi * 0.62)
    h = np.where(hit, 0.004 + level[o] * 0.013 + arch * 0.008 - 0.0007 * ww * ww + 0.0003 * vein, soil_n * 0.0007)
    rough = np.where(hit, 0.60 + 0.12 * dryness[o], 0.92).astype(F)

    # clover: trefoils with the pale chevron, sitting on top of the blades in patches
    nc = int(T.M * T.M * 2600)
    cxs, cys = r.random((2, nc), F) * T.M
    ok = r.random(nc) < at(clover_f, cxs, cys)
    cxs, cys = cxs[ok], cys[ok]
    m = len(cxs)
    cr, ca, cz = r.uniform(0.0055, 0.0095, m), r.random(m) * TAU, r.random(m)
    cc = pick(118, m, ['#587539', '#637f42', '#4d6934', '#6d864b'], None, 0.03, 0.008)
    rad = int(np.ceil(0.021 / T.px))
    gx, gy = np.meshgrid(np.arange(-rad, rad + 1), np.arange(-rad, rad + 1))
    for j in np.argsort(cz):
        ix, iy = int(cxs[j] / T.px), int(cys[j] / T.py)
        xx, yy = gx * T.px, gy * T.py
        best = np.full(xx.shape, 9.0)
        rho = None
        for leaf in range(3):
            a = ca[j] + leaf * TAU / 3
            u, v = xx * np.cos(a) + yy * np.sin(a), -xx * np.sin(a) + yy * np.cos(a)
            u = u - cr[j] * 0.98
            # heart-shaped leaflet: a disc notched at the tip
            q = np.hypot(u, v * 1.05) / cr[j] + 0.20 * np.exp(-(v / (0.22 * cr[j])) ** 2) * (u > 0)
            chev = np.exp(-((u + np.abs(v) * 0.75 - cr[j] * 0.05) / (0.12 * cr[j])) ** 2)
            crease = np.exp(-(v / (0.10 * cr[j])) ** 2)
            new = q < best
            best = np.where(new, q, best)
            rho = (chev, crease) if rho is None else (np.where(new, chev, rho[0]), np.where(new, crease, rho[1]))
        cov = best < 1
        yi, xi = (iy + gy[cov]) % N, (ix + gx[cov]) % N
        c = cc[j] * (0.80 + 0.30 * cz[j]) * (1 - 0.10 * rho[1][cov] + 0.05 * (1 - best[cov]))[:, None]
        c = c + (rgb('#a9c08c') - c) * (0.42 * rho[0][cov])[:, None]
        alb[yi, xi] = c
        h[yi, xi] = 0.021 + cz[j] * 0.006 - 0.002 * best[cov] ** 2 - 0.0010 * rho[1][cov]
        rough[yi, xi] = 0.62
        hit[yi, xi] = True

    ao = T.ao(h, 0.022, 10, 5, 0.75)
    alb *= mix(0.40, 1.10, ao)[..., None]
    alb *= (1 + 0.05 * lush + 0.035 * dry)[..., None]
    return dict(albedo=alb, normal=T.normal(h, 0.42, limit=1.5), ao=ao, rough=rough, metal=None)


def gravel(T):
    a, ai, ae = T.stones(130, 0.036, 0.011, 0.020, keep=0.72, planes=6, power=2.6, dome=0.62, zvar=0.010, tilt=0.10, jitter=0.9)
    b, bi, be = T.stones(131, 0.019, 0.0065, 0.0105, keep=0.95, planes=6, power=2.6, dome=0.62, zvar=0.009, tilt=0.10, jitter=0.9)
    b2, b2i, b2e = T.stones(132, 0.017, 0.006, 0.0095, keep=0.95, planes=5, power=2.6, dome=0.62, zvar=0.007, tilt=0.10, jitter=0.9)
    c, ci, ce = T.stones(133, 0.0078, 0.0024, 0.0044, keep=0.95, planes=5, power=2.6, dome=0.6, zvar=0.004, jitter=0.9)
    grit = T.noise(134, 0.0015, 0.008, 0.5)
    layers = [(a + 0.004 * (ai >= 0), ai, ae, 140), (b, bi, be, 141), (b2, b2i, b2e, 142), (c, ci, ce, 143)]
    h, who, e = grit * 0.0004, np.full(a.shape, -1, np.int8), np.ones_like(a)
    pal = ['#8f8a82', '#a39d92', '#77736e', '#b7afa1', '#9c8b76', '#666462', '#c6bfb2', '#857767', '#a7a5a2', '#58585b']
    wt = [5, 4, 4, 2.5, 2.5, 3, 1, 1.5, 3, 1.5]
    alb = base(T, rgb('#6b6358')) * (1 + grit * 0.14)[..., None]
    for k, (hh, i, ee, seed) in enumerate(layers):
        w = (hh > h) & (i >= 0)
        cols = pick(seed, i.max() + 1, pal, wt, 0.045, 0.010)
        alb = np.where(w[..., None], cols[np.maximum(i, 0)], alb)
        h, who, e = np.where(w, hh, h), np.where(w, k, who), np.where(w, ee, e)
    stone = who >= 0
    speck = T.noise(135, 0.0012, 0.006, 0.4)
    vein = T.noise(136, 0.004, 0.05, 1.2, stretch=(1, 2.4))
    alb *= (1 + stone * (speck * 0.065 + vein * 0.06))[..., None]
    band = np.exp(-(T.noise(137, 0.006, 0.05, 1.3) / 0.06) ** 2) * (who <= 1) * stone
    tint(alb, rgb('#d8d2c6'), band * 0.22)
    # dust settles low, tops are rubbed clean
    low = smooth(0.012, 0.002, h)
    tint(alb, rgb('#94897a'), low * 0.32)
    alb *= (1 + 0.04 * T.noise(138, 0.08, 0.9, 1.2))[..., None]
    h = h + stone * (speck * 0.00012 + vein * 0.00025)
    ao = T.ao(h, 0.022, 12, 6, 0.8)
    alb *= mix(0.36, 1.08, ao)[..., None]
    return dict(albedo=alb, normal=T.normal(h, 0.75, limit=2.0), ao=ao, rough=0.84 + speck * 0.03 + 0.05 * low, metal=None)


def roof(T):
    """Mineral-capped bitumen sheets in 1 m rolls with bleed-out at the laps, loose ballast, dried puddles and patches."""
    wob = T.noise(150, 0.10, 1.2, 1.5) * 0.006
    x = T.x + wob
    roll_id = np.floor(x).astype(np.int32) % 6
    lap = x - np.floor(x)
    r = np.random.default_rng(15)
    # each roll ends somewhere along its length; that end is a crosswise lap
    ends = r.random(6).astype(F) * T.MV
    ly = (T.y + T.noise(151, 0.1, 1.2, 1.5) * 0.005 - ends[roll_id]) % T.MV
    gran = T.noise(152, 0.0035, 0.012, 0.3)
    gh, gi, ge = T.stones(153, 0.0062, 0.0020, 0.0033, keep=0.95, planes=4, dome=0.4, jitter=0.95)
    cols = pick(154, gi.max() + 1, ['#6f6e6c', '#7f7d7a', '#5c5c5d', '#908d88', '#4b4b4d', '#a09c95'], [5, 4, 4, 2, 3, 1], 0.03)
    alb = base(T, rgb('#434346'))
    tint(alb, cols[np.maximum(gi, 0)], 0.80 * (gi >= 0) * smooth(1.0, 0.8, ge))
    alb *= (r.normal(1, 0.035, 6).astype(F)[roll_id] * (1 + gran * 0.035 + 0.05 * T.noise(155, 0.06, 1.8, 1.4)))[..., None]
    h = gh * 0.45 + gran * 0.0001
    # the upper sheet overlaps 80 mm; its edge steps down with a glossy bitumen bead
    dl = np.minimum(np.where(lap > 0.5, 1 - lap, 9), np.where(lap <= 0.5, lap, 9))
    side = np.where(lap <= 0.5, lap, lap - 1)
    dy = np.where(ly > T.MV / 2, ly - T.MV, ly)
    d2 = np.where(np.abs(side) < np.abs(dy), side, dy)
    sheet = 0.0045 * smooth(-0.003, 0.003, side) * smooth(0.5, 0.0, side)
    h = h + sheet + 0.0045 * smooth(-0.003, 0.003, dy) * smooth(0.6, 0.0, dy)
    bw = 0.008 + 0.006 * sat(0.5 + 0.5 * T.noise(156, 0.02, 0.25, 1.1))
    bead = np.exp(-(np.minimum(np.abs(side + bw * 0.5), np.abs(dy + bw * 0.5)) / bw) ** 4)
    tint(alb, rgb('#232325'), bead * 0.9)
    h = mix(h, h * 0.2 + 0.003 + 0.002 * bead, bead)
    rough = mix(0.90 + gran * 0.01, 0.45, bead)
    # torch-on repair patches
    for px, py, w, hh, a in ((1.45, 4.3, 0.55, 0.38, 0.05), (4.2, 1.2, 0.42, 0.62, -0.08), (3.4, 5.35, 0.35, 0.35, 0.02)):
        u, v = (T.x - px + 3) % 6 - 3, (T.y - py + 3) % 6 - 3
        u, v = u + v * a, v - u * a
        d = np.maximum(np.abs(u) - w / 2, np.abs(v) - hh / 2) + wob * 0.6
        inside, rim = smooth(0.003, -0.003, d), np.exp(-(d / 0.016) ** 2)
        alb *= (1 - 0.14 * inside)[..., None]
        tint(alb, rgb('#242426'), rim * 0.8)
        h += inside * 0.004 + rim * 0.0015
        rough = mix(rough, 0.5, rim)
    # dried puddles leave silt with a dark tide line
    p = T.noise(157, 0.10, 2.4, 1.7)
    pool = smooth(0.70, 1.35, p + 0.12 * T.noise(161, 0.01, 0.2, 1.0))
    tide = np.exp(-((p - 0.80) / 0.10) ** 2)
    tint(alb, rgb('#6f6a62'), pool * 0.26)
    alb *= (1 - 0.09 * tide)[..., None]
    rough = mix(rough, 0.82, pool)
    # loose ballast drifting against the laps
    sh, si, se = T.stones(158, 0.030, 0.007, 0.0135, keep=0.9, planes=6, dome=0.7, jitter=0.95)
    gate = T.noise(159, 0.05, 0.9, 1.1) + 1.0 * np.exp(-np.abs(d2) / 0.10)
    kr = r.random(si.max() + 1).astype(F)[np.maximum(si, 0)]
    # gate is read at the stone, approximated by a slow field, so stones are kept or dropped whole
    on = (si >= 0) & (T.blur(gate, 0.03) > 0.75 + kr * 1.6)
    sc = pick(160, si.max() + 1, ['#9a958c', '#b3ada2', '#7d7a76', '#c4beb3', '#8c7f70'], None, 0.05)[np.maximum(si, 0)]
    alb = np.where(on[..., None], sc * (1 + gran * 0.04)[..., None], alb)
    h = np.where(on, np.maximum(h, 0) + sh, h)
    rough = np.where(on, 0.85, rough)
    ao = T.ao(h, 0.022, 10, 5, 0.85)
    alb *= mix(0.45, 1.04, ao)[..., None]
    return dict(albedo=alb, normal=T.normal(h, 0.85, limit=2.0), ao=ao, rough=rough, metal=None)
