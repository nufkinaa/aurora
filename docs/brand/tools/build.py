# Draws Aurora's logo, Beam, and installs it everywhere.
#
#   python docs/brand/tools/build.py            the SVG sources in docs/brand
#   python docs/brand/tools/build.py install    the same, then every installed asset: the web icons and badge, the
#                                               favicon and nav-mark data URIs, the Android launcher icons, the TV
#                                               banner and nav-rail mark (list: INSTALLED, below)
#
# Every PNG is the SVG rasterised by headless Chrome (or Edge) at 1024 px and Lanczos-downscaled. Needs Pillow.
# Nothing here builds the app or bumps a version.
import os, re, subprocess, sys, pathlib, tempfile
from PIL import Image, ImageDraw

HERE = pathlib.Path(__file__).parent
OUT = HERE.parent                      # docs/brand
ROOT = OUT.parent.parent                # the repo
WEB = ROOT / "public"
RES = ROOT / "tv-native/android/app/src/main/res"
TV_ASSETS = ROOT / "tv-native/src/assets"
TMP = pathlib.Path(tempfile.gettempdir()) / "aurora-brand"; TMP.mkdir(exist_ok=True)
CHROME = next(p for p in ("C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe") if os.path.exists(p))

GREEN = "#46c896"; MINT = "#8cffbe"; VIOLET = "#8b7bff"; DEEP = "#6856e2"
NAVY = "#0b0c14"; TEXT = "#f3f4f8"
KERN = [0, 152, 282, 366, 502, 588]    # the wordmark's letter positions

SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}"{extra}>\n{body}\n</svg>\n'


def f(v):
    s = f"{v:.1f}"
    return s[:-2] if s.endswith(".0") else s


def P(pts):
    return " ".join(f"{f(x)} {f(y)}" for x, y in pts)


def grad(i, x1, y1, x2, y2, *stops):
    s = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'\n    <linearGradient id="{i}" gradientUnits="userSpaceOnUse" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}">{s}</linearGradient>'


# ---------------------------------------------------------------- the mark
# A play triangle made of three bands of light, parted by the wavy hem of an aurora curtain.
def beam(kind):
    tri = "M136 122A34 34 0 0 1 187 92.6L425 227A34 34 0 0 1 425 285L187 419.4A34 34 0 0 1 136 390Z"
    def wave(dy):   # one S-curve, moved straight down by dy
        k = dy / 114   # 0 for the upper hem, 1 for the lower: the lower one climbs more, so the bands converge on the tip
        return [(96, 240 + dy), (214, 292 + dy), (288, 190 + dy - 30 * k), (480, 226 + dy - 44 * k)]
    def above(dy):
        w = wave(dy); return f"M{P(w[:1])}C{P(w[1:])}V60H96Z"
    def between(d0, d1):
        a, b = wave(d0), wave(d1)[::-1]; return f"M{P(a[:1])}C{P(a[1:])}V{f(b[0][1])}C{P(b[1:])}Z"
    def below(dy):
        w = wave(dy); return f"M{P(w[:1])}C{P(w[1:])}V452H96Z"
    G, STEP = 20, 94
    top, mid, bot = above(0), between(G, STEP), below(STEP + G)
    clip = f'\n    <clipPath id="k"><path d="{tri}"/></clipPath>\n  '
    if kind == "mono":
        return f"<defs>{clip}</defs>", (f'<g clip-path="url(#k)" fill="currentColor">\n    <path d="{top}"/>\n    <path d="{mid}"/>\n    <path d="{bot}"/>\n  </g>')
    defs = (grad("a", 140, 250, 400, 110, (0, GREEN), (1, MINT)) +
            grad("b", 136, 0, 440, 0, (0, "#5fc4d8"), (1, "#9be4f2")) +
            grad("c", 140, 430, 390, 300, (0, DEEP), (1, VIOLET)) + clip)
    return defs, (f'<g clip-path="url(#k)">\n    <path fill="url(#a)" d="{top}"/>\n    <path fill="url(#b)" d="{mid}"/>\n'
                  f'    <path fill="url(#c)" d="{bot}"/>\n  </g>')


# ---------------------------------------------------------------- the background
# The tile is not flat navy: the aurora glows behind the mark -
# a violet bloom from the top-left corner and a green one from the bottom-right, on the page navy.
# The violet sits behind the green band and the green stays clear of the violet band, so every
# band keeps its contrast. (violet alpha, green alpha) at the heart of each bloom:
BG_ALPHA = (.62, .42)


def glow_bg(w, h, box=None, i="g"):
    """(defs, shapes) of the hue background on a w x h canvas. `box` (x, y, bw, bh) is the part of the
    canvas a viewer actually sees - the blooms hang off its corners (an adaptive-icon layer is 108dp of
    which only the middle 72dp shows, so there the box is the middle two thirds)."""
    va, ga = BG_ALPHA
    x, y, bw, bh = box or (0, 0, w, h)
    d = (bw * bw + bh * bh) ** .5
    def rad(n, cx, cy, r, stops):
        s = "".join(f'<stop offset="{o}" stop-color="{c}" stop-opacity="{a:.3f}"/>' for o, c, a in stops)
        return (f'\n    <radialGradient id="{i}{n}" gradientUnits="userSpaceOnUse" cx="{f(x + cx * bw)}" cy="{f(y + cy * bh)}" '
                f'r="{f(r * d)}">{s}</radialGradient>')
    defs = (rad("v", .06, .0, .66, [(0, VIOLET, va), (".3", DEEP, va * .66), (".62", DEEP, va * .22), (1, DEEP, 0)]) +
            rad("n", 1.0, 1.02, .56, [(0, MINT, ga * .8), (".22", GREEN, ga * .74), (".58", GREEN, ga * .24), (1, GREEN, 0)]))
    shapes = (f'<rect width="{w}" height="{h}" fill="{NAVY}"/>\n  <rect width="{w}" height="{h}" fill="url(#{i}v)"/>\n'
              f'  <rect width="{w}" height="{h}" fill="url(#{i}n)"/>')
    return defs, shapes


# ---------------------------------------------------------------- wordmark (monoline, drawn - no font)
def wordmark(x, base, scale, color=TEXT, sw=14):
    k = KERN
    A = "M0 0L62 -142L124 0M25 -48H99"
    u = "M0 -100V-40A40 40 0 0 0 80 -40M80 -100V0"
    r = "M0 -100V0M0 -56A44 44 0 0 1 72.3 -89.7"
    o = "M0 -50A50 50 0 1 0 100 -50A50 50 0 1 0 0 -50Z"
    a = o + "M100 -100V0"
    L = [A, u, r, o, r, a]
    s = "".join(f'\n    <path transform="translate({k[i]} 0)" d="{L[i]}"/>' for i in range(6))
    return (f'<g transform="translate({x} {base}) scale({scale})" fill="none" stroke="{color}" stroke-width="{sw}" '
            f'stroke-linejoin="miter" stroke-miterlimit="8">{s}\n  </g>')


# ---------------------------------------------------------------- the pieces
# Geometry of the mark inside its 512 box: the triangle spans x 136..442, y 88..424.
MARK_BOX = (117, 84, 344)          # the tightest square around it (x, y, side) - nav mark
ICON_K = .80                       # mark scale in a full-bleed icon: inside the maskable 80% circle
ADAPT = 2 / 3                      # an adaptive-icon layer is 108dp, the launcher shows the middle 72dp
TILE_K = .96                       # mark scale in the small rounded tile (favicon, TV nav rail)
RADIUS = 8 / 26                    # the tile's corner radius, as the nav mark has always had


def shot(svg, png, w, h, bg="transparent"):
    html = TMP / "r.html"
    html.write_text(f'<!doctype html><html><body style="margin:0;background:{bg};overflow:hidden">'
                    f'<img src="{pathlib.Path(svg).as_uri()}" width="{w}" height="{h}" style="display:block"></body></html>')
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000",
                    "--force-device-scale-factor=1", f"--window-size={w},{h}", f"--screenshot={png}", html.as_uri()],
                   check=True, capture_output=True, timeout=120)
    im = Image.open(png).convert("RGBA")
    assert im.size == (w, h), im.size
    return im


def rounded(im, rad):
    im = im.convert("RGBA")
    k = 4
    m = Image.new("L", (im.size[0] * k, im.size[1] * k), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, m.size[0] - 1, m.size[1] - 1], rad * k, fill=255)
    im.putalpha(m.resize(im.size, Image.LANCZOS))
    return im


def placed(shapes, k, cx=256, cy=256):
    return f'<g transform="translate({cx} {cy}) scale({k:.4f}) translate(-256 -256)">\n  {shapes}\n  </g>'


def beam_icon_svg():
    """Full-bleed square: hue background + mark. Launchers and the PWA mask round it themselves."""
    d, s = beam("mark"); bd, bs = glow_bg(512, 512)
    return SVG.format(w=512, h=512, extra="", body=f'  <defs>{bd}{d}</defs>\n  {bs}\n  {placed(s, ICON_K)}')


def beam_adaptive_bg_svg():
    """Adaptive-icon background layer: the same glow, hung off the corners of the visible middle two thirds."""
    o, side = 256 * (1 - ADAPT), 512 * ADAPT
    bd, bs = glow_bg(512, 512, (o, o, side, side))
    return SVG.format(w=512, h=512, extra="", body=f'  <defs>{bd}</defs>\n  {bs}')


def beam_adaptive_fg_svg():
    """Adaptive-icon foreground layer: the mark alone, the size it has in the legacy icon (well inside the 66dp circle)."""
    d, s = beam("mark")
    return SVG.format(w=512, h=512, extra="", body=f'  <defs>{d}</defs>\n  {placed(s, ICON_K * ADAPT)}')


def beam_tile_svg(rounded_clip=False):
    """The small tile: hue background, the mark nearly filling it. The favicon rounds it in the SVG itself."""
    d, s = beam("mark"); bd, bs = glow_bg(512, 512)
    clip = f'\n    <clipPath id="r"><rect width="512" height="512" rx="{RADIUS * 512:.0f}"/></clipPath>' if rounded_clip else ""
    inner = f'{bs}\n  {placed(s, TILE_K)}'
    if rounded_clip:
        inner = f'<g clip-path="url(#r)">\n  {inner}\n  </g>'
    return SVG.format(w=512, h=512, extra="", body=f'  <defs>{bd}{d}{clip}</defs>\n  {inner}')


def beam_banner_svg():
    """320x180 Android TV banner: mark + wordmark, centred as one lockup."""
    d, s = beam("mark")
    k, ws, gap = .22, .255, 20
    mw, ww = 306 * k, (KERN[-1] + 100) * ws
    x0 = (320 - (mw + gap + ww)) / 2
    bd, bs = glow_bg(320, 180)
    mark = f'<g transform="translate({x0 - 136 * k:.1f} {90 - 256 * k:.1f}) scale({k})">\n  {s}\n  </g>'
    return SVG.format(w=320, h=180, extra="", body=f'  <defs>{bd}{d}</defs>\n  {bs}\n  {mark}\n  {wordmark(round(x0 + mw + gap, 1), 108, ws, sw=14.5)}')


def beam_badge_svg():
    """One colour, white on transparent, with the breathing room a notification badge wants."""
    d, s = beam("mono")
    x, y, side = MARK_BOX; pad = 28
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x - pad} {y - pad} {side + 2 * pad} {side + 2 * pad}" color="#ffffff">\n  {d}\n  {s}\n</svg>\n')


def data_uri(svg):
    """An SVG as a data: URI that is safe inside href="..." and inside CSS url("...")."""
    s = re.sub(r">\s+<", "><", svg.strip()).replace("\n", " ").replace('"', "'")
    s = re.sub(r"\s{2,}", " ", s)
    return "data:image/svg+xml," + s.replace("%", "%25").replace("#", "%23").replace("<", "%3C").replace(">", "%3E")


def mark_uri():
    """The mark alone, cropped tight - the CSS `.logo-mark` background (site nav, admin, in-app browser)."""
    d, s = beam("mark"); x, y, side = MARK_BOX
    return data_uri(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {side} {side}"><defs>{d}</defs>{s}</svg>')


def beam_mark_svg():
    """The mark alone on a transparent square (the TV rail's picture; mark_uri is the same, as a data: URI)."""
    d, s = beam("mark"); x, y, side = MARK_BOX
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {side} {side}"><defs>{d}</defs>{s}</svg>'


def favicon_uri():
    return data_uri(beam_tile_svg(rounded_clip=True))


def save(im, path, alpha):
    """Write a PNG - opaque images as RGB, always optimised."""
    (im.convert("RGBA") if alpha else im.convert("RGB")).save(path, optimize=True)


def mask(im, radius):
    """Round a square: radius as a fraction of the side (.5 = circle)."""
    return rounded(im, radius * im.size[0])


def svg_shot(name, svg, w=1024, h=1024):
    p = TMP / f"{name}.svg"; p.write_text(svg)
    return shot(p, TMP / f"{name}.png", w, h)


DENSITIES = [("mdpi", 48, 108), ("hdpi", 72, 162), ("xhdpi", 96, 216), ("xxhdpi", 144, 324), ("xxxhdpi", 192, 432)]

# The TV rail's mark, pre-rendered at the exact pixel size each screen density draws it (React Native picks
# the @Nx file): closed rail 28dp, open rail 36dp (elia, 2026-10-09: "a bit smaller"); @2x is a 1080p panel,
# @4x a 4K one. No runtime rescaling.
TV_MARKS = (("logo-mark", 28), ("logo-mark-open", 36))
TV_SCALES = ((1, ""), (2, "@2x"), (3, "@3x"), (4, "@4x"))

# Every bitmap `install` writes (and nothing else). The sizes are fixed and checked after writing.
INSTALLED = (
    [(WEB / f"icon-{n}.png", n, n) for n in (180, 192, 512)] + [(WEB / "badge-96.png", 96, 96)] +
    [(RES / f"mipmap-{d}/ic_launcher{suf}.png", n, n) for d, a, b in DENSITIES
     for suf, n in (("", a), ("_round", a), ("_background", b), ("_foreground", b))] +
    [(RES / "drawable/banner.png", 320, 180)] +
    [(TV_ASSETS / f"{name}{suf}.png", dp * k, dp * k) for name, dp in TV_MARKS for k, suf in TV_SCALES])

# Text that carries the logo as a data: URI. `install` rewrites the URI in place and nothing around it:
# the favicon <link> in index.html, and every CSS declaration that ends with the comment /* brand:mark */.
FAVICON_RE = re.compile(rb'(<link rel="icon" href=")data:image/svg\+xml,[^"]*(")')
MARK_RE = re.compile(rb'url\("data:image/svg\+xml,[^"]*"\)(?=[^;{}]*;[ \t]*/\* brand:mark \*/)')
URI_FILES = [(WEB / "index.html", FAVICON_RE), (WEB / "css/components.css", MARK_RE),
             (WEB / "admin.html", MARK_RE), (WEB / "browser.html", MARK_RE)]


def install():
    icon = svg_shot("i-icon", beam_icon_svg())
    for n in (180, 192, 512):
        save(icon.resize((n, n), Image.LANCZOS), WEB / f"icon-{n}.png", alpha=False)
    save(svg_shot("i-badge", beam_badge_svg(), 768, 768).resize((96, 96), Image.LANCZOS), WEB / "badge-96.png", alpha=True)

    bg = svg_shot("i-abg", beam_adaptive_bg_svg()); fg = svg_shot("i-afg", beam_adaptive_fg_svg())
    for d, a, b in DENSITIES:
        dst = RES / f"mipmap-{d}"
        small = icon.resize((a, a), Image.LANCZOS)
        save(mask(small, RADIUS), dst / "ic_launcher.png", alpha=True)
        save(mask(small, .5), dst / "ic_launcher_round.png", alpha=True)
        save(bg.resize((b, b), Image.LANCZOS), dst / "ic_launcher_background.png", alpha=False)
        save(fg.resize((b, b), Image.LANCZOS), dst / "ic_launcher_foreground.png", alpha=True)
    banner = svg_shot("i-banner", beam_banner_svg(), 1280, 720)
    save(banner.resize((320, 180), Image.LANCZOS), RES / "drawable/banner.png", alpha=False)
    # The TV nav rail draws this at 28dp (36dp when open): the BARE mark on a transparent square, the same
    # picture the site's `.logo-mark` shows - not the tile (elia, 2026-10-09: "the logo should be just it").
    # Rendered big and brought down, so the gradient edges stay clean at every density.
    mark = svg_shot("i-mark", beam_mark_svg())
    for name, dp in TV_MARKS:
        for k, suf in TV_SCALES:
            n = dp * k
            save(mark.resize((n, n), Image.LANCZOS), TV_ASSETS / f"{name}{suf}.png", alpha=True)

    for path, w, h in INSTALLED:
        im = Image.open(path)
        assert im.size == (w, h), (path, im.size)
        print(f"  {path.relative_to(ROOT).as_posix():<72} {w}x{h}  {path.stat().st_size / 1024:5.1f} KB")

    for path, rx in URI_FILES:
        raw = path.read_bytes()            # bytes: keeps each file's own line endings, adds no BOM
        if rx is FAVICON_RE:
            new, n = rx.subn(lambda m: m.group(1) + favicon_uri().encode() + m.group(2), raw)
        else:
            new, n = rx.subn(lambda m: ('url("' + mark_uri() + '")').encode(), raw)
        if not n:
            print(f"  !! {path.relative_to(ROOT).as_posix()}: logo data URI not found - see docs/brand/README.md")
            continue
        if new != raw:
            path.write_bytes(new)
        print(f"  {path.relative_to(ROOT).as_posix():<72} data URI {'updated' if new != raw else 'up to date'} (x{n})")


# ---------------------------------------------------------------- the sources in docs/brand
def write_sources():
    d, s = beam("mark")
    md, m = beam("mono")
    k = .5078
    (OUT / "beam-mark.svg").write_text(SVG.format(w=512, h=512, extra="", body=f"  <defs>{d}</defs>\n  {s}"))
    (OUT / "beam-icon.svg").write_text(beam_icon_svg())
    (OUT / "beam-mono.svg").write_text(SVG.format(w=512, h=512, extra=' color="#f3f4f8"', body=f"  {md}\n  {m}"))
    (OUT / "beam-lockup.svg").write_text(SVG.format(w=1030, h=280, extra="",
        body=f'  <defs>{d}</defs>\n  <g transform="translate({20 + (260 - 512 * k) / 2:.1f} 4) scale({k})">\n  {s}\n  </g>\n  {wordmark(300, 205, 1.0)}'))
    (OUT / "beam-tv-banner.svg").write_text(beam_banner_svg())


if __name__ == "__main__":
    write_sources()
    print("written: the SVG sources in docs/brand")
    if "install" in sys.argv[1:]:
        print("installed:")
        install()
