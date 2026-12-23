// The drawn names of films and shows are made for any ground, some for paper:
// "Severance" comes in black, "Contact" in dark blue, unreadable on Aurora's night.
// Such a picture is made readable once, when it is first asked for: a black one
// white, a dark one lighter, and of one that is half white and half black ("The
// Queen's Gambit") the black half white. What reads well stays as it was drawn (a deep red
// does). And many stand in an empty margin of their own, each in another one: it
// is cut off, so that a name begins where the words under it do.
"use strict";
const fs = require("fs");
const config = require("../config");
const spawner = require("./lazy")(require, "./spawner");
const { settle } = require("./imgcheck");

const LOOK = 240; // px: enough to judge it by
const WHITE = "lutrgb=r=255:g=255:b=255";
const LIGHTER = "lutrgb=r='min(255,val*1.6+14)':g='min(255,val*1.6+14)':b='min(255,val*1.6+14)'";

const unseen = "lt(max(r(X,Y),max(g(X,Y),b(X,Y))),70)";
const PART = `geq=r='if(${unseen},255,r(X,Y))':g='if(${unseen},255,g(X,Y))':b='if(${unseen},255,b(X,Y))':a='alpha(X,Y)'`;

// What its opaque pixels (RGBA, `w` wide) say: null (fine), or the filter it needs.
const inkOf = (px, w) => {
  let n = 0, light = 0, colour = 0, bright = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 200) continue;
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const l = 0.3 * r + 0.59 * g + 0.11 * b;
    n++;
    light += l;
    colour += Math.max(r, g, b) - Math.min(r, g, b);
    if (l > 120) bright++;
  }
  if (!n) return null;
  if (w && partBlack(px, w, n)) return PART;
  if (bright / n >= 0.12 || light / n >= 70) return null;
  return light / n < 52 && colour / n < 40 ? WHITE : LIGHTER;
};

// Black letters beside bright ones: much of it is black, and next to none of that touches anything else
// (an outline, a shadow or a plate behind the letters does: that black belongs there).
const partBlack = (px, w, n) => {
  const kind = (i) => (i < 0 || i + 3 >= px.length || px[i + 3] < 200 ? 0 : Math.max(px[i], px[i + 1], px[i + 2]) < 70 ? 1 : 2);
  let black = 0, touches = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (kind(i) !== 1) continue;
    black++;
    if ([i - 4, i + 4, i - 4 * w, i + 4 * w].some((j) => kind(j) === 2)) touches++;
  }
  return black / n >= 0.2 && black / n <= 0.8 && touches / black < 0.03;
};

// Where the drawing is in its picture (RGBA, `w` wide): null when it fills it, else the crop.
const cropOf = (px, w) => {
  const h = Math.floor(px.length / 4 / w);
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (px[(y * w + x) * 4 + 3] <= 24) continue;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    y1 = y;
  }
  if (x1 < x0) return null;
  // (one dot more on each side: this is the picture made small)
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(w, x1 + 2); y1 = Math.min(h, y1 + 2);
  if (x1 - x0 > w * 0.98 && y1 - y0 > h * 0.96) return null;
  const f = (n) => n.toFixed(4);
  return `crop=w=iw*${f((x1 - x0) / w)}:h=ih*${f((y1 - y0) / h)}:x=iw*${f(x0 / w)}:y=ih*${f(y0 / h)}`;
};

const ffmpeg = (args, maxBuffer) => spawner().run(config.FFMPEG, ["-v", "error", "-y", ...args], { timeoutMs: 15000, name: "drawn name", maxBuffer, lower: true });

// Beside the picture: `<file>.ink`, empty when it is fine as it is, else the readable one.
// One that could not be looked at (ffmpeg got no turn on a busy machine) is looked at again.
const AGAIN_MS = 10 * 60 * 1000;
const done = new Map(); // file -> promise of the path to send
const MAX = 4000;
// Judged before this moment: by an older rule, so once more.
const RULE_SINCE = Date.parse("2026-12-23T03:00:00Z");
// (part of the name its sizes are kept under, so a new rule makes them afresh)
const RULE = RULE_SINCE.toString(36);
const dateOf = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
const judged = (file) => dateOf(`${file}.ink`) >= Math.max(dateOf(file), RULE_SINCE);
const look = async (file) => {
  const own = `${file}.ink`;
  if (judged(file)) return fs.statSync(own).size ? own : file;
  const seen = await ffmpeg(["-i", file, "-vf", `scale=${LOOK}:-1:flags=area,format=rgba`, "-frames:v", "1", "-f", "rawvideo", "-"], LOOK * LOOK * 32);
  if (seen.code !== 0 || !seen.stdout.length) return null;
  const how = [cropOf(seen.stdout, LOOK), inkOf(seen.stdout, LOOK)].filter(Boolean).join(",");
  if (!how) { await fs.promises.writeFile(own, ""); return file; }
  const tmp = `${own}.tmp.png`;
  const made = await ffmpeg(["-i", file, "-vf", `format=rgba,${how}`, "-frames:v", "1", tmp], 1024);
  if (made.code !== 0) { fs.unlink(tmp, () => {}); return null; }
  await settle(tmp, own);
  return own;
};
const readable = (file) => {
  let p = done.get(file);
  if (!p) {
    p = look(file).catch(() => null).then((own) => {
      if (!own) setTimeout(() => { if (done.get(file) === p) done.delete(file); }, AGAIN_MS).unref();
      return own || file;
    });
    if (done.size >= MAX) done.clear();
    done.set(file, p);
  }
  return p;
};
/** A picture (or its readable twin) was swept from the disk. */
const forget = (file) => { done.delete(file.replace(/\.ink$/, "")); };
const isLogo = (url) => /\/logo\/\w+\/tt\d+\//.test(url);

module.exports = { readable, judged, RULE, forget, isLogo, inkOf, cropOf, WHITE, LIGHTER, PART };
