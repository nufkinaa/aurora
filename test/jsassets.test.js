// The website's JavaScript as served (src/lib/jsassets.js) and the shell that
// points at it (src/lib/assetver.js): re-printed without comments, one
// content-addressed URL per module, an import map, a preload list walked from
// main.js. Run against the real public/ folder — the point is that THIS
// site's modules survive the treatment.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const jsassets = require("../src/lib/jsassets");
const assetver = require("../src/lib/assetver");

const PUBLIC = path.join(__dirname, "..", "public");

const tmpPublic = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jsassets-"));
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
};

test("static imports are found; dynamic ones and look-alikes are not", () => {
  const src = [
    'import "./focus.js";',
    'import { a, b } from "./ui.js";',
    'import * as n from "../narrator.js";',
    "import {",
    "  x,",
    "  y,",
    '} from "./multi.js";',
    'export { z } from "./re.js";',
    'const lazy = () => import("./screens/player.js");',
    '// import { nope } from "./comment.js";',
    'const s = \'import x from "./string.js"\';',
    'import("./also-dynamic.js").then(() => {});',
  ].join("\n");
  assert.deepEqual(jsassets.importsOf(src, "/js/screens/home.js"), [
    "/js/screens/focus.js", "/js/screens/ui.js", "/js/narrator.js", "/js/screens/multi.js", "/js/screens/re.js",
  ]);
});

test("every module of the site is served, hashed and still parses", async () => {
  const urls = jsassets.list(PUBLIC);
  assert.ok(urls.includes("/js/main.js") && urls.includes("/js/screens/player.js"));
  for (const url of urls) {
    const a = jsassets.asset(PUBLIC, url);
    assert.ok(a, url);
    assert.match(a.hash, /^[0-9a-f]{10}$/);
    assert.ok(a.body.length > 0);
    // every static import names a module that exists
    for (const dep of a.imports) assert.ok(jsassets.asset(PUBLIC, dep), `${url} imports ${dep}, which is not there`);
  }
});

test("re-printing removes comments and nothing else that matters", { skip: !jsassets._minifier() && "esbuild is not installed: files are served as written" }, () => {
  const src = [
    "// a comment that explains",
    "/* and a block */",
    'export const greet = (name) => `hello ${name} // not a comment`;',
    "export const re = /\\/\\/ also not a comment/g;",
    'export const emoji = "🍿 שלום";',
    "export function keepsItsName() { return greet.name; }",
  ].join("\n");
  const out = jsassets.minify(src, "/js/x.js");
  assert.ok(out.length < src.length);
  assert.ok(!out.includes("explains") && !out.includes("and a block"));
  assert.ok(out.includes("// not a comment") && out.includes("also not a comment"));
  assert.ok(out.includes("🍿 שלום"), "non-ASCII text is kept as written, not escaped");
  assert.ok(out.includes("keepsItsName") && out.includes("greet"), "no renaming");
  // a file that is minified already, and one that does not parse, are served as written
  assert.equal(jsassets.minify("var a = 1; // x", "/js/vendor/lib.min.js"), "var a = 1; // x");
  const broken = "export const = ;";
  const warn = console.warn;
  console.warn = () => {};
  try { assert.equal(jsassets.minify(broken, "/js/broken.js"), broken); } finally { console.warn = warn; }
});

test("the site's modules are much smaller on the wire", { skip: !jsassets._minifier() && "esbuild is not installed" }, () => {
  let before = 0;
  let after = 0;
  for (const url of jsassets.list(PUBLIC)) {
    if (/vendor/.test(url)) continue;
    before += fs.statSync(path.join(PUBLIC, url)).size;
    after += jsassets.asset(PUBLIC, url).body.length;
  }
  assert.ok(after < before * 0.7, `${before} -> ${after}`);
});

test("a changed file gets a new address, an unchanged one keeps its own", () => {
  const dir = tmpPublic({ "js/a.js": 'import "./b.js";\nexport const a = 1;\n', "js/b.js": "export const b = 1;\n" });
  try {
    const a1 = jsassets.asset(dir, "/js/a.js").hash;
    const b1 = jsassets.asset(dir, "/js/b.js").hash;
    fs.writeFileSync(path.join(dir, "js", "b.js"), "export const b = 2; // changed\n");
    assert.notEqual(jsassets.asset(dir, "/js/b.js").hash, b1);
    assert.equal(jsassets.asset(dir, "/js/a.js").hash, a1, "a.js names b.js by its plain path: its own bytes did not change");
    assert.equal(jsassets.asset(dir, "/js/nope.js"), null);
    assert.equal(jsassets.asset(dir, "/js/../a.js"), null);
    assert.equal(jsassets.asset(dir, "/css/a.js"), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the boot list is everything main.js needs before it can run", () => {
  const boot = jsassets.closure(PUBLIC, assetver.BOOT_ENTRIES);
  assert.equal(boot[0], "/js/main.js");
  // two a list kept by hand had missed, and the one boot asks for by itself
  for (const url of ["/js/net.js", "/js/blur.js", "/js/offline.js"]) assert.ok(boot.includes(url), url);
  // nothing that is for later
  for (const url of ["/js/screens/player.js", "/js/vendor/hls.min.js", "/js/screens/title.js"]) assert.ok(!boot.includes(url), url);
  // complete: every static import of a listed module is listed
  for (const url of boot) for (const dep of jsassets.asset(PUBLIC, url).imports) assert.ok(boot.includes(dep), `${url} -> ${dep}`);
});

test("the shell: an import map, the preload script ahead of the stylesheet, one entry", () => {
  const raw = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf-8");
  const html = assetver.withModules(raw, PUBLIC);
  const map = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(html)[1]).imports;
  assert.deepEqual(Object.keys(map).sort(), jsassets.list(PUBLIC));
  for (const [url, to] of Object.entries(map)) assert.equal(to, `${url}?v=${jsassets.asset(PUBLIC, url).hash}`);
  assert.ok(!/<link rel="modulepreload"/.test(html), "the hand-kept list is replaced, not added to");
  const at = (s) => { const i = html.indexOf(s); assert.ok(i >= 0, s); return i; };
  const ahead = "(function(){var S=";
  assert.ok(at('<script type="importmap">') < at(ahead) && at(ahead) < at('<link rel="stylesheet" href="/css/aurora.css'));
  assert.ok(html.includes('<script type="module">import "/js/main.js"</script>'), "the entry: by its plain address, the map says where that is");
  // the preload script is valid JavaScript and asks for versioned or plain addresses by what the browser can do
  const code = /<script>(\(function\(\)\{var S=.*?)<\/script>/.exec(html)[1];
  // supportsMaps: true / false, or a user-agent string for a browser that cannot be asked
  const run = (supportsMaps) => {
    const links = [];
    const window = { HTMLScriptElement: typeof supportsMaps === "string" ? {} : { supports: () => supportsMaps } };
    const document = { head: { appendChild: (l) => links.push(l) }, createElement: () => ({}) };
    new Function("window", "document", "HTMLScriptElement", "navigator", "location", code)(window, document, window.HTMLScriptElement, { userAgent: String(supportsMaps) }, { hash: "" });
    return links.map((l) => l.href);
  };
  // Chrome 89–95 read import maps but have no supports(): the version answers
  assert.ok(run("Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 Chrome/92.0.4515.159 Mobile Safari/537.36").every((h) => h.includes("?v=")));
  assert.ok(run("Mozilla/5.0 (Linux; Android 9) AppleWebKit/537.36 Chrome/80.0.3987.99 Mobile Safari/537.36").every((h) => !h.includes("?")));
  assert.ok(run("Mozilla/5.0 (iPhone; CPU iPhone OS 15_6 like Mac OS X) AppleWebKit/605.1.15 Version/15.6 Mobile/15E148 Safari/604.1").every((h) => !h.includes("?")));
  const modern = run(true);
  const old = run(false);
  assert.equal(modern.length, jsassets.closure(PUBLIC, assetver.BOOT_ENTRIES).length);
  assert.ok(modern.every((h) => /\?v=[0-9a-f]{10}$/.test(h)));
  assert.ok(old.length === modern.length && old.every((h) => !h.includes("?")), "a browser without import maps preloads what its imports will ask for");
  // a shell without the app's entry script is left alone
  const other = fs.readFileSync(path.join(PUBLIC, "admin", "index.html"), "utf-8");
  assert.equal(assetver.withModules(other, PUBLIC), other);
});

test("serving: immutable under its own hash only, 304 on a matching ETag, pre-compressed once ready", async () => {
  const handler = jsassets.serve(PUBLIC);
  const a = jsassets.asset(PUBLIC, "/js/ui.js");
  const call = (query, headers = {}) => new Promise((resolve) => {
    const out = { headers: {}, status: 200, body: null };
    const res = {
      setHeader: (k, v) => { out.headers[k.toLowerCase()] = v; },
      status: (s) => { out.status = s; return res; },
      end: (b) => { out.body = b || null; resolve(out); },
      send: (b) => { out.body = b; resolve(out); },
    };
    handler({ path: "/js/ui.js", query, headers, method: "GET" }, res, () => resolve(null));
  });
  let r = await call({ v: a.hash });
  assert.equal(r.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(r.headers["etag"], `"${a.hash}"`);
  r = await call({});
  assert.equal(r.headers["cache-control"], "no-cache");
  r = await call({ v: "0000000000" });
  assert.equal(r.headers["cache-control"], "no-cache", "an old address is answered, but not as immutable");
  r = await call({}, { "if-none-match": `"${a.hash}"` });
  assert.equal(r.status, 304);
  // the pre-compressed copy arrives in the background; then it is what is sent
  let packed = null;
  for (let i = 0; i < 100 && !packed; i++) {
    await new Promise((res) => setTimeout(res, 50));
    r = await call({ v: a.hash }, { "accept-encoding": "gzip, deflate, br" });
    if (r.headers["content-encoding"]) packed = r;
  }
  assert.ok(packed, "a pre-compressed copy was made");
  assert.equal(packed.headers["content-encoding"], "br");
  assert.equal(zlib.brotliDecompressSync(packed.body).toString("utf-8"), a.body.toString("utf-8"));
  r = await call({ v: a.hash }, { "accept-encoding": "gzip" });
  assert.equal(r.headers["content-encoding"], "gzip");
  assert.equal(zlib.gunzipSync(r.body).toString("utf-8"), a.body.toString("utf-8"));
  r = await call({ v: a.hash }, { "accept-encoding": "identity" });
  assert.equal(r.headers["content-encoding"], undefined);
  assert.equal(r.headers["vary"], "Accept-Encoding");
});

test("what a client accepts", () => {
  const acc = (h) => jsassets.accepts({ headers: { "accept-encoding": h } });
  assert.equal(acc("gzip, deflate, br, zstd"), "br");
  assert.equal(acc("gzip, deflate"), "gzip");
  assert.equal(acc("br;q=0, gzip"), "gzip");
  assert.equal(acc("identity"), "");
  assert.equal(acc(""), "");
});

test("an address that names another screen preloads that screen's code too", () => {
  // the table is read from main.js's own routes — never kept by hand
  const entries = assetver.routeEntries(PUBLIC);
  for (const [pattern, entry] of entries) {
    assert.ok(jsassets.asset(PUBLIC, entry), `${entry} (for ${pattern}) is not there`);
    assert.doesNotThrow(() => new RegExp(pattern));
  }
  // ...and every route main.js declares is in it, but the two that load no
  // screen of their own: Home (boot's code) and a party link (it redirects
  // to the player). A route written in a shape assetver cannot read fails here.
  const main = fs.readFileSync(path.join(PUBLIC, "js", "main.js"), "utf-8");
  const declared = [...main.matchAll(/^route\("([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(declared.length >= 15, "found main.js's routes");
  assert.equal(declared.length, (main.match(/\broute\(\s*["'`]/g) || []).length, "every route( call is at the left margin with a double-quoted pattern");
  for (const r of declared) {
    const address = "#" + r.replace(/:[a-zA-Z]+/g, "x1");
    const hit = entries.filter(([pattern]) => new RegExp(pattern).test(address));
    if (r === "/" || r === "/party/:code") assert.equal(hit.length, 0, r);
    else assert.equal(hit.length, 1, `${r}: its screen's module is not known to the preload table`);
  }
  assert.equal(entries.find(([, e]) => e === "/js/screens/title.js")[0], "^#(?:/movie/[^/]+|/show/[^/]+|/discover/[^/]+/[^/]+)(?:[/?]|$)");
  const html = assetver.withModules(fs.readFileSync(path.join(PUBLIC, "index.html"), "utf-8"), PUBLIC);
  const code = html.slice(html.indexOf("<script>(function(){var S=") + 8).split("</script>")[0];
  const run = (hash) => {
    const links = [];
    const window = { HTMLScriptElement: { supports: () => true } };
    const document = { head: { appendChild: (l) => links.push(l) }, createElement: () => ({}) };
    new Function("window", "document", "HTMLScriptElement", "navigator", "location", code)(window, document, window.HTMLScriptElement, { userAgent: "" }, { hash });
    return links.map((l) => l.href.split("?")[0]);
  };
  const boot = run("#/");
  assert.deepEqual(run(""), boot);
  assert.ok(run("#/movies").includes("/js/screens/browse.js") && !boot.includes("/js/screens/browse.js"));
  assert.ok(run("#/discover/movie/tt123").includes("/js/screens/title.js"));
  assert.ok(run("#/search").includes("/js/screens/search.js"));
  assert.equal(new Set(run("#/show/abc")).size, run("#/show/abc").length, "nothing is listed twice");
});

// ---- the error reports (src/lib/tel, public/js/telemetry-core.js) ----
// A re-printed module is one line, under an address with a hash in it. The
// reports name a fault by file and function — never by line, column or
// version stamp — so the same fault must come out as the same report.
test("an error thrown in a re-printed module is reported under the same place and fingerprint as in the file as written", { skip: !jsassets._minifier() && "esbuild is not installed: files are served as written" }, async () => {
  const { pathToFileURL } = require("url");
  const scrub = require("../src/lib/tel/scrub");
  const { locOf } = await import(pathToFileURL(path.join(PUBLIC, "js", "telemetry-core.js")).href);
  const source = [
    "// a module written to be read: comments, blank lines, one statement a line",
    "",
    "/* what the player does when a stream stops */",
    "export const onStall = (why) => {",
    "  // (the reason is a code, never a title)",
    "  throw new Error(`stalled: ${why}`);",
    "};",
    "",
    "export function retry(why) {",
    "  // twice, then give up",
    "  return onStall(why);",
    "}",
    "",
  ].join("\n");
  // (package.json: Node 20 reads a bare .js as CommonJS unless told otherwise)
  const dir = tmpPublic({ "package.json": '{"type":"module"}', "js/screens/thrower.js": source });
  try {
    const a = jsassets.asset(dir, "/js/screens/thrower.js");
    assert.ok(a.reprinted && !a.body.toString().includes("\n  "), "served as one line");
    fs.mkdirSync(path.join(dir, "served", "js", "screens"), { recursive: true });
    fs.writeFileSync(path.join(dir, "served", "js", "screens", "thrower.js"), a.body);
    const stackOf = async (file, query) => {
      const m = await import(pathToFileURL(file).href + query);
      try { m.retry("net"); } catch (e) { return e.stack; }
      throw new Error("did not throw");
    };
    const written = await stackOf(path.join(dir, "js", "screens", "thrower.js"), "");
    const served = await stackOf(path.join(dir, "served", "js", "screens", "thrower.js"), `?v=${a.hash}`);
    assert.match(written, /thrower\.js:6:\d+/, "as written: line 6");
    assert.match(served, new RegExp(`thrower\\.js\\?v=${a.hash}:1:\\d+`), "as served: line 1, under the hashed address");
    assert.equal(locOf(served), "screens/thrower.js:onStall < screens/thrower.js:retry");
    assert.equal(locOf(served), locOf(written), "the page reports the same place");
    assert.equal(scrub.normLocation(locOf(served)), scrub.normLocation(locOf(written)));
    // ...and a client that sent the raw frame anyway: the server drops the stamp, the line and the column
    const raw = (stack) => /\((file:[^)]+)\)/.exec(stack.split("\n")[1])[1].replace(/^.*\/js\//, "http://h/js/") + ":onStall";
    assert.equal(scrub.normLocation(`http://h/js/screens/thrower.js?v=${a.hash}:1:57`), scrub.normLocation("http://h/js/screens/thrower.js:6:9"));
    assert.ok(!scrub.normLocation(raw(served)).includes(a.hash));
    const fp = (stack) => scrub.fingerprint("web", "js", "stalled: net", scrub.normLocation(locOf(stack)));
    assert.equal(fp(served), fp(written), "one fault, one fingerprint — whatever the release's hashes are");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the way back to real line numbers: a source map named in a header, made when asked for", async () => {
  const handler = jsassets.serve(PUBLIC);
  const call = (p) => new Promise((resolve) => {
    const out = { headers: {}, status: 200, body: null };
    const res = {
      setHeader: (k, v) => { out.headers[k.toLowerCase()] = v; },
      status: (s) => { out.status = s; return res; },
      end: (b) => { out.body = b || null; resolve(out); },
      send: (b) => { out.body = b; resolve(out); },
    };
    handler({ path: p, query: {}, headers: {}, method: "GET" }, res, () => resolve(null));
  });
  const js = await call("/js/ui.js");
  const map = await call("/js/ui.js.map");
  if (!jsassets._minifier()) {
    // served as written: the lines are the real ones, there is nothing to map
    assert.equal(js.headers["sourcemap"], undefined);
    assert.equal(map, null, "falls through (a 404 from the static mount)");
    return;
  }
  assert.equal(js.headers["sourcemap"], "/js/ui.js.map");
  assert.ok(!js.body.toString().includes("sourceMappingURL"), "not a byte of it in the code");
  const m = JSON.parse(map.body);
  assert.equal(m.version, 3);
  assert.deepEqual(m.sources, ["ui.js"]);
  assert.equal(m.sourcesContent[0], fs.readFileSync(path.join(PUBLIC, "js", "ui.js"), "utf-8"), "it carries the file as written");
  assert.ok(m.mappings.length > 1000);
  assert.equal(map.headers["cache-control"], "no-cache");
  // a file that is served as it is has none; neither has a path that is not a module
  assert.equal((await call("/js/vendor/hls.min.js")).headers["sourcemap"], undefined);
  assert.equal(await call("/js/vendor/hls.min.js.map"), null);
  assert.equal(await call("/js/nope.js.map"), null);
  assert.equal(await call("/js/../server.js.map"), null);
});

test("the offline worker's list (/sw-manifest.json) is the page, the stylesheet bundle and every module — each fetched from the address the page loaded", async () => {
  const http = require("http");
  const express = require("express");
  const app = express();
  app.use(require("../src/routes/api"));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/sw-manifest.json`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const manifest = await res.json();
    const key = (f) => (typeof f === "string" ? f : f.url);
    const modules = manifest.files.filter((f) => key(f).startsWith("/js/"));
    // everything the page's import map points at, once, from the address it gives
    const packs = await require("../src/lib/jspacks").current(PUBLIC, assetver.BOOT_ENTRIES);
    const html = assetver.withModules(fs.readFileSync(path.join(PUBLIC, "index.html"), "utf-8"), PUBLIC, packs);
    const map = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(html)[1]).imports;
    // (but hls.js, 130 KB that every phone fetched a second time: with no server only saved copies play, which are files)
    const kept = (url) => !url.startsWith("/js/vendor/");
    assert.deepEqual(modules.map((f) => f.from).sort(), [...new Set(Object.values(map))].filter(kept).sort());
    for (const f of modules) assert.equal(f.from.split("?")[0], f.url);
    assert.deepEqual(manifest.files.filter((f) => !key(f).startsWith("/js/")).map(key), ["/", "/index.html", "/fonts/aurora-text-latin.woff2", "/css/aurora.css"]);
    assert.match(manifest.version, /^\d+-[0-9a-f]{8}$/);
    // a browser without import maps: the modules one by one, from the plain addresses its page uses
    const single = await (await fetch(`http://127.0.0.1:${server.address().port}/sw-manifest.json?modules=1`)).json();
    assert.deepEqual(single.files.filter((f) => key(f).startsWith("/js/")).sort(), jsassets.list(PUBLIC).filter(kept));
    assert.deepEqual(single.files.filter((f) => !key(f).startsWith("/js/")).map(key), ["/", "/index.html", "/fonts/aurora-text-latin.woff2", "/css/aurora.css"]);
    assert.notEqual(single.version, manifest.version, "the phone was updated: the other list is another copy");
    // a pull a moment later: the list is of the page that is served now (public/sw.js puts the two into
    // the device's copy together), not of the one before
    const ui = path.join(PUBLIC, "js", "ui.js"), read = fs.readFileSync, look = fs.statSync, later = fs.promises.readFile, soon = fs.promises.stat;
    const other = (st) => Object.assign(Object.create(Object.getPrototypeOf(st)), st, { mtimeMs: st.mtimeMs + 5000 });
    const more = (text) => (typeof text === "string" ? `${text}\nexport const pulled = 1;\n` : text);
    fs.readFileSync = function (p, ...a) { const r = read.call(this, p, ...a); return String(p) === ui ? more(r) : r; };
    fs.statSync = function (p, ...a) { const r = look.call(this, p, ...a); return String(p) === ui ? other(r) : r; };
    fs.promises.readFile = async function (p, ...a) { const r = await later.call(this, p, ...a); return String(p) === ui ? more(r) : r; };
    fs.promises.stat = async function (p, ...a) { const r = await soon.call(this, p, ...a); return String(p) === ui ? other(r) : r; };
    try {
      assetver._internals.finished.clear();
      const now = await assetver.shell(PUBLIC, "index.html");
      const imports = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(now)[1]).imports;
      assert.notEqual(imports["/js/ui.js"], map["/js/ui.js"], "the page is another");
      const after = await (await fetch(`http://127.0.0.1:${server.address().port}/sw-manifest.json`)).json();
      assert.notEqual(after.version, manifest.version);
      assert.deepEqual(after.files.map((f) => f.from).filter((u) => /^\/js\//.test(u || "")).sort(), [...new Set(Object.values(imports))].filter(kept).sort());
    } finally { fs.readFileSync = read; fs.statSync = look; fs.promises.readFile = later; fs.promises.stat = soon; assetver._internals.finished.clear(); }
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});

test("a module is kept once, however its address is spelled: nobody fills the server's memory by asking", () => {
  const dir = tmpPublic({ "js/a.js": "export const a = 1;\n" });
  const serve = jsassets.serve(dir);
  const ask = (p) => { let went = "answered"; serve({ path: p, query: {}, headers: {}, method: "GET" }, { setHeader() {}, send() {}, end() {} }, () => { went = "not a module"; }); return went; };
  assert.equal(ask("/js/a.js"), "answered");
  const kept = jsassets._internals.assets.size;
  for (const p of ["/js//a.js", "/js/./a.js", "/js/././a.js", "/js//./a.js", "/js//a.js.map"]) assert.equal(ask(p), "not a module", p);
  assert.equal(jsassets._internals.assets.size, kept);
});

// ---- a server that is stopping, and the build after it (1.6.93: lib/shutdown.js) ----
test("through the shutdown middleware a module still arrives whole (pre-compressed too); after a restart an old tab's old address gets the current code, not a year's licence", async () => {
  const http = require("http");
  const express = require("express");
  const shutdown = require("../src/lib/shutdown");
  const dir = tmpPublic({ "js/a.js": "// v1\nexport const a = 1; // " + "x".repeat(3000) + "\nexport const pad = '" + "y".repeat(3000) + "';\n" });
  const app = express();
  app.use(shutdown.middleware); // first in the chain, as in server.js
  app.get(/^\/js\/.+\.js(?:\.map)?$/, jsassets.serve(dir));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (p, enc = "br") => {
    const res = await fetch(base + p, { headers: { "Accept-Encoding": enc } });
    return { status: res.status, cache: res.headers.get("cache-control"), conn: res.headers.get("connection"), enc: res.headers.get("content-encoding"), text: await res.text() };
  };
  try {
    const v1 = jsassets.asset(dir, "/js/a.js");
    const served1 = v1.body.toString("utf-8");
    // let the pre-compressed copy be made, so the stopping server sends THAT
    for (let i = 0; i < 100 && (await get(`/js/a.js?v=${v1.hash}`)).enc !== "br"; i++) await new Promise((r) => setTimeout(r, 30));
    shutdown._internals.state.stopping = true;
    for (const enc of ["br", "gzip", "identity"]) {
      const r = await get(`/js/a.js?v=${v1.hash}`, enc);
      assert.equal(r.status, 200);
      assert.equal(r.conn, "close", "the client is told to open its next connection against the new process");
      assert.equal(r.text, served1, `${enc}: the module arrives whole`);
      assert.equal(r.cache, "public, max-age=31536000, immutable");
    }
    shutdown._internals.state.stopping = false;

    // the new build: the file changed, the process "restarted" (nothing is remembered between builds but the files)
    fs.writeFileSync(path.join(dir, "js", "a.js"), "// v2\nexport const a = 2;\nexport const b = 3;\n");
    const v2 = jsassets.asset(dir, "/js/a.js");
    assert.notEqual(v2.hash, v1.hash);
    // a tab opened before the restart still asks by the OLD address (its import map is the old page's)
    const old = await get(`/js/a.js?v=${v1.hash}`);
    assert.equal(old.status, 200, "not a 404: the tab keeps working");
    assert.equal(old.text, v2.body.toString("utf-8"), "it is handed the current code (what a plain /js/a.js always answered)");
    assert.equal(old.cache, "no-cache", "under the old name it is not kept: the next ask is asked of the server again");
    assert.equal((await get(`/js/a.js?v=${v2.hash}`)).cache, "public, max-age=31536000, immutable");
  } finally {
    shutdown._internals.state.stopping = false;
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- the stylesheet (src/lib/cssbundle.js compressed) ----
test("the stylesheet bundle has ONE compressed copy: quality 6 at once, replaced in the same cache by brotli's best when that is ready", async (t) => {
  delete process.env.AURORA_QUICK_PACK; // (test/support/setup.js: the quick way; here the real one)
  t.after(() => { process.env.AURORA_QUICK_PACK = "1"; });
  const cssbundle = require("../src/lib/cssbundle");
  const dir = path.join(PUBLIC, "css");
  const css = cssbundle.get(dir).css;
  const first = cssbundle.compressed(dir, "br");
  assert.equal(zlib.brotliDecompressSync(first).toString("utf8"), css);
  let better = first;
  for (let i = 0; i < 200 && better === first; i++) { await new Promise((r) => setTimeout(r, 50)); better = cssbundle.compressed(dir, "br"); }
  assert.notEqual(better, first, "the better copy took its place");
  assert.ok(better.length < first.length * 0.95, `${first.length} -> ${better.length} bytes`);
  assert.equal(zlib.brotliDecompressSync(better).toString("utf8"), css, "the same stylesheet");
  assert.equal(cssbundle.compressed(dir, "br"), better, "and it is the one that is kept");
});

// warm() (server round, 2026-10-18): the modules re-printed off the event
// loop at start-up, filed exactly as asset() would have made them.
require("node:test").test("warm(): every module made ahead, the same bytes and hash asset() makes", async () => {
  const assertx = require("node:assert");
  const pathx = require("path");
  const js = require("../src/lib/jsassets");
  const PUB = pathx.join(__dirname, "..", "public");
  js._internals.assets.clear();
  const made = await js.warm(PUB);
  assertx.ok(made > 20, `${made} modules made`);
  const urls = js.list(PUB);
  assertx.equal(js._internals.assets.size, urls.length);
  // what a request would have made by itself, for comparison
  for (const url of urls.slice(0, 12)) {
    const warmed = js._internals.assets.get(url);
    js._internals.assets.delete(url);
    const fresh = js.asset(PUB, url);
    assertx.equal(fresh.hash, warmed.hash, url);
    assertx.ok(fresh.body.equals(warmed.body), url);
    assertx.deepEqual(fresh.imports, warmed.imports, url);
  }
  // a second warm finds them all made
  assertx.equal(await js.warm(PUB), 0);
});
