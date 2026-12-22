"""Bake the TV's background and the shades that dissolve into it.

Run from tv-native/:  python tools/gen_ambient.py

The blooms are the website's (public/css/base.css html::before / ::after): each CSS layer is
`inset: -25%`, i.e. 150% of the viewport, and its percentages are relative to THAT — convert
with to_viewport() or the blooms land in the middle of the screen, three times too strong.
"""
import math
import os

from PIL import Image

ASSETS = os.path.join(os.path.dirname(__file__), '..', 'src', 'assets')
# what the native views draw (AuroraHeroArtView, AuroraRailPanelView, AuroraCardView)
DRAWABLE = os.path.join(os.path.dirname(__file__), '..', 'android', 'app', 'src', 'main', 'res', 'drawable-nodpi')

W, H = 480, 270
BG = (11, 12, 20)  # --bg / colors.bg

# The layer is 150% of the viewport (inset: -25%). Everything below is expressed
# in layer fractions and converted once, so the CSS numbers stay readable.
LAYER = 1.5
OFF = -0.25


def to_viewport(v):
    return OFF + v * LAYER


# (centre x, centre y, radius x, radius y, rgb, alpha, transparent-stop), with
# positions and radii straight out of base.css and alphas straight out of
# tokens.css (--wash-hi / --wash-lo).
BLOOMS = [
    (to_viewport(0.70), to_viewport(0.16), 0.46 * LAYER, 0.42 * LAYER,
     (96, 80, 220), 0.24, 0.62),
    (to_viewport(0.24), to_viewport(0.84), 0.44 * LAYER, 0.40 * LAYER,
     (48, 112, 184), 0.17, 0.60),
    # The site's glass look has an aurora sky (aurora-sky.js): green bands
    # drifting across the upper half. Two wide, flat green blooms stand in for
    # it here — very faint (elia: "subtle, easy on the GPU", 2026-10-06), and
    # baked into the same single image, so it costs the box nothing at all.
    # Lifted 2026-10-07 (elia: "add some green hue, just a bit — the
    # background already got purple"): the two bands a touch stronger, and a
    # third low on the right so the green is in the room, not only the sky.
    (0.42, 0.20, 0.62, 0.17, (70, 200, 150), 0.19, 0.95),
    (0.12, 0.50, 0.34, 0.13, (60, 180, 140), 0.12, 0.95),
    (0.84, 0.74, 0.40, 0.20, (64, 190, 150), 0.10, 0.95),
    # A dark-purple glow spreading from the centre, 40% at its heart (elia,
    # 2026-10-06) — the room light the page sits in.
    (0.50, 0.50, 0.58, 0.62, (58, 38, 112), 0.40, 1.0),
]

img = Image.new('RGB', (W, H), BG)
px = img.load()

for y in range(H):
    for x in range(W):
        r, g, b = BG
        for cx, cy, rx, ry, (br, bg_, bb), peak, stop in BLOOMS:
            # Normalised elliptical distance: 1.0 is the rx/ry ellipse edge,
            # which is what a radial-gradient's 100% means.
            d = math.hypot((x / W - cx) / rx, (y / H - cy) / ry)
            if d >= stop:
                continue
            # `transparent <stop>%` is a LINEAR ramp to zero at that fraction of
            # the ray. Transcribed as-is rather than smoothed: the softer curve
            # an earlier version used is part of why that bake did not match.
            a = peak * (1.0 - d / stop)
            r += (br - r) * a
            g += (bg_ - g) * a
            b += (bb - b) * a
        px[x, y] = (round(r), round(g), round(b))

path = os.path.join(ASSETS, 'ambient.png')
img.save(path, optimize=True)
print(f'ambient.png: {os.path.getsize(path) / 1024:.1f} KB')

# ---- the veil ---------------------------------------------------------------
# The same canvas with a vertical alpha ramp, drawn OVER the hero art so it dissolves into the
# real background (an opaque page-colour ramp reads as a horizon line). `hero` is the fraction
# of the screen the picture fills. Home's (0.86) only ships inside aurora_hero_scrim.png below.
# A longer, softer ramp than the site's three stops: on a TV the hard edge
# where the art ended read as a line across the page (Mi TV photos).
DISSOLVE = [(0.50, 0.0), (0.66, 0.25), (0.78, 0.65), (0.87, 1.0)]


def veil_alpha(t, hero):
    stops = [(p * hero, a) for p, a in DISSOLVE]
    if t <= stops[0][0]:
        return 0.0
    for i in range(len(stops) - 1):
        (p0, a0), (p1, a1) = stops[i], stops[i + 1]
        if t <= p1:
            return a0 + (a1 - a0) * (t - p0) / (p1 - p0)
    return 1.0


def veil(hero):
    v = img.convert('RGBA')
    v.putalpha(Image.frombytes('L', (W, H), bytes(
        round(255 * veil_alpha(y / H, hero)) for y in range(H) for _ in range(W))))
    return v


path = os.path.join(ASSETS, 'ambient-veil-tall.png')
veil(0.92).save(path, optimize=True)
print(f'ambient-veil-tall.png: {os.path.getsize(path) / 1024:.1f} KB')

# Smoothstep, so neither end of a ramp shows a line.
def smooth(t):
    return t * t * (3 - 2 * t)


# ---- the shelves' left fade -------------------------------------------------
# Over a row's first `contentLeft` dp, so a card slid past the edge melts instead of ending in
# a cut. 64x64, not 64x1: the Mi TV drew one-pixel-high ramps as nothing at all. A shade
# warmer than --bg so it sits in the ambient.
FADE = (13, 14, 24)
rowfade = Image.new('RGBA', (64, 64))
rowfade.putdata([(FADE[0], FADE[1], FADE[2], round(255 * (1 - smooth(x / 63)))) for _ in range(64) for x in range(64)])
path = os.path.join(ASSETS, 'row-fade.png')
rowfade.save(path, optimize=True)
print('row-fade.png baked')

# ---- the rail's moving hue --------------------------------------------------
# One soft white disc the nav rail tints and drifts (a texture under a transform is free).
G = 96
glow = Image.new('RGBA', (G, G))
gp = []
for y in range(G):
    for x in range(G):
        d = min(1.0, math.hypot((x + 0.5) / G - 0.5, (y + 0.5) / G - 0.5) * 2)
        gp.append((255, 255, 255, round(255 * (1 - smooth(d)) ** 1.6)))
glow.putdata(gp)
path = os.path.join(DRAWABLE, 'aurora_glow.png')
glow.save(path, optimize=True)
print('aurora_glow.png baked')

# ---- the title page's picture mask, one full-screen image ------------------
# Page colour at the picture box's left edge and foot, clear elsewhere. Its colour is the
# ambient itself, not flat --bg (that read as a line down the picture), and its solid part
# starts a few pixels before the box: bilinear stretching spreads the alpha step.
BOX_L, BOX_B, RAMP_W, FOOT_T = 0.30, 0.76, 0.45, 0.40
LEAD = 3.5 / W
amb = img.load()
mask = Image.new('RGBA', (W, H))
px = []
for y in range(H):
    fy = y / H
    for x in range(W):
        fx = x / W
        a = 0.0
        if fx >= BOX_L - LEAD and fy <= BOX_B + 3.5 / H:
            left = 1 - smooth(min(1.0, max(0.0, (fx - BOX_L) / RAMP_W)))
            foot = smooth(min(1.0, max(0.0, (fy - FOOT_T) / (BOX_B - FOOT_T))))
            a = max(left, foot)
        r, g, b = amb[x, y]
        px.append((r, g, b, round(255 * a)))
mask.putdata(px)
path = os.path.join(ASSETS, 'detail-mask.png')
mask.save(path, optimize=True)
print(f'detail-mask.png: {os.path.getsize(path) / 1024:.1f} KB')

# ---- Home's billboard scrims, precomposed -----------------------------------
# hero-side.png over the left 72% and Home's veil over the window are two full-screen fills per
# frame; "over" is associative, so they ship as one picture, sampled as the GPU's bilinear
# filter samples the stretched pair.
SIDE_BOX = 0.72


def sample_linear(row, u):
    """Bilinear (1-D) sample of a texel row at normalised coordinate u, with
    texel centres at (i + 0.5) / n and clamp-to-edge — the GPU's GL_LINEAR."""
    n = len(row)
    x = u * n - 0.5
    i0 = math.floor(x)
    f = x - i0
    a = row[min(n - 1, max(0, i0))]
    b = row[min(n - 1, max(0, i0 + 1))]
    return tuple(a[k] + (b[k] - a[k]) * f for k in range(4))


def premul(px):
    a = px[3] / 255.0
    return (px[0] * a, px[1] * a, px[2] * a, a)


side_img = Image.open(os.path.join(ASSETS, 'hero-side.png')).convert('RGBA')
# premultiplied, as the decoder hands it to the GPU
side_row = [premul(side_img.getpixel((i, 0))) for i in range(side_img.size[0])]
veil_img = veil(0.86)
scrim = Image.new('RGBA', (W, H))
out = []
for y in range(H):
    for x in range(W):
        vr, vg, vb, va = premul(veil_img.getpixel((x, y)))
        fx = (x + 0.5) / W
        if fx < SIDE_BOX:
            sr, sg, sb, sa = sample_linear(side_row, fx / SIDE_BOX)
        else:
            sr = sg = sb = sa = 0.0
        # veil OVER side, premultiplied
        a = va + sa * (1 - va)
        r = vr + sr * (1 - va)
        g = vg + sg * (1 - va)
        b = vb + sb * (1 - va)
        if a <= 0:
            out.append((0, 0, 0, 0))
        else:
            out.append((min(255, round(r / a)), min(255, round(g / a)), min(255, round(b / a)), round(a * 255)))
scrim.putdata(out)
path = os.path.join(DRAWABLE, 'aurora_hero_scrim.png')
scrim.save(path, optimize=True)
print(f'aurora_hero_scrim.png: {os.path.getsize(path) / 1024:.1f} KB  (hero-side + ambient-veil, one layer)')

# ---- the card shades ---------------------------------------------------------
# Vertical strips stretched over the card. 8 wide, not 1 (see row-fade).
SHADE = (5, 6, 12)  # #05060c
SHADE_H = 256


def linear_stops(t, stops):
    """stops: [(offset, alpha)] with offset measured from the card's FOOT."""
    if t <= stops[0][0]:
        return stops[0][1]
    for (p0, a0), (p1, a1) in zip(stops, stops[1:]):
        if t <= p1:
            return a0 + (a1 - a0) * (t - p0) / (p1 - p0)
    return stops[-1][1]


CARD_SHADES = {
    # .card-shade: 0.92 at the foot, clear 45% up
    'aurora_card_shade_v.png': [(0.0, 0.92), (0.45, 0.0)],
    # glass.css .card.wide .card-shade (the frame card)
    'aurora_card_frame_shade.png': [(0.0, 0.95), (0.24, 0.72), (0.52, 0.18), (0.68, 0.0)],
}
for name, stops in CARD_SHADES.items():
    strip = Image.new('RGBA', (8, SHADE_H))
    strip.putdata([SHADE + (round(255 * linear_stops(1 - (y + 0.5) / SHADE_H, stops)),)
                   for y in range(SHADE_H) for _ in range(8)])
    path = os.path.join(DRAWABLE, name)
    strip.save(path, optimize=True)
    print(f'{name}: 8x{SHADE_H}')
