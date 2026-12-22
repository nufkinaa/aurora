# Aurora's logo

The mark is called Beam: a play triangle made of three bands of light (green, cyan, violet), parted by the wavy hem of an aurora curtain. As an icon it sits on the page navy with a violet glow from the top-left corner and a green one from the bottom-right.

| File | What it is |
|---|---|
| `beam-mark.svg` | the mark alone, transparent |
| `beam-icon.svg` | the square app icon (launchers round it themselves; the mark stays inside the maskable safe circle) |
| `beam-mono.svg` | one colour, `currentColor` |
| `beam-lockup.svg` | mark and "Aurora" side by side, for dark backgrounds |
| `beam-tv-banner.svg` | the Android TV banner, 320×180 |

On a light background use the one-colour mark in `#0b0c14`, or the square icon. The word "Aurora" is drawn, not a font.

## Changing it

Everything is drawn in `tools/build.py`; no picture is edited by hand.

```sh
python docs/brand/tools/build.py            # the SVG files here
python docs/brand/tools/build.py install    # the same, then every icon in the website and the apps
```

Needs Python with Pillow, and Chrome or Edge. The install writes the web icons and notification badge (`public/`), the Android launcher icons and TV banner (`tv-native/android/app/src/main/res/`), the TV rail's mark (`tv-native/src/assets/`), and the logo inside `index.html`, `components.css`, `admin.html` and `browser.html`. In those files it is a `data:` URI on a line that ends with `/* brand:mark */`: keep that comment, and do not edit the URI by hand.

After a change to the apps' files, raise `versionCode` before releasing: Android launchers keep the old icon for the same version.

The platform marks on the `/install` page are separate: `src/lib/platform-icons.js`, with their sources and licences.
