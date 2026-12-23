// The website's modules in packs (src/lib/jspacks.js): the same code, in fewer files.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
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
