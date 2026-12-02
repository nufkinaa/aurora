#!/usr/bin/env python3
"""The aurora curtain of Wrapped's sky for the TV and phone apps
(tv-native/src/assets/play-curtain.png): the website's painter
(public/js/play/skyroom.js paintCurtain) baked once into a small white
picture with only its alpha — the apps tint it with the chapter's mood
(Image tintColor), stretch it over the sky (soft for free) and only ever
fade or slide it. No blur, nothing drawn per frame.

    python tools/gen_wrapped_curtain.py     (needs Pillow)
"""
import math
import os
from PIL import Image

W, H = 480, 270
OUT = os.path.join(os.path.dirname(__file__), "..", "tv-native", "src", "assets", "play-curtain.png")


def rand(seed):
    state = [seed & 0xFFFFFFFF]

    def nxt():
        state[0] = (state[0] + 0x6D2B79F5) & 0xFFFFFFFF
        t = state[0]
        t = ((t ^ (t >> 15)) * (1 | t)) & 0xFFFFFFFF
        t = ((t + (((t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF)) ^ t) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296

    return nxt


def main():
    r = rand(158)
    a = [[0.0] * W for _ in range(H)]
    for b in range(2):
        base = H * (0.6 + b * 0.17 + (r() - 0.5) * 0.06)
        f1, p1 = (1.1 + r() * 1.2) * math.pi * 2 / W, r() * 6.28
        f2, p2 = (2.6 + r() * 2.4) * math.pi * 2 / W, r() * 6.28
        f3, p3 = (8 + r() * 9) * math.pi * 2 / W, r() * 6.28
        gain = 1.0 if b == 0 else 0.7
        for x in range(W):
            y = base + H * 0.1 * math.sin(x * f1 + p1) + H * 0.04 * math.sin(x * f2 + p2)
            ray = 0.5 + 0.5 * math.sin(x * f3 + p3 + 2.2 * math.sin(x * f2 * 0.7 + p1))
            env = math.sin(math.pi * (x + 0.5) / W) ** 0.7
            top = gain * (0.045 + 0.24 * ray * ray) * env
            length = H * (0.3 + 0.24 * ray + 0.08 * math.sin(x * f1 * 1.7 + p2))
            foot = H * 0.06
            for yy in range(H):
                d = y - yy
                if 0 <= d <= length:
                    k = d / length
                    v = top * (1 - 1.25 * k) if k < 0.4 else top * 0.5 * (1 - (k - 0.4) / 0.6)
                elif -foot <= d < 0:
                    v = top * (1 + d / foot)
                else:
                    continue
                a[yy][x] = 1 - (1 - a[yy][x]) * (1 - max(0.0, v))
    img = Image.new("RGBA", (W, H))
    # (the alpha is stretched: a tinted picture is drawn once over the room, at the opacity the app gives it)
    peak = max(max(row) for row in a) or 1
    img.putdata([(255, 255, 255, int(round(255 * min(1.0, v / peak) ** 0.9))) for row in a for v in row])
    img.save(OUT, optimize=True)
    print(OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
