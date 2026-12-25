"""
Generate one or more PBR texture sets.

  blender -b --python-exit-code 1 -P blender/textures/gen.py -- --set asphalt[,brick,...|all] --res 4096 --out <work dir>

Writes <out>/<4k|2k|1k>/<set>_{albedo,normal,orm[,emissive]}.rgba (raw RGBA8, first row = V 0 = bottom of the picture, which is
what an unflipped KTX2 texture needs under three.js UVs), a PNG preview beside each and <out>/meta/<set>.json.
A 4096 run also writes the 2048 set, filtered from the 4K maps. tools/encode_textures.mjs turns all this into KTX2.
"""
import argparse, json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import OpenImageIO as oiio
import ground, wall, facade
from lib import F, Tile, half, to_linear, to_srgb

SETS = {  # name: (function, metres, metres V)
    'asphalt': (ground.asphalt, 4, None), 'sidewalk': (ground.sidewalk, 4, None), 'concrete': (ground.concrete, 4, None),
    'grass': (ground.grass, 4, None), 'gravel': (ground.gravel, 3, None), 'roof': (ground.roof, 6, None),
    'brick': (wall.brick, 3, None), 'stucco': (wall.stucco, 4, None), 'stone': (wall.stone, 3, None),
    'metal_panel': (wall.metal_panel, 4, None), 'bark': (wall.bark, 1.5, None),
    'facade_glass': (facade.facade_glass, 14, None), 'facade_office': (facade.facade_office, 14, None),
    'facade_resi': (facade.facade_resi, 13, None), 'facade_shop': (facade.facade_shop, 14, 4.5),
}
TANGLED = ('grass', 'gravel', 'bark')
FOLDER = {4096: '4k', 2048: '2k', 1024: '1k'}


def png(path, a):
    a = np.ascontiguousarray(a[::-1, :, :3])
    out = oiio.ImageOutput.create(path)
    out.open(path, oiio.ImageSpec(a.shape[1], a.shape[0], 3, 'uint8'))
    out.write_image(a)
    out.close()


def write(out, name, res, maps):
    d = os.path.join(out, FOLDER[res])
    os.makedirs(d, exist_ok=True)
    for kind, a in maps.items():
        rgba = np.full((res, res, 4), 255, np.uint8)
        # one 8-bit step of a normal turns a mirror reflection by almost a degree, so dither instead of rounding
        off = np.random.default_rng(1).random(a.shape, F) if kind == 'normal' else 0.5
        rgba[..., :3] = np.clip(a * 255 + off, 0, 255)
        rgba.tofile(os.path.join(d, f'{name}_{kind}.rgba'))
        png(os.path.join(d, f'{name}_{kind}.png'), rgba)


def build(name, res, out):
    fn, m, mv = SETS[name]
    t0 = time.time()
    T = Tile(res, m, mv)
    s = fn(T)
    one = np.ones((res, res), F)
    alb = np.clip(s['albedo'], 0, 1)
    rough = np.clip(s['rough'] * one, 0.04, 1)
    # Tangled sets already carry most of their occlusion in the albedo. Halving it here avoids counting it twice and keeps
    # ETC1S, whose channels share one brightness offset per block, from dragging the roughness along with it.
    ao = 0.5 + 0.5 * s['ao'] if name in TANGLED else s['ao']
    orm = np.stack([np.clip(ao, 0, 1), rough, np.clip(s['metal'] * one, 0, 1) if s['metal'] is not None else one * 0], -1)
    n = s['normal']
    maps = dict(albedo=alb, normal=n * 0.5 + 0.5, orm=orm)
    if 'emissive' in s:
        maps['emissive'] = np.clip(s['emissive'], 0, 1)
    write(out, name, res, maps)
    if res == 4096:
        lo = dict(albedo=to_srgb(half(to_linear(alb))), orm=half(orm))
        nn = half(n)
        lo['normal'] = nn / np.linalg.norm(nn, axis=-1, keepdims=True) * 0.5 + 0.5
        if 'emissive' in maps:
            lo['emissive'] = to_srgb(half(to_linear(maps['emissive'])))
        write(out, name, 2048, lo)
    avg = to_srgb(to_linear(alb[::4, ::4]).mean((0, 1)))
    meta = dict(metres=m, albedo='#' + ''.join(f'{int(round(c * 255)):02x}' for c in avg), roughness=round(float(rough.mean()), 3))
    if 'emissive' in maps:
        meta['emissive'] = True
    if mv:
        meta['metresV'] = mv
    os.makedirs(os.path.join(out, 'meta'), exist_ok=True)
    with open(os.path.join(out, 'meta', name + '.json'), 'w') as f:
        json.dump(meta, f)
    lit = f" lit {float((s['emissive'].max(-1) > 0.15).mean()):.2f}" if 'emissive' in s else ''
    print(f"[{name}] {res} {time.time() - t0:.1f}s avg {meta['albedo']} rough {meta['roughness']} ao {float(s['ao'].mean()):.2f} nz {float(n[..., 2].mean()):.3f}{lit}", flush=True)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--set', default='all')
    p.add_argument('--res', type=int, default=4096)
    p.add_argument('--out', required=True)
    a = p.parse_args(sys.argv[sys.argv.index('--') + 1:])
    for name in (SETS if a.set == 'all' else a.set.split(',')):
        build(name, a.res, a.out)
