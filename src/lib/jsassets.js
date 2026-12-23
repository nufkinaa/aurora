// The website's JavaScript as it goes over the wire. None of this changes what the code does:
//
//   1. WHITESPACE AND COMMENTS GO, about half of every file. esbuild re-prints each
//      module (`minifyWhitespace` only: a stack trace still names the real functions).
//      esbuild is an OPTIONAL dependency: without it every file is served as written
//      and the rest still works.
//
//   2. EVERY MODULE HAS A CONTENT-ADDRESSED URL, /js/ui.js?v=<hash of what is served>,
//      `immutable` for a year. The page's import map (assetver.js) maps each module to
//      its current address, so no hash is written into a file and one changed module
//      changes one URL. A browser without import maps (iOS < 16.4) asks for /js/ui.js:
//      `no-cache` with an ETag.
//
//   3. PRE-COMPRESSED, ONCE. Brotli 11 is ~10% smaller than 6 and far too slow per
//      request, so each module is compressed in the background and sent from memory;
//      until then the `compression` middleware does it.
//
// Everything is rebuilt per file when its mtime or size changes, and kept on disk from one
// start of the server to the next (keepIn below).
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const BEST = process.env.AURORA_QUICK_PACK ? 4 : 11; // (the tests' servers: four seconds of processor time less per start)
const crypto = require("crypto");

let esbuild; // undefined: not looked for yet; null: not installed
const minifier = () => {
  if (esbuild === undefined) {
    try {
      esbuild = require("esbuild");
    } catch {
      esbuild = null;
    }
  }
  return esbuild;
};

// Re-printed without comments and layout whitespace; the source itself when that
// cannot be done (no esbuild, a file it cannot parse, one minified already).
const REPRINT = {
  loader: "js",
  minifyWhitespace: true,
  minifyIdentifiers: false,
  minifySyntax: false,
  legalComments: "none",
  charset: "utf8", // the app's strings carry emoji and Hebrew: keep them as written
  target: "esnext", // re-print only: no syntax is lowered
};
const minify = (source, file) => {
  const es = minifier();
  if (!es || /\.min\.js$/.test(file)) return source;
  try {
    return es.transformSync(source, { ...REPRINT, sourcefile: file }).code;
  } catch (e) {
    console.warn(`[js] ${file} served as written: ${String((e && e.message) || e).split("\n")[0]}`);
    return source;
  }
};

// ---------- kept from one start of the server to the next ----------
// What esbuild made, in one file, by what it was made from: a restart makes nothing again and does
// not even start esbuild's own process. (The page waits for the packs. On a machine with nothing to
// spare making them took from six seconds to more than a minute.)
let kept = null; // { file, had, used, fresh }: until the first time everything is there
let maker = "";
const keyOf = (...parts) => {
  // (another esbuild, or other code here, makes other text of the same source)
  maker = maker || ["jsassets.js", "jspacks.js"].map((f) => fs.readFileSync(path.join(__dirname, f), "utf-8")).join() + minifier().version;
  return crypto.createHash("md5").update([maker, ...parts].join("\0")).digest("hex");
};
const keepIn = (file) => {
  let had = null;
  try { had = JSON.parse(fs.readFileSync(file, "utf-8")); } catch {}
  kept = { file, had: had || {}, used: {}, fresh: false };
};
// The text kept under `key`, or what `make` makes. (esbuild's own process, 120 MB, would stay as long as
// the server: it goes a second after the last thing asked of it, and the next edit starts it again.)
let atWork = 0;
const remembered = async (key, make) => {
  let text = kept && kept.had[key];
  if (typeof text !== "string") {
    atWork++;
    try { text = await make(); }
    finally { if (!--atWork) setTimeout(() => { if (!atWork) minifier().stop(); }, 1000).unref(); }
    if (kept) kept.fresh = true;
  }
  if (kept) kept.used[key] = text;
  return text;
};
const keepNow = () => {
  const k = kept;
  kept = null;
  if (!k || !k.fresh) return null;
  const part = `${k.file}.${process.pid}.part`;
  return fs.promises.writeFile(part, JSON.stringify(k.used)).then(() => fs.promises.rename(part, k.file)).catch(() => fs.promises.unlink(part).catch(() => {}));
};

// ---------- pre-compression ----------
// key (content hash) -> { br, gzip } once made: the newest few hundred bodies.
const packed = new Map();
const packing = new Set();
const MIN_PACK_BYTES = 1024; // the same floor as the compression middleware
const pack = (key, body) => {
  if (packed.has(key) || packing.has(key) || body.length < MIN_PACK_BYTES) return;
  packing.add(key);
  const br = new Promise((resolve) =>
    zlib.brotliCompress(body, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: BEST, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length },
    }, (err, out) => resolve(err ? null : out)));
  const gz = new Promise((resolve) => zlib.gzip(body, { level: 9 }, (err, out) => resolve(err ? null : out)));
  Promise.all([br, gz]).then(([b, g]) => {
    packing.delete(key);
    if (!b && !g) return;
    packed.set(key, { br: b, gzip: g });
    if (packed.size > 400) packed.delete(packed.keys().next().value);
  });
};
// Which of br / gzip this request accepts, best first ("" = neither).
const accepts = (req) => {
  const h = String(req.headers["accept-encoding"] || "").toLowerCase();
  const has = (name) => new RegExp(`(^|[,\\s])${name}(\\s*;\\s*q=(0\\.\\d*[1-9]\\d*|1(\\.0*)?))?\\s*(,|$)`).test(h);
  return has("br") ? "br" : has("gzip") ? "gzip" : "";
};
// Send `body` (a Buffer) from the pre-compressed copy when there is one this client
// accepts; otherwise the compression middleware handles it.
const send = (req, res, key, body) => {
  res.setHeader("Vary", "Accept-Encoding");
  const enc = accepts(req);
  const hit = packed.get(key);
  if (!hit) pack(key, body);
  // (the middleware's own opt-out is honoured here too)
  if (hit && enc && hit[enc] && !req.headers["x-no-compression"]) {
    res.setHeader("Content-Encoding", enc);
    res.setHeader("Content-Length", hit[enc].length);
    return res.end(req.method === "HEAD" ? undefined : hit[enc]);
  }
  res.send(body);
};

// ---------- the modules ----------
const assets = new Map(); // "/js/ui.js" -> { abs, stamp, done (printed), body, hash, imports }
let warming = null; // warm() at work: a promise
let listed = { at: 0, dir: null, urls: [] };

const walk = (dir, prefix, out) => {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {}
  for (const e of entries) {
    if (e.isDirectory()) walk(path.join(dir, e.name), `${prefix}/${e.name}`, out);
    else if (/\.js$/.test(e.name)) out.push(`${prefix}/${e.name}`);
  }
  return out;
};
// Every module under public/js, as URL paths. Listed again at most once a second, so
// a new file shows on the next reload.
const list = (publicDir) => {
  if (listed.dir === publicDir && Date.now() - listed.at < 1000) return listed.urls;
  listed = { at: Date.now(), dir: publicDir, urls: walk(path.join(publicDir, "js"), "/js", []).sort() };
  return listed.urls;
};

// The static imports of a module's SOURCE, as URL paths. Dynamic `import()` is
// deliberately not followed: that is code for later.
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?:[^"'()]*?\s+from\s+)?["'](\.{1,2}\/[^"']+\.js)["']/gm;
const importsOf = (source, url) => {
  const out = [];
  let m;
  STATIC_IMPORT.lastIndex = 0;
  while ((m = STATIC_IMPORT.exec(source))) {
    const to = path.posix.normalize(path.posix.join(path.posix.dirname(url), m[1]));
    if (!out.includes(to)) out.push(to);
  }
  return out;
};

// One module, current: null when there is no such file.
// within(fn): while fn runs, a module already looked at is answered as it was. The
// shell asks about each module many times over, and the stats add up. Outside it,
// every call looks.
let scope = null;
const within = (fn) => {
  const before = scope;
  scope = new Map();
  try { return fn(); } finally { scope = before; }
};
// `print` false: undefined for one that is not printed yet, instead of printing it here.
const asset = (publicDir, url, print = true) => {
  const k = `${publicDir}|${url}`;
  if (scope && scope.has(k)) return scope.get(k);
  const a = assetNow(publicDir, url, print);
  if (scope && a !== undefined) scope.set(k, a);
  return a;
};
const assetNow = (publicDir, url, print) => {
  if (!/^\/js\/[A-Za-z0-9._/-]+\.js$/.test(url) || url.includes("..")) return null;
  const abs = path.join(publicDir, url);
  let st;
  try {
    st = fs.statSync(abs);
  } catch {
    assets.delete(url);
    return null;
  }
  if (!st.isFile()) return null;
  const stamp = `${st.mtimeMs}:${st.size}`;
  const now = !warming; // (while warm() is at it, a module it has not reached goes out as written: printed here, each would start a process and hold everybody up)
  const hit = assets.get(url);
  if (hit && hit.stamp === stamp && hit.abs === abs && (hit.done || (print && !now))) return hit;
  if (!print) return undefined;
  const source = fs.readFileSync(abs, "utf-8");
  const printed = now ? minify(source, url) : source;
  const body = Buffer.from(printed, "utf-8");
  const a = {
    abs,
    stamp,
    done: now,
    body,
    reprinted: printed !== source,
    hash: crypto.createHash("md5").update(body).digest("hex").slice(0, 10),
    imports: importsOf(source, url),
  };
  assets.set(url, a);
  return a;
};

// warm() re-prints every module that is new or has changed (all of them right after the
// server starts listening, some after a pull), with esbuild's asynchronous API, and files the results where asset() looks. Done by the
// first page load, one transformSync after another holds the event loop (14 s on a
// loaded two-core box). Several at a time: each is a trip to esbuild's own process and
// back, and on a busy machine every trip waits for its turn.
const AT_ONCE = 24;
const warm = (publicDir) => {
  if (warming) return warming;
  warming = (async () => {
    const es = minifier();
    let made = 0;
    const one = async (url) => {
      const abs = path.join(publicDir, url);
      try {
        const st = await fs.promises.stat(abs);
        if (!st.isFile()) return;
        const stamp = `${st.mtimeMs}:${st.size}`;
        const hit = assets.get(url);
        if (hit && hit.done && hit.stamp === stamp && hit.abs === abs) return;
        const source = await fs.promises.readFile(abs, "utf-8");
        let printed = source;
        if (es && !/\.min\.js$/.test(url)) {
          try { printed = await remembered(keyOf(source), async () => (await es.transform(source, { ...REPRINT, sourcefile: url })).code); } catch {}
        }
        const body = Buffer.from(printed, "utf-8");
        assets.set(url, { abs, stamp, done: true, body, reprinted: printed !== source, hash: crypto.createHash("md5").update(body).digest("hex").slice(0, 10), imports: importsOf(source, url) });
        made++;
      } catch {}
    };
    const rest = [...list(publicDir)];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let url; (url = rest.shift()); await new Promise((r) => setImmediate(r))) await one(url);
    }));
    return made;
  })().finally(() => { warming = null; });
  return warming;
};

// Everything `entries` import, statically, entries first then breadth-first —
// the order the browser would discover them in.
const closure = (publicDir, entries) => {
  const seen = [];
  const queue = [...entries];
  while (queue.length) {
    const url = queue.shift();
    if (seen.includes(url)) continue;
    const a = asset(publicDir, url);
    if (!a) continue;
    seen.push(url);
    queue.push(...a.imports);
  }
  return seen;
};

// { "/js/ui.js": "/js/ui.js?v=…", … } for every module there is.
const importMap = (publicDir) => {
  const imports = {};
  for (const url of list(publicDir)) {
    const a = asset(publicDir, url);
    if (a) imports[url] = `${url}?v=${a.hash}`;
  }
  return imports;
};

// LINE NUMBERS. A re-printed module is one long line, so a stack trace reads
// "ui.js:1:48211"; esbuild cannot keep the lines. What depends on it:
//   - the error reports (public/js/telemetry-core.js locOf, lib/tel/scrub.js
//     normLocation) group by FILE AND FUNCTION NAME and drop line, column and ?v=, and
//     names are never touched here;
//   - a person reading a stack in the browser's tools: every re-printed module names its
//     source map in a response header (`SourceMap: /js/ui.js.map`), made only when asked
//     for, with the file as written.
const sourceMap = (publicDir, url) => {
  const es = minifier();
  const a = asset(publicDir, url);
  if (!es || !a || !a.reprinted) return null;
  try {
    return es.transformSync(fs.readFileSync(a.abs, "utf-8"), {
      ...REPRINT,
      sourcefile: path.posix.basename(url),
      sourcemap: "external",
      sourcesContent: true,
    }).map;
  } catch {
    return null;
  }
};

// GET /js/**.js (and /js/**.js.map — "LINE NUMBERS" above)
const serve = (publicDir) => (req, res, next) => {
  // (under its own name only: "/js//ui.js" and "/js/./ui.js" are the same file on the disk, and each
  // such spelling was kept as one more module, for good)
  if (!list(publicDir).includes(req.path.replace(/\.map$/, ""))) return next();
  if (req.path.endsWith(".js.map")) {
    const map = sourceMap(publicDir, req.path.slice(0, -4));
    if (!map) return next();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    return res.send(map);
  }
  const a = asset(publicDir, req.path);
  if (!a) return next();
  if (a.reprinted) res.setHeader("SourceMap", `${req.path}.map`);
  const etag = `"${a.hash}"`;
  res.setHeader("Content-Type", "text/javascript; charset=utf-8");
  res.setHeader("ETag", etag);
  // Immutable only under ITS OWN hash: an old page asking for an old address after a
  // deploy gets the current code, but must not keep it for a year under the wrong
  // name.
  res.setHeader("Cache-Control", req.query.v === a.hash ? "public, max-age=31536000, immutable" : "no-cache");
  if (req.headers["if-none-match"] === etag) return res.status(304).end();
  send(req, res, `js:${a.hash}`, a.body);
};

module.exports = { REPRINT, pack, serve, asset, within, list, closure, importMap, importsOf, minify, send, accepts, warm, keepIn, keepNow, keyOf, remembered, _minifier: minifier, _internals: { assets } };
