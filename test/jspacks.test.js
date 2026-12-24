// The website's modules in packs (src/lib/jspacks.js): the same code, in fewer files.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
// (what esbuild starts, and what it is asked to do while everything else waits)
const cp = require("child_process");
const helpers = [];
{ const real = cp.spawn; cp.spawn = (...a) => { const c = real(...a); if (/esbuild/.test(String(a[0]))) helpers.push(c); return c; }; }
let onTheLoop = 0, es;
try {
  const at = require.resolve("esbuild"), real = require(at);
  require.cache[at].exports = es = { ...real, transformSync: (...a) => { onTheLoop++; return real.transformSync(...a); } };
} catch {}
const jsassets = require("../src/lib/jsassets");
const jspacks = require("../src/lib/jspacks");
const assetver = require("../src/lib/assetver");

const PUBLIC = path.join(__dirname, "..", "public");
const none = !jsassets._minifier() && "esbuild is not installed: the modules are served one by one";
const packsOf = () => jspacks.current(PUBLIC, assetver.BOOT_ENTRIES);

test("every module stands in one pack or by itself, and the page's map says where", { skip: none }, async () => {
  const packs = await packsOf();
  assert.ok(packs.length > 3, "packed (a name exported by two modules of the start would have stopped it: the log says which)");
  const all = packs.flatMap((k) => [...k.own]);
  assert.equal(new Set(all).size, all.length, "none in two");
  const boot = packs.find((k) => k.url === "/js/boot.pack.js");
  assert.deepEqual([...boot.own], jsassets.closure(PUBLIC, assetver.BOOT_ENTRIES));
  const html = assetver.withModules(fs.readFileSync(path.join(PUBLIC, "index.html"), "utf-8"), PUBLIC, packs);
  const map = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(html)[1]).imports;
  assert.deepEqual(Object.keys(map).sort(), jsassets.list(PUBLIC));
  for (const k of packs) for (const url of k.own) assert.equal(map[url], `${k.url}?v=${k.hash}`);
  for (const [url, to] of Object.entries(map)) if (!all.includes(url)) assert.equal(to, `${url}?v=${jsassets.asset(PUBLIC, url).hash}`);
});

test("whoever imports a module gets every name it exports from where the map sends them", { skip: none }, async () => {
  const packs = await packsOf();
  const home = new Map(packs.flatMap((k) => [...k.own].map((url) => [url, k])));
  const named = (k) => new Set(k.body.toString("utf-8").match(/export\s*\{([^}]*)\};?\s*$/)[1].split(",").map((x) => x.trim().split(/\s+as\s+/).pop()));
  const names = new Map(packs.map((k) => [k, named(k)]));
  let looked = 0;
  for (const url of jsassets.list(PUBLIC)) {
    if (url === "/js/install.js") continue; // (install.html: a page of its own, without the map)
    const text = fs.readFileSync(path.join(PUBLIC, url), "utf-8");
    for (const m of text.matchAll(/^import\s+\{([^}]*)\}\s+from\s+"(\.{1,2}\/[^"]+)"/gm)) {
      const to = path.posix.normalize(path.posix.join(path.posix.dirname(url), m[2]));
      const k = home.get(to);
      if (!k || k === home.get(url)) continue; // (a file of its own, or within one pack: esbuild has looked)
      for (const n of m[1].replace(/\/\/.*$/gm, "").split(",").map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
        looked++;
        assert.ok(names.get(k).has(n), `${url} imports { ${n} } of ${to}: not among the names of ${k.url}`);
      }
    }
  }
  assert.ok(looked > 200);
});

test("two modules with one name: served one by one, never a page that cannot start", { skip: none }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-packs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "js", "screens"), { recursive: true });
  const put = (f, text) => fs.writeFileSync(path.join(dir, "js", f), text);
  put("main.js", 'import { a } from "./a.js";\nimport { b } from "./b.js";\nconsole.log(a, b);\n');
  put("offline.js", "export const c = 1;\n");
  put("a.js", "export const a = 1;\n");
  put("b.js", "export const b = 1;\n");
  put("screens/title.js", 'import { a } from "../a.js";\nexport const title = a;\n');
  const packs = await jspacks.current(dir, assetver.BOOT_ENTRIES);
  assert.deepEqual(packs.map((k) => k.url), ["/js/boot.pack.js", "/js/title.pack.js"]);
  const said = t.mock.method(console, "warn", () => {});
  put("b.js", "export const b = 1;\nexport const a = 22;\n");
  assert.deepEqual(await jspacks.current(dir, assetver.BOOT_ENTRIES), []);
  assert.match(String(said.mock.calls[0].arguments[0]), /two modules export "a"/);
  put("b.js", "export const b = 3;\n");
  assert.equal((await jspacks.current(dir, assetver.BOOT_ENTRIES)).length, 2, "and after the next edit they are made again");
});

test("the first moment of a server: page and code wait for the packs. A pack of another version, or of no name, is a clean 404", { skip: none }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-packs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(PUBLIC, "js"), path.join(dir, "js"), { recursive: true });
  fs.copyFileSync(path.join(PUBLIC, "index.html"), path.join(dir, "index.html"));
  fs.appendFileSync(path.join(dir, "js", "main.js"), "\nconsole.log('another server');\n");
  const app = require("express")();
  app.get("/", (req, res) => assetver.sendShell(dir)(res, "index.html"));
  app.get(/^\/js\/[^/]+\.pack\.js$/, jspacks.serve(dir, assetver.BOOT_ENTRIES));
  app.get("*", (req, res) => res.send("<html>the page, whatever was asked for</html>"));
  const server = require("http").createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`); return { status: r.status, type: r.headers.get("content-type"), cache: r.headers.get("cache-control"), text: await r.text() }; };
  const since = Date.now();
  let [page, boot] = await Promise.all([get("/"), get("/js/boot.pack.js")]);
  const asked = Date.now() - since;
  const atOf = () => /\/js\/boot\.pack\.js\?v=[0-9a-f]{10}/.exec(page.text);
  // (a machine with nothing to spare: they come after the page's patience)
  while (!atOf() && asked >= jspacks.PATIENCE_MS && Date.now() - since < 80000) { await new Promise((r) => setTimeout(r, 500)); page = await get("/"); }
  if (boot.status !== 200) boot = await get("/js/boot.pack.js");
  const at = atOf();
  assert.ok(at, "the very first page has the packs");
  assert.match(boot.type, /javascript/);
  assert.match(boot.text, /another server/);
  assert.equal(boot.cache, "no-cache");
  const own = await get(at[0]);
  assert.equal(own.text, boot.text);
  assert.match(own.cache, /immutable/);
  for (const p of ["/js/boot.pack.js?v=0000000000", "/js/nothing.pack.js"]) {
    const r = await get(p);
    assert.equal(r.status, 404, p);
    assert.equal(r.cache, "no-store");
  }
});

// A server of its own each time: what is made, is made once per start.
const server = (dir, keep, hang = false) => {
  const r = require("child_process").spawnSync(process.execPath, ["-e", `
    const fs = require("fs"), real = require("esbuild"), asked = { n: 0 };
    const count = (f) => (...a) => { asked.n++; return ${hang} ? new Promise(() => {}) : f(...a); };
    require.cache[require.resolve("esbuild")].exports = { ...real, version: real.version, transform: count(real.transform), build: count(real.build), transformSync: (...a) => { asked.sync = (asked.sync || 0) + 1; return real.transformSync(...a); } };
    const [dir, keep] = process.argv.slice(1);
    require("./src/lib/jsassets").keepIn(keep);
    const { sendShell } = require("./src/lib/assetver");
    const page = () => new Promise((done) => { const t = Date.now(); sendShell(dir)({ setHeader() {}, type() { return this; }, send(html) { done({ ms: Date.now() - t, packs: [...new Set(html.match(/[a-z.]+\\.pack\\.js\\?v=\\w+/gi))], html: html.length }); } }, "index.html"); });
    (async () => {
      const since = Date.now(), until = async (ok) => { while (!(await ok()) && Date.now() - since < 80000) await new Promise((r) => setTimeout(r, 50)); };
      let first = await page();
      // (a machine with nothing to spare: the packs come after the page's patience, and the file behind them)
      if (!${hang}) {
        await until(async () => first.packs.length || (first = await page()).packs.length);
        await until(() => !asked.n || (fs.existsSync(keep) && fs.statSync(keep).mtimeMs >= since - 50 && !fs.readdirSync(dir).some((f) => /\\.part$/.test(f))));
      }
      const second = await page();
      console.log(JSON.stringify({ first, second, asked }));
      process.exit(0);
    })();
  `, dir, keep], { cwd: path.join(__dirname, ".."), encoding: "utf-8", timeout: 90000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop());
};
const siteCopy = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-packs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(PUBLIC, "js"), path.join(dir, "js"), { recursive: true });
  fs.copyFileSync(path.join(PUBLIC, "index.html"), path.join(dir, "index.html"));
  return dir;
};

test("a server that starts again makes nothing again; after an edit only what changed", { skip: none }, (t) => {
  const dir = siteCopy(t), keep = path.join(dir, "kept.json");
  const one = server(dir, keep);
  assert.ok(one.asked.n > 100 && one.first.packs.length > 3, JSON.stringify(one.asked));
  assert.equal(one.asked.sync, undefined, "nobody is held up by a module printed on the spot");
  const two = server(dir, keep);
  assert.deepEqual(two.asked, { n: 0 }, "esbuild is not asked for anything");
  assert.deepEqual(two.first.packs, one.first.packs);
  fs.appendFileSync(path.join(dir, "js", "screens", "calendar.js"), "\nconsole.log('new');\n");
  const three = server(dir, keep);
  assert.ok(three.asked.n > 0 && three.asked.n < 10, `${three.asked.n} made`);
  assert.ok(three.first.packs.some((k) => !one.first.packs.includes(k)) && three.first.packs.includes(one.first.packs.find((k) => /^boot/.test(k))));
  fs.writeFileSync(keep, "{ half a fi");
  assert.deepEqual(server(dir, keep).first.packs, three.first.packs, "a broken file is as good as none");
});

test("esbuild does not answer: the page goes out after a few seconds with its modules one by one, and the next one at once", { skip: none }, (t) => {
  const dir = siteCopy(t);
  const { first, second, asked } = server(dir, path.join(dir, "kept.json"), true);
  assert.ok(first.ms < jspacks.PATIENCE_MS + 4000, `${first.ms} ms`);
  assert.deepEqual([first.packs, second.packs, asked.sync], [[], [], undefined]);
  assert.ok(second.ms < 1500, `${second.ms} ms`);
});

test("an error in a pack is reported under the module's own name", { skip: none }, async (t) => {
  const { locOf } = await import(pathToFileURL(path.join(PUBLIC, "js", "telemetry-core.js")).href);
  const boot = (await packsOf()).find((k) => k.url === "/js/boot.pack.js");
  const text = boot.body.toString("utf-8");
  const whose = JSON.parse(/\["\/js\/boot\.pack\.js"\]=(\[.*?\]);/.exec(text)[1]);
  const lines = text.split("\n");
  assert.equal(whose.length, lines.length, "one name a line");
  assert.deepEqual(new Set(whose.filter(Boolean)), new Set([...boot.own].map((u) => u.slice(4))));
  const line = lines.findIndex((l) => l.includes("aurora-mixed-reload") || l.includes("homeSrc")) + 1; // screens/home.js
  assert.equal(whose[line - 1], "screens/home.js");
  const stack = `TypeError: x\n    at refresh2 (https://h/js/boot.pack.js?v=${boot.hash}:${line}:120)\n    at https://h/js/boot.pack.js?v=${boot.hash}:${whose.indexOf("ui.js") + 1}:9`;
  assert.equal(locOf(stack, undefined, { "/js/boot.pack.js": whose }), "screens/home.js:refresh < ui.js");
  assert.equal(locOf(stack.replace(/    at (?:(\w+) \()?(\S+?)\)?(?=\n|$)/g, "$1@$2"), undefined, { "/js/boot.pack.js": whose }), "screens/home.js:refresh < ui.js", "Safari and Firefox too");
  t.diagnostic(`${boot.own.size} modules in boot`);
});

test("an import whose address is not written out stands in a module of /js/ itself: from a pack it leads to the same place", () => {
  for (const url of jsassets.list(PUBLIC)) {
    if (/\/vendor\//.test(url) || !/\bimport\((?!["'\s])/.test(fs.readFileSync(path.join(PUBLIC, url), "utf-8").replace(/^\s*\/\/.*$/gm, ""))) continue;
    assert.match(url, /^\/js\/[^/]+\.js$/);
  }
});

const small = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-packs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "js", "screens"), { recursive: true });
  const put = (f, text) => fs.writeFileSync(path.join(dir, f), text);
  put("js/main.js", 'import { a } from "./a.js";\nconsole.log(a);\n');
  put("js/offline.js", "export const c = 1;\n");
  put("js/a.js", "export const a = 1;\n");
  put("js/screens/title.js", 'import { a } from "../a.js";\nexport const title = a;\n');
  put("index.html", '<link rel="stylesheet" href="/css/aurora.css" />\n<script type="module" src="/js/main.js"></script>\n');
  const page = () => new Promise((resolve) => {
    const res = { code: 200, setHeader() {}, status(c) { res.code = c; return res; }, type: () => res, send: (b) => resolve({ code: res.code, text: String(b) }) };
    assetver._internals.finished.clear();
    assetver.sendShell(dir)(res, "index.html");
  });
  return { dir, put, page };
};
const packIn = (text) => (/boot\.pack\.js\?v=(\w+)/.exec(text) || [])[1];

test("code that changed on the disk (a pull, before the restart) is printed beside the event loop, not on it", { skip: none }, async (t) => {
  const { put, page } = small(t);
  const one = await page();
  onTheLoop = 0;
  put("js/a.js", "export const a = 2222; // longer\n");
  put("js/screens/title.js", 'import { a } from "../a.js";\nexport const title = a + a;\n');
  const two = await page();
  assert.ok(packIn(one.text) && packIn(two.text) && packIn(one.text) !== packIn(two.text), "the next page has the new code");
  assert.equal(onTheLoop, 0);
});

test("a module that cannot be read for a moment (too many open files): the page and its code are answered, and the next ones are whole", { skip: none }, async (t) => {
  const { dir, page } = small(t);
  const held = path.join(dir, "js", "a.js");
  const no = (...a) => String(a[0]) === held && Object.assign(new Error("EMFILE: too many open files, open"), { code: "EMFILE", syscall: "open" });
  const sync = fs.readFileSync, later = fs.promises.readFile;
  fs.readFileSync = function (...a) { const e = no(...a); if (e) throw e; return sync.apply(this, a); };
  fs.promises.readFile = async function (...a) { const e = no(...a); if (e) throw e; return later.apply(this, a); };
  try {
    assert.equal((await page()).code, 404);
    const went = await new Promise((resolve) => {
      const res = { setHeader() {}, set: () => res, status: () => res, type: () => res, send: resolve, end: resolve };
      const r = jspacks.serve(dir, assetver.BOOT_ENTRIES)({ path: "/js/boot.pack.js", query: { v: "0123456789" }, headers: {} }, res, resolve);
      if (r && r.catch) r.catch(() => {});
    });
    assert.equal(went && went.code, "EMFILE", "handed to Express's own error answer");
  } finally { fs.readFileSync = sync; fs.promises.readFile = later; }
  // (later: whoever comes then waits for the packs again, and does not go out without them)
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * jspacks.PATIENCE_MS });
  const whole = await page();
  assert.equal(whole.code, 200);
  assert.ok(packIn(whole.text));
});

test("esbuild is ended while it makes the packs (a machine out of memory): the page goes out without them, and a minute later has them", { skip: none }, async (t) => {
  const { page } = small(t);
  const real = es.build;
  es.build = (...a) => { const p = real(...a); helpers.at(-1).kill("SIGKILL"); return p; };
  let one;
  try { one = await page(); } finally { es.build = real; }
  assert.equal(one.code, 200);
  assert.equal(packIn(one.text), undefined);
  await new Promise((r) => setTimeout(r, 1500)); // (its process is cleared away a second after the last thing asked of it)
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61000 });
  const next = await page();
  assert.equal(next.code, 200, "nobody waits for them");
  for (let i = 0, p; i < 200; i++) {
    if (packIn((p = await page()).text)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail("still one by one");
});

test("esbuild's own process goes when the packs are made", { skip: none }, async (t) => {
  await small(t).page();
  assert.ok(helpers.length, "it had one");
  const left = helpers.filter((c) => c.exitCode === null && c.signalCode === null);
  let late;
  const gone = left.map((c) => new Promise((r) => { c.ref(); c.once("exit", r); }));
  await Promise.race([Promise.all(gone), new Promise((_, no) => { late = setTimeout(no, 60000, new Error("still there")); })]);
  clearTimeout(late);
});
