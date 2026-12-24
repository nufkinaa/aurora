// What Express sends as it lies on disk (pieces of a film, pictures, the apps' installers) goes
// through the buffers that are used again (src/lib/sendfilms.js), and nothing else does.
// That replaces an inner function of the `send` package, so an update of that package could end it
// without a word: these tests fail then, and the server says so at its start.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const express = require("express");

const filebytes = require("../src/lib/filebytes");
const sendfilms = require("../src/lib/sendfilms");
const { filter, byType } = require("../src/lib/compressible");

const SIZE = 3 * 1024 * 1024 + 321; // several buffers
const BYTES = crypto.createHash("shake256", { outputLength: SIZE }).update("send").digest();
let dir, server, port;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-sendfilms-"));
  for (const name of ["film.mkv", "piece.ts", "app.apk", "cover.jpg", "icon.ico", "drawing.svg"]) fs.writeFileSync(path.join(dir, name), BYTES);
  fs.writeFileSync(path.join(dir, "words.txt"), "words ".repeat(300000));
  const app = express();
  app.use(require("compression")({ threshold: 1024, filter })); // as server.js has it
  app.get("/typed", (req, res) => { res.setHeader("Content-Type", req.query.t); res.sendFile(path.join(dir, "film.mkv")); });
  app.get("/file/:f", (req, res) => res.sendFile(path.join(dir, req.params.f)));
  app.get("/download/:f", (req, res) => res.download(path.join(dir, req.params.f)));
  // (as the doors of the backups and of the apps do it: once the answer has begun they have nothing left to say)
  app.get("/told/:f", (req, res) => res.sendFile(path.join(dir, req.params.f), (err) => { if (err && !res.headersSent) res.status(404).send("not there"); }));
  app.get("/kept/:f", (req, res) => { res.setHeader("Cache-Control", "private, max-age=86400, immutable"); res.sendFile(path.join(dir, req.params.f)); });
  app.use("/static", express.static(dir));
  app.use((err, req, res, next) => (err.code === "ENOENT" && !res.headersSent ? res.status(404).end() : next(err))); // (as server.js has it for pictures)
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  fs.rmSync(dir, { recursive: true, force: true });
});
const get = (p, headers = {}) => new Promise((ok, no) => http.get({ port, host: "127.0.0.1", path: p, headers, agent: false, timeout: 10000 }, (r) => {
  const parts = [];
  r.on("data", (d) => parts.push(d));
  r.on("end", () => ok({ status: r.statusCode, headers: r.headers, body: Buffer.concat(parts) }));
  r.on("error", no);
}).on("timeout", function () { this.destroy(new Error(`${p}: the answer stopped in the middle`)); }).on("error", no));
const through = async (p, headers) => { const { sent } = filebytes.stats(); const r = await get(p, headers); return { ...r, through: filebytes.stats().sent - sent }; };

test("the server puts it in before its first route", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const at = text.indexOf('require("./src/lib/sendfilms").install()');
  assert.ok(at > 0 && at < text.indexOf("app.use("));
});

test("the package is still the one this was made for: sendFile, download and static all go through the buffers", async () => {
  const said = [];
  assert.equal(sendfilms.install({ log: (l) => said.push(l) }), true);
  assert.deepEqual(said, []);
  for (const p of ["/file/film.mkv", "/file/piece.ts", "/download/app.apk", "/static/cover.jpg", "/static/film.mkv"]) {
    const r = await through(p, { "Accept-Encoding": "gzip, br" });
    assert.deepEqual([r.status, r.through, r.body.equals(BYTES)], [200, 1, true], p);
  }
  const part = await through("/file/piece.ts", { Range: "bytes=70000-2000000" });
  assert.deepEqual([part.status, part.through, part.body.equals(BYTES.subarray(70000, 2000001))], [206, 1, true]);
  assert.equal(sendfilms.install(), true, "a second time changes nothing");
  assert.equal((await through("/file/film.mkv")).through, 1);
});

test("an update of the package that changed it inside: said in the log, and everything goes out as before", async () => {
  sendfilms.uninstall();
  const proto = (stream, end = "this.stream(p, o)") => Object.assign(() => Object.create({ send: Function("p", "o", end), ...(stream && { stream() {} }) }));
  for (const [what, copy] of [
    ["the function has another name", () => proto(false)],
    ["it is there and nobody calls it", () => proto(true, "this.pour(p, o)")],
    ["the package is not there", () => { throw new Error("Cannot find module 'send'"); }],
  ]) {
    const said = [];
    assert.equal(sendfilms.install({ copy, log: (l) => said.push(l) }), false, what);
    assert.equal(said.length, 2, what);
    assert.match(said[0], /\[films\].*old way/, what);
  }
  const r = await through("/file/film.mkv");
  assert.deepEqual([r.status, r.through, r.body.equals(BYTES)], [200, 0, true]);
  sendfilms.install();
});

test("nothing that goes this way is ever packed: the packing does not say when a write is done", async () => {
  sendfilms.install();
  const types = new Set([...Object.keys(require("mime-db")), ...Object.values(require("send").mime.types), "image/x-icon", "image/bmp"]);
  const ours = [...types].filter((t) => sendfilms.goesAsItIs(t));
  assert.ok(ours.length > 100 && ["video/mp4", "video/mp2t", "video/x-matroska", "image/webp", "image/x-icon", "application/octet-stream", "application/vnd.android.package-archive"].every((t) => ours.includes(t)));
  for (const t of ours) for (const type of [t, `${t}; charset=utf-8`, t.toUpperCase()]) assert.equal(filter({ headers: {} }, { statusCode: 200, getHeader: () => type }), false, type);
  for (const t of types) if (byType(t)) assert.equal(sendfilms.goesAsItIs(t), false, t);
  // …and to the end, through the real one: a type of each kind, and the two that look like pictures and are text
  for (const t of ["video/mp4", "audio/mpeg", "image/x-icon", "image/bmp", "application/octet-stream", "application/zip"]) {
    const r = await through(`/typed?t=${encodeURIComponent(t)}`, { "Accept-Encoding": "gzip, br" });
    assert.deepEqual([r.headers["content-encoding"], r.through, r.body.equals(BYTES)], [undefined, 1, true], t);
  }
  for (const [p, whole] of [["/static/drawing.svg", BYTES], ["/file/words.txt", Buffer.from("words ".repeat(300000))]]) {
    const r = await through(p, { "Accept-Encoding": "gzip" });
    assert.deepEqual([r.headers["content-encoding"], r.through, zlib.gunzipSync(r.body).equals(whole)], ["gzip", 0, true], p);
  }
});

test("a drive that goes away in the middle ends the answer, also where somebody wanted to be told of it", { timeout: 20000 }, async (t) => {
  sendfilms.install();
  const read = fs.read;
  t.after(() => { fs.read = read; });
  for (const f of ["film.mkv", "words.txt"]) { // (through the buffers, and what may be packed the old way)
    let n = 0;
    fs.read = (...a) => (++n < 3 ? read(...a) : a.at(-1)(Object.assign(new Error("i/o error, read"), { code: "EIO", syscall: "read" }), 0));
    for (const door of ["/told/", "/file/"]) { n = 0; await assert.rejects(get(door + f), /aborted|ECONNRESET|socket hang up/, door + f); }
    fs.read = read;
  }
  const none = await get("/told/nothing.mkv");
  assert.deepEqual([none.status, String(none.body)], [404, "not there"], "one that never began is still answered in words");
});

test("a file that cannot be opened just now: an answer that ends, and that nobody keeps for as long as the file", { timeout: 20000 }, async (t) => {
  sendfilms.install();
  const open = fs.open;
  t.after(() => { fs.open = open; });
  for (const f of ["film.mkv", "cover.jpg", "words.txt"]) for (const [code, status] of [["ENOENT", 404], ["EBUSY", 500]]) {
    fs.open = (...a) => a.at(-1)(Object.assign(new Error(`${code}, open`), { code, syscall: "open" }));
    const r = await get(`/kept/${f}`, { Range: "bytes=5-2000" });
    assert.deepEqual([r.status, r.headers["cache-control"], r.headers["content-range"]], [status, undefined, undefined], `${f} ${code}`);
    fs.open = open;
  }
  assert.match((await get("/kept/film.mkv")).headers["cache-control"], /immutable/);
});

test("AURORA_FILM_BUFFERS=0: nothing is replaced, and the log says that it is switched off", () => {
  const script = `
    const s = require(${JSON.stringify(path.join(__dirname, "..", "src", "lib", "sendfilms"))});
    const proto = Object.getPrototypeOf(require("send")({ headers: {}, url: "/" }, "/"));
    const usual = proto.stream;
    const said = [];
    console.log(JSON.stringify([s.install({ log: (l) => said.push(l) }), proto.stream === usual, said.length]));`;
  const run = (way) => JSON.parse(require("child_process").execFileSync(process.execPath, ["-e", script], { cwd: path.join(__dirname, ".."), env: { ...process.env, AURORA_FILM_BUFFERS: way } }));
  assert.deepEqual(run("0"), [false, true, 1]);
  assert.deepEqual(run("1"), [true, false, 0]);
});
