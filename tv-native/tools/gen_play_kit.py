"""Bake the small lights of the TV and the phone: a star, a soft glow, and the one the TV's rail drifts
behind its words. All white, to be tinted.

Run from tv-native/:  python tools/gen_play_kit.py

Pictures, because on a slow box a blurred shadow is drawn again on every frame and a baked one is one texture.
"""
import math
import os

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), '..')
ASSETS = os.path.join(ROOT, 'src', 'assets')
# what the native views draw (AuroraRailPanelView)
DRAWABLE = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'res', 'drawable-nodpi')

STAR = [(12, 1.8), (14.95, 8.4), (22.15, 9.15), (16.75, 14.0), (18.3, 21.1),
        (12, 17.4), (5.7, 21.1), (7.25, 14.0), (1.85, 9.15), (9.05, 8.4)]


def save(img, name, folder=ASSETS):
    path = os.path.join(folder, name)
    img.save(path, optimize=True)
    print('%-18s %4dx%-4d %6.1f KB' % (name, img.width, img.height, os.path.getsize(path) / 1024))


def white(alpha_img):
    w, h = alpha_img.size
    img = Image.new('RGBA', (w, h), (255, 255, 255, 0))
    img.putalpha(alpha_img)
    return img


def star():
    S, SS = 96, 4
    big = Image.new('L', (S * SS, S * SS), 0)
    d = ImageDraw.Draw(big)
    k = S * SS / 24.0
    pts = [(x * k, y * k) for x, y in STAR]
    d.polygon(pts, fill=255)
    # the website's star has slightly soft points (round joins): a hair of
    # rounding by drawing the outline with a round brush
    d.line(pts + [pts[0]], fill=255, width=int(0.7 * k), joint='curve')
    save(white(big.resize((S, S), Image.LANCZOS)), 'play-star.png')


def glow(curve):
    """A round light, 96 x 96: `curve` says how much is left at a distance from its middle, 0 to 1."""
    S = 96
    a = Image.new('L', (S, S), 0)
    p = a.load()
    for y in range(S):
        for x in range(S):
            d = math.hypot(x + 0.5 - S / 2, y + 0.5 - S / 2) / (S / 2)
            p[x, y] = int(round(255 * curve(min(1.0, d))))
    return white(a)


if __name__ == '__main__':
    star()
    save(glow(lambda d: (1 - d) ** 2.2), 'play-glow.png')
    # (smoothstep, so that neither end shows a line)
    save(glow(lambda d: (1 - d * d * (3 - 2 * d)) ** 1.6), 'aurora_glow.png', DRAWABLE)
