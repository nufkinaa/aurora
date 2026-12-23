// One stylesheet for the app shell instead of six render-blocking ones: the sheets
// in public/css in the shell's order (the order IS the cascade, it must not change),
// without comments, blank lines and indentation; nothing inside a string or url() is
// touched.
//
// Served at /css/aurora.css (server.js), rebuilt when a source file's mtime/size
// changes, so an edit shows on the next reload. Its hash rides the shell's ?v=
// (assetver.js). The admin has sheets of its own.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ORDER = ["tokens", "base", "sky", "shell", "kit", "cards", "hero", "title", "browse", "player", "settings", "lists", "remote", "play", "door", "tablet"].map((n) => `n/${n}.css`);

// Strip /* … */ comments and collapse layout whitespace. A small state machine, not
// a regex: a comment opener inside a string or a url() must be left alone (data:
// URIs carry `//`).
const minify = (css) => {
  let out = "";
  let i = 0;
  const n = css.length;
  while (i < n) {
    const c = css[i];
    // strings: copied verbatim, escapes respected
    if (c === '"' || c === "'") {
      const q = c;
      let j = i + 1;
      while (j < n && css[j] !== q) {
        if (css[j] === "\\") j++;
        j++;
      }
      out += css.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    // UNQUOTED url(...): copied verbatim up to the closing paren. A quoted one is the
    // string branch's: its value can carry a `)` of its own (an SVG data URI with
    // filter='url(#g)'), which would end this branch early.
    if (css.startsWith("url(", i) && css[i + 4] !== '"' && css[i + 4] !== "'") {
      const j = css.indexOf(")", i);
      const end = j < 0 ? n : j + 1;
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (c === "/" && css[i + 1] === "*") {
      const j = css.indexOf("*/", i + 2);
      i = j < 0 ? n : j + 2;
      continue;
    }
    out += c;
    i++;
  }
  // indentation + blank lines: each line trimmed, empties dropped
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
};

// `@custom-media --phone …;` (n/tokens.css) names a kind of screen in one place. No
// browser knows that rule yet, so wherever an @media line says `(--phone)` it is
// written out here: once for each of its alternatives.
const nameScreens = (css) => {
  const names = [];
  const spell = (query) => {
    let list = query.split(",").map((c) => c.trim());
    for (const [name, ways] of names) list = list.flatMap((c) => (c.includes(name) ? ways.map((w) => c.replace(name, w)) : [c]));
    return list;
  };
  const rest = css.replace(/@custom-media\s+(--[\w-]+)\s+([^;]+);\n?/g, (_, name, query) => { names.push([`(${name})`, spell(query)]); return ""; });
  if (!names.length) return css;
  return rest.replace(/@media ([^{]*\(--[^{]*)\{/g, (_, query) => `@media ${spell(query).join(", ")} {`);
};

const stampOf = (dir) =>
  ORDER.map((f) => {
    try {
      const st = fs.statSync(path.join(dir, f));
      return `${f}:${st.mtimeMs}:${st.size}`;
    } catch {
      return `${f}:missing`;
    }
  }).join("|");

let cache = null; // { stamp, css, hash }

// The current bundle: { css, hash }. Six stats when nothing changed, and not even
// those within RECHECK_MS of the last look. An edited sheet still shows on the next
// reload.
const RECHECK_MS = 2000;
let lookedAt = 0;
let lookedDir = null;
const get = (cssDir) => {
  const now = Date.now();
  if (cache && lookedDir === cssDir && now - lookedAt < RECHECK_MS) return cache;
  let stamp = stampOf(cssDir);
  lookedAt = now;
  lookedDir = cssDir;
  if (cache && cache.stamp === stamp) return cache;
  const parts = [];
  for (const f of ORDER) {
    let raw = "";
    try {
      raw = fs.readFileSync(path.join(cssDir, f), "utf8");
    } catch { stamp = null; } // held or refused for a moment: made again at the next look
    parts.push(`/* ${f} */\n${minify(raw)}`);
  }
  const css = nameScreens(parts.join("\n"));
  const hash = crypto.createHash("md5").update(css).digest("hex").slice(0, 10);
  cache = { stamp, css, hash };
  lookedAt = Date.now(); // (the window starts once it is built: a slow build must not eat it)
  return cache;
};

// The bundle compressed once per version ("br" or "gzip"; null for anything else),
// instead of by the middleware on every request (6 to 13 ms each on two cores).
const zlib = require("zlib");
const BROTLI_QUALITY = 6; // the same as server.js
// Then once more at brotli's best (~13 % smaller, hundreds of ms to make), on zlib's
// thread pool: it takes the quality-6 copy's place when it is ready.
const best = (c) => {
  if (c.best) return;
  c.best = true;
  const body = Buffer.from(c.css, "utf8");
  zlib.brotliCompress(body, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: process.env.AURORA_QUICK_PACK ? 4 : 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length },
  }, (err, out) => { if (!err && out && c.br && out.length < c.br.length) c.br = out; });
};
const compressed = (cssDir, encoding) => {
  const c = get(cssDir);
  if (encoding === "br") {
    if (!c.br) c.br = zlib.brotliCompressSync(Buffer.from(c.css, "utf8"), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY } });
    best(c);
    return c.br;
  }
  if (encoding === "gzip") return c.gzip || (c.gzip = zlib.gzipSync(Buffer.from(c.css, "utf8")));
  return null;
};

module.exports = { ORDER, minify, nameScreens, get, compressed, _internals: { lookAgain: () => { lookedAt = 0; } } };
