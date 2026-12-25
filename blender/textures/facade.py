"""
Facades, one tile = 4 x 4 bays and floors (facade_shop: 4 bays, one floor). Built by painting parts onto albedo, roughness,
metalness, emission and a height field in metres; normal and occlusion both come from that height field.
"""
import blf
import imbuf
import numpy as np
import OpenImageIO as oiio
from lib import F, TAU, mix, pick, rgb, sat, smooth, tint, to_linear, to_srgb
from ground import base, concrete_skin
from interior import Room, bunch, lin, person, plant, shelf_wall, soft, tiled_ceiling


class Facade:
    def __init__(s, T, alb, rough, h):
        s.T, s.alb, s.h = T, alb, h.astype(F)
        # occluders: the same relief minus thin ironwork, which would cast hard ghost bars in the occlusion
        s.solid, s.casts = s.h.copy(), True
        s.rough = np.broadcast_to(np.asarray(rough, F), (T.N, T.N)).copy()
        s.metal = np.zeros((T.N, T.N), F)
        s.emis = np.zeros((T.N, T.N, 3), F)          # linear
        s.sx, s.sy = np.zeros((T.N, T.N), F), np.zeros((T.N, T.N), F)   # extra slopes: glass tilt and bow
        s.glass = np.zeros((T.N, T.N), F)

    def spans(s, x0, x1, y0, y1, pad=0.0):
        """Pixel windows covering a metric rectangle, split where it wraps, with coordinates in the caller's frame."""
        T = s.T
        for oy in (-T.MV, 0, T.MV):
            j0 = max(0, int(np.floor((y0 - pad + oy) / T.py)) - 1)
            j1 = min(T.N, int(np.ceil((y1 + pad + oy) / T.py)) + 1)
            if j1 <= j0:
                continue
            for ox in (-T.M, 0, T.M):
                i0 = max(0, int(np.floor((x0 - pad + ox) / T.px)) - 1)
                i1 = min(T.N, int(np.ceil((x1 + pad + ox) / T.px)) + 1)
                if i1 > i0:
                    yield (slice(j0, j1), slice(i0, i1)), T.x[:, i0:i1] - ox, T.y[j0:j1] - oy

    def cover(s, X, Y, x0, x1, y0, y1):
        """Exact box-filter coverage of the rectangle per pixel."""
        T = s.T
        cx = sat((np.minimum(x1, X + T.px / 2) - np.maximum(x0, X - T.px / 2)) / T.px)
        cy = sat((np.minimum(y1, Y + T.py / 2) - np.maximum(y0, Y - T.py / 2)) / T.py)
        return cx * cy

    def put(s, sl, a, col=None, rough=None, metal=None, z=None, add=None, glass=0.0):
        if col is not None:
            tint(s.alb[sl], rgb(col) if isinstance(col, str) else col, a)
        for buf, v in ((s.rough, rough), (s.metal, metal), (s.h, z), (s.solid, z if s.casts else None)):
            if v is not None:
                buf[sl] += (v - buf[sl]) * a
        if add is not None:
            s.h[sl] += add * a
            s.solid[sl] += add * a
        # whatever is painted later covers the glass and lamps behind it
        k = 1 - a
        s.sx[sl] *= k; s.sy[sl] *= k; s.emis[sl] *= k[..., None]
        s.glass[sl] += (glass - s.glass[sl]) * a

    def rect(s, x0, x1, y0, y1, col=None, rough=None, metal=None, z=None, add=None, a=1.0, shade=None):
        for sl, X, Y in s.spans(x0, x1, y0, y1):
            c = rgb(col) if isinstance(col, str) else col
            if shade is not None:
                c = np.asarray(c, F) * shade(X, Y)[..., None]
            s.put(sl, s.cover(X, Y, x0, x1, y0, y1) * a, c, rough, metal, z, add)

    def bar(s, x0, x1, y0, y1, col, rough, z, metal=0.0, crown=0.004):
        """A profile with rounded arrises, lit differently along its edge."""
        for sl, X, Y in s.spans(x0, x1, y0, y1):
            d = np.minimum(np.minimum(X - x0, x1 - X), np.minimum(Y - y0, y1 - Y))
            s.put(sl, s.cover(X, Y, x0, x1, y0, y1), col, rough, metal, z + crown * np.sqrt(sat(d / 0.010)))

    def pane(s, x0, x1, y0, y1, seed, day, night, see, metal, rough=0.06, z=-0.02, body='#5f7078', tilt=0.012, bow=0.010, dirt=0.04):
        """
        Glass. day/night: fn(X, Y) -> linear radiance of the room (night None = dark window). `see` is how much of the
        room shows by day. metal > 0 stands in for the reflective coating of architectural glass.
        """
        r = np.random.default_rng([seed, 77])
        tx, ty = r.normal(0, tilt, 2)
        bx, by = r.normal(0, bow, 2)
        ph, wl = r.random() * TAU, r.uniform(0.30, 0.50)
        cxm, cym, w, h = (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0
        g = rgb(body) * r.normal(1, 0.035)
        for sl, X, Y in s.spans(x0, x1, y0, y1):
            u, v = (X - cxm) / w * 2, (Y - cym) / h * 2
            c = np.broadcast_to(np.asarray(g, F), (*np.broadcast_shapes(X.shape, Y.shape), 3)).copy()
            m = np.asarray(metal, F)
            if day is not None:
                c = mix(c, to_srgb(np.minimum(day(X, Y), 1.0)), see)
            edge = np.minimum(np.minimum(X - x0, x1 - X), (Y - y0) * 0.45)
            film = np.exp(-np.maximum(edge, 0) / 0.05) * dirt
            c = c + film[..., None] * 0.9
            a = s.cover(X, Y, x0, x1, y0, y1)
            s.put(sl, a, c, rough + film * 1.2, m, z, glass=1.0)
            s.sx[sl] += a * (tx + bx * u)
            s.sy[sl] += a * (ty + by * v + 0.0030 * np.sin(Y / wl * TAU + ph))
            if night is not None:
                s.emis[sl] += a[..., None] * night(X, Y)

    def finish(s, ao_radius, strength=1.0, sky=0.35, floor=0.52, limit=2.2, ao_scale=1.0):
        T = s.T
        ao = T.ao(s.solid, ao_radius, 16, 8, ao_scale, sky)
        fine = T.ao(s.h, 0.05, 8, 4, 0.6, 0)
        occ = ao * mix(0.55, 1, fine)
        # glass mirrors the street, so shade only what is diffuse
        k = mix(floor, 1.02, occ)
        s.alb *= mix(k, 0.35 + 0.65 * k, s.glass)[..., None]
        return dict(albedo=s.alb, normal=T.normal(s.h, strength, limit, extra=(s.sx, s.sy)), ao=occ, rough=s.rough, metal=s.metal,
                    emissive=to_srgb(np.minimum(s.emis, 1)))


def slats(X, Y, y1, pitch=0.025):
    """Shading of a lowered venetian blind."""
    p = ((y1 - Y) / pitch) % 1
    cords = np.exp(-((np.abs(((X + 100) / 0.62) % 1 - 0.5) - 0.0) / 0.006) ** 2)
    return (0.62 + 0.38 * smooth(1.0, 0.25, p)) * (1 - 0.35 * smooth(0.86, 0.98, p)) * (1 - 0.25 * cords)


def pleats(X, seed, pitch=0.085):
    r = np.random.default_rng([seed, 5])
    a, b = r.random(2) * TAU
    w = X / pitch * TAU
    return 0.80 + 0.20 * np.sin(w + 1.3 * np.sin(w * 0.23 + a) + b)


def letters(text, font, w_m, h_m, T, track=0.0):
    """Coverage mask (rows bottom-up) of a line of text fitted into w_m x h_m, at the tile's own pixel density."""
    k = 0.0011                                        # square working pixel in metres
    W, H = int(w_m / k), int(h_m / k)
    if track:
        text = (' ' * track).join(text)
    fid = blf.load(font)
    if fid < 0:                                       # not a Mac: Blender's own typeface keeps the sign readable
        fid = 0
    blf.size(fid, 200)
    tw, th = blf.dimensions(fid, text)
    size = 200 * min(W / tw, H / th) * 0.98
    blf.size(fid, size)
    tw, th = blf.dimensions(fid, text)
    ib = imbuf.new((W, H))
    descent = size * 0.02
    blf.position(fid, (W - tw) / 2, (H - th) / 2 + descent, 0)
    blf.color(fid, 1, 1, 1, 1)
    with blf.bind_imbuf(fid, ib):
        blf.draw_buffer(fid, text)
    with ib.with_buffer() as mv:
        px = np.array(mv, np.uint8).reshape(H, W, 4)[..., 3].astype(F) / 255
    ib.free()
    src = oiio.ImageBuf(np.ascontiguousarray(px[..., None]))
    out = oiio.ImageBufAlgo.resize(src, 'box', roi=oiio.ROI(0, max(1, round(w_m / T.px)), 0, max(1, round(h_m / T.py)), 0, 1, 0, 1))
    return out.get_pixels('float')[..., 0].astype(F)


# ------------------------------------------------------------------------------------------------- offices
WARM, NEUTRAL, COOL = '#ffd9a8', '#fff0dc', '#e4efff'


def office_room(seed, w, height=2.75):
    """Open-plan slice: ceiling grid with troffers or linear lights, desks set back from the glass, storage, plants."""
    r = np.random.default_rng([seed, 1])
    d = r.uniform(5.0, 8.5)
    wall = r.choice(['#d9d5cc', '#cfd3d4', '#d8cdbd', '#c5ccd2', '#e2dfd8'])
    room = Room(0, w, height, d, wall, r.choice(['#5d6166', '#6e6257', '#4f565c']), '#dedcd6', r.choice([wall, '#8fa3ad', '#b98f6a', '#7f8c7a']))
    room.ceil_fn = tiled_ceiling('#dedcd6')
    tone = r.choice([NEUTRAL, NEUTRAL, COOL, WARM, WARM])
    if r.random() < 0.6:
        n = max(1, round(w / 1.8))
        for i in range(n):
            cx = np.floor((i + 0.5) * w / n / 0.6) * 0.6 + 0.3
            for z in np.arange(0.9, d - 0.3, 1.8):
                room.panel(cx - 0.29, cx + 0.29, z - 0.29, z + 0.29, tone, 0.95 / n + 0.35)
    else:
        for z in np.arange(0.9, d - 0.2, 1.8):
            room.panel(0.3, w - 0.3, z - 0.05, z + 0.05, tone, 0.95)
            # a long fitting lights its whole length, not one spot
            room.lights.pop()
            for x in np.arange(0.6, w, 1.2):
                room.light(x, height - 0.05, z, tone, 1.5 * 1.2 / w)
    # structure and far end
    if w > 4 and r.random() < 0.7:
        x = r.uniform(0.35, 0.65) * w
        room.box(x - 0.2, x + 0.2, 0, height, 2.6, 3.0, '#cbc8c0')
    if r.random() < 0.6:
        a = r.uniform(0.1, 0.7) * w
        room.box(a, a + 0.92, 0, 2.12, d - 0.05, d, r.choice(['#8a6a4c', '#5b6670', '#a9a59b']))
    if r.random() < 0.7:
        room.box(0.2, r.uniform(0.35, 0.7) * w, 0, r.choice([1.05, 1.35, 1.95]), d - 0.45, d, r.choice(['#b9b4a8', '#7c8790', '#94795c']))
    if r.random() < 0.6:
        a = r.uniform(0.2, w * 0.6)
        room.box(a, a + r.uniform(0.7, 1.4), 1.35, 2.05, d - 0.04, d, r.choice(['#e9e6dc', '#33566b', '#b5533c', '#c99b3f', '#5d6f5a']))
    # two staggered rows of desks
    for z0, off in ((r.uniform(3.6, 4.4), 0.7), (r.uniform(1.5, 2.3), 0.25)):
        for x in np.arange(off, w - 1.2, 1.75):
            if r.random() < 0.2:
                continue
            z = z0 + r.uniform(-0.1, 0.1)
            room.box(x, x + 1.4, 0.71, 0.745, z, z + 0.7, r.choice(['#c9b08a', '#d9d6ce', '#a08a6c']))
            room.box(x + 0.03, x + 0.07, 0, 0.71, z + 0.05, z + 0.65, '#55585c')
            room.box(x + 1.33, x + 1.37, 0, 0.71, z + 0.05, z + 0.65, '#55585c')
            for k in range(int(r.integers(1, 3))):
                mx = x + 0.18 + k * 0.58
                on = r.random() < 0.4
                room.box(mx + 0.22, mx + 0.28, 0.745, 0.94, z + 0.24, z + 0.27, '#2b2d30')
                room.box(mx, mx + 0.52, 0.90, 1.21, z + 0.20, z + 0.225, '#22252a', rgb('#5f7f9f') if on else None)
            if r.random() < 0.7:
                cx = x + r.uniform(0.35, 0.75)
                room.box(cx, cx + 0.44, 0.60, 1.04, z + 0.98, z + 1.03, r.choice(['#2b2e33', '#3f4a55', '#6b6a66']))
            if r.random() < 0.3:
                room.box(x + 1.1, x + 1.3, 0.745, 0.745 + r.uniform(0.08, 0.3), z + 0.1, z + 0.35, r.choice(['#d8d3c6', '#a33d2e', '#3a5f7a']))
    if r.random() < 0.5:
        room.card(r.uniform(1.0, 2.4), plant(r.uniform(0.4, w - 0.4), 0.0, r.uniform(0.95, 1.45), seed))
    if r.random() < 0.22:
        room.card(r.uniform(2.6, 3.4), person(r.uniform(0.4, w - 0.4), 0, r.uniform(1.62, 1.86), r.choice(['#34475c', '#b8b4ac', '#6b2f33', '#2c2e33']), '#23262c'))
    room.cards.sort(key=lambda c: -c[0])
    return room


def lit_plan(seed, floors, cells, share, groups):
    """Contiguous rooms per floor: list of (floor, first cell, cells, lit)."""
    r = np.random.default_rng([seed, 2])
    out = []
    for f in range(floors):
        k = 0
        while k < cells:
            n = min(int(r.choice(groups)), cells - k)
            out.append([f, k, n, False])
            k += n
    order = r.permutation(len(out))
    want, have = share * floors * cells, 0
    for i in order:
        if have + out[i][2] * 0.5 <= want:
            out[i][3] = True
            have += out[i][2]
    return out


def facade_glass(T):
    """Unitised curtain wall: 2 panes per 3.5 m bay, reflective vision glass over an opaque spandrel."""
    P, FL, sp = 1.75, 3.5, 0.92
    fac = Facade(T, base(T, rgb('#30363b')), 0.4, np.zeros((T.N, T.N), F))
    r = np.random.default_rng(400)
    for f, k, n, lit in lit_plan(404, 4, 8, 0.36, [1, 2, 2, 2, 3, 4]):
        w = n * P
        room = office_room(410 + f * 10 + k, w)
        level = r.uniform(0.45, 1.0)
        eye = (w / 2, -2.2, 9.0)
        y0 = f * FL + sp
        ox = k * P
        blind_style = r.random()
        for i in range(n):
            a, b = (k + i) * P, (k + i + 1) * P
            sd = 1000 + f * 100 + k + i
            q = np.random.default_rng(sd)
            drop = q.choice([0, 0, 0, 0.25, 0.45, 0.7, 1.0]) if blind_style < 0.65 else 0
            line = y0 + (FL - sp) * (1 - drop)
            bc = lin(q.choice(['#d8d6cf', '#c9ccce', '#bfb8aa']))

            def night(X, Y, lit=lit, room=room, ox=ox, y0=y0, line=line, bc=bc, eye=eye, top=y0 + FL - sp, level=level):
                if not lit:
                    return np.zeros((*np.broadcast_shapes(X.shape, Y.shape), 3), F)
                c = soft(room.trace(X - ox, Y - y0 + 0.10, eye)) * level
                bl = smooth(line - 0.01, line + 0.004, Y)[..., None]
                veil = slats(X, Y, top)[..., None] * bc * 0.34 * level * room.panels[0][4] / max(room.panels[0][4])
                return mix(c, veil, bl)

            def day(X, Y, lit=lit, room=room, ox=ox, y0=y0, line=line, bc=bc, eye=eye, top=y0 + FL - sp):
                c = soft(room.trace(X - ox, Y - y0 + 0.10, eye, lights_on=lit, day=0.55)) * 0.40
                bl = smooth(line - 0.01, line + 0.004, Y)[..., None]
                return mix(c, slats(X, Y, top)[..., None] * bc * 0.62, bl)
            fac.pane(a, b, y0, y0 + FL - sp, sd, day, night, 0.42, 0.72, 0.055, 0.0, '#6d838d', 0.013, 0.010)
            # spandrel: back-painted glass, darker and flatter
            fac.pane(a, b, f * FL, y0, sd + 5000, None, None, 0, 0.55, 0.10, 0.0, '#55656e', 0.010, 0.006, 0.05)
    # dried rain shows on glass as a faint change of gloss, hardly as colour
    film = T.noise(402, 0.02, 0.5, 1.4, stretch=(1, 8))
    fac.alb *= (1 + 0.007 * film)[..., None]
    fac.rough += 0.012 * np.maximum(film, 0) * fac.glass
    # toughened glass is never optically flat: slow ripples bend the reflected skyline
    fac.sx += 0.0045 * T.noise(405, 0.30, 1.1, 1.6) * fac.glass
    fac.sy += 0.0060 * T.noise(406, 0.22, 0.9, 1.6, stretch=(2.5, 1)) * fac.glass
    al, dark = rgb('#8d9396'), '#17191b'
    for f in range(4):
        for y, hw in ((f * FL, 0.030), (f * FL + sp, 0.026)):
            fac.rect(0, T.M, y - hw - 0.009, y + hw + 0.009, dark, 0.7, 0, 0.004)
            fac.bar(0, T.M, y - hw, y + hw, al, 0.34, 0.030, 0.85)
    for i in range(8):
        x = i * P
        fac.rect(x - 0.043, x + 0.043, 0, T.MV, dark, 0.7, 0, 0.004)
        fac.bar(x - 0.033, x + 0.033, -0.1, T.MV + 0.1, al, 0.34, 0.085, 0.85, 0.006)
        # splice joints where one storey-high unit meets the next
        for f in range(4):
            fac.rect(x - 0.033, x + 0.033, f * FL - 0.0055, f * FL + 0.0055, dark, 0.8, 0, 0.05)
    grime = T.noise(403, 0.01, 0.3, 1.2, stretch=(1, 6))
    fac.alb *= (1 + 0.035 * grime * (1 - fac.glass))[..., None]
    return fac.finish(0.35, 1.0, 0.25, 0.62, 1.8, 0.8)


def facade_office(T):
    """Precast frame: exposed-aggregate piers and spandrels, windows set back behind a projecting sill."""
    B = 3.5
    tone, ch, pore = concrete_skin(T, 420, 0.004)
    r = np.random.default_rng(421)
    bay = np.floor(((T.x + B / 2) % T.M) / B).astype(np.int32)
    flo = np.floor(T.y / B).astype(np.int32)
    unit = np.broadcast_to(flo * 4 + bay, (T.N, T.N))
    alb = base(T, rgb('#b3aa9c')) * r.normal(1, 0.018, 16).astype(F)[unit][..., None] * (1 + tone * 1.1)[..., None]
    ag, ai = T.dots(422, 0.017, 0.0022, 0.0058, keep=0.8, jitter=0.95)
    agc = pick(423, ai.max() + 1, ['#8d857a', '#cbc3b5', '#6f6a63', '#a89a86', '#ddd6c9'], None, 0.04)
    tint(alb, agc[ai], (1 - smooth(0.7, 1.1, ag)) * 0.50)
    h = ch * 2 + (1 - smooth(0.5, 1.1, ag)) * 0.0010
    fac = Facade(T, alb, 0.86, h)
    x0, x1, y0, y1 = 0.38, B - 0.38, 0.98, 3.12
    frame, z_rev = '#3a3733', -0.24
    runs = T.noise(424, 0.010, 0.18, 1.0, stretch=(1, 12))
    for f, k, n, lit in lit_plan(425, 4, 4, 0.36, [1, 1, 2, 2, 3]):
        w = n * B
        room = office_room(430 + f * 10 + k, w, 2.8)
        level, eye = r.uniform(0.6, 1.0), (w / 2, -1.6, 9.0)
        for i in range(k, k + n):
            bx, by = i * B, f * B
            q = np.random.default_rng([426, f, i])
            # recessed panel in the spandrel and a chamfered opening
            for sl, X, Y in fac.spans(bx, bx + B, by, by + B):
                u, v = X - bx, Y - by
                d = np.minimum(np.minimum(u - 0.62, B - 0.62 - u), np.minimum(v - 0.20, 0.72 - v))
                fac.h[sl] -= 0.022 * smooth(0, 0.020, d)
                d = np.minimum(np.minimum(u - x0, x1 - u), np.minimum(v - y0, y1 - v))
                fac.h[sl] -= 0.045 * smooth(-0.045, 0.0, d)
            fac.rect(bx + x0, bx + x1, by + y0, by + y1, '#8b8478', 0.85, 0, z_rev + 0.03)
            split = q.choice([0.5, 0.34, 0.66])
            wx0, wx1, wy0, wy1 = bx + x0 + 0.035, bx + x1 - 0.035, by + y0 + 0.03, by + y1 - 0.035
            fac.rect(wx0, wx1, wy0, wy1, frame, 0.42, 0.0, z_rev + 0.02)
            xm, ym = mix(wx0, wx1, split), wy1 - 0.56
            drop = q.choice([0, 0, 0.27, 0.27, 0.5, 0.75, 1.0])
            for c, (a, b, lo, hi) in enumerate(((wx0, xm, wy0, ym), (xm, wx1, wy0, ym), (wx0, xm, ym, wy1), (xm, wx1, ym, wy1))):
                pa, pb, pl, ph = a + 0.032, b - 0.032, lo + 0.032, hi - 0.032
                line = mix(wy1, wy0, drop) + (q.uniform(-0.05, 0.05) if q.random() < 0.4 else 0)
                bc = lin(['#d6d0c2', '#c8c9c6'][int(q.random() < 0.4)])

                def night(X, Y, line=line, bc=bc, lit=lit, room=room, bx0=k * B, by=by, eye=eye, level=level, wy1=wy1):
                    c = soft(room.trace(X - bx0, Y - by - 0.55, eye)) * level
                    bl = smooth(line - 0.01, line + 0.004, Y)[..., None]
                    hue = room.panels[0][4] / max(room.panels[0][4])
                    return mix(c, slats(X, Y, wy1)[..., None] * bc * hue * 0.36 * level, bl)

                def day(X, Y, line=line, bc=bc, lit=lit, room=room, bx0=k * B, by=by, eye=eye, wy1=wy1):
                    c = soft(room.trace(X - bx0, Y - by - 0.55, eye, lights_on=lit, day=0.5)) * 0.42
                    bl = smooth(line - 0.01, line + 0.004, Y)[..., None]
                    return mix(c, slats(X, Y, wy1)[..., None] * bc * 0.66, bl)
                fac.pane(pa, pb, pl, ph, 2000 + f * 100 + i * 10 + c, day, night if lit else None, 0.62, 0.45, 0.07, z_rev, '#66757b', 0.010, 0.006, 0.06)
                # beads around the glass
                for e in ((pa - 0.032, pa, lo, hi), (pb, pb + 0.032, lo, hi), (a, b, pl - 0.032, pl), (a, b, ph, ph + 0.032)):
                    fac.bar(*e, frame, 0.40, z_rev + 0.035, 0.0, 0.006)
            if q.random() < 0.35:
                fac.bar(xm + 0.05, xm + 0.065, ym - 1.0, ym - 0.86, '#a9a9a6', 0.35, z_rev + 0.06, 0.8)
            # sill with a drip edge and a clean weathered top
            fac.rect(bx + x0 - 0.07, bx + x1 + 0.07, by + y0 - 0.075, by + y0, '#c3bbad', 0.8, 0, 0.060)
            fac.rect(bx + x0 - 0.07, bx + x1 + 0.07, by + y0 - 0.085, by + y0 - 0.075, '#4e4a44', 0.9, 0, 0.01)
    # panel joints with sealant: verticals on the pier centre line, horizontals at each floor
    for i in range(4):
        fac.rect(i * B - 0.009, i * B + 0.009, 0, T.MV, '#6d675d', 0.75, 0, -0.012)
        fac.rect(0, T.M, i * B - 0.010, i * B + 0.010, '#6d675d', 0.75, 0, -0.012)
    # rain runs below every sill end and joint
    wall = 1 - fac.glass
    v = T.y % B
    u = np.abs((T.x % B) - B / 2)
    under = np.exp(-np.maximum(y0 - 0.08 - v, 0) / 0.45) * (v < y0 - 0.08)
    ends = np.exp(-((u - (B / 2 - x0 + 0.04)) / 0.085) ** 2)
    run = sat(under * (0.30 + 0.75 * ends) * smooth(-0.6, 1.8, runs) + 0.14 * smooth(0.6, 2.4, runs))
    tint(fac.alb, rgb('#5c564c'), run * 0.50 * wall)
    fac.alb *= (1 + 0.04 * T.noise(427, 0.3, 5.0, 1.6) * wall)[..., None]
    return fac.finish(0.55, 1.0, 0.45, 0.46, 2.2, 0.9)


# ------------------------------------------------------------------------------------------------- homes
def home_room(seed, w):
    r = np.random.default_rng([seed, 3])
    d = r.uniform(3.2, 4.8)
    wall = r.choice(['#d8cbb4', '#c9b79a', '#b9c0b4', '#a9b4bd', '#d9c0ad', '#c77f5a', '#8fa08c', '#e0d8c8'])
    room = Room(0, w, 2.7, d, wall, r.choice(['#8a6a48', '#6d5238', '#9c8262']), '#ece7dc', r.choice([wall, wall, '#7d8f94', '#a9674d']))
    tone = r.choice([WARM, WARM, WARM, '#ffc98a', NEUTRAL, '#9fbcff'], p=[.22, .22, .2, .16, .14, .06])
    cx, cz = w / 2 + r.uniform(-0.3, 0.3), d * r.uniform(0.35, 0.6)
    room.light(cx, 2.05, cz, tone, 2.6)
    if r.random() < 0.6:
        room.box(cx - 0.006, cx + 0.006, 2.25, 2.7, cz, cz + 0.01, '#2a2622')
        room.box(cx - 0.22, cx + 0.22, 1.98, 2.25, cz - 0.2, cz + 0.2, '#f3e6cc', to_srgb(lin(tone) * 0.95))
    else:
        room.panel(cx - 0.22, cx + 0.22, cz - 0.22, cz + 0.22, tone, 1.2)
    a = r.uniform(0.1, w * 0.45)
    if r.random() < 0.6:
        room.box(a, a + 0.95, 0, 2.0, d - 0.34, d, '#6e4f35', None,
                 lambda px, py, z, fn=shelf_wall(seed, 0.05, 2.0, 0.33, (0.02, 0.05), '#5b4230', ['#a33d2e', '#2f5570', '#d7c49a', '#3b5b41', '#c98d3a', '#e3ddd0']): fn(px, py))
    else:
        room.box(a, a + 0.8, 1.35, 1.95, d - 0.03, d, r.choice(['#2f4c5b', '#b8603f', '#d9c27c', '#e7e3da']))
        room.box(a - 0.1, a + 1.5, 0, 0.85, d - 1.0, d - 0.1, r.choice(['#5f6b73', '#8a4b3b', '#b7a88c', '#4f5f4a']))
    if r.random() < 0.45:
        room.card(r.uniform(0.9, 1.9), plant(r.uniform(0.5, w - 0.5), 0.0, r.uniform(0.8, 1.2), seed))
    if r.random() < 0.18:
        room.card(r.uniform(2.0, 2.8), person(r.uniform(0.5, w - 0.5), 0, r.uniform(1.6, 1.84), r.choice(['#7a3f3a', '#b9b4a6', '#3d566b', '#8c8f5a']), '#2c2f38'))
    room.cards.sort(key=lambda c: -c[0])
    room.ambient = lin(tone) * 0.10
    return room


def facade_resi(T):
    """Rendered apartment block: balconied French windows alternate with shuttered casements."""
    B = 3.25
    r = np.random.default_rng(440)
    grain = T.noise(441, 0.007, 0.022, 0.4)
    lump = T.noise(442, 0.02, 0.25, 1.1)
    cloud = T.noise(443, 0.4, 5.0, 1.6)
    runs = T.noise(444, 0.010, 0.22, 1.0, stretch=(1, 14))
    alb = base(T, rgb('#c4ae90')) * (1 + 0.016 * grain + 0.020 * lump + 0.034 * cloud)[..., None]
    # rain runs belong to the render: applied before trim, joinery and ironwork go on
    foot = (T.y % B) / B
    tint(alb, rgb('#7a6a54'), 0.15 * smooth(0.6, 2.6, runs) + 0.24 * np.exp(-(1 - foot) * B / 0.35) * smooth(-0.6, 1.5, runs) + 0.10 * np.exp(-foot * B / 0.25))
    fac = Facade(T, alb, 0.90, grain * 0.0006 + lump * 0.0010)
    trim, iron = '#d9d2c3', '#1f2123'
    # string course at every floor line
    for f in range(4):
        fac.rect(0, T.M, f * B - 0.085, f * B + 0.055, trim, 0.82, 0, 0.040)
        fac.rect(0, T.M, f * B + 0.020, f * B + 0.055, trim, 0.82, 0, 0.065)
        fac.rect(0, T.M, f * B - 0.095, f * B - 0.085, '#7d7262', 0.9, 0, 0.0)
    lit = np.zeros(16, bool)
    lit[r.permutation(16)[:6]] = True
    shut = [('#5e6f64', '#55665c'), ('#5e6f64', '#55665c')]

    def window(x0, x1, y0, y1, seed, on, cols, bars, room, ox, oy, z):
        """Painted timber casements with curtains; `cols` leaves, `bars` = heights of glazing bars."""
        q = np.random.default_rng([seed, 9])
        fr = '#e4dfd3'
        fac.rect(x0, x1, y0, y1, fr, 0.55, 0, z + 0.02)
        cc = lin(q.choice(['#e8e2d4', '#d9cfba', '#b9c3c4', '#cf9f86', '#8fa19a', '#efe9dc', '#c9b2c0']))
        style = q.choice(['open', 'half', 'shut', 'sheer', 'none'], p=[.30, .24, .13, .22, .11])
        wide = {'open': 0.17, 'half': 0.33, 'shut': 0.52, 'sheer': 0.16, 'none': 0.0}[style]
        wl, wr = wide * q.uniform(0.75, 1.2), wide * q.uniform(0.75, 1.2)
        mid, W = (x0 + x1) / 2, x1 - x0
        level = q.uniform(0.55, 1.0)

        def cloth(X, Y):
            u = (X - x0) / W
            swing = 0.02 * np.sin(Y * 2.1 + seed)
            m = np.maximum(smooth(wl + swing + 0.008, wl + swing - 0.008, u), smooth(1 - wr - swing - 0.008, 1 - wr - swing + 0.008, u))
            sheer = 0.55 if style == 'sheer' else 0.0
            return np.broadcast_to(np.maximum(m, sheer), np.broadcast_shapes(X.shape, Y.shape)), pleats(X, seed)

        def night(X, Y):
            m, p = cloth(X, Y)
            c = soft(room.trace(X - ox, Y - oy, (1.5, -1.0, 8.0)))
            glow = lin(NEUTRAL if room.lights[0][3][2] > room.lights[0][3][0] * 0.7 else WARM)
            return mix(c, cc * glow * (0.46 * p)[..., None], m[..., None]) * level

        def day(X, Y):
            m, p = cloth(X, Y)
            c = room.trace(X - ox, Y - oy, (1.5, -1.0, 8.0), lights_on=False, day=0.40) * 0.42
            return mix(c, cc * (0.62 * p)[..., None], m[..., None])
        lw = (x1 - x0 - 0.05) / cols
        for c in range(cols):
            a, b = x0 + 0.025 + c * lw, x0 + 0.025 + (c + 1) * lw
            fac.bar(a + 0.003, b - 0.003, y0 + 0.025, y1 - 0.025, fr, 0.5, z + 0.022, 0, 0.008)
            ys = [y0 + 0.085, *bars, y1 - 0.08]
            for k in range(len(ys) - 1):
                g0, g1 = ys[k] + (0.013 if k else 0), ys[k + 1] - (0.013 if k < len(ys) - 2 else 0)
                fac.pane(a + 0.055, b - 0.055, g0, g1, seed * 10 + c * 4 + k, day, night if on else None, 0.74, 0.30, 0.07, z, '#5c6a70', 0.012, 0.004, 0.05)
        fac.bar(mid + 0.012, mid + 0.024, y0 + (y1 - y0) * 0.42, y0 + (y1 - y0) * 0.42 + 0.11, '#8f8a7c', 0.3, z + 0.05, 0.7)

    for f in range(4):
        for i in range(4):
            bx, by, k = i * B, f * B, f * 4 + i
            q = np.random.default_rng([445, f, i])
            c = bx + B / 2
            room = home_room(450 + k, 3.0)
            if i % 2 == 0:
                x0, x1, y0, y1 = c - 0.80, c + 0.80, by + 0.10, by + 2.46
                fac.rect(x0 - 0.13, x1 + 0.13, by + 0.06, y1 + 0.13, trim, 0.8, 0, 0.022)
                fac.rect(x0 - 0.13, x1 + 0.13, y1 + 0.13, y1 + 0.19, trim, 0.8, 0, 0.050)
                fac.rect(x0, x1, y0, y1, '#a89c88', 0.85, 0, -0.14)
                window(x0 + 0.01, x1 - 0.01, y0, y1 - 0.01, 500 + k, lit[k], 2, [by + 0.80, by + 1.95], room, bx + 0.12, by + 0.05, -0.16)
            else:
                x0, x1, y0, y1 = c - 0.62, c + 0.62, by + 0.92, by + 2.46
                fac.rect(x0 - 0.12, x1 + 0.12, y0, y1 + 0.12, trim, 0.8, 0, 0.022)
                fac.rect(x0 - 0.12, x1 + 0.12, y1 + 0.12, y1 + 0.17, trim, 0.8, 0, 0.050)
                fac.rect(x0, x1, y0, y1, '#a89c88', 0.85, 0, -0.14)
                window(x0 + 0.01, x1 - 0.01, y0 + 0.01, y1 - 0.01, 500 + k, lit[k], 2, [by + 1.98], room, bx + 0.12, by + 0.05, -0.16)
                fac.rect(x0 - 0.17, x1 + 0.17, y0 - 0.065, y0, trim, 0.75, 0, 0.075)
                fac.rect(x0 - 0.17, x1 + 0.17, y0 - 0.074, y0 - 0.065, '#6e6454', 0.9, 0, 0.0)
                # louvred shutters folded back; one pair is pulled to
                sw = 0.60
                ajar = 0.0 if q.random() < 0.8 else 0.16
                for sx0 in (x0 - 0.13 - sw + ajar, x1 + 0.13 - ajar):
                    col = rgb(shut[i // 2][0]) * q.normal(1, 0.03)
                    fac.bar(sx0, sx0 + sw, y0 - 0.02, y1 + 0.02, col, 0.62, 0.030, 0, 0.008)
                    for p0, p1 in ((y0 + 0.05, (y0 + y1) / 2 - 0.035), ((y0 + y1) / 2 + 0.035, y1 - 0.05)):
                        for sl, X, Y in fac.spans(sx0 + 0.055, sx0 + sw - 0.055, p0, p1):
                            a = fac.cover(X, Y, sx0 + 0.055, sx0 + sw - 0.055, p0, p1)
                            t = ((Y - p0) / 0.036) % 1
                            fac.put(sl, a, col * (0.55 + 0.5 * smooth(0.0, 0.5, t) - 0.18 * smooth(0.75, 1, t))[..., None], 0.62, 0, 0.012 + 0.018 * (1 - t))
                if q.random() < 0.45:
                    bw = 0.48
                    fac.bar(c - bw, c + bw, y0 - 0.01, y0 + 0.17, '#7a4a35', 0.8, 0.16, 0, 0.01)
                    gg = np.random.default_rng([446, k])
                    for _ in range(420):
                        px, py = c + gg.uniform(-bw, bw), y0 + 0.17 + abs(gg.normal(0, 0.075))
                        rr = gg.uniform(0.010, 0.026)
                        co = gg.choice(['#4c6a34', '#5d7d3c', '#3f5a2d', '#6b8a45', '#c23c45', '#d8737c', '#e8d6cf'], p=[.25, .22, .2, .13, .09, .07, .04])
                        for sl, X, Y in fac.spans(px - rr, px + rr, py - rr, py + rr):
                            e = np.hypot(X - px, (Y - py) * gg.uniform(0.9, 1.5)) / rr
                            fac.put(sl, smooth(1.05, 0.85, e), rgb(co) * gg.uniform(0.75, 1.15) * (1.05 - 0.3 * e[..., None] ** 2), 0.7, 0, 0.17 + 0.02 * (1 - e * e))
                elif q.random() < 0.3:
                    # condenser unit on brackets under the window
                    ax, ay = c - 0.40, by + 0.20
                    fac.bar(ax, ax + 0.80, ay, ay + 0.56, '#cfccc3', 0.55, 0.30, 0, 0.015)
                    for sl, X, Y in fac.spans(ax + 0.05, ax + 0.51, ay + 0.05, ay + 0.51):
                        d = np.hypot(X - ax - 0.28, Y - ay - 0.28)
                        g = 0.45 + 0.55 * smooth(0.35, 0.65, np.abs((d / 0.022) % 1 - 0.5) * 2)
                        fac.put(sl, smooth(0.225, 0.218, d), rgb('#6f6e6a') * g[..., None], 0.6, 0, 0.29 + 0.008 * g)

    # balconies last: slab, brackets, iron railing in front of the doors
    for f in range(4):
        for i in (0, 2):
            c, by = i * B + B / 2, f * B
            w = 1.32
            fac.bar(c - w, c + w, by - 0.10, by + 0.07, '#cbc3b3', 0.8, 0.62, 0, 0.012)
            fac.rect(c - w, c + w, by - 0.105, by - 0.085, '#8f8674', 0.9, 0, 0.60)
            for sx in (-0.95, 0.95):
                for sl, X, Y in fac.spans(c + sx - 0.07, c + sx + 0.07, by - 0.40, by - 0.10):
                    t = (Y - by + 0.40) / 0.30
                    fac.put(sl, fac.cover(X, Y, c + sx - 0.07, c + sx + 0.07, by - 0.40, by - 0.10), rgb('#cbc3b3'), 0.8, 0, 0.03 + 0.42 * sat(t) ** 1.6)
            z = 0.60
            fac.casts = False
            for k in range(23):
                x = c - w + 0.05 + k * (2 * w - 0.10) / 22
                fac.bar(x - 0.0075, x + 0.0075, by + 0.07, by + 1.03, iron, 0.45, z, 0.3, 0.006)
                if k % 2 == 1 and k < 22:
                    for sl, X, Y in fac.spans(x - 0.05, x + 0.05, by + 0.60, by + 0.72):
                        e = np.abs(np.hypot((X - x), (Y - by - 0.66) * 0.9) - 0.040)
                        fac.put(sl, smooth(0.0085, 0.0045, e), rgb(iron), 0.45, 0.3, z + 0.006)
            for y, t in ((by + 1.02, 0.045), (by + 0.14, 0.022), (by + 0.86, 0.018)):
                fac.bar(c - w, c + w, y, y + t, iron, 0.42, z + 0.01, 0.3, 0.008)
            fac.casts = True
    fac.alb *= (1 + 0.022 * T.noise(447, 0.05, 1.5, 1.4) * (1 - fac.glass))[..., None]
    return fac.finish(0.75, 1.0, 0.55, 0.42, 2.0, 0.75)


# ------------------------------------------------------------------------------------------------- shops
FONTS = '/System/Library/Fonts/Supplemental/'


def facade_shop(T):
    """Four invented shops, one per 3.5 m bay, 4.5 m tall: stallriser, glazing, fascia with lettering, cornice."""
    B, H = 3.5, 4.5
    tone, ch, _ = concrete_skin(T, 480, 0.004)
    alb = base(T, rgb('#b5aa98')) * (1 + tone * 1.2 + 0.03 * T.noise(481, 0.2, 3, 1.5))[..., None]
    fac = Facade(T, alb, 0.85, ch * 2)
    # stone piers and the band above the fascias
    for i in range(4):
        fac.rect(i * B - 0.19, i * B + 0.19, 0, 3.98, None, None, None, None, 0.045)
        for y in np.arange(0.62, 3.9, 0.55):
            fac.rect(i * B - 0.19, i * B + 0.19, y - 0.005, y + 0.005, '#6d6558', 0.9, 0, 0.030)
        fac.rect(i * B - 0.23, i * B + 0.23, 0, 0.42, None, None, None, None, 0.03)
        fac.rect(i * B - 0.23, i * B + 0.23, 3.80, 3.98, None, None, None, None, 0.03)
    shops = [
        dict(name='CAFFE TORVI', font=FONTS + 'Futura.ttc', track=1, paint='#27443a', ink='#d9b36a', door=1, awning=('#2d5145', '#e9e2d0'), lit=1.0, kind='cafe'),
        dict(name='Bramblewick Books', font=FONTS + 'Baskerville.ttc', track=0, paint='#22344f', ink='#e6cf98', door=0, awning=None, lit=0.0, kind='books'),
        dict(name='PETAL & STEM', font=FONTS + 'Didot.ttc', track=1, paint='#d8d0c2', ink='#3c4a3a', door=1, awning=('#a8483f', '#efe7d8'), lit=0.75, kind='flowers'),
        dict(name='NORVANE', font=FONTS + 'DIN Condensed Bold.ttf', track=2, paint='#1d1e20', ink='#f4f4f0', door=0, awning=None, lit=1.0, kind='fashion'),
    ]
    for i, sh in enumerate(shops):
        bx = i * B
        q = np.random.default_rng([482, i])
        x0, x1 = bx + 0.20, bx + B - 0.20
        paint = rgb(sh['paint'])
        grain = T.noise(483 + i, 0.004, 0.10, 0.8, stretch=(8, 1))
        # joinery carcass
        for sl, X, Y in fac.spans(x0, x1, 0.0, 3.98):
            fac.put(sl, fac.cover(X, Y, x0, x1, 0.0, 3.98), paint * (1 + 0.013 * grain[sl])[..., None], 0.42, 0, 0.0)
        fac.rect(x0, x1, 0, 0.13, '#55524d', 0.8, 0, 0.02)
        dw = 0.98
        dx0 = x1 - 0.10 - dw if sh['door'] else x0 + 0.10
        gx0, gx1 = (x0 + 0.10, dx0 - 0.09) if sh['door'] else (dx0 + dw + 0.09, x1 - 0.10)
        sill, head, trans = 0.56, 2.52, 3.02
        # stallriser with fielded panels
        n = 2
        for p in range(n):
            a, b = mix(gx0, gx1, p / n) + 0.04, mix(gx0, gx1, (p + 1) / n) - 0.04
            for sl, X, Y in fac.spans(a, b, 0.19, sill - 0.09):
                d = np.minimum(np.minimum(X - a, b - X), np.minimum(Y - 0.19, sill - 0.09 - Y))
                fac.h[sl] -= 0.014 * smooth(0, 0.012, d) - 0.012 * smooth(0.035, 0.065, d)
        fac.bar(gx0 - 0.05, gx1 + 0.05, sill - 0.055, sill, paint * 1.1, 0.4, 0.050, 0, 0.01)

        room = shop_room(sh['kind'], 490 + i, B - 0.4)
        ox = x0
        eye = (1.55, 1.62, 4.6)
        lit = sh['lit']

        def night(X, Y, room=room, ox=ox, eye=eye, lit=lit):
            return soft(room.trace(X - ox, Y - 0.12, eye)) * (0.92 * lit if lit else 0.05)

        def day(X, Y, room=room, ox=ox, eye=eye):
            return soft(room.trace(X - ox, Y - 0.12, eye, day=0.35)) * 0.46

        def glazed(a, b, lo, hi, seed, fr=0.045, z=-0.05):
            fac.rect(a, b, lo, hi, paint * 0.9, 0.42, 0, z + 0.02)
            for e in ((a, a + fr, lo, hi), (b - fr, b, lo, hi), (a, b, lo, lo + fr), (a, b, hi - fr, hi)):
                fac.bar(*e, paint * 1.05, 0.40, z + 0.055, 0, 0.008)
            fac.pane(a + fr, b - fr, lo + fr, hi - fr, seed, day, night, 0.88, 0.16, 0.05, z, '#5d676a', 0.008, 0.004, 0.03)
        glazed(gx0, gx1, sill, head, 6000 + i * 10)
        for p in range(3):
            glazed(mix(gx0, gx1, p / 3), mix(gx0, gx1, (p + 1) / 3), head + 0.05, trans, 6001 + i * 10 + p, 0.032)
        # recessed door with kick plate, pull handle and a toplight
        fac.rect(dx0 - 0.03, dx0 + dw + 0.03, 0.13, trans, paint * 0.55, 0.6, 0, -0.16)
        glazed(dx0, dx0 + dw, 0.15, 2.32, 6005 + i * 10, 0.095, -0.17)
        fac.bar(dx0 + 0.088, dx0 + dw - 0.088, 0.24, 0.44, '#8f7443' if i % 2 == 0 else '#84878a', 0.36, -0.12, 0.9, 0.004)
        hx = dx0 + 0.052 if sh['door'] else dx0 + dw - 0.062
        fac.bar(hx - 0.013, hx + 0.013, 0.92, 1.38, '#c2a05c' if i % 2 == 0 else '#c9cbcc', 0.25, -0.05, 0.95, 0.012)
        glazed(dx0, dx0 + dw, 2.38, trans, 6006 + i * 10, 0.05, -0.17)
        # opening hours card and a small sign hanging inside the door
        cx, cy = dx0 + dw / 2, 1.52
        fac.rect(cx - 0.13, cx + 0.13, cy, cy + 0.11, '#efe9da', 0.6, 0, -0.165)
        stamp(fac, 'OPEN' if lit else 'CLOSED', FONTS + 'Arial Bold.ttf', cx, cy + 0.055, 0.20, 0.060, '#a33a30' if not lit else '#2f6b4a', 0.6, glow=0)

        # fascia board, lettering, cornice
        fac.bar(x0, x1, 3.10, 3.80, paint, 0.38, 0.060, 0, 0.012)
        for sl, X, Y in fac.spans(x0 + 0.06, x1 - 0.06, 3.15, 3.75):
            d = np.minimum(np.minimum(X - x0 - 0.06, x1 - 0.06 - X), np.minimum(Y - 3.15, 3.75 - Y))
            fac.h[sl] -= 0.010 * smooth(0, 0.010, d)
        lh = 0.30 if sh['kind'] != 'books' else 0.36
        stamp(fac, sh['name'], sh['font'], bx + B / 2, 3.45, 2.75, lh, sh['ink'], 0.30, sh['track'], raise_=0.022,
              glow=0.9 if sh['kind'] == 'fashion' else 0.30 if lit else 0.12, metal=0.75 if sh['ink'].startswith('#d') else 0.0)
        for k, (lo, hi, z) in enumerate(((3.80, 3.86, 0.09), (3.86, 3.93, 0.14), (3.93, 3.98, 0.19))):
            fac.bar(x0 - 0.02, x1 + 0.02, lo, hi, paint * (1.1 - 0.05 * k), 0.42, z, 0, 0.012)
        # swan-neck lamps wash the fascia at night
        if sh['kind'] in ('cafe', 'books', 'flowers'):
            for p in (0.2, 0.5, 0.8):
                lx = mix(x0, x1, p)
                fac.bar(lx - 0.010, lx + 0.010, 3.70, 3.98, '#2a2a2a', 0.4, 0.30, 0.5, 0.01)
                fac.bar(lx - 0.075, lx + 0.075, 3.66, 3.74, '#2a2a2a', 0.4, 0.34, 0.5, 0.02)
                if lit:
                    for sl, X, Y in fac.spans(lx - 0.6, lx + 0.6, 3.10, 3.66):
                        g = np.exp(-((X - lx) / (0.12 + (3.66 - Y) * 0.55)) ** 2) / (1 + ((3.68 - Y) / 0.22) ** 2) * smooth(3.10, 3.14, Y) * smooth(3.67, 3.64, Y)
                        fac.emis[sl] += g[..., None] * to_linear(fac.alb[sl]) * lin(WARM) * 2.4 + (g ** 6)[..., None] * lin(WARM) * 0.15
        if sh['awning']:
            awning(fac, x0 - 0.02, x1 + 0.02, 2.40, 3.10, [rgb(c) for c in sh['awning']], lit, 484 + i)
        elif sh['kind'] == 'fashion':
            fac.bar(gx0 + 0.3, gx1 - 0.3, 2.60, 2.62, '#e9e9e4', 0.4, 0.0, 0, 0.002)
    grime = T.noise(488, 0.02, 0.6, 1.2, stretch=(1, 3))
    low = np.exp(-T.y / 0.28)
    tint(fac.alb, rgb('#3e3a34'), sat(low * (0.30 + 0.14 * grime)) * (1 - fac.glass * 0.6))
    return fac.finish(0.60, 1.0, 0.5, 0.50, 2.0, 0.75)


def stamp(fac, text, font, cx, cy, w, h, col, rough, track=0, raise_=0.0, glow=0.0, metal=0.0):
    T = fac.T
    m = letters(text, font, w, h, T, track)
    j0, i0 = round((cy - h / 2) / T.py), round((cx - w / 2) / T.px)
    sl = (slice(j0, j0 + m.shape[0]), slice(i0, i0 + m.shape[1]))
    z = fac.h[sl] + raise_
    fac.put(sl, m, col, rough, metal, z)
    if glow:
        fac.emis[sl] += m[..., None] * lin(col) * glow


def awning(fac, x0, x1, y0, y1, cols, lit, seed):
    """Canvas sloping out from under the fascia, with a scalloped valance."""
    T = fac.T
    n = 11
    val = 0.20
    sag = T.noise(seed + 50, 0.10, 0.9, 1.9, stretch=(1, 3))
    weave = T.noise(seed + 60, 0.006, 0.05, 0.7)
    for sl, X, Y in fac.spans(x0, x1, y0 - val, y1):
        u = (X - x0) / (x1 - x0) * n
        k = np.floor(u)
        scallop = 0.045 * (1 - (2 * (u - k) - 1) ** 2)
        a = fac.cover(X, Y, x0, x1, y0 - val, y1) * smooth(-0.004, 0.004, Y - (y0 - val + 0.045 - scallop))
        stripe = np.broadcast_to((k % 2)[..., None], (*a.shape, 1))
        slope = sat((y1 - Y) / (y1 - y0))
        front = Y < y0
        shade = np.where(front, 0.80, 1.0 + 0.018 * sag[sl]) * (1 + 0.012 * weave[sl]) * (1 - 0.10 * slope) * (1 - 0.18 * np.exp(-np.abs(Y - y0) / 0.012)) * (1 - 0.10 * smooth(0.46, 0.5, np.abs(u - k - 0.5)))
        c = mix(cols[0], cols[1], stripe) * shade[..., None]
        z = np.where(front, 0.80, 0.08 + 0.72 * slope + 0.004 * sag[sl])
        fac.put(sl, a, c.astype(F), 0.88, 0, z.astype(F))
        if lit:
            fac.emis[sl] += (a * np.where(front, 0.05, 0.09 * (0.4 + slope)))[..., None] * to_linear(c.astype(F)) * lin(WARM) * lit * 1.6


def shop_room(kind, seed, w):
    r = np.random.default_rng([seed, 4])
    if kind == 'cafe':
        rm = Room(0, w, 3.0, 5.5, '#b98a5e', '#6b4b33', '#3b332c', '#5b6f63')
        rm.back_fn = shelf_wall(seed, 1.35, 2.35, 0.33, (0.075, 0.115), '#4c5f54', ['#e8dcc3', '#9a5a36', '#c9a15a', '#eee8dc', '#5b4230', '#9db0a2'], 0.72)
        rm.box(0.1, w - 0.9, 0, 1.08, 3.6, 4.3, '#7a5233', None, lambda px, py, z: np.where((np.abs(((px + 9) / 0.11) % 1 - 0.5) > 0.46)[..., None], lin('#4c321f'), lin('#8a5e3b')).astype(F))
        rm.box(0.05, w - 0.85, 1.08, 1.13, 3.5, 4.35, '#d9d2c4')
        rm.box(0.5, 1.15, 1.13, 1.55, 3.7, 4.1, '#c7c9ca')
        rm.box(1.5, 2.1, 1.13, 1.45, 3.65, 4.0, '#e9c98f', '#8a6a3a')
        for x in (0.45, 1.45):
            rm.box(x, x + 0.62, 0.71, 0.75, 1.0, 1.6, '#a87a4f')
            rm.box(x + 0.28, x + 0.34, 0, 0.71, 1.27, 1.33, '#26231f')
            rm.box(x + 0.10, x + 0.18, 0.75, 0.84, 1.2, 1.28, '#f1ede4')
            rm.box(x - 0.25, x + 0.05, 0.44, 0.47, 1.1, 1.45, '#33302b')
            rm.box(x - 0.25, x - 0.22, 0.44, 0.90, 1.1, 1.45, '#33302b')
        for x in (0.5, 1.25, 2.0, 2.7):
            z = 2.4 if x != 1.25 else 1.7
            rm.box(x - 0.004, x + 0.004, 2.25, 3.0, z, z + 0.01, '#111111')
            rm.box(x - 0.13, x + 0.13, 2.02, 2.22, z - 0.12, z + 0.12, '#f2c98a', '#ffdba0')
            rm.light(x, 1.95, z, WARM, 0.95)
        rm.card(4.4, person(1.35, 0, 1.76, '#2f3a34', '#22242a'))
        rm.card(2.9, person(0.55, 0, 1.68, '#8c3f33', '#2a3342'))
        rm.card(0.6, plant(2.75, 0.0, 1.35, seed))
        rm.cards.sort(key=lambda c: -c[0])
        rm.light(w / 2, 2.6, 4.7, WARM, 1.6)
    elif kind == 'books':
        cols = ['#8e2f2a', '#284b63', '#d9c79e', '#3a5a40', '#c98d2b', '#e6dfd0', '#4b3a55', '#a8593a', '#1f2a36']
        rm = Room(0, w, 3.0, 3.6, '#7b5a3c', '#6e5135', '#d8cfbe')
        rm.back_fn = shelf_wall(seed, 0.12, 2.75, 0.325, (0.018, 0.048), '#4a3524', cols, 0.96, '#6a4a2e')
        for x in np.arange(0.12, w - 0.5, 0.42):
            y = 0.62
            for k in range(int(r.integers(2, 6))):
                t = r.uniform(0.02, 0.045)
                rm.box(x + r.uniform(0, 0.03), x + r.uniform(0.24, 0.30), y, y + t, 0.35, 0.58, r.choice(cols))
                y += t
            if r.random() < 0.75:
                c = r.choice(cols)
                rm.box(x + 0.03, x + 0.21, y, y + 0.27, 0.45, 0.47, c, None,
                       lambda px, py, z, c=lin(c), y=y, x=x: np.where(((np.abs(py - y - 0.18) < 0.022) & (np.abs(px - x - 0.12) < 0.065))[..., None], lin('#efe6cf'), c).astype(F))
        rm.box(0, w, 0.58, 0.62, 0.05, 0.75, '#8b6844')
        rm.box(0, w, 0, 0.58, 0.70, 0.75, '#5b422c')
        for x in (0.7, 1.6, 2.5):
            rm.light(x, 2.6, 1.6, WARM, 1.6)
            rm.box(x - 0.05, x + 0.05, 2.7, 2.95, 1.55, 1.65, '#222222', '#ffd9a0')
    elif kind == 'flowers':
        rm = Room(0, w, 3.0, 4.2, '#dfe3d6', '#8c8a83', '#f0eee6', '#9fb29a')
        rm.back_fn = shelf_wall(seed, 0.5, 2.5, 0.48, (0.10, 0.22), '#a9b8a2', ['#6e8f55', '#4f7440', '#8aa56a', '#d98a93', '#e8d9c4', '#c96a4a'], 0.85, '#8a7a60')

        pals = [['#d9455f', '#f0a3b0', '#b8324a'], ['#f2c230', '#f6e3a0', '#e8a92a'], ['#8e5bb0', '#c9a8dc', '#6b4a96'],
                ['#f4efe6', '#e6d3c0', '#f2d9dc'], ['#e8743b', '#f2b36b', '#c9502f']]
        for j, x in enumerate(np.linspace(0.50, w - 0.50, 6)):
            rm.card(1.15 + 0.1 * (j % 2), bunch(x, 1.05, 0.36, 0.62, seed + 20 + j, pals[(j + 2) % 5]))
        for j, x in enumerate(np.linspace(0.36, w - 0.36, 6)):
            rm.card(0.55 - 0.06 * (j % 2), bunch(x, 0.80, 0.34, 0.42, seed + j, pals[j % 5]))
        # stepped timber stand carrying the buckets
        rm.box(0.12, w - 0.12, 0.735, 0.77, 1.00, 1.42, '#a5835c')
        rm.box(0.12, w - 0.12, 0.485, 0.52, 0.36, 0.72, '#a5835c')
        for x in (0.14, w / 2, w - 0.18):
            rm.box(x, x + 0.05, 0, 0.485, 0.42, 0.47, '#86683f')
        rm.cards.sort(key=lambda c: -c[0])
        for x in (0.6, 1.6, 2.6):
            rm.panel(x - 0.3, x + 0.3, 1.2, 1.5, NEUTRAL, 1.25)
        rm.light(w / 2, 2.6, 3.0, NEUTRAL, 1.6)
    else:
        rm = Room(0, w, 3.1, 5.0, '#d9d7d2', '#a9a39a', '#f1f0ec', '#c9c5bd')
        rm.box(0.2, w - 0.2, 1.75, 1.78, 4.0, 4.05, '#3a3a3c')
        hang = np.array([lin(c) for c in ['#2b2f3a', '#8c8f94', '#d9d3c5', '#a33c32', '#4f5e52', '#1d1e20', '#c7a98a']])

        def rail(px, py, z):
            k = np.floor(px / 0.055).astype(int)
            return (hang[(k * 7) % 11 % 7] * (0.7 + 0.45 * np.sin(px / 0.055 * np.pi)[..., None] ** 2)).astype(F)
        rm.box(0.35, w - 0.6, 0.75, 1.74, 3.9, 4.15, '#333333', None, rail)
        rm.box(1.9, 2.7, 0, 0.9, 2.6, 3.2, '#b99a78')
        for x in (0.45, 1.05, 1.75):
            rm.box(x - 0.25, x + 0.25, 0.44, 0.52, 0.55, 0.95, '#f3f2ee')
        looks = [('#1f2330', '#1b1c1f'), ('#c9b79c', '#5b6470'), ('#8a2f2b', '#e2ddd2')]
        for (a, b), x in zip(looks, (0.45, 1.05, 1.75)):
            rm.card(0.75, person(x, 0.52, 1.78, a, b, '#e9e5dd', '#e9e5dd', dim=1.0, edge=0.003, dress=x == 1.75))
        for x in (0.45, 1.1, 1.75, 2.5):
            rm.panel(x - 0.05, x + 0.05, 0.9, 1.0, NEUTRAL, 1.7)
        for z in (2.0, 3.2, 4.4):
            rm.panel(0.4, w - 0.4, z, z + 0.04, NEUTRAL, 1.8)
    return rm
