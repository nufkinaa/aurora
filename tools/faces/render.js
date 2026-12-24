#!/usr/bin/env node
// Aurora's own faces: every character is an SVG in tools/faces/art, drawn on a clear 512 x 512 tile
// over the colour its owner chose. This makes the pictures the website and the apps use of them.
//
//   node tools/faces/render.js build                 public/faces + tv-native/src/assets/faces
//   node tools/faces/render.js lists                 only what the website and the apps know of them (words, moods)
//   node tools/faces/render.js serve [port]          a drawing table: GET /sheet?names=fox,owl&out=C:/x.png
//
// In a drawing, what has the class "open" shows while the eyes are open and "shut" for the blink.
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { chromium } = require("playwright-core");

const ART = path.join(__dirname, "art");
const ROOT = path.join(__dirname, "..", "..");
const { SETS, MOODS, COLOURS } = require("./sets");
const NAMES = SETS.flatMap((s) => s.faces.map((f) => f.name));
const styleOf = Object.fromEntries(SETS.flatMap((s) => s.faces.map((f) => [f.name, s.style])));
const colourOf = Object.fromEntries(SETS.flatMap((s) => s.faces.map((f) => [f.name, f.colour])));

// Ids are one drawing's own: two drawings on a page must not share a gradient.
const drawing = (name, blink = false, tag = "") => {
  const file = path.join(ART, `${name}.svg`);
  if (!fs.existsSync(file)) return `<svg viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg"><text x="256" y="270" text-anchor="middle" font-size="44" fill="#fff">${name}?</text></svg>`;
  // (what a family shares, its light and its ground, is in _<style>.svg: it goes first)
  const kit = path.join(ART, `_${styleOf[name]}.svg`);
  const shared = fs.existsSync(kit) ? fs.readFileSync(kit, "utf-8") : "";
  const own = `${name}${blink ? "B" : ""}${tag}-`;
  return fs.readFileSync(file, "utf-8").replace(/<svg[^>]*>/, (m) => m + shared).replace(/<\?xml[^>]*>/, "").replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\bid="([^"]+)"/g, `id="${own}$1"`).replace(/url\(#([^)]+)\)/g, `url(#${own}$1)`).replace(/href="#([^"]+)"/g, `href="#${own}$1"`)
    .replace(/<svg /, `<svg class="${blink ? "blink" : "look"}" `);
};
const STYLE = "svg{display:block;width:100%;height:100%}.look .shut,.blink .open{display:none}";

const sheet = (names) => {
  let n = 0;
  const tile = (name, colour, px, { round = false, blink = false } = {}) =>
    `<div style="width:${px}px;height:${px}px;background:${colour};border-radius:${round ? "50%" : `${px * 0.32}px`};corner-shape:${round ? "round" : "squircle"};overflow:hidden;flex:none">${drawing(name, blink, `t${n++}`)}</div>`;
  return `<style>${STYLE}body{margin:0;background:#07070d;color:#fff;font:600 13px sans-serif}.r{display:flex;gap:12px;align-items:center;padding:12px}.g{display:grid;grid-template-columns:repeat(4,96px);gap:8px}</style>` +
    names.map((name) => {
      const c = colourOf[name] || COLOURS[0];
      return `<div class="r">${tile(name, c, 300)}${tile(name, c, 200, { round: true })}${tile(name, c, 200, { blink: true })}<div class="g">${COLOURS.map((x) => tile(name, x, 96)).join("")}</div><div style="display:grid;gap:10px;justify-items:center">${tile(name, c, 58, { round: true })}${tile(name, c, 42)}${tile(name, c, 26)}<span>${name}</span></div></div>`;
    }).join("");
};
const all = (names, px, cols) => {
  let n = 0;
  return `<style>${STYLE}body{margin:0;background:#07070d}.g{display:grid;grid-template-columns:repeat(${cols},${px}px);gap:${Math.round(px / 9)}px;padding:20px}</style><div class="g">` +
    names.map((name) => `<div style="width:${px}px;height:${px}px;background:${colourOf[name]};border-radius:${px * 0.32}px;corner-shape:squircle;overflow:hidden">${drawing(name, false, `a${n++}`)}</div>`).join("") + "</div>";
};

const launch = () => chromium.launch({ channel: "chrome", headless: true });

// What the website and the apps know of them, written from src/lib/faces.js.
const lists = () => {
  const version = crypto.createHash("sha1").update(NAMES.map((n) => ["", "-b"].map((k) => fs.readFileSync(path.join(ROOT, "public", "faces", `${n}${k}.webp`)).toString("base64"))).join()).digest("hex").slice(0, 8);
  const moods = (q) => MOODS.map((m) => `  { id: ${q}${m.id}${q}, says: ${q}${m.says}${q} },`).join("\n");
  const head = "// Made by tools/faces/render.js from src/lib/faces.js: change it there.\n";
  const line = (f, look, q) => `{ id: ${q}${f.id}${q}, name: ${q}${f.name}${q}, says: ${q}${f.says}${q}, colour: ${q}${f.colour}${q}, look: ${q}${look}${q}, mood: ${q}${f.mood}${q}${f.grown ? ", grown: true" : ""} }`;
  const every = (q) => SETS.flatMap((s) => s.faces.map((f) => [f, line(f, s.look, q)]));
  fs.writeFileSync(path.join(ROOT, "public", "js", "facelist.js"), `${head}export const FACES_V = "${version}";\nexport const MOODS = [\n${moods('"')}\n];\nexport const FACES = [\n${every('"').map(([, l]) => `  ${l},`).join("\n")}\n];\n`);
  fs.writeFileSync(path.join(ROOT, "tv-native", "src", "faceList.ts"),
    `${head}export type Character = {id: string; name: string; says: string; colour: string; look: string; mood: string; grown?: boolean; art: number; small: number; shut: number};\nexport const MOODS: {id: string; says: string}[] = [\n${moods("'").replace(/{ | }/g, (m) => m.trim())}\n];\nexport const FACES: Character[] = [\n` +
    every("'").map(([f, l]) => `  ${l.replace(/^{ | }$/g, (m) => m.trim()).replace(/}$/, `, art: require('./assets/faces/${f.name}.webp'), small: require('./assets/faces/${f.name}_s.webp'), shut: require('./assets/faces/${f.name}_b.webp')}`)},`).join("\n") + "\n];\n");
};

const MOST = 110 * 1024; // of one face, its three pictures together
const build = async () => {
  const web = path.join(ROOT, "public", "faces");
  const app = path.join(ROOT, "tv-native", "src", "assets", "faces");
  for (const d of [web, app]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  const b = await launch();
  const page = await b.newPage({ viewport: { width: 512, height: 512 } });
  let bytes = 0;
  const shot = async (name, blink, px) => {
    await page.setContent(`<style>${STYLE}body{margin:0;background:transparent}div{width:${px}px;height:${px}px}</style><div>${drawing(name, blink)}</div>`);
    return (await page.locator("div").screenshot({ omitBackground: true, type: "png" })).toString("base64");
  };
  // Webp with a clear ground: a page's screenshot cannot be that, a canvas can. With `open`, only what the
  // blink changes stays (the lids go over the face as it is): a tenth of the bytes.
  const webp = async (name, png, open = null, q = 0.82) => {
    const [out, bare] = await page.evaluate(async ([png, open, q]) => {
      const pixels = async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        return { c, g, d: g.getImageData(0, 0, c.width, c.height) };
      };
      const a = await pixels(png);
      let bare = 0;
      if (open) {
        const b = await pixels(open);
        const [w, h] = [a.c.width, a.c.height];
        const near = new Uint8Array(w * h);
        // (a colour weighs as much as it covers; a point alone is how two pictures of one browser differ, no lid)
        const seen = (d, k, n) => (n === 3 ? d[k + 3] : (d[k + n] * d[k + 3]) / 255);
        const other = new Uint8Array(w * h);
        for (let i = 0; i < w * h; i++) other[i] = [0, 1, 2, 3].some((n) => Math.abs(seen(a.d.data, i * 4, n) - seen(b.d.data, i * 4, n)) >= 7) ? 1 : 0;
        for (let i = 0; i < w * h; i++) {
          const k = i * 4;
          if (!other[i] || other[i - 1] + other[i + 1] + other[i - w] + other[i + w] < 2) continue;
          if (b.d.data[k + 3] > a.d.data[k + 3] + 12) bare++;
          for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) near[Math.min(w * h - 1, Math.max(0, i + y * w + x))] = 1;
        }
        for (let i = 0; i < w * h; i++) if (!near[i]) a.d.data[i * 4 + 3] = 0;
      }
      // How clear a point is, webp keeps exactly, and grain in it weighs more than the drawing: steps of four are not seen.
      const step = q > 0.75 ? 4 : 8;
      for (let k = 3; k < a.d.data.length; k += 4) a.d.data[k] = Math.min(255, Math.round(a.d.data[k] / step) * step);
      a.g.putImageData(a.d, 0, 0);
      return [a.c.toDataURL("image/webp", q).split(",")[1], bare];
    }, [png, open, q]);
    if (bare > 20) console.log(`${name}: ${bare} points of the open eyes lie outside the face, a lid cannot cover them`);
    return Buffer.from(out, "base64");
  };
  await shot(NAMES[0], false, 384); // (a browser's first picture comes out a hair different from its later ones)
  for (const name of NAMES) {
    const open = await shot(name, false, 384);
    const files = { "": await webp(name, open), s: await webp(name, await shot(name, false, 128)), b: await webp(name, await shot(name, true, 384), open) };
    // A face that is still too heavy is written coarser, until its three pictures together are light enough.
    const all = () => Object.values(files).reduce((n, buf) => n + buf.length, 0);
    for (let q = 0.76; all() > MOST && q > 0.5; q -= 0.06) files[""] = await webp(name, open, null, q);
    bytes += all();
    for (const [k, buf] of Object.entries(files)) {
      fs.writeFileSync(path.join(web, `${name}${k && `-${k}`}.webp`), buf);
      fs.writeFileSync(path.join(app, `${name}${k && `_${k}`}.webp`), buf);
    }
  }
  await b.close();
  lists();
  console.log(`${NAMES.length} faces, ${Math.round(bytes / 1024)} KB for the website`);
};

const serve = async (port) => {
  const b = await launch();
  let turn = Promise.resolve();
  http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const names = (u.searchParams.get("names") || NAMES.join(",")).split(",").filter(Boolean);
    const out = u.searchParams.get("out");
    turn = turn.then(async () => {
      const wide = u.pathname === "/all";
      const px = Number(u.searchParams.get("px")) || 150;
      const cols = Number(u.searchParams.get("cols")) || 9;
      const page = await b.newPage({ viewport: { width: wide ? cols * px + (cols - 1) * Math.round(px / 9) + 40 : 1290, height: 330 } });
      try {
        await page.setContent(wide ? all(names, px, cols) : sheet(names));
        await page.screenshot({ path: out, fullPage: true, type: /\.jpe?g$/.test(out) ? "jpeg" : "png", ...(/\.jpe?g$/.test(out) ? { quality: 88 } : {}) });
        res.end(`${out}\n`);
      } finally { await page.close(); }
    }).catch((e) => { res.statusCode = 500; res.end(`${e.message}\n`); });
  }).listen(port, "127.0.0.1", () => console.log(`drawing table on ${port}, pid ${process.pid}`));
};

const [what, port] = process.argv.slice(2);
if (what === "build") build();
else if (what === "lists") lists();
else if (what === "serve") serve(Number(port) || 4390);
else console.log("node tools/faces/render.js build | lists | serve [port]");
