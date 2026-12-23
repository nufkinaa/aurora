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


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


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


def star(i, sx, sy, light, size):
    x0, y0 = int(sx) - 3, int(sy) - 3
    for yy in range(max(0, y0), min(H, y0 + 7)):
        for xx in range(max(0, x0), min(W, x0 + 7)):
            a = light * np.exp(-((xx + .5 - sx) ** 2 + (yy + .5 - sy) ** 2) / (2 * size * size))
            sky[yy, xx] += (np.array(TINT[i % 5]) - sky[yy, xx]) * a


for i in range(300):
    sx, sy = rng.random() * W, rng.random() * H
    if rng.random() < .5:            # more of them along a faint band, lower left to upper right
        t = rng.random()
        sx = W * (-.05 + 1.1 * t) + (rng.random() + rng.random() - 1) * W * .14
        sy = H * (.96 - .86 * t) + (rng.random() + rng.random() - 1) * H * .24
    big = rng.random() ** 7
    light = .10 + .36 * rng.random() ** 2 + .30 * big
    star(i, sx, sy, light, .32 + .42 * big)
# more of them beside a title's picture, above its words, fewer towards the picture (the website: starsBeside)
more = np.random.default_rng(29)
for i in range(64):
    su, sv = .05 + .43 * more.random() ** 1.15, .02 + .37 * more.random()
    big = more.random() ** 4
    star(i, su * W, sv * H, (.20 + .55 * big) * (1 - smooth((su - .32) / .18)), .34 + .38 * big)
save('night.png', dither(sky), 'RGB')
starry = sky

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


side = .90 * (1 - smooth(hu / .66)) ** 1.15
foot = .70 * smooth((hv - .46) / .54)
shade = 1 - (1 - side) * (1 - foot)
save('aurora_hero_scrim.png', np.concatenate([np.broadcast_to(BG, (*shade.shape, 3)), dither(shade * 255)[..., None]], -1), 'RGBA', DRAWABLE)

# ---- the shade a card's words and bar lie on, stretched over the card (dark enough where they stand that
# a poster's own letters do not read through them)
cy = (np.arange(256) + .5) / 256
card = np.broadcast_to(dither(255 * .93 * smooth((cy - .42) / .45))[:, None], (256, 8)) * (cy > .42)[:, None]
save('aurora_card_shade.png', np.concatenate([np.broadcast_to(BG, (256, 8, 3)), card[..., None]], -1), 'RGBA', DRAWABLE)

# ---- the bare arc of an empty screen
aw, ah, ab = 640, 80, 60
ay, ax = np.mgrid[0:ah, 0:aw].astype(float)
au = (ax + .5) / aw
off = np.abs(ay + .5 - (14 + ab * (2 * au - 1) ** 2)) / np.sqrt(1 + (4 * ab / aw * (2 * au - 1)) ** 2)
ink = np.clip(1.6 - off, 0, 1) * .8 + .22 * np.exp(-(off / 7) ** 2)
save('arc.png', np.concatenate([track(au), dither(255 * ink * smooth(au / .3) * smooth((1 - au) / .3))[..., None]], -1), 'RGBA')

# ---- Wrapped: the edge of a planet with the light a year stands in (src/play/wrapped/Stage.tsx), at
# twice its size. The planet is solid: what sets goes behind it.
PW, UP, FALL = W * 2, 72 * 2, 56 * 2
py, px = np.mgrid[0:UP + FALL + 4, 0:PW].astype(float)
pu = (px + .5) / PW
high = (UP + FALL * (2 * pu - 1) ** 2 - (py + .5)) / np.sqrt(1 + (4 * FALL / PW * (2 * pu - 1)) ** 2)
rim = np.clip(2.7 - np.abs(high - 1.9), 0, 1)       # above the edge: the planet is drawn over it
hue = np.round(track(np.round(pu * 240) / 240))
# (two pictures: the line is lit as far as the show has got; the air over it stands, or the light ends in a wall)
glow = np.where(high > 0, .42 * np.exp(-(high / 9) ** 2), 0)
lit = np.round(np.clip(np.maximum(rim, glow), 0, 1) * 255)
save('year-edge.png', np.concatenate([hue * (lit > 0)[..., None], lit[..., None]], -1), 'RGBA')
air = np.where(high > -6, .30 * np.exp(-np.clip(high, 0, None) / 40) * np.clip((UP - high) / 60, 0, 1), 0)
save('year-air.png', np.concatenate([hue, np.round(air * 255)[..., None]], -1)[::2, ::2], 'RGBA')
ground = np.clip(.5 - high, 0, 1) * 255
save('year-ground.png', np.concatenate([np.broadcast_to(BG, (*high.shape, 3)), ground[..., None]], -1)[::2, ::2], 'RGBA')
# one ray of that light: brightest at its foot, soft on both sides
ry, rx = np.mgrid[0:192, 0:48].astype(float)
tall = 1 - (ry + .5) / 192
ray = np.interp(tall, [0, .35, .7, 1], [1, .62, .22, 0]) * np.exp(-(((rx + .5) / 48 - .5) / .2) ** 2)
save('year-ray.png', np.concatenate([np.full((192, 48, 3), 255.0), dither(ray * 255)[..., None]], -1), 'RGBA')

# ---- a title's picture stands at the right of the sky (HomeHero.tsx STANDS); this lies over it: the sky
# as it is behind it, stars and all, whole at the picture's left side and at its foot
STANDS = .74
left, deep = round(W * (1 - STANDS)), round(W * STANDS * 9 / 16)
part = starry[:deep, left:]
sy, sx = np.mgrid[0:deep, 0:W - left].astype(float)
shown = smooth((sx + .5) / (W - left) / .42) * (1 - smooth(((sy + .5) / deep - .56) / .42))
save('aurora_hero_side.png', np.concatenate([part, dither((1 - shown) * 255)[..., None]], -1), 'RGBA', DRAWABLE)
