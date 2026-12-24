#!/usr/bin/env node
// The whole server through an evening of saves: 30 people watching (a playback save every
// 5 s each), then the same while the 15-minute full write of profiles.json falls due (every
// 15 s here), then with each of them pressing something kept (a star, My List, a search, a
// watched mark) now and then. Meanwhile a trivial question every 25 ms: what it waits is
// what anybody waits. (What a kill costs: killed.js.) Another version beside it, in turns:
//   EFF_SIZE=3tb node tools/backend-perf/stores/evening.js [--viewers 30] [--every 60] [--seconds 90] [--rounds 2] [--old <commit or folder of that version>]
const fs = require("fs");
const http = require("http");
const path = require("path");
const { start } = require("../instance");
const dataset = require("../dataset");
const { arg, sleep, median, pct, round, table } = require("../lib");

const V = +arg("viewers", 30), EVERY = +arg("every", 60), SECS = +arg("seconds", 90);
const io = (pid) => { try { return +/^write_bytes: (\d+)/m.exec(fs.readFileSync(`/proc/${pid}/io`, "utf8"))[1]; } catch { return null; } };

const one = async (name, opts, ds) => {
  const srv = await start({ ds, probe: "light", config: { scanIntervalMinutes: 24 * 60 }, ...opts });
  const out = [];
  try {
    const listening = srv.pingMs;
    await srv.waitWarm();
    await srv.exec(path.join(__dirname, "..", "inproc", "no-background.js"));
    const quiet = await srv.waitQuiet(150000); // (false: it never came to rest, and every wait below has that in it)
    const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
    const ask = (i, m, p, b) => new Promise((ok) => {
      const body = b ? JSON.stringify(b) : null;
      const q = http.request(srv.url + p, { agent, method: m, headers: { ...srv.session(i), ...(body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : {}) } }, (r) => { r.resume(); r.on("end", () => ok(r.statusCode)); });
      q.on("error", () => ok(0));
      if (body) q.write(body);
      q.end();
    });
    const films = ds.sample.films;
    const evening = async (what, presses, due = false) => {
      await srv.reset();
      const began = Date.now();
      const io0 = io(srv.pid), waits = [], ticks = [], stars = [];
      let stop = false, bad = 0;
      const hzAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
      const hz = (async () => { while (!stop) { const t = performance.now(); await new Promise((r) => { const q = http.get(`${srv.url}/healthz`, { agent: hzAgent }, (x) => { x.resume(); x.on("end", r); }); q.on("error", r); }); waits.push(performance.now() - t); await sleep(25); } })();
      const end = Date.now() + SECS * 1000;
      const wholes = async () => (await srv.exec(path.join(__dirname, "..", "inproc", "journal-due.js"), { due: false })).writes;
      const w0 = await wholes();
      const dues = due ? (async () => { for (;;) { await sleep(15000); if (Date.now() > end - 8000) return; await srv.exec(path.join(__dirname, "..", "inproc", "journal-due.js"), { due: true }); } })() : null;
      await Promise.all(Array.from({ length: V }, (_, i) => (async () => {
        const P = srv.profile(i), itemId = films[(i * 3) % films.length];
        await sleep((i * 5000) / V);
        const pressing = !presses ? null : (async () => {
          await sleep((i * EVERY * 1000) / V);
          for (let n = i; Date.now() < end; n++) {
            const f = films[(i * 7 + n) % films.length];
            const [p, b] = [[`rating`, { itemId: f, stars: 1 + (n % 5) }], ["watchlist", { itemId: f, add: true }], ["searches", { q: `silent ${n}` }], ["progress/mark", { itemId: f, watched: true, duration: 6000 }]][n % 4];
            const t = performance.now();
            const st = await ask(i, "POST", `/api/profiles/${P}/${p}`, b);
            stars.push(performance.now() - t);
            if (st !== 200) bad++;
            await sleep(EVERY * 1000);
          }
        })();
        while (Date.now() < end) {
          const position = 600 + Math.round((Date.now() - srv.spawnedAt) / 1000);
          const t = performance.now();
          const st = await ask(i, "POST", `/api/profiles/${P}/progress`, { itemId, position, duration: 60000 });
          ticks.push(performance.now() - t);
          if (st !== 200) bad++;
          await sleep(Math.max(0, 5000 - (performance.now() - t)));
        }
        await pressing;
      })()));
      await dues;
      const s = await srv.snap();
      stop = true;
      await hz;
      hzAgent.destroy();
      const io1 = io(srv.pid);
      out.push({ name, what, waits: waits.length, p50: median(waits), p99: pct(waits, 99), p999: pct(waits, 99.9), max: Math.max(...waits), over50: waits.filter((w) => w > 50).length, over20: waits.filter((w) => w > 20).length, tick99: pct(ticks, 99), press50: median(stars), press99: stars.length ? pct(stars, 99) : null, presses: stars.length, whole: (await wholes()) - w0,
        cpu: (s.cpuSinceReset.user + s.cpuSinceReset.system) / 1e3 / (Date.now() - began), mb: io0 == null ? null : (io1 - io0) / 1048576, wal: fs.statSync(path.join(srv.root, "data", "aurora.db-wal")).size / 1048576, rss: s.mem.rss / 1048576, heap: s.mem.heapUsed / 1048576, gc: Object.values(s.gc).reduce((a, g) => a + g.ms, 0), bad, listening, quiet: quiet ? "yes" : "NO", secs: (Date.now() - began) / 1000 });
    };
    await evening(`${V} watch`, false);
    await evening(`${V} watch, the full write is due`, false, true);
    await evening(`${V} watch, each presses something every ${EVERY} s`, true);
    agent.destroy();
  } finally { await srv.stop(); }
  return out;
};

(async () => {
  const ds = dataset.build({ profiles: 60 });
  const all = [];
  const ways = [["this version", {}], ...(arg("old") ? [["the other", { ref: String(arg("old")) }]] : [])];
  for (let r = 0; r < +arg("rounds", 2); r++) {
    for (const [name, opts] of r % 2 ? ways : [...ways].reverse()) all.push(...await one(name, opts, ds));
    process.stderr.write(`round ${r + 1}\n`);
  }
  const d = (k, n = 1) => (r) => (r[k] == null ? "" : round(r[k], n));
  console.log(`${process.version} ${process.platform}; ${ds.files} files, ${ds.profiles.length} people`);
  console.log(table(all, [["version", "name"], ["evening", "what"], ["a question waits p50", d("p50", 2)], ["p99", d("p99")], ["p99.9", d("p999")], ["longest", d("max")], ["over 20 ms", "over20"], ["over 50 ms", "over50"], ["of", "waits"], ["profiles.json written", "whole"], ["presses", "presses"], ["press p50", d("press50")], ["press p99", d("press99")], ["CPU cores", d("cpu", 3)], ["GC ms", d("gc", 0)], ["MB to the disk", d("mb", 1)], ["SQLite's log MB", d("wal", 2)], ["RSS MB", d("rss", 0)], ["heap MB", d("heap", 0)], ["at rest before", "quiet"], ["seconds", d("secs", 0)], ["start ms", d("listening", 0)], ["errors", "bad"]]));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
