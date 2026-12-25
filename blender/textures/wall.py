"""Wall and object materials: brick, stucco, stone, metal_panel, bark."""
import numpy as np
from lib import F, mix, pick, rgb, sat, smooth, tint
from ground import base, crack_net


def round_box(dx, dy, r):
    """Distance inside a rounded rectangle from the distances to its straight edges."""
    return np.minimum(np.minimum(dx, dy), r - np.hypot(np.maximum(r - dx, 0), np.maximum(r - dy, 0)))


def brick(T, course=0.075, count=13, seed=200):
    joint = 0.010
    L = T.M / count
    rows = round(T.MV / course)
    j = np.floor(T.y / course).astype(np.int32)
    x = T.x + (j % 2) * L / 2
    i = np.floor(x / L).astype(np.int32)
    bid = np.broadcast_to((j % rows) * count + i % count, (T.N, T.N))
    n = rows * count
    r = np.random.default_rng(seed)
    lx = np.broadcast_to(x - i * L - L / 2, bid.shape)
    ly = np.broadcast_to(T.y - j * course - course / 2, bid.shape)
    ang = r.normal(0, 0.004, n).astype(F)[bid]
    lx, ly = lx + r.normal(0, 0.0012, n).astype(F)[bid] + ly * ang, ly + r.normal(0, 0.0008, n).astype(F)[bid] - lx * ang
    w1 = T.noise(seed + 1, 0.0025, 0.02, 0.9)
    w2 = T.noise(seed + 2, 0.012, 0.07, 1.1)
    dx, dy = (L - joint) / 2 - np.abs(lx), (course - joint) / 2 - np.abs(ly)
    d = round_box(dx, dy, 0.005) - w1 * 0.00055 - 0.0026 * smooth(0.6, 2.6, w2)
    face = smooth(-0.0005, 0.0010, d)
    arris = smooth(0.0, 0.0050, d)

    # wire-cut drag marks, sand grains, folds and the odd firing pit
    sand = T.noise(seed + 3, 0.0012, 0.006, 0.5)
    drag = T.noise(seed + 4, 0.0018, 0.012, 0.7, stretch=(9, 1))
    fold = T.noise(seed + 5, 0.006, 0.05, 1.2, stretch=(2.5, 1))
    e, _ = T.dots(seed + 6, 0.021, 0.0010, 0.0050, keep=0.5, jitter=0.95)
    pit = (1 - smooth(0.5, 1.1, e + 0.25 * w1)) * face
    pal = ['#85513f', '#8f5b46', '#7a4738', '#99664e', '#714339', '#8b5541', '#643f38', '#a2735a', '#543a36']
    col = pick(seed + 7, n, pal, [5, 5, 5, 3, 4, 4, 2, 1.6, 1], 0.022, 0.009)[bid].copy()
    blush = T.noise(seed + 8, 0.02, 0.16, 1.2) + r.normal(0, 0.7, n).astype(F)[bid]
    tint(col, rgb('#4f3531'), 0.30 * smooth(0.8, 2.3, blush))
    tint(col, rgb('#b08565'), 0.16 * smooth(0.6, 2.2, -blush))
    col *= (1 + 0.060 * sand + 0.045 * drag * r.random(n).astype(F)[bid] + 0.05 * fold)[..., None]
    tint(col, rgb('#3a2623'), pit * 0.55)
    grain, gi = T.dots(seed + 9, 0.0085, 0.0006, 0.0016, keep=0.5, jitter=0.95)
    tint(col, pick(seed + 10, gi.max() + 1, ['#d3c2ab', '#3a2a28', '#c08f70'])[gi], (1 - smooth(0.6, 1.1, grain)) * 0.45)

    ms = T.noise(seed + 11, 0.0011, 0.007, 0.45)
    mm = T.noise(seed + 12, 0.02, 0.5, 1.2)
    mortar = base(T, rgb('#9d968a')) * (1 + 0.085 * ms + 0.05 * mm)[..., None]
    smear = smooth(1.0, 2.0, T.noise(seed + 13, 0.006, 0.06, 1.0) + 0.5 * mm) * np.exp(-np.maximum(d, 0) / 0.008)
    alb = mortar
    tint(alb, col, face * (1 - 0.55 * smear))
    # soot in the joints, efflorescence bloom, rain streaks
    alb *= (1 - 0.14 * sat(0.5 + 0.5 * T.noise(seed + 14, 0.05, 0.8, 1.3)) * (1 - arris))[..., None]
    bloom = smooth(1.1, 2.4, T.noise(seed + 15, 0.03, 0.9, 1.4) + 0.35 * T.noise(seed + 16, 0.004, 0.05, 0.9))
    tint(alb, rgb('#c9bfb2'), bloom * 0.30)
    alb *= (1 + 0.035 * T.noise(seed + 17, 0.02, 0.6, 1.2, stretch=(1, 7)) + 0.03 * T.noise(seed + 18, 0.3, 1.6, 1.5))[..., None]

    proud = r.normal(0, 0.0007, n).astype(F)[bid]
    tilt = lx * r.normal(0, 0.006, n).astype(F)[bid] + ly * r.normal(0, 0.012, n).astype(F)[bid]
    rec = -0.0045 + 0.0011 * (1 - sat(np.maximum(-d, 0) / 0.005)) + ms * 0.00022 + mm * 0.0002
    body = -0.0022 * (1 - arris) + proud + tilt + sand * 0.00010 + drag * 0.00007 + fold * 0.00030 - pit * 0.0016
    h = mix(rec, body, face)
    ao = T.ao(h, 0.014, 10, 5, 0.9)
    alb *= mix(0.60, 1.03, ao)[..., None]
    rough = mix(0.93, 0.82, face) + sand * 0.02
    return dict(albedo=alb, normal=T.normal(h, 1.0, limit=2.0), ao=ao, rough=rough, metal=None)


def stucco(T):
    grain = T.noise(230, 0.0022, 0.010, 0.25)
    lump = T.noise(231, 0.008, 0.045, 0.9)
    swirl = T.noise(233, 0.10, 0.6, 1.8)
    trowel = T.noise(232, 0.012, 0.35, 1.2, stretch=(1.7, 1)) * smooth(-0.8, 0.8, swirl) + T.noise(239, 0.012, 0.35, 1.2, stretch=(1, 1.7)) * smooth(0.8, -0.8, swirl)
    gh, gi, _ = T.stones(234, 0.0052, 0.0011, 0.0023, keep=0.8, planes=4, dome=0.6, jitter=0.95)
    drag, _ = T.dots(235, 0.055, 0.0012, 0.0042, keep=0.45, jitter=0.95)
    pit = 1 - smooth(0.5, 1.1, drag + 0.2 * grain)
    h = gh * 0.55 + grain * 0.00012 + lump * 0.00042 + trowel * 0.00045 - pit * 0.0016
    alb = base(T, rgb('#cfc6b4'))
    alb *= (1 + 0.016 * grain + 0.020 * lump + 0.018 * trowel + 0.030 * T.noise(236, 0.15, 2.0, 1.5))[..., None]
    alb *= (1 - 0.20 * pit)[..., None]
    streak = T.noise(237, 0.012, 0.25, 1.2, stretch=(1, 24))
    tint(alb, rgb('#8c8474'), 0.13 * smooth(0.5, 2.6, streak))
    tint(alb, rgb('#e0d9ca'), 0.28 * smooth(0.8, 2.4, T.noise(238, 0.03, 0.8, 1.4)))
    d, on = crack_net(T, 240, 1.1, 0.07, 0.26)
    ck = (1 - smooth(0.0004, 0.0016, d + 0.0004 * T.noise(244, 0.003, 0.02, 0.8))) * smooth(0.1, 0.5, on)
    h -= ck * 0.0015
    alb *= (1 - 0.34 * ck - 0.05 * np.exp(-d / 0.010) * on)[..., None]
    ao = T.ao(h, 0.009, 8, 4, 0.9)
    alb *= mix(0.72, 1.02, ao)[..., None]
    return dict(albedo=alb, normal=T.normal(h, 0.9), ao=ao, rough=0.90 + 0.02 * grain, metal=None)


def stone(T):
    """Coursed ashlar: rock-faced and tooled blocks of differing size with drafted margins."""
    r = np.random.default_rng(250)
    courses = np.array([.30, .38, .27, .35, .40, .30, .33, .37, .30])
    courses = courses / courses.sum() * T.MV
    top = np.cumsum(courses)
    y = T.y[:, 0]
    j = np.minimum(np.searchsorted(top, y), len(courses) - 1)
    N, joint = T.N, 0.0065
    bid, dx, dy = np.zeros((N, N), np.int32), np.zeros((N, N), F), np.zeros((N, N), F)
    lx, ly = np.zeros((N, N), F), np.zeros((N, N), F)
    k = 0
    x = T.x[0]
    for c in range(len(courses)):
        cuts = [0.0]
        while cuts[-1] < T.M - 0.3:
            cuts.append(cuts[-1] + r.uniform(0.34, 0.78))
        cuts = np.array(cuts[:-1] if T.M - cuts[-1] < 0.3 else cuts)
        w = np.diff(np.append(cuts, T.M))
        off = r.random() * T.M
        u = (x - off) % T.M
        i = np.searchsorted(cuts, u, side='right') - 1
        rows = np.nonzero(j == c)[0]
        s = slice(rows[0], rows[-1] + 1)
        bid[s] = (k + i)[None]
        a, b = u - cuts[i], cuts[i] + w[i] - u
        dx[s] = np.minimum(a, b)[None]
        lx[s] = (a - w[i] / 2)[None]
        v = y[s] - (top[c] - courses[c])
        dy[s] = np.minimum(v, courses[c] - v)[:, None]
        ly[s] = (v - courses[c] / 2)[:, None]
        k += len(cuts)
    w1, w2 = T.noise(251, 0.004, 0.04, 1.0), T.noise(252, 0.02, 0.12, 1.1)
    d = round_box(dx, dy, 0.012) - joint / 2 - w1 * 0.0008 - 0.0055 * smooth(0.7, 2.6, w2)
    face = smooth(-0.0008, 0.0014, d)
    arris = smooth(0.0, 0.010, d)
    margin = smooth(0.030, 0.042, d + w1 * 0.001)

    kind = r.random(k)
    pal = ['#b0a48f', '#a69a86', '#b9ad99', '#9d9382', '#b4a68d', '#a69f90', '#beb29d', '#958b7c']
    col = pick(253, k, pal, [5, 4, 4, 3, 3, 3, 2, 2], 0.020, 0.0025)[bid].copy()
    # bedding planes: each block was cut from its own depth of the quarry
    off = r.random(k).astype(F)[bid]
    bed = T.noise(254, 0.006, 0.12, 1.3, stretch=(4, 1)) * (0.3 + off)
    cloud = T.noise(255, 0.02, 0.35, 1.3)
    grit = T.noise(256, 0.0015, 0.010, 0.5)
    col *= (1 + 0.024 * bed + 0.045 * cloud + 0.035 * grit)[..., None]
    tint(col, rgb('#a5784a'), 0.22 * smooth(1.0, 2.4, T.noise(257, 0.01, 0.3, 1.3, stretch=(3, 1))))
    shell, _ = T.dots(258, 0.041, 0.0008, 0.0058, keep=0.33, jitter=0.95)
    pit = (1 - smooth(0.5, 1.1, shell + 0.2 * w1)) * face
    tint(col, rgb('#6b6050'), pit * 0.55)

    # tooling: pecked faces, chisel-combed faces, and rough pitched ones
    peck, _, pe = T.stones(259, 0.0105, 0.0035, 0.0065, keep=0.95, planes=4, dome=0.35, jitter=0.95)
    comb = np.abs(((lx * 0.35 + ly + w1 * 0.0009) / 0.0085) % 1 - 0.5) * 2
    pitched = T.cells(260, 0.075, 0.95, warp=(w2 * 0.010, T.noise(261, 0.02, 0.12, 1.1) * 0.010))
    facet = pitched['dx'] * r.normal(0, 0.16, pitched['n']).astype(F)[pitched['id']] + pitched['dy'] * r.normal(0, 0.16, pitched['n']).astype(F)[pitched['id']]
    kk = kind[bid]
    rough_h = (0.006 + facet + T.noise(262, 0.01, 0.12, 1.2) * 0.0028) * smooth(0.012, 0.07, d)
    body = np.where(kk < 0.45, peck * 0.55, np.where(kk < 0.75, comb * 0.0009, rough_h))
    tool = mix(np.where(kk < 0.75, 0.0016, 0), body, np.where(kk < 0.75, margin, 1))
    h = tool + bed * 0.00025 + grit * 0.00010 + cloud * 0.0004 - pit * 0.0022 - 0.004 * (1 - arris)
    h += lx * r.normal(0, 0.003, k).astype(F)[bid] + ly * r.normal(0, 0.003, k).astype(F)[bid]
    ms = T.noise(263, 0.0014, 0.009, 0.5)
    mortar = base(T, rgb('#a39a89')) * (1 + 0.07 * ms)[..., None]
    alb = mortar
    tint(alb, col, face)
    h = mix(-0.0075 + ms * 0.0003, h, face)

    grime = T.noise(264, 0.02, 0.9, 1.3, stretch=(1, 5))
    tint(alb, rgb('#5f584d'), sat(0.12 + 0.14 * grime) * (1 - 0.4 * arris) + 0.16 * smooth(0.9, 2.4, grime))
    alb *= (1 + 0.03 * T.noise(265, 0.3, 1.8, 1.5))[..., None]
    ao = T.ao(h, 0.024, 10, 6, 0.85)
    alb *= mix(0.55, 1.04, ao)[..., None]
    return dict(albedo=alb, normal=T.normal(h, 0.95, limit=1.8), ao=ao, rough=0.86 + grit * 0.02 - 0.05 * bed * 0.3, metal=None)


def metal_panel(T):
    """Anodised cassette cladding, 1 x 2 m, with folded edges, a gasketed gap, rivets and weather streaks."""
    W, H, gap = 1.0, 2.0, 0.014
    i = np.floor(T.x / W).astype(np.int32)
    shift = (i % 2) * 1.0
    yy = T.y + shift
    j = np.floor(yy / H).astype(np.int32)
    pid = np.broadcast_to((j % 2) * 4 + i % 4, (T.N, T.N))
    r = np.random.default_rng(270)
    lx = np.broadcast_to(T.x - i * W - W / 2, pid.shape)
    ly = np.broadcast_to(yy - j * H - H / 2, pid.shape)
    dx, dy = W / 2 - gap / 2 - np.abs(lx), H / 2 - gap / 2 - np.abs(ly)
    d = round_box(dx, dy, 0.004)
    face = smooth(-0.0007, 0.0007, d)
    fold = np.sqrt(sat(d / 0.006))
    brush = T.noise(271, 0.0011, 0.05, 0.35, stretch=(1, 60))
    brush2 = T.noise(272, 0.004, 0.2, 0.8, stretch=(1, 30))
    alb = base(T, rgb('#a9adb0')) * r.normal(1, 0.018, 8).astype(F)[pid][..., None]
    alb *= (1 + 0.016 * brush + 0.012 * brush2 + 0.010 * T.noise(273, 0.2, 1.5, 1.5))[..., None]
    # oil-canning: thin sheet is never flat
    bow = T.noise(274, 0.22, 1.1, 1.8) * 0.0011 + (1 - (lx / (W / 2)) ** 2) * (1 - (ly / (H / 2)) ** 2) * r.normal(0.0016, 0.0012, 8).astype(F)[pid]
    h = face * (0.006 * fold + bow + lx * r.normal(0, 0.0022, 8).astype(F)[pid] + ly * r.normal(0, 0.0012, 8).astype(F)[pid]) - 0.022 * (1 - face)
    rough = 0.36 + 0.022 * brush + 0.022 * T.noise(275, 0.02, 0.4, 1.2)
    # rivets 60 mm in from the edge, every 0.32 m or so
    sx, sy = np.abs(lx) - (W / 2 - 0.055), (ly + H / 2) % 0.38 - 0.19
    sx2, sy2 = (lx + W / 2) % 0.30 - 0.15, np.abs(ly) - (H / 2 - 0.055)
    rv = np.minimum(np.hypot(sx, np.where(np.abs(ly) < H / 2 - 0.04, sy, 9)), np.hypot(np.where(np.abs(lx) < W / 2 - 0.04, sx2, 9), sy2)) / 0.0085
    head = 1 - smooth(0.92, 1.08, rv)
    h += head * 0.0032 * np.sqrt(sat(1 - rv ** 2) + 0.15) - np.exp(-((rv - 1.12) / 0.10) ** 2) * 0.0006
    ring = np.exp(-((rv - 1.15) / 0.22) ** 2)
    alb *= (1 - 0.35 * ring - 0.04 * head)[..., None]
    # grime: streaks fall from rivets and seams, water spots
    below = sat((H / 2 - ly) / H)
    streak = T.noise(276, 0.005, 0.12, 1.0, stretch=(1, 22))
    seam = np.exp(-(H / 2 - ly) / 0.55) * smooth(-0.4, 1.8, streak)
    dirt = sat(0.55 * seam + 0.24 * smooth(0.6, 2.4, streak) * (1 - below * 0.4) + 0.30 * np.exp(-np.maximum(d, 0) / 0.010))
    tint(alb, rgb('#6f6b63'), dirt * 0.50 * face)
    rough += dirt * 0.26
    e, _ = T.dots(277, 0.05, 0.003, 0.012, keep=0.4, jitter=0.95)
    spot = np.exp(-((e - 0.95) / 0.09) ** 2) * 0.5 + (1 - smooth(0.9, 1.0, e)) * 0.25
    rough += spot * 0.08
    alb *= (1 - 0.035 * spot)[..., None]
    scr = T.cells(278, 0.42, 1.0, warp=(T.noise(279, 0.1, 0.6, 1.5) * 0.10, T.noise(280, 0.1, 0.6, 1.5) * 0.10))
    gate = smooth(1.2, 1.7, T.noise(281, 0.06, 0.5, 1.2))
    sc = (1 - smooth(0.0002, 0.0011, scr['edge'])) * gate
    alb *= (1 + 0.13 * sc)[..., None]
    rough += 0.10 * sc
    tint(alb, rgb('#1b1b1c'), 1 - face)
    metal = face * (0.92 - 0.60 * dirt)
    rough = mix(0.75, rough, face)
    ao = T.ao(h, 0.030, 10, 5, 0.9)
    alb *= mix(0.7, 1.0, ao)[..., None]
    return dict(albedo=alb, normal=T.normal(h, 1.0, limit=1.5), ao=ao, rough=rough, metal=metal)


def bark(T):
    """Mature plane/oak bark: long interlocking plates split by deep furrows."""
    wx = T.noise(290, 0.05, 0.5, 2.0, stretch=(1, 2.5)) * 0.017 + T.noise(302, 0.012, 0.07, 1.3, stretch=(1, 1.8)) * 0.0022
    wy = T.noise(291, 0.06, 0.5, 2.0) * 0.024
    c = T.cells(292, 0.046, 1.0, warp=(wx, wy), size_v=0.21)
    c2 = T.cells(293, 0.020, 1.0, warp=(wx * 0.9 + T.noise(294, 0.012, 0.08, 1.3) * 0.0016, wy), size_v=0.055)
    fib = T.noise(295, 0.0010, 0.02, 0.7, stretch=(1, 7))
    rough_n = T.noise(296, 0.0025, 0.05, 1.0, stretch=(1, 1.8))
    flake = T.noise(297, 0.008, 0.05, 1.1, stretch=(1.6, 1))
    e = c['edge'] + rough_n * 0.0009
    plate = smooth(0.0005, 0.013, e) ** 0.8
    e2 = c2['edge'] + rough_n * 0.0004
    split = smooth(0.0002, 0.0035, e2)
    r = np.random.default_rng(29)
    lift = r.random(c['n']).astype(F)[c['id']]
    h = plate * (0.013 + 0.005 * lift) + split * plate * 0.0028 + fib * 0.0005 + rough_n * 0.0009
    terr = np.floor((flake * 0.5 + 2) * 1.6) / 1.6
    h += plate * terr * 0.0011
    pc = pick(298, c['n'], ['#7a6e60', '#6d6154', '#877b6c', '#645a4f', '#8c8274', '#75695a'], None, 0.03, 0.008)[c['id']].copy()
    pc *= (1 + 0.085 * fib + 0.06 * rough_n + 0.05 * flake)[..., None]
    tint(pc, rgb('#a59c8d'), 0.30 * smooth(0.3, 1.8, flake + 0.6 * rough_n) * plate)
    furrow = base(T, rgb('#3a2f27')) * (1 + 0.12 * fib)[..., None]
    alb = furrow
    tint(alb, pc, plate * (0.55 + 0.45 * split))
    lich = smooth(1.25, 1.9, T.noise(299, 0.004, 0.14, 1.0)) * plate
    tint(alb, rgb('#8f9a7a'), lich * 0.45)
    moss = smooth(1.2, 2.2, T.noise(300, 0.02, 0.6, 1.4)) * (1 - plate * 0.6)
    tint(alb, rgb('#59632f'), moss * 0.40)
    alb *= (1 + 0.05 * T.noise(301, 0.1, 0.8, 1.4))[..., None]
    ao = T.ao(h, 0.030, 12, 6, 0.8)
    alb *= mix(0.42, 1.06, ao)[..., None]
    return dict(albedo=alb, normal=T.normal(h, 0.9, limit=2.2), ao=ao, rough=0.90 + 0.03 * rough_n, metal=None)
