// Everything asked twice: once sent as Aurora always sent it (a stream with a new buffer for every
// read, below), once through the buffers that are used again (src/lib/filebytes.js, sendfilms.js).
// The status, the heads in their order and every byte are the same.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");
const H = require("./support/home")();
const filebytes = H.S("lib/filebytes");
const sendfilms = H.S("lib/sendfilms");
const media = require("./support/media");
const until = require("./support/until");

const MB = 1024 * 1024;
const noise = crypto.createHash("shake256", { outputLength: 5 * MB + 12345 }).update("answers").digest();
const long = Buffer.concat([noise, noise, noise, noise, noise, noise, noise, noise]); // 40 MB

// ---------- as it was ----------
const now = filebytes.send;
const asItWas = (res, file, { start, end, each, tail, onError }) => {
  const s = fs.createReadStream(file, { start, end });
  s.on("data", (chunk) => {
    let ok = true;
    const write = (b) => { ok = res.write(b); };
    if (each) each(chunk, write); else write(chunk);
    if (!ok) { s.pause(); res.once("drain", () => s.resume()); }
  });
  s.on("error", onError);
  s.on("end", () => (s.bytesRead < end - start + 1 ? onError(new Error("shorter")) : tail ? tail() : res.end()));
  res.on("close", () => s.destroy());
};
const way = (old) => {
  filebytes.send = old ? asItWas : now;
  if (old) sendfilms.uninstall(); else assert.equal(sendfilms.install(), true);
};

// ---------- asking ----------
const agent = new http.Agent({ keepAlive: true });
let port, scanner, server;
const ask = (p, headers = {}, method = "GET", { take = null } = {}) => new Promise((ok, no) => {
  const r = http.request({ port, host: "127.0.0.1", path: p, headers, method, agent }, (res) => {
    const h = crypto.createHash("sha1");
    let n = 0;
    const heads = [];
    delete res.headers.date;
    for (let i = 0; i < res.rawHeaders.length; i += 2) if (res.rawHeaders[i] !== "Date") heads.push(`${res.rawHeaders[i]}: ${res.rawHeaders[i + 1]}`);
    const over = (how) => ok({ status: res.statusCode, heads, headers: res.headers, how, n, sha: h.digest("hex") });
    res.on("data", (d) => { n += d.length; h.update(d); take?.(res, n); });
    res.on("end", () => over("whole"));
    res.on("error", () => over("cut"));
  });
  r.on("error", no);
  r.end();
});
const twice = async (p, headers, method) => {
  way(true);
  const a = await ask(p, headers, method);
  way(false);
  const { sent } = filebytes.stats();
  const b = await ask(p, headers, method);
  assert.deepEqual(b, a, `${method || "GET"} ${p} ${JSON.stringify(headers || {})}`);
  return { ...b, through: filebytes.stats().sent - sent };
};
const sha = (b) => crypto.createHash("sha1").update(b).digest("hex");

const ids = {};
const put = (name, title, file, bytes) => {
  const at = path.join(H.movies, title, file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, bytes);
  ids[name] = at;
};
const idOf = (name) => {
  if (!ids[name].startsWith(H.movies)) return ids[name];
  const m = scanner.index.movies.find((x) => scanner.resolve(x.id).path === ids[name]);
  assert.ok(m, `${ids[name]} is in the library`);
  return m.id;
};
before(async () => {
  put("plain", "Film (2020)", "Film (2020).mkv", noise);
  put("hebrew", "סרט עברי (2021)", "סרט עברי (2021) – חלק א׳.mkv", noise);
  put("odd", "100% #1 & 'two' [x] 🎬 é (2019)", "100% #1 & 'two' [x] 🎬 é (2019).mkv", noise);
  put("long", "Long Film (2018)", "Long Film (2018).mkv", long);
  put("small", "Small Film (2017)", "Small Film (2017).mkv", noise.subarray(0, 5000));
  put("empty", "Empty Film (2016)", "Empty Film (2016).mkv", "");
  const box = (type, body) => { const b = Buffer.alloc(8 + body.length); b.writeUInt32BE(b.length, 0); b.write(type, 4, "latin1"); body.copy(b, 8); return b; };
  put("mp4", "Index Last (2015)", "Index Last (2015).mp4", Buffer.concat([
    box("ftyp", Buffer.from("isom\0\0\0\0isom", "latin1")), box("mdat", noise), box("moov", box("udta", noise.subarray(0, 900000))),
  ]));
  fs.writeFileSync(path.join(H.movies, "Film (2020)", "poster.jpg"), noise.subarray(0, 700000));
  scanner = H.S("media/scanner");
  scanner.scan();
  const { createServer } = H.S("lib/httplimits"); // (kept connections as the real server keeps them)
  const express = require("express");
  const app = express();
  app.use(require("compression")({ threshold: 1024, filter: H.S("lib/compressible").filter }));
  app.use(H.S("routes/stream"));
  app.use("/static", express.static(H.movies));
  app.use((err, req, res, next) => (res.headersSent ? next(err) : res.status(err.status || 500).end())); // (Express's own prints them all)
  server = createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
});
after(() => { agent.destroy(); server.close(); server.closeAllConnections(); });

const RANGES = (size) => [
  "bytes=0-", "bytes=0-15", "bytes=0-65535", "bytes=0-65536", "bytes=1000001-4000000", `bytes=${size - 2 * MB}-`, `bytes=-${2 * MB}`, "bytes=-1", "bytes=5-1000000000000",
  "bytes=0-1500000, 1700000-", `bytes=${size}-`, `bytes=${size - 1}-`, "bytes=9-2", "bytes=", "pages=1-2", "bytes=-0",
];

test("a film: ranges, If-Range, 304, HEAD, odd names", async () => {
  for (const kind of ["ssd", "hdd", "unknown"]) {
    H.S("lib/disktype").kindFor = () => kind;
    for (const name of ["plain", "hebrew", "odd"]) {
      const r = await twice(`/stream/video/${idOf(name)}`);
      assert.deepEqual([r.status, r.n, r.sha, r.through], [200, noise.length, sha(noise), 1], name);
      await twice(`/stream/video/${idOf(name)}`, { Range: "bytes=1000001-4000000" });
    }
    const p = `/stream/video/${idOf("plain")}`;
    const { etag, "last-modified": day } = (await twice(p, {}, "HEAD")).headers;
    for (const Range of RANGES(noise.length)) await twice(p, { Range });
    for (const Range of ["bytes=3-2500000", `bytes=${noise.length}-`]) for (const x of [etag, `W/${etag}`, '"old"', day, new Date(0).toUTCString()]) await twice(p, { Range, "If-Range": x });
    for (const h of [{ "If-None-Match": etag }, { "If-None-Match": '"old"' }, { "If-Modified-Since": day }, { "If-Modified-Since": new Date(0).toUTCString() }]) await twice(p, h);
    assert.equal((await twice(p, { Range: "bytes=0-1999999" }, "HEAD")).n, 0);
    for (const name of ["small", "empty"]) { await twice(`/stream/video/${idOf(name)}`); await twice(`/stream/video/${idOf(name)}`, { Range: "bytes=10-90" }); }
    assert.equal((await twice("/stream/video/nobody")).status, 404);
  }
});

test("an MP4 with its index at the end, over both seams", async () => {
  const p = `/stream/video/${idOf("mp4")}`;
  const whole = await twice(p);
  assert.match(whole.headers.etag, /-fs2"$/);
  const size = whole.n;
  for (const Range of [...RANGES(size), "bytes=0-23", "bytes=0-24", "bytes=20-30", "bytes=23-900040", "bytes=900030-900050", "bytes=24-900039"]) await twice(p, { Range });
});

test("?pk=1, the index the apps ask for: an MP4 and an MKV", { skip: media.skip }, async () => {
  const picture = media.picture(40, "640x360", "24", "testsrc2");
  const how = [...picture, ...media.tone(40), "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "3M", "-minrate", "3M", "-maxrate", "3M", "-bufsize", "1M", "-g", "48", "-c:a", "aac"];
  for (const name of ["answers.mp4", "answers.mkv"]) {
    const film = media.film(name, how);
    ids[name] = name;
    const real = scanner.resolve;
    scanner.resolve = (id) => (id === name ? { kind: "video", path: film } : real.call(scanner, id));
    try {
      const p = `/stream/video/${name}?pk=1`;
      const whole = await twice(p);
      assert.match(whole.headers.etag, /-pk"$/);
      assert.ok(whole.n > 3 * MB, `${whole.n}`);
      for (const Range of RANGES(whole.n)) await twice(p, { Range });
      for (const a of [0, 1, 40, 3000, 70000, 777777]) await twice(p, { Range: `bytes=${a}-${a + 2 * MB}` });
      await twice(p, {}, "HEAD");
    } finally { scanner.resolve = real; }
  }
});

test("what express sends: a saved film, a picture, a static file", async () => {
  const id = idOf("plain");
  for (const p of [`/stream/download/${id}`, `/stream/download/${idOf("hebrew")}`, `/stream/download/${idOf("odd")}`, `/stream/download/${idOf("empty")}`, "/static/Film%20(2020)/poster.jpg"]) {
    const r = await twice(p);
    assert.equal(r.status, 200, p);
    for (const Range of RANGES(noise.length)) await twice(p, { Range });
    const h = r.headers;
    for (const x of [{ "If-None-Match": h.etag }, { "If-Modified-Since": h["last-modified"] }, { Range: "bytes=5-900000", "If-Range": h.etag }, { Range: "bytes=5-900000", "If-Range": '"old"' }, { "If-Match": '"old"' }]) await twice(p, x);
    await twice(p, {}, "HEAD");
  }
  assert.equal((await twice(`/stream/download/${id}`)).through, 1);
  assert.equal((await twice("/static/none.jpg")).status, 404);
});

test("a film that was cut short, or is gone, since the server looked at it", async () => {
  const { forgetStat } = H.S("lib/rangeserve");
  for (const name of ["plain", "mp4"]) {
    const file = ids[name];
    const whole = fs.readFileSync(file);
    const p = `/stream/video/${idOf(name)}`;
    const both = [];
    for (const old of [true, false]) {
      way(old);
      forgetStat(file);
      await ask(p, { Range: "bytes=0-15" });
      fs.truncateSync(file, 2 * MB);
      const r = await ask(p);
      both.push([r.status, r.heads, r.how, r.n < whole.length]);
      fs.writeFileSync(file, whole);
      const day = new Date(1.7e12); // (the same date every time: the heads say it)
      fs.utimesSync(file, day, day);
    }
    assert.equal(both[1][2], "cut", name);
    assert.deepEqual(both[1][2], both[0][2]);
    assert.ok(both[0][3] && both[1][3]);
  }
});

test("twenty at once beside one who paused for more than five seconds and people who leave; then he reads on, and asks again", async () => {
  way(false);
  const id = idOf("long");
  const p = `/stream/video/${id}`;
  let paused = 0;
  const slow = ask(p, { Range: "bytes=77-" }, "GET", { take: (res, n) => { if (!paused && n > 3 * MB) { paused = Date.now(); res.pause(); setTimeout(() => res.resume(), 5400); } } });
  await until(() => paused, "the slow one is in the film");
  let leaving = true;
  const leavers = Promise.all(Array.from({ length: 3 }, async () => {
    while (leaving) await new Promise((r) => { const s = net.connect(port, "127.0.0.1", () => s.write(`GET ${p} HTTP/1.1\r\nHost: x\r\nRange: bytes=${Math.floor(Math.random() * 30 * MB)}-\r\n\r\n`)); s.once("data", () => s.destroy()); s.on("close", r).on("error", () => {}); });
  }));
  for (let round = 0; round < 3; round++) {
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => {
      const a = i * 1234567;
      const b = Math.min(long.length - 1, a + 6 * MB + i * 1111);
      return ask(i % 4 ? p : `/stream/download/${id}`, { Range: `bytes=${a}-${b}` }).then((r) => [r.status, r.sha === sha(long.subarray(a, b + 1))]);
    }));
    assert.deepEqual(all, Array(20).fill([206, true]), `round ${round}`);
  }
  leaving = false;
  await leavers;
  const r = await slow;
  assert.deepEqual([r.status, r.how, r.sha], [206, "whole", sha(long.subarray(77))]);
  // …and on the same kept connection, more than five seconds after its answer had begun
  const again = await ask(p, { Range: "bytes=1000-3000000" });
  assert.deepEqual([again.status, again.sha], [206, sha(long.subarray(1000, 3000001))]);
});
