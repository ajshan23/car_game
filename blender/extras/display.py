"""Pictures for the 'Screen' material: a dot-matrix font for bus displays and the taxi roof sign."""
import numpy as np

FONT = {
    'A': '01110 10001 10001 11111 10001 10001 10001', 'D': '11110 10001 10001 10001 10001 10001 11110', 'E': '11111 10000 10000 11110 10000 10000 11111', 'F': '11111 10000 10000 11110 10000 10000 10000',
    'I': '01110 00100 00100 00100 00100 00100 01110', 'L': '10000 10000 10000 10000 10000 10000 11111', 'N': '10001 11001 10101 10101 10011 10001 10001', 'O': '01110 10001 10001 10001 10001 10001 01110',
    'R': '11110 10001 10001 11110 10100 10010 10001', 'T': '11111 00100 00100 00100 00100 00100 00100', 'W': '10001 10001 10001 10101 10101 11011 10001', 'X': '10001 10001 01010 00100 01010 10001 10001',
    '7': '11111 00001 00010 00100 01000 01000 01000', ' ': '00000 ' * 6 + '00000', '-': '00000 00000 00000 01110 00000 00000 00000',
}


def bits(text):
    """7 rows (top first) of dots, one blank column between letters."""
    g = [np.array([[int(b) for b in row] for row in FONT[ch].split()]) for ch in text]
    return np.concatenate([np.pad(x, ((0, 0), (0, 1))) for x in g], 1)[:, :-1]


def leds(text, cols, rows=9, colour=(1.0, 0.56, 0.10), dot=4):
    """A lamp panel of cols × rows LEDs with the text centred on it; every lamp is a small square in a dark cell. Rows run from the bottom, as Blender wants them."""
    m = np.zeros((rows, cols)); b = bits(text); y, x = (rows - 7) // 2, (cols - b.shape[1]) // 2; m[y:y + 7, x:x + b.shape[1]] = b
    cell = np.zeros((dot, dot)); cell[:dot - 1, :dot - 1] = 1
    k = np.kron(m, cell)[..., None] * np.array(colour) + np.kron(np.ones_like(m), cell)[..., None] * 0.035
    return np.minimum(k, 1)[::-1]


def bus():
    """512 × 96: front display and route number below, side display above; the right-hand edge is a white patch for the saloon lights."""
    im = np.zeros((96, 512, 3)); im[:36, :288] = leds('7  OLD TOWN', 72); im[:36, 304:384] = leds('7', 20); im[48:84, :320] = leds('7  WATERFRONT', 80); im[:, 480:] = (0.95, 0.97, 1.0)
    return im


# where they are: u0, v0, u1, v1
FRONT, NUMBER, SIDE, WHITE = (0, 0, 288 / 512, 36 / 96), (304 / 512, 0, 384 / 512, 36 / 96), (0, 0.5, 320 / 512, 84 / 96), (494 / 512, 0.4, 498 / 512, 0.5)


def taxi():
    """128 × 32: black letters on a lit cream panel, upright strokes thickened."""
    b = np.kron(bits('TAXI'), np.ones((3, 4))); b = np.maximum(b, np.roll(b, 1, 1)); im = np.ones((32, 128, 3)) * np.array((1.0, 0.86, 0.50))
    y, x = (32 - b.shape[0]) // 2, (128 - b.shape[1]) // 2; im[y:y + b.shape[0], x:x + b.shape[1]] *= (1 - b * 0.98)[..., None]
    return im[::-1]
