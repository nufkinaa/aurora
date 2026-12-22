"""Bake the phone app's night: the sky behind every screen, and the two pictures the hero wears
(the light over the horizon, the shade its words lie on) in a phone's shape.

Run from tv-native/:  python tools/gen_phone_sky.py [the website's public folder]

The same sky as the website (public/css/n/sky.css, public/js/sky.js): far light, then small still stars,
more of them along a band. The phone gets it as one picture: nothing is worked out while it scrolls.
Every ramp is dithered, or a dark panel shows it as bands. The TV's are in gen_night.py.
"""
import math
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', '..', 'public')
PHONE = os.path.join(HERE, '..', 'android', 'app', 'src', 'phone')
SKY, OWN = os.path.join(PHONE, 'res', 'drawable-nodpi'), os.path.join(PHONE, 'own', 'drawable-nodpi')
W, H, K = 411, 914 + 140, 1.75  # dp (the site's sky reaches 140 below the window too), and pixels to a dp
BG = np.array([7, 7, 13.0])
TRACK = [(0, 0x46f0a6), (.35, 0x43d3c4), (.62, 0x6f8dff), (1, 0xa56bff)]
rng = np.random.default_rng(7)


def rgb(h):
    return np.array([h >> 16 & 255, h >> 8 & 255, h & 255], float)


def save(name, arr, mode, folder):
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, name)
    arr = arr + (rng.random(arr.shape) - .5) * (1 if mode == 'RGB' else [0, 0, 0, 1])
    Image.fromarray(np.clip(np.round(arr), 0, 255).astype(np.uint8), mode).save(path, lossless=True, quality=100, optimize=True)
    print(f'{name}: {arr.shape[1]} x {arr.shape[0]}, {os.path.getsize(path) / 1024:.0f} KB')


# ---- the sky: linear-gradient(200deg, #0d0a1f, #07070d 45%, #060b0c), the far light at .8, the stars
w, h = round(W * K), round(H * K)
y, x = np.mgrid[0:h, 0:w].astype(float) + .5
a = math.radians(200)
dx, dy = math.sin(a), -math.cos(a)
along = ((x - w / 2) * dx + (y - h / 2) * dy) / (abs(w * dx) + abs(h * dy)) + .5
ground = np.stack([np.interp(along, [0, .45, 1], [rgb(c)[i] for c in (0x0d0a1f, 0x07070d, 0x060b0c)]) for i in range(3)], -1)
far = Image.open(os.path.join(SITE, 'css', 'n', 'night-tall.webp')).convert('RGBA')
k = max(w / far.width, h / far.height)  # cover, from the top
far = np.asarray(far.resize((round(far.width * k), round(far.height * k)), Image.BICUBIC), float)
left = (far.shape[1] - w) // 2
far = far[:h, left:left + w]
sky = ground + (far[..., :3] - ground) * (far[..., 3:] / 255 * .8)

seed = 11


def rnd():
    global seed
    seed = seed * 16807 % 2147483647
    return seed / 2147483647


TINT = [(255, 255, 255), (255, 255, 255), (232, 236, 255), (206, 200, 255), (190, 246, 222)]
SS = 4  # a star is a third of a pixel at its smallest: counted on a finer grid
for i in range(min(900, round(W * H / 1900))):
    sx, sy = rnd() * W, rnd() * H
    if rnd() < .5:
        t = rnd()
        sx = W * (-.05 + 1.1 * t) + (rnd() + rnd() - 1) * W * .14
        sy = H * (.96 - .86 * t) + (rnd() + rnd() - 1) * H * .24
    big = min(rnd() ** 7, .06)
    light = min(.3, .1 + .42 * rnd() ** 2 + .3 * big)
    tint = np.array(TINT[int(rnd() * 5)], float)
    if sy < 130 + 28:  # none behind a page's heading
        continue
    cx, cy, r = sx * K, sy * K, (.35 + .75 * big) * K
    for py in range(max(0, int(cy - r) - 1), min(h, int(cy + r) + 2)):
        for px in range(max(0, int(cx - r) - 1), min(w, int(cx + r) + 2)):
            inside = sum((px + (u + .5) / SS - cx) ** 2 + (py + (v + .5) / SS - cy) ** 2 <= r * r for u in range(SS) for v in range(SS)) / SS ** 2
            sky[py, px] += (tint - sky[py, px]) * light * inside
save('phone_sky.webp', sky, 'RGB', SKY)

# ---- the light over the horizon, lit all the way (Horizon.kt shows as much of it as you have seen):
# two blurred strokes along the edge (.air and .near in sky.css), cut off below it
BEND, AIR, BAKED = 13, 80, 25  # Horizon.kt stretches the picture by the bend over BAKED
aw, ah = 480, round((AIR + BEND) * BAKED / BEND)
gy, gx = np.mgrid[0:ah, 0:aw].astype(float) + .5
u = gx / aw
up = (AIR + BEND * (2 * u - 1) ** 2) - gy * (AIR + BEND) / ah  # dp above the edge


def stroke(wide, blur):
    f = np.vectorize(lambda v: .5 * (1 + math.erf(v / (blur * math.sqrt(2)))))
    return f(up + wide / 2) - f(up - wide / 2)


lit = 1 - (1 - .62 * stroke(46, 16)) * (1 - .75 * stroke(10, 7))
lit *= np.clip(up + .5, 0, 1) * np.clip((AIR - up) / 24, 0, 1)
colour = np.stack([np.interp(u, [p for p, _ in TRACK], [rgb(c)[i] for _, c in TRACK]) for i in range(3)], -1)
save('aurora_horizon_air.webp', np.concatenate([colour, lit[..., None] * 255], -1), 'RGBA', OWN)

# ---- the shade under a hero's words: linear-gradient(0deg, .92 8%, .52 46%, 0 74%)
v = 1 - (np.arange(512) + .5) / 512
shade = np.broadcast_to(np.interp(v, [.08, .46, .74], [.92, .52, 0])[:, None], (512, 16))
save('aurora_hero_scrim.webp', np.concatenate([np.broadcast_to(BG, (512, 16, 3)), shade[..., None] * 255], -1), 'RGBA', OWN)
