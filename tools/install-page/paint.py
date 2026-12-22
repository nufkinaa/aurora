#!/usr/bin/env python3
"""The invented films' artwork (catalogue.js): for every title a wide picture,
a poster of the same world and its name as a drawing, and stills for episodes.
Everything is painted here from numbers: land with real light and shadow, water
that mirrors it, clouds, forests, cities, planets, and small dark figures that
give it a size. Nothing is a real film's picture and nothing is fetched.

  python paint.py <out dir> <titles.json> [id ...]

titles.json: [{ id, name, kind, art: { scene, tone, ... } }] (catalogue.js artList()).
Writes backdrop-<id>.jpg (1920x1080), poster-<id>.jpg (600x900), logo-<id>.png
and still-NN.jpg (1280x720). The same input always paints the same pictures.
Needs Python 3 with Pillow, numpy and scipy.
"""
import json, math, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from scipy.ndimage import gaussian_filter, map_coordinates

# tone: zenith, middle sky, glow at the horizon, sun or moon, ground, haze
TONES = {
    "dusk":    ((8, 13, 38), (62, 52, 98), (255, 142, 84), (255, 222, 176), (74, 60, 66), (150, 96, 104)),
    "gold":    ((38, 44, 66), (150, 112, 92), (255, 186, 96), (255, 238, 196), (112, 78, 48), (214, 150, 96)),
    "rose":    ((22, 18, 54), (118, 72, 122), (255, 158, 158), (255, 226, 214), (86, 60, 80), (196, 122, 142)),
    "ice":     ((18, 38, 70), (86, 128, 168), (206, 226, 238), (255, 255, 252), (92, 106, 122), (170, 196, 214)),
    "night":   ((3, 6, 18), (10, 22, 50), (44, 82, 122), (226, 236, 255), (40, 50, 68), (34, 58, 88)),
    "teal":    ((3, 12, 22), (8, 44, 62), (70, 156, 158), (226, 250, 246), (34, 58, 62), (44, 104, 112)),
    "violet":  ((8, 5, 28), (48, 28, 104), (176, 112, 226), (244, 222, 255), (58, 44, 88), (108, 72, 158)),
    "fire":    ((12, 6, 12), (74, 20, 20), (255, 98, 36), (255, 206, 128), (58, 32, 28), (150, 56, 34)),
    "copper":  ((34, 22, 34), (142, 72, 52), (250, 164, 92), (255, 232, 190), (150, 82, 50), (206, 122, 76)),
    "storm":   ((14, 20, 28), (48, 62, 74), (138, 152, 152), (222, 232, 226), (50, 58, 60), (92, 108, 112)),
    "emerald": ((3, 12, 16), (8, 50, 48), (96, 196, 142), (232, 255, 236), (30, 58, 48), (44, 112, 90)),
    "mist":    ((74, 90, 104), (138, 152, 160), (212, 214, 206), (255, 252, 240), (74, 86, 82), (176, 184, 182)),
}
A = lambda c: np.array(c, np.float32) / 255.0
clip01 = lambda v: np.clip(v, 0, 1)
smooth = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(clip01((v - a) / (b - a)))


# ---------- noise ----------
def grain(rng, w, h, cells, aspect=1.0):
    """One octave: a small random grid drawn large."""
    gw, gh = max(3, int(cells)), max(3, int(cells * h / w * aspect))
    g = Image.fromarray(rng.random((gh + 3, gw + 3), np.float32), "F")
    return np.asarray(g.resize((w, h), Image.BICUBIC, box=(1, 1, gw + 1, gh + 1)))


def fbm(rng, w, h, cells, octaves=6, gain=0.5, aspect=1.0):
    out, amp, total = np.zeros((h, w), np.float32), 1.0, 0.0
    for _ in range(octaves):
        out += grain(rng, w, h, cells, aspect) * amp
        total += amp
        amp *= gain
        cells *= 2.03
    return out / total


def ridged(rng, n, cells, octaves=9):
    """Mountains: sharp crests, detail that gathers on them."""
    out, amp, weight, total = np.zeros((n, n), np.float32), 1.0, 1.0, 0.0
    for _ in range(octaves):
        r = 1 - np.abs(2 * grain(rng, n, n, cells) - 1)
        r = r * r * weight
        weight = clip01(r * 1.9)
        out += r * amp
        total += amp
        amp *= 0.5
        cells *= 2.07
    return out / total


# ---------- the sky ----------
def sky(rng, w, h, tone, hor, sun=None, stars=0.0, clouds=0.5, aurora=False, disc=1.0, space=False):
    zen, mid, glow, light, _, _ = map(A, tone)
    if space:
        veil = fbm(rng, w, h, 2.4, 5)[..., None]
        zen, mid, glow, hor = zen * 0.30, zen * 0.62 + mid * 0.10, mid * 0.45, h * 1.6
    y = np.linspace(0, 1, h, dtype=np.float32)[:, None] * h
    x = np.arange(w, dtype=np.float32)[None, :]
    up = clip01(1 - y / hor)                      # 1 at the top, 0 at the horizon
    img = mid + (zen - mid) * smooth(0.12, 1.0, up)[..., None]
    img = np.repeat(img, w, 1) if img.shape[1] == 1 else img
    sx, sy, sr = sun or (0.5, 0.0, 0)
    sx, sy, sr = sx * w, hor - sy * hor, sr * w
    side = np.exp(-((x - sx) / (0.62 * w)) ** 2)
    near = np.exp(-up * 5.2) * (0.25 + 0.75 * side)
    img = img + (glow - img) * (near * 0.9)[..., None]
    if space:
        img = img + mid * smooth(0.5, 0.8, veil) * 0.9
    if stars:
        n = int(w * h / 1500 * stars)
        s = np.zeros((h, w), np.float32)
        ys, xs = (rng.random(n) ** 1.2 * min(hor, h - 1)).astype(int), (rng.random(n) * w).astype(int)
        s[ys, xs] = 0.12 + rng.random(n) ** 7 * 1.5
        s = np.maximum(s, gaussian_filter(np.where(s > 0.75, s, 0), 1.1) * 4)
        img += (s * smooth(0.05, 0.4, up) * (1 - 0.9 * near))[..., None]
    if aurora:
        # a soft band of light, not a curtain of stripes
        yy = fbm(rng, w, h, 3, 4) * 0.5 + 0.12
        for k, (c, off, wide) in enumerate((((70, 240, 166), 0.0, 0.13), ((120, 130, 255), -0.15, 0.16))):
            base = yy[int(h * 0.3)][None, :] * hor * 0.95 + off * hor
            d = (y - base) / (wide * hor)
            band = np.where(d > 0, np.exp(-d * d * 5), np.exp(-d * d * 0.55))
            rays = 0.55 + 0.45 * grain(rng, w, 8, 60)[3][None, :] * grain(rng, w, 8, 9)[4][None, :] * 2
            img += (band * rays * (0.62 if k == 0 else 0.5))[..., None] * A(c)
    if clouds:
        # seen from below: they stretch and flatten towards the horizon
        c = fbm(rng, w, h * 2, 3.2, 7, 0.55, 2.2)
        depth = 1 / (up + 0.16)
        cy = np.clip(depth / depth.max() * (h * 2 - 2), 0, h * 2 - 1)
        cx = (x - w / 2) * (0.32 + depth / depth.max()) + w / 2
        c = map_coordinates(c, [np.broadcast_to(cy, (h, w)), np.broadcast_to(cx, (h, w)) % (w - 1)], order=1)
        lo = 0.66 - 0.26 * clouds
        body = smooth(lo, lo + 0.22, c) * smooth(0.0, 0.10, up) * (0.45 + 0.55 * clouds)
        rim = smooth(lo - 0.03, lo + 0.05, c) - smooth(lo + 0.05, lo + 0.16, c)
        lit = np.exp(-(((x - sx) / (0.42 * w)) ** 2 + ((y - sy) / (0.5 * hor)) ** 2))
        dark = mid * 0.52 + zen * 0.30
        col = dark + (glow - dark) * (0.10 + 0.72 * lit * (1 - 0.75 * smooth(lo + 0.1, lo + 0.34, c)))[..., None]
        img = img + (col - img) * (body * 0.86)[..., None]
        img += (clip01(rim) * lit * smooth(0.0, 0.1, up) * 0.42)[..., None] * light
    if sr:
        d = np.sqrt((x - sx) ** 2 + (y - sy) ** 2)
        img += (np.exp(-d / (sr * 1.1 + 1)) * 0.5 + np.exp(-d / (0.13 * w)) * 0.34 + np.exp(-d / (0.34 * w)) * 0.13)[..., None] * light
        if disc:
            ball = clip01((sr - d) / 1.6 + 0.5) * disc
            face = 0.93 + 0.14 * (fbm(rng, w, h, 16, 4) - 0.5) * (2.4 if disc < 1 or sr > 0.03 * w else 0)
            img = img + (light * 1.9 * face[..., None] - img) * ball[..., None]
    return img


# ---------- land ----------
def land(rng, img, tone, hor, kind="peaks", tall=1.0, snow=0.5, haze=1.0, sun=(0.7, 0.2, 0), water=None, fov=1.0, valley=0.6, rough=None):
    """A height map looked at from inside it: every pixel is a point on the
    ground, lit from where the sun stands, with the shadows other land throws."""
    h, w = img.shape[:2]
    _, mid, glow, light, ground, mist = map(A, tone)
    n = 1536
    if kind == "dunes":
        base = fbm(rng, n, n, 5, 3, 0.45)
        warp = fbm(rng, n, n, 4, 3) * 150
        yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
        t = ((xx * 0.42 + yy + warp * 2.2) / 118.0) % 1.0
        crest = np.where(t < 0.72, t / 0.72, (1 - t) / 0.28)
        hm = gaussian_filter((crest ** 1.3 * 0.55 + base) * 62 * tall, 1.2)
        ripple = np.sin((xx * 0.3 + yy + warp * 3) * 1.5) * 0.10
    elif kind == "hills":
        hm = fbm(rng, n, n, 5, 6, 0.42) * 74 * tall
        ripple = 0
    else:
        hm = (ridged(rng, n, 4.2) * 0.80 + fbm(rng, n, n, 3, 5) * 0.35) * 230 * tall
        ripple = 0
    # the middle opens up, so the eye has somewhere to go; the near ground stays low
    xx = np.linspace(-1, 1, n, dtype=np.float32)[None, :]
    zz = np.linspace(0, 1, n, dtype=np.float32)[:, None]
    if kind == "peaks":
        hm = hm * (1 - valley + valley * smooth(0.0, 0.55, np.abs(xx + 0.10 * np.sin(zz * 9)))) * (0.10 + 0.90 * smooth(0.02, 0.52, zz)) * (0.35 + 0.65 * smooth(0, 1, 1.25 - zz * 0.2))
    gy, gx = np.gradient(hm)
    # light and thrown shadows, along the ground from the sun's side
    side = 1.0 if sun[0] > 0.5 else -1.0
    low = 0.30 + sun[1] * 0.9
    ray = np.arange(n, dtype=np.float32)[None, :] * low * side
    line = hm + ray if side > 0 else hm + ray
    shade = np.maximum.accumulate(line[:, ::-1], 1)[:, ::-1] if side > 0 else np.maximum.accumulate(line, 1)
    lit = gaussian_filter(np.exp(-np.maximum(shade - line, 0) * 0.35), 1.0)
    nrm = np.sqrt(gx * gx + gy * gy + 1)
    face = clip01((-gx * side * 0.80 + gy * 0.25 + low) / nrm / 1.15)
    slope = 1 / nrm
    # the camera
    f = fov * max(w, h * 0.9)
    eye = float(hm[2:40, n // 2 - 60:n // 2 + 60].max()) + (17 if kind != "peaks" else 24)
    if water is not None:
        water = float(np.quantile(hm[int(n * 0.03):int(n * 0.55), n // 4:3 * n // 4], water))
        eye = water + 15
    z = np.geomspace(3.0, n - 3.0, 1100).astype(np.float32)
    col = (np.arange(w, dtype=np.float32) - w / 2) / f
    px = n / 2 + col[None, :] * z[:, None]
    pz = np.repeat(z[:, None], w, 1)
    px = np.abs((px + n) % (2 * n) - n)          # past the map's side it is mirrored
    px = np.minimum(px, n - 1.001)
    H = map_coordinates(hm, [pz, px], order=1)
    top = np.maximum.accumulate((H - eye) * f / z[:, None], 0)   # how far above the horizon each step reaches
    rows = hor - np.arange(h, dtype=np.float32)
    hit = np.empty((h, w), np.int32)
    for i in range(w):
        hit[:, i] = np.searchsorted(top[:, i], rows, side="left")
    land_at = hit < len(z)
    zi = np.minimum(hit, len(z) - 1)
    Z = z[zi]
    X = np.take_along_axis(px, zi, 0)
    at = [Z, X]
    get = lambda m: map_coordinates(m, at, order=1)
    hh, sl, li, fa = get(hm), get(slope), get(lit), get(face)
    tex = get(fbm(rng, n, n, 160, 4, 0.6))
    white = smooth(0.62 - 0.35 * snow, 0.86 - 0.30 * snow, sl + (tex - 0.5) * 0.35) * smooth(120 * (1 - snow) * tall, 210 * (1 - snow) * tall + 1, hh) if snow else np.zeros_like(hh)
    rock = ground * (0.55 + 0.75 * tex[..., None])
    if kind == "dunes":
        rock = ground * (0.95 + 0.25 * tex[..., None] + get(np.broadcast_to(ripple, (n, n)))[..., None] * np.exp(-Z / 220)[..., None])
    base = rock + (np.array([0.93, 0.95, 1.0], np.float32) - rock) * white[..., None]
    ambient = mid * 0.55 + glow * 0.12 + 0.03
    colr = base * (ambient + (light * 0.55 + glow * 0.75) * (li * fa)[..., None])
    fog = 1 - np.exp(-(Z / (n * 0.62 / max(haze, 0.01))) ** 1.35)
    fog = clip01(fog + 0.35 * haze * np.exp(-np.maximum(hh - 6, 0) / 26) * smooth(60, 700, Z))
    glowing = np.exp(-((np.arange(w)[None, :] - sun[0] * w) / (0.45 * w)) ** 2)[..., None]
    air = mist * 0.8 + (glow - mist * 0.8) * (0.62 * glowing)
    colr = colr + (air - colr) * (fog * 0.93)[..., None]
    edge = gaussian_filter(land_at.astype(np.float32), 0.6)[..., None]
    out = img + (colr - img) * edge
    if water is not None:
        out = lake(rng, out, tone, hor, sun, strength=0.9, level=(eye - water) * f, depth=Z, over=land_at)
    return out


def lake(rng, img, tone, hor, sun, strength=0.9, level=None, depth=None, over=None, chop=1.0):
    """Water below the horizon: the picture above it, upside down, broken by ripples."""
    h, w = img.shape[:2]
    y0 = int(hor) + 1
    if y0 >= h - 2:
        return img
    rows = np.arange(y0, h, dtype=np.float32)
    near = (rows - hor) / (h - hor)
    dist = 1 / (near + 0.02)
    # ripples: stretched sideways, larger towards the eye
    n1 = fbm(rng, w, 1400, 26, 5, 0.6, 9)
    ry = np.clip(dist / dist.max() * 1390, 0, 1390)
    rip = map_coordinates(n1, [np.repeat(ry[:, None], w, 1), np.repeat(((np.arange(w) - w / 2) * (0.25 + 0.75 * (dist / dist.max()))[:, None] + w / 2), 1, 0)], order=1) - 0.5
    push = rip * (10 + 190 * near[:, None]) * (h / 1080) * chop
    src = np.clip(hor - (rows - hor)[:, None] * 0.92 + push - 2, 0, hor - 1)
    xs = np.clip(np.arange(w)[None, :] + rip * 34 * near[:, None], 0, w - 1)
    mirror = np.stack([map_coordinates(img[..., c], [src, np.broadcast_to(xs, src.shape)], order=1) for c in range(3)], -1)
    deep = A(tone[0]) * 0.55 + A(tone[5]) * 0.10
    k = (strength * (0.86 - 0.42 * near))[:, None, None]
    water = deep + (mirror - deep) * k
    # the light on it
    if sun[2] or sun[1] > 0:
        path = np.exp(-((np.arange(w)[None, :] - sun[0] * w) / ((0.018 + 0.10 * near[:, None]) * w)) ** 2)
        spark = smooth(0.03, 0.20, rip + 0.05) * path
        water += (spark * (0.85 - 0.45 * near[:, None]))[..., None] * A(tone[3])
    if level is not None:
        wz = level / np.maximum(rows - hor, 0.5)[:, None]
        mask = gaussian_filter((~over[y0:] | (depth[y0:] > wz)).astype(np.float32), 0.7)[..., None]
        water = img[y0:] + (water - img[y0:]) * mask
    out = img.copy()
    out[y0:] = water
    return out


def forest(rng, img, tone, hor, rows=5, haze=1.0, lamp=None):
    """Pines in fog, one stand behind the other."""
    h, w = img.shape[:2]
    mist, ground = A(tone[5]), A(tone[4])
    if lamp:
        x, y = np.arange(w)[None, :], np.arange(h)[:, None]
        d = np.hypot(x - lamp[0] * w, (y - lamp[1] * h) * 1.15)
    for i in range(rows):
        t = i / max(1, rows - 1)
        S = 2
        im = Image.new("L", (w * S, h * S), 0)
        d2 = ImageDraw.Draw(im)
        foot = (hor + (h * 1.06 - hor) * t ** 1.1) * S
        tall = h * (0.16 + 0.80 * t ** 1.6) * S
        roll = grain(rng, w, 8, 4 + 2 * i)[4]
        gap = tall * (0.20 + 0.16 * t)
        x = -gap
        while x < w * S + gap:
            xi = int(np.clip(x / S, 0, w - 1))
            th = tall * rng.uniform(0.62, 1.12) * (0.75 + 0.5 * roll[xi])
            if t > 0.9 and abs(x / S / w - 0.5) < 0.24:      # the front row leaves the middle open
                x += gap * 0.6
                continue
            fy, half, y = foot + rng.uniform(-6, 14) * S, th * rng.uniform(0.13, 0.18), foot - th
            d2.rectangle([x - th * 0.010, foot - th * 0.9, x + th * 0.010, fy + 40 * S], fill=255)
            tiers = 24 + 9 * i
            for k in range(tiers):
                q = k / tiers
                yy = y + (fy - y) * q
                reach = half * (0.06 + 0.94 * q ** 0.85) * rng.uniform(0.55, 1.12)
                drop = th / tiers * rng.uniform(1.6, 3.0)
                d2.polygon([(x, yy), (x - reach, yy + drop), (x - reach * 0.45, yy + drop * 0.82), (x, yy + drop * 1.5), (x + reach * 0.45, yy + drop * 0.82), (x + reach * rng.uniform(0.8, 1.1), yy + drop)], fill=255)
            x += gap * rng.uniform(0.45, 1.25)
        bank = grain(rng, w, 8, 6 + 3 * i)[5]
        d2.polygon([(0, h * S + 9)] + [(k * S, foot + (8 - 46 * (1 - 0.4 * t) * bank[min(w - 1, k)]) * S) for k in range(0, w + 8, 8)] + [(w * S, h * S + 9)], fill=255)
        m = np.asarray(im.resize((w, h), Image.LANCZOS), np.float32) / 255
        far = (1 - t) ** 1.15 * 0.80 * haze
        col = ground * 0.16 + (mist * 0.92 - ground * 0.16) * far
        fade = 1 - 0.45 * haze * smooth(foot / S - tall / S * 0.55, foot / S, np.arange(h, dtype=np.float32))[:, None] * (1 - t)
        img = img + (col - img) * (m * fade)[..., None]
        if lamp and i == rows - 2:
            for r, k in ((0.30, 0.22), (0.10, 0.45), (0.028, 0.9)):
                img = img + (np.exp(-d / (r * w)) * k)[..., None] * A((255, 196, 120))
    return img


def city(rng, img, tone, hor, rows=4, wet=True, haze=1.0):
    """A skyline at night in its own haze, over water or a wet road."""
    h, w = img.shape[:2]
    mist, warm = A(tone[5]), [A((255, 206, 134)), A((255, 232, 190)), A((178, 214, 255)), A((255, 160, 90))]
    foot = int(hor)
    up = np.clip((hor - np.arange(h)) / (h * 0.42), 0, 9)
    img = img + (np.exp(-up * 1.3) * (np.arange(h) < hor) * 0.34 * haze)[:, None, None] * A(tone[2])
    for i in range(rows):
        t = i / max(1, rows - 1)
        m, glow = np.zeros((h, w), np.float32), np.zeros((h, w, 3), np.float32)
        x = -rng.uniform(0, 60)
        swell = grain(rng, w, 8, 5)[4]
        while x < w:
            bw = w * rng.uniform(0.022, 0.060) * (0.7 + 0.7 * t)
            bh = h * (0.10 + 0.40 * swell[int(np.clip(x, 0, w - 1))] * rng.uniform(0.5, 1.25)) * (1.12 - 0.35 * t)
            a, b, top = int(max(0, x)), int(min(w, x + bw)), int(foot - bh)
            if b > a:
                m[max(0, top):foot, a:b] = 1
                if rng.random() < 0.35:                         # a set-back, a mast
                    q = int(bw * 0.22)
                    m[max(0, top - int(bh * 0.10)):top, a + q:max(a + q, b - q)] = 1
                if rng.random() < 0.18:
                    mx = (a + b) // 2
                    m[max(0, top - int(bh * 0.26)):top, mx:mx + 2] = 1
                sx, sy = max(4, int(5 + 5 * t)), max(5, int(7 + 6 * t))
                c = warm[rng.integers(0, 4)]
                busy = rng.uniform(0.10, 0.42)
                for wy in range(max(0, top) + sy, foot - 3, sy):
                    row_on = rng.random() < 0.12
                    for wx in range(a + 3, b - 3, sx):
                        if rng.random() < (0.85 if row_on else busy):
                            glow[wy:wy + max(2, sy // 2 - 1), wx:wx + max(2, sx // 2)] = c * rng.uniform(0.25, 1.0)
            x += bw * rng.uniform(0.92, 1.25)
        far = (1 - t) * 0.72 * haze
        body = A(tone[0]) * 0.55 + (mist * 0.8 - A(tone[0]) * 0.55) * far
        img = img + (body - img) * m[..., None]
        img += glow * (0.85 - 0.45 * far) + np.stack([gaussian_filter(glow[..., c], 7) for c in range(3)], -1) * 0.55
        img += (np.exp(-((np.arange(h) - foot) / (h * 0.09)) ** 2) * (np.arange(h) < foot) * 0.12 * haze)[:, None, None] * A(tone[2])
    if wet:
        img = lake(rng, img, tone, hor, (0.5, 0, 0), 0.92, chop=1.6)
    return img


def planet(rng, img, tone, cx, cy, r, sunx=-0.6, bands=False, ring=False):
    """A world seen from outside: lit from one side, clouds, a thin line of air."""
    h, w = img.shape[:2]
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    nx, ny = (x - cx * w) / (r * w), (y - cy * h) / (r * w)
    d2 = nx * nx + ny * ny
    nz = np.sqrt(clip01(1 - d2))
    skin = fbm(rng, 1024, 1024, 5, 7, 0.55, 5.0 if bands else 1.0)
    u, v = (np.arcsin(np.clip(nx, -1, 1)) / math.pi + 0.5) * 1000, (np.arcsin(np.clip(ny, -1, 1)) / math.pi + 0.5) * 1000
    s = map_coordinates(skin, [v, u], order=1)
    veil = map_coordinates(fbm(rng, 1024, 1024, 4, 7, 0.58, 4.0 if bands else 1.6), [v, u], order=1)
    sun = np.array([sunx, -0.45, 0.42], np.float32)
    sun /= np.linalg.norm(sun)
    day = clip01(nx * sun[0] + ny * sun[1] + nz * sun[2])
    land_c, sea, white = A(tone[4]) * 1.2, A(tone[1]) * 0.9, A(tone[3])
    col = sea + (land_c - sea) * smooth(0.46, 0.56, s)[..., None]
    col = col + (white - col) * smooth(0.52, 0.72, veil)[..., None] * 0.85
    col = col * (day[..., None] * 1.25 + 0.012)
    rim = np.exp(-(1 - np.sqrt(np.minimum(d2, 1))) * 16) * smooth(-0.25, 0.6, nx * sun[0] + ny * sun[1])
    col += rim[..., None] * A(tone[2]) * 0.9
    m = clip01((1 - np.sqrt(d2)) * r * w / 1.4 + 0.5)[..., None]
    halo = np.exp(-np.maximum(np.sqrt(d2) - 1, 0) * 15) * smooth(-0.35, 0.7, (nx * sun[0] + ny * sun[1]) / np.sqrt(d2 + 1e-6))
    img = img + halo[..., None] * A(tone[2]) * 0.62
    img = img + (col - img) * m
    if ring:
        ex, ey = nx * 0.94 + ny * 0.34, (ny * 0.94 - nx * 0.34) / 0.20
        q = np.hypot(ex, ey)
        dust = np.interp(q, np.linspace(1.3, 2.3, 64), rng.random(64) * 0.6 + 0.4) * smooth(1.30, 1.36, q) * (1 - smooth(2.18, 2.3, q))
        front = (ey > 0) | (d2 > 1)
        img += (dust * front * 0.55)[..., None] * A(tone[3])
    return img


# ---------- small dark things that give a picture its size ----------
def shape(img, pts_or_draw, x, y, size, col, soft=0.6, rim=None, draw_wide=False):
    """Draws into a 4x mask around (x, y), size px tall; x, y is where it stands."""
    h, w = img.shape[:2]
    S = 4
    box = int(size * (8 if draw_wide else 1.9)) + 6
    im = Image.new("L", (box * 2 * S, box * 2 * S), 0)
    pts_or_draw(ImageDraw.Draw(im), lambda a, b: ((box + a * size) * S, (box * 1.65 - b * size) * S), size * S)
    m = np.asarray(im.resize((box * 2, box * 2), Image.LANCZOS), np.float32) / 255
    m = gaussian_filter(m, soft) if soft else m
    X, Y = int(x * w) - box, int(y * h) - int(box * 1.65)
    x0, y0, x1, y1 = max(0, X), max(0, Y), min(w, X + 2 * box), min(h, Y + 2 * box)
    if x1 <= x0 or y1 <= y0:
        return img
    m = m[y0 - Y:y1 - Y, x0 - X:x1 - X]
    out = img.copy()
    part = out[y0:y1, x0:x1]
    part += (A(col) - part) * m[..., None]
    if rim:
        dx = 1.6 * rim[1]
        edge = clip01(m - np.roll(m, int(round(dx * max(1, size / 160))), 1))
        part += edge[..., None] * A(rim[0]) * 0.38
    return out


def person(d, p, s, coat=0.0):
    d.ellipse([*p(-0.050, 1.0), *p(0.052, 0.868)], fill=255)
    right = [(0.028, 0.885), (0.034, 0.845), (0.098, 0.815), (0.122, 0.765), (0.130, 0.62), (0.120, 0.47), (0.108, 0.44), (0.112 + coat, 0.27), (0.066, 0.262), (0.070, 0.02), (0.092, 0.0), (0.022, 0.0), (0.012, 0.25)]
    left = [(-0.010, 0.25), (-0.040, 0.0), (-0.104, 0.0), (-0.084, 0.03), (-0.072, 0.258), (-0.108 - coat, 0.275), (-0.104, 0.44), (-0.120, 0.47), (-0.126, 0.62), (-0.116, 0.765), (-0.092, 0.815), (-0.034, 0.845), (-0.028, 0.885)]
    d.polygon([p(*q) for q in right + left], fill=255)


def lighthouse(d, p, s):
    d.polygon([p(-0.10, 0), p(0.10, 0), p(0.062, 0.74), p(-0.062, 0.74)], fill=255)
    d.rectangle([*p(-0.095, 0.77), *p(0.095, 0.735)], fill=255)
    d.rectangle([*p(-0.045, 0.88), *p(0.045, 0.76)], fill=255)
    d.polygon([p(-0.062, 0.88), p(0.062, 0.88), p(0, 0.97)], fill=255)
    d.polygon([p(0.12, 0), p(0.42, 0), p(0.42, 0.14), p(0.27, 0.24), p(0.12, 0.14)], fill=255)


def boat(d, p, s):
    d.polygon([p(-0.62, 0.16), p(0.70, 0.22), p(0.52, 0.0), p(-0.50, 0.0)], fill=255)
    d.polygon([p(-0.34, 0.16), p(0.08, 0.18), p(0.04, 0.40), p(-0.30, 0.40)], fill=255)
    d.line([p(0.12, 0.2), p(0.12, 0.95)], fill=255, width=int(s * 0.018) + 1)
    d.line([p(0.12, 0.95), p(0.66, 0.22)], fill=255, width=int(s * 0.007) + 1)
    d.line([p(0.12, 0.95), p(-0.58, 0.18)], fill=255, width=int(s * 0.007) + 1)


def ferry(d, p, s):
    d.polygon([p(-1.3, 0.24), p(1.35, 0.28), p(1.16, 0.0), p(-1.18, 0.0)], fill=255)
    d.rectangle([*p(-1.10, 0.42), *p(0.92, 0.2)], fill=255)
    d.rectangle([*p(-0.92, 0.58), *p(0.66, 0.4)], fill=255)
    d.rectangle([*p(0.20, 0.74), *p(0.56, 0.56)], fill=255)
    d.polygon([p(-0.46, 0.56), p(-0.22, 0.56), p(-0.25, 0.86), p(-0.45, 0.86)], fill=255)


def dish(d, p, s):
    d.polygon([p(-0.16, 0), p(0.16, 0), p(0.05, 0.46), p(-0.05, 0.46)], fill=255)
    d.chord([*p(-0.56, 1.02), *p(0.40, 0.30)], 12, 168, fill=255)
    d.line([p(-0.08, 0.40), p(-0.02, 1.0)], fill=255, width=int(s * 0.02) + 1)
    d.line([p(-0.50, 0.62), p(-0.02, 1.0)], fill=255, width=int(s * 0.012) + 1)
    d.line([p(0.34, 0.62), p(-0.02, 1.0)], fill=255, width=int(s * 0.012) + 1)


def cabin(d, p, s):
    d.rectangle([*p(-0.5, 0.42), *p(0.5, 0)], fill=255)
    d.polygon([p(-0.62, 0.40), p(0.62, 0.40), p(0.34, 0.82), p(-0.34, 0.82)], fill=255)
    d.rectangle([*p(0.16, 1.0), *p(0.27, 0.6)], fill=255)


def truck(d, p, s):
    d.polygon([p(-1.0, 0.18), p(-1.0, 0.52), p(-0.18, 0.52), p(-0.18, 0.92), p(0.32, 0.92), p(0.52, 0.56), p(0.98, 0.50), p(1.0, 0.18)], fill=255)
    for cx in (-0.62, 0.62):
        d.ellipse([*p(cx - 0.2, 0.34), *p(cx + 0.2, -0.06)], fill=255)


def islet(d, p, s):
    """A low rock in the water for something to stand on."""
    d.polygon([p(-1.6, -0.02), p(-1.25, 0.03), p(-0.9, 0.04), p(-0.62, 0.11), p(-0.2, 0.13), p(0.25, 0.12), p(0.55, 0.13), p(0.9, 0.08), p(1.2, 0.04), p(1.6, -0.02), p(0.8, -0.05), p(-0.7, -0.05)], fill=255)


def steeple(d, p, s):
    d.rectangle([*p(-0.13, 0.62), *p(0.13, 0)], fill=255)
    d.polygon([p(-0.16, 0.61), p(0.16, 0.61), p(0, 1.0)], fill=255)
    d.line([p(0, 0.98), p(0, 1.09)], fill=255, width=int(s * 0.014) + 1)
    d.line([p(-0.035, 1.055), p(0.035, 1.055)], fill=255, width=int(s * 0.014) + 1)
    d.polygon([p(0.12, 0), p(0.72, 0), p(0.72, 0.18), p(0.62, 0.38), p(0.12, 0.38)], fill=255)


def train(d, p, s):
    for k in range(6):
        d.rounded_rectangle([*p(-6 + k * 2.02, 0.95), *p(-4.05 + k * 2.02, 0.12)], s * 0.10, fill=255)
    d.polygon([p(6.1, 0.12), p(6.1, 0.95), p(6.5, 0.90), p(7.1, 0.12)], fill=255)
    d.rectangle([*p(-9, 0.12), *p(14, 0.02)], fill=255)


def dome(d, p, s):
    d.pieslice([*p(-0.6, 0.62), *p(0.6, -0.6)], 180, 360, fill=255)
    d.rectangle([*p(-0.95, 0.2), *p(0.95, 0)], fill=255)
    d.line([p(0.78, 0.1), p(0.78, 0.98)], fill=255, width=int(s * 0.022) + 1)
    d.pieslice([*p(-1.25, 0.34), *p(-0.6, -0.34)], 180, 360, fill=255)


def bird(d, p, s):
    d.polygon([p(-0.95, 0.72), p(-0.45, 0.62), p(-0.08, 0.46), p(0.0, 0.52), p(0.08, 0.46), p(0.45, 0.62), p(0.95, 0.72), p(0.42, 0.48), p(0.10, 0.32), p(0.07, 0.12), p(0, 0.18), p(-0.07, 0.12), p(-0.10, 0.32), p(-0.42, 0.48)], fill=255)


def tree(rng):
    def draw(d, p, s):
        def limb(x, y, a, ln, wd, k):
            x2, y2 = x + math.sin(a) * ln, y + math.cos(a) * ln
            d.line([p(x, y), p(x2, y2)], fill=255, width=max(1, int(wd * s)))
            if k:
                for _ in range(3 if k > 2 else 2):
                    limb(x2, y2, a + rng.uniform(-0.75, 0.75), ln * rng.uniform(0.62, 0.86), wd * 0.62, k - 1)
        limb(0, 0, rng.uniform(-0.08, 0.08), 0.26, 0.055, 7)
    return draw


def bust(d, p, s):
    d.ellipse([*p(-0.150, 1.0), *p(0.150, 0.615)], fill=255)
    d.polygon([p(-0.092, 0.72), p(0.092, 0.72), p(0.100, 0.56), p(0.17, 0.505), p(0.37, 0.43), p(0.47, 0.33), p(0.53, 0.0), p(0.55, -0.6), p(-0.55, -0.6), p(-0.53, 0.0), p(-0.47, 0.33), p(-0.37, 0.43), p(-0.17, 0.505), p(-0.100, 0.56)], fill=255)


THINGS = {"person": person, "keeper": lambda d, p, s: person(d, p, s, 0.05), "lighthouse": lighthouse, "boat": boat, "ferry": ferry, "dish": dish, "cabin": cabin, "truck": truck, "dome": dome, "steeple": steeple, "train": train, "islet": islet, "bird": bird, "bust": bust}


def lamp(img, x, y, r, col=(255, 200, 128), k=1.0):
    h, w = img.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.hypot(xx - x * w, yy - y * h) / max(w, h)
    return img + (np.exp(-d / r) * 0.75 * k + np.exp(-d / (r * 0.18)) * 0.9 * k + np.exp(-d / (r * 4)) * 0.12 * k)[..., None] * A(col)


def beam(img, x, y, angle, col=(255, 236, 190), k=0.5, spread=0.055):
    h, w = img.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dx, dy = xx - x * w, yy - y * h
    c, s = math.cos(angle), math.sin(angle)
    along, off = dx * c + dy * s, -dx * s + dy * c
    m = np.exp(-(off / (np.maximum(along, 1) * spread + 3)) ** 2) * (along > 0) * np.exp(-along / (0.55 * w))
    return img + (m * k)[..., None] * A(col)


# ---------- a picture ----------
def develop(rng, img, warm=0.0):
    """What a lens and film do: bloom, contrast, colour in the shadows, grain, darker corners."""
    h, w = img.shape[:2]
    img = np.maximum(img, 0)
    hot = np.maximum(img - 0.72, 0)
    img = img + np.stack([gaussian_filter(hot[..., c], w / 70) for c in range(3)], -1) * 0.85
    img = 1 - np.exp(-img * 1.45)
    img = img * img * (3 - 2 * img) * 0.45 + img * 0.55
    grey = img.mean(-1, keepdims=True)
    img = img + (1 - grey) * np.array([-0.012, 0.004, 0.020], np.float32) + grey * np.array([0.016, 0.002, -0.014], np.float32)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    v = 1 - 0.34 * clip01(np.hypot((x / w - 0.5) * 1.25, (y / h - 0.5) * 1.15) * 1.25) ** 2.4
    img = img * v[..., None]
    g = gaussian_filter(rng.standard_normal((h, w)).astype(np.float32), 0.65) * 0.021
    return Image.fromarray((clip01(img + (g * (0.5 + 0.9 * (1 - grey[..., 0])))[..., None]) * 255 + rng.random(img.shape) * 0.9).clip(0, 255).astype(np.uint8))


def scene(w, h, seed, art):
    """art: { scene, tone, sun: [x, height, size], things: [[name, x, y, size, ...]], and what the scene takes }"""
    rng = np.random.default_rng(seed)
    a = dict(art or {})
    kind = a.get("scene", "peaks")
    tone = TONES[a.get("tone", "dusk")]
    tall_page = h > w
    hor = h * a.get("horizon", 0.56 if not tall_page else 0.50)
    sun = tuple(a.get("sun", (0.68, 0.16, 0)))
    if tall_page and sun[2]:
        sun = (0.5 + (sun[0] - 0.5) * 0.72, sun[1], sun[2] * 1.75)
    img = sky(rng, w, h, tone, hor, sun, a.get("stars", 0), a.get("clouds", 0.5), a.get("aurora", False), a.get("disc", 1.0), a.get("space", False))
    if kind in ("peaks", "hills", "dunes"):
        img = land(rng, img, tone, hor, kind, a.get("tall", 1.0), a.get("snow", 0.5 if kind == "peaks" else 0), a.get("haze", 1.0), sun, a.get("water"), a.get("fov", 1.0), a.get("valley", 0.6))
    elif kind == "sea":
        if a.get("shore"):
            img = land(rng, img, tone, hor, "peaks", a["shore"], a.get("snow", 0), a.get("haze", 1.3), sun, a.get("water", 0.72), a.get("fov", 1.0), a.get("valley", 0.9))
        else:
            img = lake(rng, img, tone, hor, sun, 0.94, chop=a.get("chop", 1.3))
    elif kind == "forest":
        img = forest(rng, img, tone, hor, a.get("rows", 5), a.get("haze", 1.0), a.get("lamp"))
    elif kind == "city":
        img = city(rng, img, tone, hor, a.get("rows", 4), a.get("wet", True), a.get("haze", 1.0))
    elif kind == "planet":
        for q in a["worlds"]:
            cx, cy, r = q[:3]
            if tall_page:
                cx, r = 0.5 + (cx - 0.5) * 0.7, r * 1.35
            img = planet(rng, img, TONES[q[3]] if len(q) > 3 else tone, cx, cy, r, *(q[4:] if len(q) > 4 else ()))
        if a.get("ground"):
            img = land(rng, img, tone, hor, a["ground"], a.get("tall", 0.7), a.get("snow", 0), a.get("haze", 0.8), sun, None, 1.0, 0.8)
    for b in a.get("beams", []):
        img = beam(img, *b)
    dark = tuple(int(v * 0.16) for v in tone[4])
    if a.get("bank"):      # the near shore, dark, for people to stand on
        x = np.arange(w)
        line = h * (a["bank"] + 0.030 * (grain(rng, w, 8, 7)[4] - 0.5) + 0.010 * (grain(rng, w, 8, 50)[4] - 0.5) + 0.05 * (x / w - 0.45) ** 2)
        m = clip01((np.arange(h)[:, None] - line[None, :]) / 1.5)[..., None]
        img = img + (A(tone[4]) * 0.13 - img) * m
    for t in a.get("things", []):
        name, x, y, size = t[:4]
        if tall_page:
            x = 0.5 + (x - 0.5) * a.get("squeeze", 0.62)
        draw = tree(rng) if name == "tree" else THINGS[name]
        far = t[4] if len(t) > 4 else 0
        col = tuple(int(dark[i] + (tone[5][i] * 0.8 - dark[i]) * far) for i in range(3))
        px = size * h * (0.82 if tall_page else 1)
        img = shape(img, draw, x, y, px, col, 0.5 if px < 260 else 1.6, (tone[2], 1 if sun[0] > x else -1) if px > 90 else None, name == "train")
    for l in a.get("lamps", []):
        x = 0.5 + (l[0] - 0.5) * (a.get("squeeze", 0.62) if tall_page else 1)
        img = lamp(img, x, l[1], l[2], *(tuple(l[3]),) if len(l) > 3 else ())
    return develop(rng, img)


# ---------- the names ----------
FONTS = os.path.join(os.environ.get("WINDIR", "C:/Windows"), "Fonts")
# face, tracking, capitals, size against the others, instance of a variable font
FACES = {
    "wide":   ("bahnschrift.ttf", 0.16, True, 0.80, "SemiBold SemiCondensed"),
    "tight":  ("bahnschrift.ttf", 0.01, True, 1.18, "Bold Condensed"),
    "impact": ("impact.ttf", 0.015, True, 1.05, None),
    "black":  ("seguibl.ttf", -0.03, True, 0.90, None),
    "light":  ("segoeuil.ttf", 0.20, True, 0.78, None),
    "roman":  ("palab.ttf", 0.05, True, 0.90, None),
    "book":   ("pala.ttf", 0.10, True, 0.90, None),
    "italic": ("palai.ttf", -0.01, False, 1.20, None),
    "deco":   ("constanb.ttf", 0.09, True, 0.84, None),
    "round":  ("candarab.ttf", 0.01, False, 1.16, None),
    "news":   ("framd.ttf", 0.005, True, 1.0, None),
    "script": ("segoescb.ttf", -0.02, False, 1.02, None),
    "soft":   ("corbelb.ttf", 0.14, True, 0.84, None),
    "sitka":  ("georgiab.ttf", -0.03, False, 1.05, None),
}


def face(name, px):
    file, track, caps, k, inst = FACES[name]
    f = ImageFont.truetype(os.path.join(FONTS, file), int(px * k))
    if inst:
        try:
            f.set_variation_by_name(inst)
        except Exception:
            pass
    return f, track * px * k, caps


def words(name, longest):
    lines, cur = [], ""
    for wd in name.split():
        if cur and len(cur) + 1 + len(wd) > longest:
            lines.append(cur)
            cur = wd
        else:
            cur = f"{cur} {wd}".strip()
    return lines + [cur]


def lettering(name, style, box_w, col, left=False, longest=12, max_px=150):
    """The name on nothing, as large as box_w allows."""
    _, _, caps = face(style, 40)
    lines = words(name.upper() if caps else name, longest)
    probe = ImageDraw.Draw(Image.new("L", (8, 8)))
    def measure(px):
        f, tr, _ = face(style, px)
        return f, tr, [sum(probe.textlength(ch, font=f) + tr for ch in ln) - tr for ln in lines]
    px = max_px
    while px > 18 and max(measure(px)[2]) > box_w:
        px -= 2
    f, tr, ws = measure(px)
    a, d = f.getmetrics()
    step = (a + d) * (0.86 if caps else 0.92)
    W, H = int(max(ws)) + 24, int(step * len(lines) + d + 24)
    im = Image.new("L", (W, H), 0)
    dr = ImageDraw.Draw(im)
    for i, (ln, lw) in enumerate(zip(lines, ws)):
        x = 8 if left else (W - lw) / 2
        for ch in ln:
            dr.text((x, 6 + i * step), ch, font=f, fill=255)
            x += probe.textlength(ch, font=f) + tr
    im = im.crop(im.getbbox())
    # a little light from above, so that the letters have a surface
    top, bottom = np.array(col, np.float32), np.array(col, np.float32) * 0.80
    ramp = np.linspace(0, 1, im.height, dtype=np.float32)[:, None, None]
    rgb = np.broadcast_to(top + (bottom - top) * ramp, (im.height, im.width, 3)).astype(np.uint8)
    return Image.merge("RGBA", (*Image.fromarray(rgb.copy()).split(), im))


CREAM, WHITE = (255, 246, 226), (252, 252, 255)


def poster(t, seed):
    w, h = 600, 900
    art = t["art"]
    base = np.asarray(scene(w, h, seed, art), np.float32) / 255
    top = art.get("name_at", "bottom") == "top"
    y = np.arange(h, dtype=np.float32)[:, None, None] / h
    base = base * (1 - 0.74 * (smooth(0.36, 0.0, y) if top else smooth(0.56, 0.98, y)))
    img = Image.fromarray((clip01(base) * 255).astype(np.uint8)).convert("RGBA")
    ink = lettering(t["name"], art.get("face", "wide"), w - 96, tuple(art.get("ink", CREAM)), longest=art.get("longest", 11), max_px=128)
    at = ((w - ink.width) // 2, 74 if top else h - 92 - ink.height)
    img.alpha_composite(ink, at)
    small, tr, _ = face("soft", 17)
    line = art.get("line", "A SERIES" if t["kind"] == "series" else "")
    if line:
        d = ImageDraw.Draw(img)
        lw = sum(d.textlength(c, font=small) + tr for c in line) - tr
        x, yy = (w - lw) / 2, (at[1] + ink.height + 22) if top else (h - 58)
        for c in line:
            d.text((x, yy), c, font=small, fill=(255, 255, 255, 190))
            x += d.textlength(c, font=small) + tr
    return img.convert("RGB")


def one(job):
    out, kind, t, seed = job
    if kind == "still":
        scene(1280, 720, seed, t).save(os.path.join(out, f"still-{seed - 90000:02d}.jpg"), "JPEG", quality=88)
        return
    scene(1920, 1080, seed, t["art"]).save(os.path.join(out, f"backdrop-{t['id']}.jpg"), "JPEG", quality=90)
    poster(t, seed).save(os.path.join(out, f"poster-{t['id']}.jpg"), "JPEG", quality=90)
    ink = lettering(t["name"], t["art"].get("face", "wide"), 900, tuple(t["art"].get("ink", CREAM)), left=True, longest=t["art"].get("longest", 11), max_px=190)
    ink.save(os.path.join(out, f"logo-{t['id']}.png"))


STILLS = [
    {"scene": "sea", "tone": "storm", "clouds": 0.9, "things": [["boat", 0.66, 0.60, 0.13]]},
    {"scene": "city", "tone": "night", "clouds": 0.5, "horizon": 0.66},
    {"scene": "forest", "tone": "mist", "things": [["person", 0.5, 0.93, 0.20]]},
    {"scene": "sea", "tone": "dusk", "sun": [0.4, 0.05, 0.018], "shore": 0.7},
    {"scene": "hills", "tone": "mist", "haze": 1.4, "clouds": 0.8, "things": [["keeper", 0.36, 0.72, 0.22]]},
    {"scene": "peaks", "tone": "ice", "clouds": 0.6, "water": 0},
    {"scene": "forest", "tone": "teal", "lamp": [0.52, 0.66]},
    {"scene": "city", "tone": "teal", "clouds": 0.7, "horizon": 0.62},
    {"scene": "sea", "tone": "night", "sun": [0.62, 0.45, 0.02], "stars": 0.6, "clouds": 0.4, "things": [["ferry", 0.4, 0.585, 0.10]], "lamps": [[0.40, 0.555, 0.012]]},
    {"scene": "hills", "tone": "gold", "sun": [0.7, 0.08, 0.02], "things": [["tree", 0.3, 0.70, 0.36]]},
]


def main():
    out, titles_file, only = sys.argv[1], sys.argv[2], set(sys.argv[3:])
    titles = json.load(open(titles_file, encoding="utf-8"))
    os.makedirs(out, exist_ok=True)
    jobs = [(out, "title", t, 5000 + i * 13 + t["art"].get("seed", 0) * 1000) for i, t in enumerate(titles) if not only or t["id"] in only or t["name"] in only]
    if not only:
        jobs += [(out, "still", STILLS[i % len(STILLS)], 90000 + i) for i in range(30)]
    with ProcessPoolExecutor(int(os.environ.get("PAINTERS", "3"))) as pool:
        for i, _ in enumerate(pool.map(one, jobs)):
            print(f"\r{i + 1}/{len(jobs)}", end="", flush=True)
    print()
    if not only:
        open(os.path.join(out, ".ready"), "w").write("ok")


if __name__ == "__main__":
    main()
