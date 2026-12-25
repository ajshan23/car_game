"""Civilian traffic vehicles → public/models/<id>.glb and <id>_lod1.glb.
Run: blender -b --python-exit-code 1 -P blender/extras/vehicles.py -- [sedan suv taxi van bus]"""
import os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import scene, styles
from car import Car


def make(vid, lod):
    if vid == 'bus':
        import bus
        c = bus.build(lod)
    else:
        c = Car(getattr(styles, vid.upper()), lod).build()
    scene.reset(); scene.SCREEN = getattr(c, 'screen', None); scene.CLOTH = c.S.get('cloth')
    total = 0
    for p in c.parts.values():
        if not p.n: continue
        scene.make(p); total += p.tris
    for n, at in c.empties.items(): scene.empty(n, at)
    V = np.vstack([v for n, p in c.parts.items() if not n.startswith('Mirror') for v in p.V]); lo, hi = V.min(0), V.max(0)
    scene.export(os.path.join(scene.MODELS, vid + ('_lod1' if lod else '') + '.glb'))
    print(f'{vid}{"_lod1" if lod else ""}: {total} tris  W {hi[0] - lo[0]:.3f}  H {hi[1]:.3f}  z {lo[2]:.3f}..{hi[2]:.3f} (L {hi[2] - lo[2]:.3f})  low {lo[1]:.3f}')
    for n, p in c.parts.items():
        if not p.n: continue
        v = np.vstack(p.V)
        if v[:, 2].max() > c.zn + 0.03 or v[:, 2].min() < c.zt - 0.03: print(f'  ! {n} reaches z {v[:, 2].min():.2f}..{v[:, 2].max():.2f}')
    print('   ', ', '.join(f'{n} {p.tris}' for n, p in c.parts.items()))


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    lods = [int(a[3:]) for a in args if a.startswith('lod')] or [0, 1]
    for vid in [a for a in args if not a.startswith('lod')] or ['sedan', 'suv', 'taxi', 'van', 'bus']:
        for lod in lods:
            t = time.time(); make(vid, lod); print(f'    {time.time() - t:.1f} s')
