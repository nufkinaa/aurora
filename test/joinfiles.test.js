// The keyframe groups of a piece of a film made one file (src/lib/joinfiles.js): the first one
// grows by the others. The same bytes as before, whatever goes wrong on the way.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const { join } = require("../src/lib/joinfiles");

const BYTES = crypto.createHash("shake256", { outputLength: 12e6 }).update("aurora").digest(); // no two places alike
let tmp;
let n = 0;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-join-")); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// files of these sizes in a folder of their own, and what they are together
const groups = (...sizes) => {
  const dir = path.join(tmp, `d${n++}`);
  fs.mkdirSync(dir);
  let at = 0;
  const files = sizes.map((size, i) => {
    fs.writeFileSync(path.join(dir, `g${i}`), BYTES.subarray(at, at += size));
    return path.join(dir, `g${i}`);
  });
  return { dir, files, part: path.join(dir, "seg.part"), all: BYTES.subarray(0, at) };
};
// every file opened meanwhile goes through `change(handle, name, flags)`
const opened = async (change, fn) => {
  const { open } = fs.promises;
  fs.promises.open = async (name, flags) => { const h = await open(name, flags); change(h, name, flags); return h; };
  try { return await fn(); } finally { fs.promises.open = open; }
};
const code = (c) => Object.assign(new Error(c), { code: c });

test("the parts one after the other, in the first one's file: larger than a step, empty, of one byte", async () => {
  for (const sizes of [[700000, 1300000], [1, 4194304, 1], [5, 4194305, 0, 3000000], [0, 9000000], [1000, 0]]) {
    const { dir, files, part, all } = groups(...sizes);
    assert.equal(await join(files, part), files[0]);
    assert.ok(fs.readFileSync(files[0]).equals(all), String(sizes));
    assert.equal(fs.readdirSync(dir).length, sizes.length, "nothing else was written");
  }
});

test("pieces of several films at the same moment are not mixed up", async () => {
  const all = Array.from({ length: 8 }, (_, i) => groups(1000 * i + 1, 4500000, 200000 * i));
  await Promise.all(all.map((g) => join(g.files, g.part)));
  for (const g of all) assert.ok(fs.readFileSync(g.files[0]).equals(g.all));
});

test("a disk that fills up on the way: the first file is as long as it was, and the next try is whole", async () => {
  const { files, part, all } = groups(500000, 300000, 800000);
  const own = fs.readFileSync(files[0]);
  let room = 700000; // the second part fits, half of the third does
  await opened((h) => {
    const { write } = h;
    h.write = async (buf, off, len, pos) => {
      if (!room) throw code("ENOSPC");
      len = Math.min(len, room);
      room -= len;
      return write.call(h, buf, off, len, pos);
    };
  }, () => assert.rejects(join(files, part), { code: "ENOSPC" }));
  assert.ok(fs.readFileSync(files[0]).equals(own));
  assert.ok(!fs.existsSync(part));
  await join(files, part);
  assert.ok(fs.readFileSync(files[0]).equals(all));
});

test("a part that is gone: the first file is as it was", async () => {
  const { dir, files, part } = groups(5000, 6000);
  await assert.rejects(join([...files, path.join(dir, "none")], part), { code: "ENOENT" });
  assert.equal(fs.statSync(files[0]).size, 5000);
});

// (held open by another program: test/jit-join.test.js has a real one, on Windows)
const heldFor = (times) => (h, name, flags) => { if (flags === "r+" && times-- > 0) { h.close(); throw code("EBUSY"); } };

test("held open for a moment: tried again", async () => {
  const { files, part, all } = groups(5000, 6000);
  assert.equal(await opened(heldFor(2), () => join(files, part)), files[0]);
  assert.ok(fs.readFileSync(files[0]).equals(all));
});

test("held open for long: copied into a new file, as before", async () => {
  const { files, part, all } = groups(5000, 5000000, 6000);
  const t = Date.now();
  assert.equal(await opened(heldFor(Infinity), () => join(files, part)), part);
  assert.ok(Date.now() - t < 1000, "somebody waits for the piece");
  assert.ok(fs.readFileSync(part).equals(all));
  assert.equal(fs.statSync(files[0]).size, 5000);
});

test("held at the first write already begun, and not to be cut back either: still each byte once", async () => {
  const { files, part, all } = groups(5000, 6000);
  await opened((h, name, flags) => {
    if (flags !== "r+") return;
    const { write } = h;
    h.write = async (buf, off, len, pos) => { await write.call(h, buf, off, 1000, pos); throw code("EBUSY"); };
    h.truncate = async () => { throw code("EBUSY"); };
  }, async () => assert.equal(await join(files, part), part));
  assert.ok(fs.readFileSync(part).equals(all));
});

test("held, and the disk full: no half piece is left lying there", async () => {
  const { dir, files, part } = groups(5000, 6000);
  await opened((h, name, flags) => {
    if (flags === "r+") { h.close(); throw code("EPERM"); }
    if (flags === "w") h.appendFile = async () => { await h.write(Buffer.alloc(100)); throw code("ENOSPC"); };
  }, () => assert.rejects(join(files, part), { code: "ENOSPC" }));
  assert.deepEqual(fs.readdirSync(dir), ["g0", "g1"]);
});
