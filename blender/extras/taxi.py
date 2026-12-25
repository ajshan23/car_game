"""What turns the sedan into a taxi: an illuminated roof sign and a chequer band along the flanks."""
import numpy as np
from geo import *
import display


def livery(c):
    roof, F = c.P('Roof'), c.F; z = -0.16; y = float(c.tp(0, z)[1])
    k = lambda V: np.stack([V[:, 0] * (1 - 1.1 * (V[:, 1] + 0.06)), V[:, 1], V[:, 2] * (1 - 3.2 * (V[:, 1] + 0.06))], 1)
    c.screen = display.taxi()
    if not c.lod: cbox(roof, (0.46, 0.025, 0.19), (0, y + 0.010, z), 0.008, 'Grille')
    q = Part('sign'); (box if c.lod else cbox)(q, (0.42, 0.12, 0.15), (0, 0, 0), *(('Screen', k) if c.lod else (0.012, 'Screen', k)))
    for V, UV in zip(q.V, q.UV):  # read from in front and from behind; everything but the two long faces lands on the blank margin
        UV[:] = np.stack([0.5 + np.sign(V[:, 2]) * V[:, 0] / 0.42, 0.5 + V[:, 1] / 0.12], 1)
    roof.take(q, (0, y + 0.080, z))
    # two staggered rows of squares; each one belongs to the panel it sits on, so a lost door takes its share along
    n, q, y0, off = (0.075, 0.058, 0.655, 0.0025) if not c.lod else (0.15, 0.058, 0.655, 0.012)
    zs = np.arange(-0.90, 0.80, n); z0, z1 = c.S['door_r'][1][0], c.S['door_f'][1][0]
    for sx, side in ((1, 'L'), (-1, 'R')):
        for i, a in enumerate(zs):
            for r in range(2):
                if (i + r) % 2: continue
                b = min(a + n, zs[-1] + n); corners = [(a, y0 + r * q), (b, y0 + r * q), (b, y0 + r * q + q), (a, y0 + r * q + q)]
                door = z0 < (a + b) / 2 < z1; lo, hi = (z0 + 0.008, z1) if door else (-2, z0 - 0.008)
                V = c.SIDE.lift(F, c.SIDE.to2d(np.array([(1, yy, min(max(zz, lo), hi)) for zz, yy in corners]))); N = normal(F, V); V = V + N * off
                f = A(sx, 1, 1); c.P(f'Door_{side}' if door else 'Body').add(V * f, N * f, orient(V * f, N * f, np.array([(0, 1, 2), (0, 2, 3)])), 'Grille')
