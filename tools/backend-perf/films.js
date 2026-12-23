#!/usr/bin/env node
// FILMS WHILE SOMEBODY BROWSES: N viewers take a film as it is, at a film's pace, from a private
// instance with the large household; meanwhile one person asks for small things (a ping, Home, a
// title) every 25 ms. What a GB costs the server, and how long the person waits.
//
//   node tools/backend-perf/films.js [--viewers 30] [--mbit 60] [--seconds 25] [--rounds 1]
//        [--flags "--max-semi-space-size=64"] [--env UV_THREADPOOL_SIZE=4] [--label x] [--disk hdd|ssd|unknown]
//        [--ref <commit>] [--calm] [--short]
//   -> one line of JSON per window on stdout, <results>/films[-label].json
//
// --calm: a server that has matched its subtitles already (inproc/no-subsync.js).
// The film is mostly in the machine's memory (read once before), so the disk is not in it. The
// receivers are a process of their own on the same machine (loopback): no network card, no TLS.
const fs = require("fs");
const net = require("net");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

// ---------- the receivers (a process of their own) ----------
if (process.argv[2] === "--pull") {
  const { port, p, headers, n, mbit, ms, size } = JSON.parse(process.argv[3]);
  const rate = mbit * 1e6 / 8 / 1000; // bytes per ms; 0 = as fast as it goes
  let bytes = 0;
  const t0 = Date.now();
  const all = [];
  for (let i = 0; i < n; i++) {
    const buf = Buffer.allocUnsafe(262144);
    const v = { got: 0, s: null };
    const open = () => {
      const from = Math.floor(((i * 0.37) % 1) * size * 0.5);
      const s = (v.s = net.connect({ port, host: "127.0.0.1", onread: { buffer: buf, callback: (k) => { bytes += k; v.got += k; if (rate && v.got > (Date.now() - t0 + 200) * rate) { s.pause(); return false; } return true; } } }));
      s.write(`GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nRange: bytes=${from}-\r\n${Object.entries(headers).map(([k, x]) => `${k}: ${x}\r\n`).join("")}\r\n`);
      s.on("error", () => {});
      s.on("end", () => { if (Date.now() - t0 < ms) open(); });
    };
    open();
    all.push(v);
  }
  const pace = rate ? setInterval(() => { const due = (Date.now() - t0 + 200) * rate; for (const v of all) if (v.got <= due) v.s.resume(); }, 20) : null;
  setTimeout(() => {
    clearInterval(pace);
    const c = process.cpuUsage();
    process.stdout.write(JSON.stringify({ bytes, ms: Date.now() - t0, late: all.filter((v) => rate && v.got < ms * rate * 0.95).length, cpuMs: (c.user + c.system) / 1000 }), () => process.exit(0));
  }, ms);
  return;
}

const { start } = require("./instance");
const dataset = require("./dataset");
const { WORK, round, pct, arg, sleep, saveJson } = require("./lib");

const BIG = 700e6;
const bigFilm = (ds) => {
  const name = "Zz Big Film (2021)";
  const dir = path.join(WORK, "big-films", name);
  const file = path.join(dir, `${name}.mkv`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(WORK, "small.mkv"), `${file}.part`);
    const fd = fs.openSync(`${file}.part`, "a");
    const b = require("crypto").randomBytes(1 << 20);
    for (let i = 0; i < BIG / b.length; i++) fs.writeSync(fd, b);
    fs.closeSync(fd);
    fs.renameSync(`${file}.part`, file);
  }
  return { root: path.join(WORK, "big-films"), file };
};
// CPU of the server's JavaScript thread (Linux; elsewhere null)
const mainMs = (pid) => { try { const x = fs.readFileSync(`/proc/${pid}/task/${pid}/stat`, "utf8").split(") ")[1].split(" "); return (+x[11] + +x[12]) * 10; } catch { return null; } };

(async () => {
  const viewers = +arg("viewers", 30);
  const mbit = +arg("mbit", 60);
  const ms = +arg("seconds", 25) * 1000;
  const label = arg("label", "now");
  const ref = arg("ref") === true ? undefined : arg("ref");
  const ds = dataset.build({ profiles: arg("profiles") });
  const big = bigFilm(ds);
  fs.readFileSync(big.file);
  const srv = await start({
    ds, ref, probe: "light",
    nodeArgs: [...(arg("calm") ? ["-r", path.join(__dirname, "inproc", "no-subsync.js")] : []), ...(arg("flags") ? String(process.argv[process.argv.indexOf("--flags") + 1]).split(" ").filter(Boolean) : [])],
    env: { UV_THREADPOOL_SIZE: "16", ...require(path.join(__dirname, "..", "..", "src", "lib", "memlimits")).mallocEnv({}), ...(arg("env") ? Object.fromEntries(String(arg("env")).split(",").map((x) => x.split("="))) : {}) },
    config: { libraries: { movies: [ds.library.movies, big.root], shows: [ds.library.shows] }, scanIntervalMinutes: 24 * 60, ...(arg("disk") ? { diskTypes: { "/": arg("disk") } } : {}) },
  });
  const out = [];
  try {
    await srv.waitWarm();
    await srv.waitQuiet(+arg("quiet", 90) * 1000);
    const lib = await (await fetch(`${srv.url}/api/library`, { headers: srv.session(0) })).json();
    const film = lib.movies.find((m) => /Zz Big Film/.test(m.title));
    const some = lib.movies.filter((m) => m.imdbId).slice(0, 50);
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const ask = (p, i = 0) => new Promise((ok) => { const t = process.hrtime.bigint(); http.get(srv.url + p, { agent, headers: { ...srv.session(i), "Accept-Encoding": "br" } }, (r) => { r.resume(); r.on("end", () => ok(Number(process.hrtime.bigint() - t) / 1e6)); }).on("error", () => ok(null)); });
    const things = [["ping", () => "/api/ping"], ["home", () => `/api/home?profile=${srv.profile(0)}`], ["title", (k) => `/api/item/${some[k % some.length].id}?profile=${srv.profile(0)}`], ["cover", (k) => some[k % some.length].cover]];
    for (const [, f] of things) for (let k = 0; k < 60; k++) await ask(f(k));
    const window = async (what, o) => {
      const waits = Object.fromEntries(things.map(([k]) => [k, []]));
      await srv.gc(); await sleep(500); await srv.reset();
      const c0 = mainMs(srv.pid);
      let stop = false;
      const person = (async () => { for (let k = 0; !stop; k++) { const [name, f] = things[k % things.length]; const w = await ask(f(k)); if (w != null) waits[name].push(w); await sleep(25); } })();
      let r = { bytes: 0, ms };
      if (o.n) {
        const c = spawn(process.execPath, [__filename, "--pull", JSON.stringify({ port: srv.port, p: o.p, headers: srv.session(1), n: o.n, mbit: o.mbit, ms, size: BIG })], { stdio: ["ignore", "pipe", "inherit"] });
        let txt = "";
        c.stdout.on("data", (d) => { txt += d; });
        await new Promise((ok) => c.on("exit", ok));
        r = JSON.parse(txt);
      } else await sleep(ms);
      const s = await srv.snap();
      const c1 = mainMs(srv.pid);
      stop = true;
      await person;
      const gb = r.bytes / 1e9;
      const cpu = (s.cpuSinceReset.user + s.cpuSinceReset.system) / 1000;
      const g = s.gc["mark-compact"] || { n: 0, maxMs: 0 };
      const row = {
        what, label, node: process.version, gb: round(gb, 2), gbit: round(r.bytes * 8 / 1e6 / r.ms, 2), late: r.late,
        cores: round(cpu / r.ms, 3), mainCores: c0 == null ? null : round((c1 - c0) / r.ms, 3), cpuPerGB: gb > 0.1 ? Math.round(cpu / gb) : null, elu: round(s.elu.utilization, 3),
        fullGc: g.n, fullGcMax: round(g.maxMs, 1), gcMs: round(Object.values(s.gc).reduce((a, x) => a + x.ms, 0), 0), loopP99: round(s.loopDelay.p99, 1), loopMax: round(s.loopDelay.max, 1),
        rssMb: Math.round(s.mem.rss / 1048576), heapMb: Math.round(s.mem.heapUsed / 1048576), buffersMb: Math.round(s.mem.arrayBuffers / 1048576),
        waits: Object.fromEntries(Object.entries(waits).map(([k, w]) => [k, { n: w.length, p50: round(pct(w, 50), 2), p95: round(pct(w, 95), 1), p99: round(pct(w, 99), 1), max: round(Math.max(...w), 1) }])),
      };
      out.push(row);
      console.log(JSON.stringify(row));
      await sleep(2000);
    };
    const direct = `/stream/video/${film.id}`;
    for (let k = 0; k < +arg("rounds", 1); k++) {
      await window("nobody watches", { n: 0 });
      await window(`${viewers} at ${mbit} Mbit/s`, { n: viewers, mbit, p: direct });
      if (!arg("short")) await window("30 at 8 Mbit/s", { n: 30, mbit: 8, p: direct });
      await window("4 as fast as it goes", { n: 4, mbit: 0, p: direct });
      if (!arg("short")) await window("sendFile: 4 as fast as it goes", { n: 4, mbit: 0, p: `/stream/download/${film.id}` });
    }
  } finally { await srv.stop(); }
  saveJson(`films-${label}.json`, out);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
