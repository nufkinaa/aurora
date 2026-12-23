// lib/requirefast.js: a require() inside a function, of a module another folder loaded
// first, is looked up once; everything else about require() stays as it is.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");
const { install } = require("../src/lib/requirefast");

let dir, uninstall, lookedUp = 0;
const put = (rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const real = Module._resolveFilename;
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-requirefast-"));
  put("lib/drives/index.js", "exports.n = 1;");
  put("routes/a.js", "exports.ask = () => require('../lib/drives'); exports.missing = () => require('../lib/not-there'); exports.where = () => require.resolve('../lib/drives');");
  Module._resolveFilename = function (...a) { lookedUp++; return real.apply(this, a); };
  uninstall = install();
});
after(() => { uninstall(); Module._resolveFilename = real; fs.rmSync(dir, { recursive: true, force: true }); });

test("a loaded module is looked up once, however often a function asks for it", () => {
  const drives = require(path.join(dir, "lib", "drives")); // (loaded first by another folder: here)
  const a = require(path.join(dir, "routes", "a.js"));
  assert.equal(a.ask(), drives);
  const before = lookedUp;
  for (let i = 0; i < 1000; i++) assert.equal(a.ask(), drives);
  assert.equal(lookedUp - before, 0);
  assert.equal(a.where(), path.join(dir, "lib", "drives", "index.js"));
});

test("a module dropped from require.cache is loaded again", () => {
  const a = require(path.join(dir, "routes", "a.js"));
  const file = path.join(dir, "lib", "drives", "index.js");
  assert.equal(a.ask().n, 1);
  delete require.cache[file];
  put("lib/drives/index.js", "exports.n = 2;");
  assert.equal(a.ask().n, 2);
});

test("a module that was not there is found once it is", () => {
  const a = require(path.join(dir, "routes", "a.js"));
  assert.throws(a.missing, { code: "MODULE_NOT_FOUND" });
  put("lib/not-there.js", "exports.here = true;");
  assert.equal(a.missing().here, true);
});
