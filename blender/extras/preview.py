"""Render exported GLBs: blender -b -P blender/extras/preview.py -- <id> <out prefix> [view ...] [paint=r,g,b]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy, scene
VIEWS = {'f34': ((4.6, 1.7, 5.6), (0, 0.55, 0.15), 38), 'r34': ((4.4, 2.0, -5.8), (0, 0.6, -0.2), 38), 'side': ((12, 1.0, 0), (0, 0.72, 0), 24), 'front': ((0, 1.1, 11), (0, 0.72, 0), 14), 'rear': ((0, 1.1, -11), (0, 0.72, 0), 14),
         'top': ((0.01, 13, 0), (0, 0, 0), 24), 'nose': ((1.9, 0.95, 3.7), (0.35, 0.6, 1.9), 40), 'tail': ((1.9, 1.1, -3.9), (0.4, 0.7, -1.9), 40), 'corner': ((-2.6, 1.0, -3.6), (-0.6, 0.6, -2.0), 40), 'low': ((5.5, 0.5, 7), (0, 0.6, 0.2), 32), 'cab': ((2.6, 1.7, 1.2), (0, 0.9, 0), 45), 'wheel': ((2.3, 0.5, 2.1), (0.85, 0.36, 1.35), 32)}
BUS = {'f34': ((8.5, 2.6, 12.5), (0, 1.35, 0.6), 38), 'r34': ((8.0, 2.8, -13.5), (0, 1.35, -0.8), 38), 'door': ((-9.5, 2.2, 11.5), (0, 1.35, 0.6), 38), 'side': ((30, 1.6, -0.2), (0, 1.5, -0.2), 26), 'doorside': ((-30, 1.6, -0.2), (0, 1.5, -0.2), 26), 'front': ((0, 1.6, 22), (0, 1.5, 0), 14), 'rear': ((0, 1.6, -22), (0, 1.5, 0), 14),
       'nose': ((2.6, 1.7, 9.4), (0.3, 1.4, 5.2), 42), 'tail': ((2.9, 1.7, -9.6), (0.3, 1.4, -5.6), 42), 'top': ((5, 11, 9), (0, 2, -0.5), 45), 'mid': ((-5.0, 1.7, 1.2), (-0.5, 1.4, -0.6), 50), 'wheel': ((3.6, 0.9, 4.6), (1.0, 0.6, 2.95), 34), 'rwheel': ((3.6, 0.9, -1.4), (1.0, 0.6, -2.95), 34),
       'seat': ((0.62, 1.90, 4.30), (0.60, 1.62, 5.6), 75), 'aisle': ((0, 1.75, 3.4), (0, 1.2, -3), 75)}
if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1:]
    opt = dict(x.split('=') for x in a if '=' in x); a = [x for x in a if '=' not in x]
    vid, out, views = a[0], a[1], a[2:] or ['f34', 'r34', 'side']
    scene.reset(); bpy.ops.import_scene.gltf(filepath=os.path.join(scene.MODELS, vid + '.glb'))
    k = float(opt.get('scale', 1))
    scene.studio(paint=tuple(float(x) for x in opt['paint'].split(',')) if 'paint' in opt else None, size=tuple(int(x) for x in opt.get('size', '1200x675').split('x')), samples=int(opt.get('samples', 16)))
    shots = []
    for v in views:
        e, t, f = (BUS if vid.startswith('bus') else VIEWS)[v]; shots.append(f'{out}_{v}.png'); scene.shoot(shots[-1], tuple(x * k for x in e), tuple(x * k for x in t), f)
    if len(shots) > 1: scene.sheet(shots, out + '.png', int(opt.get('cols', 2)))
    if 'keep' not in opt:
        for f in shots[:] if len(shots) > 1 else []: os.remove(f)
