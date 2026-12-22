"""Bake the TV's night: the sky, the light over the horizon, and the shades words lie on.

Run from tv-native/:  python tools/gen_night.py

The same design as the website (public/css/n/sky.css, public/js/horizon.js): small still stars on
near-black, a planet's edge where a title's picture ends, lit green to violet as far as you are
through it. A TV gets it as pictures: no blur and no gradient is worked out on the box.
Every ramp is dithered, or a big dark panel shows it as bands.
"""
import os

import numpy as np
from PIL import Image

HERE = os.path.dirname(__file__)
ASSETS = os.path.join(HERE, '..', 'src', 'assets')
DRAWABLE = os.path.join(HERE, '..', 'android', 'app', 'src', 'main', 'res', 'drawable-nodpi')
W, H = 960, 540                      # dp; a 1080p panel shows each picture at twice its size
BG = np.array([7, 7, 13.0])          # theme colors.bg
TRACK = [(0, 0x46f0a6), (.35, 0x43d3c4), (.62, 0x6f8dff), (1, 0xa56bff)]  # theme `track`
AIR, BEND = 110, 25                  # how high the light reaches, how far the edge falls to the sides
HERO = 346                           # theme useTvMetrics().heroH at 540
rng = np.random.default_rng(7)


def rgb(h):
    return np.array([h >> 16 & 255, h >> 8 & 255, h & 255], float)


def track(u):
    xs = [p for p, _ in TRACK]
    cs = np.array([rgb(c) for _, c in TRACK])
    return np.stack([np.interp(u, xs, cs[:, k]) for k in range(3)], -1)


def dither(a, by=1.0):
    return a + (rng.random(a.shape) - .5) * by


def save(name, arr, mode, folder=ASSETS):
    path = os.path.join(folder, name)
    Image.fromarray(np.clip(np.round(arr), 0, 255).astype(np.uint8), mode).save(path, optimize=True)
    print(f'{name}: {os.path.getsize(path) / 1024:.0f} KB')


y, x = np.mgrid[0:H, 0:W].astype(float)
u, v = (x + .5) / W, (y + .5) / H

# ---- the sky: a breath of green low on the left, of violet high on the right, then the stars
sky = np.broadcast_to(BG, (H, W, 3)).copy()
for cx, cy, rx, ry, colour, peak in [
    (-.02, 1.02, .60, .62, 0x1f9f78, .20),
    (.98, .10, .66, .74, 0x5a3fd0, .19),
    (.52, .62, .62, .40, 0x2f4f98, .07),
]:
    d = np.sqrt(((u - cx) / rx) ** 2 + ((v - cy) / ry) ** 2)
    a = peak * np.clip(1 - d, 0, 1) ** 1.7
    sky += (rgb(colour) - sky) * a[..., None]
TINT = [(255, 255, 255), (255, 255, 255), (232, 236, 255), (206, 200, 255), (190, 246, 222)]
for i in range(300):
    sx, sy = rng.random() * W, rng.random() * H
    if rng.random() < .5:            # more of them along a faint band, lower left to upper right
        t = rng.random()
        sx = W * (-.05 + 1.1 * t) + (rng.random() + rng.random() - 1) * W * .14
        sy = H * (.96 - .86 * t) + (rng.random() + rng.random() - 1) * H * .24
    big = rng.random() ** 7
    light = .10 + .36 * rng.random() ** 2 + .30 * big
    size = .32 + .42 * big
    x0, y0 = int(sx) - 3, int(sy) - 3
    for yy in range(max(0, y0), min(H, y0 + 7)):
        for xx in range(max(0, x0), min(W, x0 + 7)):
            a = light * np.exp(-((xx + .5 - sx) ** 2 + (yy + .5 - sy) ** 2) / (2 * size * size))
            sky[yy, xx] += (np.array(TINT[i % 5]) - sky[yy, xx]) * a
save('night.png', dither(sky), 'RGB')

# ---- the light above the edge, for a track lit all the way (the view shows as much of it as you
# have seen). Nothing of it lies below the line.
gy, gx = np.mgrid[0:AIR + BEND, 0:W].astype(float)
gu = (gx + .5) / W
edge = AIR + BEND * (2 * gu - 1) ** 2
up = edge - (gy + .5)                # how high above the edge
a = .60 * np.exp(-np.clip(up, 0, None) / 27) * np.clip((AIR - up) / 40, 0, 1) + .42 * np.exp(-(up / 5.5) ** 2)
a = np.where(up > 0, a, 0) * np.clip(up + .5, 0, 1)
light = np.concatenate([track(gu), dither(a * 255)[..., None] * (a > 0)[..., None]], -1)
save('aurora_horizon_air.png', light, 'RGBA', DRAWABLE)

# ---- the shade words lie on, over a title's picture (half size: it has no detail)
hy, hx = np.mgrid[0:HERO // 2, 0:W // 2].astype(float)
hu, hv = (hx + .5) / (W // 2), (hy + .5) / (HERO // 2)


def ramp(t, stops):
    return np.interp(t, [p for p, _ in stops], [k for _, k in stops])


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


side = .90 * (1 - smooth(hu / .66)) ** 1.15
foot = .70 * smooth((hv - .46) / .54)
shade = 1 - (1 - side) * (1 - foot)
save('aurora_hero_scrim.png', np.concatenate([np.broadcast_to(BG, (*shade.shape, 3)), dither(shade * 255)[..., None]], -1), 'RGBA', DRAWABLE)

# ---- the shade a card's words and bar lie on, stretched over the card
cy = (np.arange(256) + .5) / 256
card = np.broadcast_to(dither(255 * .86 * smooth((cy - .42) / .50))[:, None], (256, 8)) * (cy > .42)[:, None]
save('aurora_card_shade.png', np.concatenate([np.broadcast_to(BG, (256, 8, 3)), card[..., None]], -1), 'RGBA', DRAWABLE)

# ---- the bare arc of an empty screen
aw, ah, ab = 640, 80, 60
ay, ax = np.mgrid[0:ah, 0:aw].astype(float)
au = (ax + .5) / aw
off = np.abs(ay + .5 - (14 + ab * (2 * au - 1) ** 2)) / np.sqrt(1 + (4 * ab / aw * (2 * au - 1)) ** 2)
ink = np.clip(1.6 - off, 0, 1) * .8 + .22 * np.exp(-(off / 7) ** 2)
save('arc.png', np.concatenate([track(au), dither(255 * ink * smooth(au / .3) * smooth((1 - au) / .3))[..., None]], -1), 'RGBA')

# ---- the shelves' left fade: a card slid past the edge melts instead of ending in a cut.
# 64 x 64, not 64 x 1: the Mi TV drew one-pixel-high ramps as nothing at all.
fx = np.broadcast_to(np.arange(64) / 63, (64, 64))
save('row-fade.png', np.concatenate([np.broadcast_to(BG + [0, 3, 2], (64, 64, 3)), (255 * (1 - smooth(fx)))[..., None]], -1), 'RGBA')
