// A file's bytes into an answer through buffers that are used again (src/lib/filebytes.js): the
// same bytes for everybody, whatever the pace, and the buffers really are the same ones. What a
// viewer is answered by the routes, old way against new: test/film-answers.test.js.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");

const filebytes = require("../src/lib/filebytes");
const diskread = require("../src/lib/diskread");
const { Sink } = require("./support/sink");
const until = require("./support/until");

const SIZE = 9 * 1024 * 1024 + 321;
const BYTES = crypto.createHash("shake256", { outputLength: SIZE }).update("aurora").digest(); // no two pieces alike
let dir, file, server, port;
const errors = [];
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-filebytes-"));
  file = path.join(dir, "film.mkv");
  fs.writeFileSync(file, BYTES);
  server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const [, from, to] = u.pathname.split("/").map(Number);
    res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": to - from + 1 });
    filebytes.send(res, file, { start: from, end: to, read: +u.searchParams.get("read") || 65536, onError: (e) => { errors.push(e); res.destroy(); } });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  fs.rmSync(dir, { recursive: true, force: true });
});
const get = (p, slow = 0) => new Promise((ok, no) => http.get({ port, host: "127.0.0.1", path: p, agent: false }, (r) => {
  const parts = [];
  r.on("data", (d) => { parts.push(d); if (slow) { r.pause(); setTimeout(() => r.resume(), slow); } });
  r.on("end", () => ok(Buffer.concat(parts)));
  r.on("error", no);
}).on("error", no));
// The files that are open and not closed yet, and what was asked of the disk
const watchDisk = (t) => {
  const fds = new Set();
  const seen = { get open() { return fds.size; }, opened: 0, reads: 0, atOnce: 0, most: 0 };
  const real = { open: fs.open, close: fs.close, read: fs.read };
  t.after(() => Object.assign(fs, real));
  fs.open = (p, f, cb) => real.open.call(fs, p, f, (e, fd) => { if (!e) { fds.add(fd); seen.opened++; } cb(e, fd); });
  fs.close = (fd, cb) => { fds.delete(fd); return real.close.call(fs, fd, cb); };
  fs.read = (fd, b, o, n, p, cb) => { seen.reads++; seen.most = Math.max(seen.most, ++seen.atOnce); return real.read.call(fs, fd, b, o, n, p, (...a) => { seen.atOnce--; cb(...a); }); };
  return seen;
};

test("twenty at once, fast and slow, at different places: each gets its own bytes", async () => {
  await Promise.all(Array.from({ length: 20 }, async (_, i) => {
    const from = i * 77777;
    const to = Math.min(SIZE - 1, from + (i % 4 ? 3000000 : 65536 * (i / 4) + i));
    assert.ok((await get(`/${from}/${to}?read=${i % 3 ? 65536 : 524288}`, i % 5 ? 0 : 1)).equals(BYTES.subarray(from, to + 1)), `viewer ${i}: ${from}-${to}`);
  }));
  assert.deepEqual(errors.splice(0), []);
});

test("the next film takes the buffers of the last one, and its first byte does not wait for a full one", async () => {
  await get(`/0/${SIZE - 1}?read=524288`);
  await new Promise((r) => setTimeout(r, 50));
  const { made } = filebytes.stats();
  for (let i = 0; i < 5; i++) assert.ok((await get(`/0/${SIZE - 1}?read=524288`)).equals(BYTES));
  assert.equal(filebytes.stats().made, made, "no buffer was made");
  assert.equal(filebytes._internals.sizeFor(524288, 100), 65536);
  assert.equal(filebytes._internals.sizeFor(524288, 70000), 131072);
  assert.equal(filebytes._internals.sizeFor(1048576, 5e9), 1048576);
});

test("AURORA_FILM_BUFFERS=0: a new buffer for every read, the same film", () => {
  const script = `
    const fb = require(${JSON.stringify(path.join(__dirname, "..", "src", "lib", "filebytes"))});
    const { Sink } = require(${JSON.stringify(path.join(__dirname, "support", "sink"))});
    const out = new Sink();
    fb.send(out, process.argv[1], { start: 5, end: ${SIZE - 1}, read: 1048576, onError: (e) => { throw e; } });
    out.on("finish", () => console.log(JSON.stringify({ made: fb.stats().made, sha: require("crypto").createHash("sha1").update(out.bytes()).digest("hex") })));`;
  const run = (way) => JSON.parse(require("child_process").execFileSync(process.execPath, ["-e", script, file], { env: { ...process.env, AURORA_FILM_BUFFERS: way } }));
  const sha = crypto.createHash("sha1").update(BYTES.subarray(5)).digest("hex");
  assert.deepEqual(run("0"), { made: 10, sha });
  assert.deepEqual(run(""), { made: 2, sha });
});

test("a viewer who pauses holds two buffers, and one who leaves closes the file", async (t) => {
  const disk = watchDisk(t);
  const dev = "paused";
  const out = new Sink({ never: true });
  filebytes.send(out, file, { start: 0, end: SIZE - 1, read: 65536, gate: { dev, limit: 2 }, onError: assert.fail });
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual([disk.reads, disk.open], [2, 1]);
  out.destroy();
  await until(() => disk.open === 0, "the file is closed", 5000);
  assert.deepEqual([disk.reads, disk.open], [2, 0]);
  assert.equal(diskread.stats()[dev].busy, 0, "its turn at the disk is free");
});

test("somebody who had left before it began: the film is not read for nobody", async (t) => {
  const disk = watchDisk(t);
  const gone = new Sink();
  gone.destroy();
  await new Promise((r) => gone.once("close", r));
  filebytes.send(gone, file, { start: 0, end: SIZE - 1, onError: assert.fail });
  const leaves = new Sink(); // …and while the file is being opened
  filebytes.send(leaves, file, { start: 0, end: SIZE - 1, onError: assert.fail });
  leaves.destroy();
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual([disk.reads, disk.opened, disk.open], [0, 1, 0]);
});

test("people who leave in the middle spoil nobody's film", async () => {
  let go = true;
  const leavers = (async () => {
    while (go) await new Promise((r) => { const s = net.connect(port, "127.0.0.1", () => s.write(`GET /0/${SIZE - 1}?read=524288 HTTP/1.1\r\nHost: x\r\n\r\n`)); s.once("data", () => s.destroy()); s.on("close", r).on("error", () => {}); });
  })();
  for (let i = 0; i < 12; i++) assert.ok((await get(`/1000/${SIZE - 1}?read=524288`)).equals(BYTES.subarray(1000)), `round ${i}`);
  go = false;
  await leavers;
  assert.deepEqual(errors.splice(0), []);
});

test("a file that is gone, or shorter than it was, is an error and not a short film", async (t) => {
  const disk = watchDisk(t);
  const failed = (f, start, end) => new Promise((r) => filebytes.send(new Sink(), f, { start, end, onError: r }));
  assert.equal((await failed(path.join(dir, "gone"), 0, 10)).code, "ENOENT");
  assert.equal((await failed(file, SIZE - 100, SIZE + 100)).code, "ESHORT");
  await until(() => disk.open === 0, "the file is closed", 5000);
});

test("reads of one disk take turns, at most `limit` at once, and nobody starves", async (t) => {
  const disk = watchDisk(t);
  const dev = "turns";
  const MB = 1024 * 1024;
  const got = await Promise.all(Array.from({ length: 6 }, (_, i) => new Promise((ok, no) => {
    const out = new Sink();
    filebytes.send(out, file, { start: i * 1000, end: i * 1000 + 2 * MB, read: 256 * 1024, gate: { dev, limit: 2 }, onError: no });
    out.on("finish", () => ok(out.bytes()));
  })));
  got.forEach((b, i) => assert.ok(b.equals(BYTES.subarray(i * 1000, i * 1000 + 2 * MB + 1)), `viewer ${i}`));
  assert.ok(disk.most <= 2, `${disk.most} reads at once`);
  const s = diskread.stats()[dev];
  assert.ok(s.waits > 0, "they queued for their turn");
  assert.deepEqual([s.busy, s.waiting], [0, 0]);
});
