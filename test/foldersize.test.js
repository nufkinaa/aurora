// What the cache folders hold, added up on a thread of its own (lib/foldersize.js): the same
// bytes as asked one by one, and nobody waits for ever for a drive that does not answer.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { sizes, _internals } = require("../src/lib/foldersize");

let root;
const file = (rel, bytes) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(bytes)); };
const at = (...names) => names.map((n) => path.join(root, n));
before(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-foldersize-")); });
after(() => { fs.rmSync(root, { recursive: true, force: true }); });

test("each folder with everything below it; one that is not there, is empty or is a file counts nothing", async () => {
  file("תמונות/a.jpg", 1000);
  file("תמונות/sub/deeper/b.jpg", 500);
  file("other/c.bin", 7);
  fs.mkdirSync(path.join(root, "empty"));
  assert.deepEqual(await sizes(at("תמונות", "other", "empty", "missing", "other/c.bin")), [1500, 7, 0, 0, 0]);
  assert.deepEqual(await sizes([]), []);
});

test("bounded for each folder by itself, at the same file as one by one", async () => {
  for (let i = 0; i < 60; i++) file(`many/${i % 3 ? "x" : "y"}/${i}`, i + 1);
  for (let i = 0; i < 5; i++) file(`few/${i}`, 10);
  for (const limit of [0, 1, 2, 30, 61, 62, 63, 40000]) {
    const slow = [];
    for (const d of at("many", "few")) slow.push(await _internals.oneByOne(d, { left: limit }));
    assert.deepEqual(await sizes(at("many", "few"), { limit }), slow, `at most ${limit}`);
  }
  assert.deepEqual(await sizes(at("many", "few"), { limit: 62 }), [1830, 50]);
});

test("a folder that is deleted meanwhile takes nothing from the others", async () => {
  for (let i = 0; i < 800; i++) file(`going/${i}`, 10);
  file("staying/a", 123);
  const asked = sizes(at("going", "staying"));
  await fs.promises.rm(path.join(root, "going"), { recursive: true, force: true, maxRetries: 5 });
  const [going, staying] = await asked;
  assert.ok(going >= 0 && going <= 8000, `${going}`);
  assert.equal(staying, 123);
});

test("the server's own thread asks for no file", async (t) => {
  file("counted/a", 5);
  const { stat, readdir } = fs.promises;
  let asked = 0;
  t.after(() => { Object.assign(fs.promises, { stat, readdir }); });
  fs.promises.stat = (...a) => { asked++; return stat(...a); };
  fs.promises.readdir = (...a) => { asked++; return readdir(...a); };
  assert.deepEqual(await sizes(at("counted")), [5]);
  assert.equal(asked, 0);
});

test("no thread can be started: asked one by one, the same answer", async (t) => {
  file("plain/a", 5);
  file("plain/b/c", 6);
  t.mock.method(console, "warn", () => {});
  assert.deepEqual(await sizes(at("plain"), { script: path.join(root, "no-such-script.js") }), [11]);
  fs.writeFileSync(path.join(root, "gone.js"), "process.exit(3)");
  assert.deepEqual(await sizes(at("plain"), { script: path.join(root, "gone.js"), limit: 1 }), [5]);
});

test("a drive that does not answer: no answer, no second thread stuck beside the first, and asked again once it is back", async (t) => {
  // (a thread that waits for a program cannot be stopped, as one that waits for a drive cannot)
  const script = path.join(root, "stuck.js");
  fs.writeFileSync(script, `require("fs").appendFileSync(${JSON.stringify(path.join(root, "started"))}, "x"); require("child_process").spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 2500)"], { windowsHide: true });`);
  file("drive/a", 5);
  const said = t.mock.method(console, "warn", () => {});
  assert.equal(await sizes(at("drive"), { script, waitMs: 1000 }), null);
  assert.equal(await sizes(at("drive"), { script, waitMs: 1000 }), null);
  assert.equal(await sizes(at("drive")), null, "whoever asks meanwhile");
  assert.equal(fs.readFileSync(path.join(root, "started"), "utf8"), "x");
  assert.equal(said.mock.callCount(), 1);
  let again = null;
  for (let i = 0; i < 200 && !again; i++) { await new Promise((r) => setTimeout(r, 50)); again = await sizes(at("drive")); }
  assert.deepEqual(again, [5]);
});
