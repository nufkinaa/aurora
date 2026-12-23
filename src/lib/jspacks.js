// The website's modules put together, so that a page's code is one file and not sixty:
//
//   boot        what main.js needs before the first screen (assetver.js BOOT_ENTRIES)
//   title       a title's page: where every other page leads
//   one a page  every module that is loaded later (`import()`), with the modules only it uses
//
// A module that two of the last kind use stays a file of its own. Nobody writes a list: it is
// read from the imports. The page's import map points at the packs: "/js/ui.js" is the boot pack
// for whoever imports it, so there is one ui.js on the page, as before. (Boot and title hand
// out the names of all their modules. Two of the same name would be neither: then the modules
// are served one by one and the log says which name it is; test/jspacks.test.js looks first.)
//
// A pack stands in /js/, where main.js is: `import(file)` with "./screens/…" in it is read from there.
//
// Only for a browser with import maps, and only where esbuild is installed; everybody else
// loads the modules one by one. Built when the server starts and after an edit.
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const jsassets = require("./jsassets");

const LATER = /\b(?:import|lazy|load)\("(\.{1,2}\/[^"]+\.js)"/g;
const from = (url, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(url), spec));

// Which modules travel together -> [{ url (the pack's), entries, own: Set of modules }]
const plan = (publicDir, bootEntries) => {
  const packs = [];
  const taken = new Set();
  // every name of every module goes out
  const whole = (url, entries) => {
    const own = jsassets.closure(publicDir, entries).filter((u) => !taken.has(u));
    for (const u of own) taken.add(u);
    packs.push({ url, entries: own, own: new Set(own) });
  };
  whole("/js/boot.pack.js", bootEntries);
  whole("/js/title.pack.js", ["/js/screens/title.js"]);
  const later = new Set();
  for (const url of jsassets.list(publicDir)) {
    const a = !/\/vendor\//.test(url) && jsassets.asset(publicDir, url);
    if (a) for (const m of fs.readFileSync(a.abs, "utf-8").matchAll(LATER)) later.add(from(url, m[1]));
  }
  const users = new Map(); // module -> the entries that reach it
  for (const entry of later) {
    if (taken.has(entry) || /\/vendor\//.test(entry)) continue;
    for (const url of jsassets.closure(publicDir, [entry])) if (!taken.has(url)) users.set(url, [...(users.get(url) || []), entry]);
  }
  for (const entry of later) {
    const own = [...users].filter(([, by]) => by.length === 1 && by[0] === entry).map(([url]) => url);
    if (own.length > 1) packs.push({ url: `/js/${entry.slice(4, -3).replace(/\//g, ".")}.pack.js`, entries: [entry], own: new Set(own) });
  }
  return packs;
};

// The names a module's text exports.
const exportsOf = (source) => [
  ...[...source.matchAll(/^export (?:async )?(?:const|let|var|function\*?|class) +([\w$]+)/gm)].map((m) => m[1]),
  ...[...source.matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => m[1].split(",").map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean)),
];

// One pack's text: every module begins a line of its own, and the first line says whose the others
// are, so that an error report still names the file (public/js/telemetry-core.js locOf).
const MARK = "aurora:";
const make = async (es, publicDir, pack) => {
  const body = Buffer.from(await jsassets.remembered(
    jsassets.keyOf(pack.url, ...pack.entries, "", ...[...pack.own].map((u) => u + jsassets.asset(publicDir, u).hash)),
    () => write(es, publicDir, pack)), "utf-8");
  return { ...pack, body, hash: crypto.createHash("md5").update(body).digest("hex").slice(0, 10) };
};
const write = async (es, publicDir, pack) => {
  const built = await es.build({
    stdin: { contents: pack.entries.map((u) => `export * from ${JSON.stringify(u)};`).join("\n"), resolveDir: publicDir },
    bundle: true, write: false, format: "esm", target: "esnext", charset: "utf8", legalComments: "none", logLevel: "silent",
    plugins: [{
      name: "aurora",
      setup(b) {
        b.onResolve({ filter: /.*/ }, (a) => {
          const url = a.path.startsWith("/") ? a.path : from(a.importer, a.path);
          // (what is loaded later is asked for by its own address, which the import map knows)
          return a.kind !== "dynamic-import" && pack.own.has(url) ? { path: url, namespace: "aurora" } : { path: url, external: true };
        });
        b.onLoad({ filter: /.*/, namespace: "aurora" }, (a) => ({ contents: fs.readFileSync(path.join(publicDir, a.path), "utf-8"), loader: "js" }));
      },
    }],
  });
  if (built.warnings.length) throw new Error(built.warnings[0].text);
  const names = [];
  const marked = built.outputFiles[0].text.replace(/^\/\/ aurora:(\/js\/\S+)$/gm, (_, url) => { names.push(url.slice(4)); return `"${MARK}${names.length}";`; });
  const { code } = await es.transform(marked, jsassets.REPRINT);
  const parts = code.split(new RegExp(`"${MARK}\\d+";`)); // [what stands before the first module, …]
  // (a text over several lines, in a module: those lines are its own too, "" here)
  const whose = parts.flatMap((part, i) => part.split("\n").map((_, n) => (n || !i ? "" : names[i - 1])));
  const text = `(self.auroraPacks??={})[${JSON.stringify(pack.url)}]=${JSON.stringify(whose)};${parts.join("\n")}`;
  // Every name has to go out, or a page would die on the import of the missing one.
  // (Read from what was written: esbuild leaves a doubled name out without a word.)
  const out = new Set(exportsOf(built.outputFiles[0].text));
  for (const url of pack.entries) for (const n of exportsOf(fs.readFileSync(path.join(publicDir, url), "utf-8"))) if (!out.has(n)) throw new Error(`two modules export "${n}" (${url})`);
  return text;
};

let made = { stamp: null, packs: [], again: 0 }; // the last ones
let making = null; // { stamp, p }
const AGAIN_MS = 60000; // packs that could not be made (esbuild was ended by a machine out of memory) are tried again

// The packs for the files as they are now: [] where there are none. A promise only while they are being
// made: the first second or so of a server, and after an edit or a pull. What has changed is printed
// off the event loop first (`printed`: that has been done, what changed since is printed here).
const current = (publicDir, bootEntries, printed = false) => {
  const es = jsassets._minifier();
  if (!es) return [];
  const urls = jsassets.list(publicDir);
  const all = urls.map((u) => jsassets.asset(publicDir, u, printed));
  if (all.includes(undefined)) return jsassets.warm(publicDir).then(() => current(publicDir, bootEntries, true));
  const stamp = publicDir + all.map((a) => (a || {}).hash).join();
  const had = made.stamp === stamp ? made.packs : null; // (while they are tried again nobody waits)
  if (had && Date.now() < made.again) return had;
  if (making && making.stamp === stamp) return had || making.p;
  const p = (async () => {
    let packs = [];
    try { packs = await Promise.all(jsassets.within(() => plan(publicDir, bootEntries)).map((k) => make(es, publicDir, k))); }
    catch (e) { console.warn(`[js] the modules are served one by one: ${String((e && e.message) || e).split("\n")[0]}`); }
    // (compressed now is what a page asks for: the packs, and the modules in none of them)
    const own = new Set(packs.flatMap((k) => [...k.own]));
    for (const k of packs) jsassets.pack(`js:${k.hash}`, k.body);
    for (const u of packs.length ? jsassets.list(publicDir) : []) if (!own.has(u)) { const a = jsassets.asset(publicDir, u); if (a) jsassets.pack(`js:${a.hash}`, a.body); }
    if (packs.length) jsassets.keepNow();
    if (making && making.stamp === stamp) { made = { stamp, packs, again: packs.length ? Infinity : Date.now() + AGAIN_MS }; making = null; }
    return packs;
  })();
  making = { stamp, p };
  return had || p;
};

// The packs, or null when they are not there `ms` after the first who asked: whoever waits then gets the
// modules one by one. (esbuild is a program of its own. On a machine with nothing to spare it takes its
// time, and a page that waits for ever is worse than sixty small files.)
const PATIENCE_MS = 4000;
let asked = 0;
const soon = (publicDir, bootEntries, ms = PATIENCE_MS) => {
  const p = current(publicDir, bootEntries);
  if (!p.then) return p;
  const done = () => { asked = 0; };
  if (!asked) p.then(done, done);
  asked = asked || Date.now();
  const left = asked + ms - Date.now();
  if (left <= 0) return null;
  let t = 0;
  return Promise.race([p, new Promise((r) => { t = setTimeout(r, left, null); })]).finally(() => clearTimeout(t));
};

// GET /js/*.pack.js. Asked for under a version (every page does), it is that version or a 404: code of
// another day in an old page would lack a name the page imports. The page then loads itself anew.
const serve = (publicDir, bootEntries) => (req, res, next) => send(publicDir, bootEntries, req, res).catch(next);
const send = async (publicDir, bootEntries, req, res) => {
  const { v } = req.query;
  const of = (packs) => packs.find((x) => x.url === req.path && (!v || x.hash === v));
  const k = (v && of(made.packs)) || of((await soon(publicDir, bootEntries, 5 * PATIENCE_MS)) || []);
  if (!k) return res.status(404).set("Cache-Control", "no-store").type("text/plain").send("Not found");
  const etag = `"${k.hash}"`;
  res.setHeader("Content-Type", "text/javascript; charset=utf-8");
  res.setHeader("ETag", etag);
  res.setHeader("Cache-Control", v ? "public, max-age=31536000, immutable" : "no-cache");
  if (req.headers["if-none-match"] === etag) return res.status(304).end();
  jsassets.send(req, res, `js:${k.hash}`, k.body);
};

module.exports = { exportsOf, plan, current, soon, PATIENCE_MS, serve };
