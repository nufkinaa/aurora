#!/usr/bin/env node
// AN EVENING: thirty people going from screen to screen (people.js), and meanwhile five of them start
// a film, the library is scanned, and a download lands. How long nobody else was answered, and who
// it was: the pauses of the event loop, longest first, with the function each was spent in.
//
//   [EFF_LIVED=1] node tools/backend-perf/evening.js [--weak] [--people 30] [--seconds 150] [--min 15]
//                                                    [--ref <commit>] [--label x] [--films 5] [--after 60]
//   -> <results>/evening[-weak][-label].json
// --films 0 --after 60: on a machine without ffmpeg (nobody starts a film; it begins a minute after
// the start, as the server never calls itself warm there).
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { start } = require("./instance");
const { make } = require("./people");
const { cut } = require("./pauses");
const dataset = require("./dataset");
const { WORK, round, saveJson, arg, table, sleep, median, pct } = require("./lib");

(async () => {
  const weak = !!arg("weak");
  const ref = arg("ref") === true ? undefined : arg("ref");
  const label = arg("label") === true ? undefined : arg("label");
  const n = +arg("people", 30);
  const seconds = +arg("seconds", 150);
  const minMs = +arg("min", 15);
  const ds = dataset.build();
  // films of its own: five to start, and a place for the one that lands
  const films = +arg("films", 5);
  const own = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-evening-"));
  const sample = path.join(WORK, "jit-sample.mkv");
  const names = Array.from({ length: films }, (_, i) => `Evening Film ${i + 1} (${2001 + i})`);
  for (const name of names) { fs.mkdirSync(path.join(own, name)); fs.copyFileSync(sample, path.join(own, name, `${name}.mkv`)); }
  const srv = await start({
    ds, weak, ref, probe: "light", loop: false, env: { EFF_BOOT_PROFILE: "1" },
    config: { libraries: { movies: [ds.library.movies, own], shows: [ds.library.shows] }, scanIntervalMinutes: 24 * 60 },
  });
  try {
    await (arg("after") ? sleep(1000 * +arg("after")) : srv.waitWarm());
    const people = await make(srv);
    // past the torrent engine's code (60 s after a start): not part of an evening
    { const s = await srv.snap(); if (s.uptimeMs < 85000) await sleep(85000 - s.uptimeMs); }
    const lib = await (await fetch(`${srv.url}/api/library`, { headers: srv.session(0) })).json();
    const mine = lib.movies.filter((m) => /^Evening Film \d$/.test(m.title));
    const hz = [];
    let on = true;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const beat = (async () => {
      while (on) {
        const t = performance.now();
        await new Promise((res) => { http.get(`${srv.url}/healthz`, { agent }, (r) => { r.resume(); r.on("end", res); }).on("error", res); });
        hz.push(performance.now() - t);
        await sleep(100);
      }
    })();
    const from = await srv.snap();
    const until = Date.now() + seconds * 1000;
    const times = Object.fromEntries(people.kinds.map((k) => [k, []]));
    const bad = {};
    const devices = Array.from({ length: n }, (_, c) => people.device(c));
    const browsing = devices.map((d) => people.browse(d, { until, onScreen: (k, ms, st) => { times[k].push(ms); for (const s of st) bad[`${k} ${s}`] = (bad[`${k} ${s}`] || 0) + 1; } }));
    const at = (s, fn) => sleep(s * 1000).then(fn);
    const starts = mine.map((m, i) => at(20 + i * 2, () => people.play(people.device(n + i), m.id, { until: until - 5000 })));
    const scan = at(seconds * 0.4, () => srv.exec(path.join(__dirname, "inproc", "library-work.js"), { what: "scan" }));
    const landing = at(seconds * 0.6, () => {
      const name = "Evening Landing (2012)";
      fs.mkdirSync(path.join(own, name));
      fs.copyFileSync(sample, path.join(own, name, `${name}.mkv`));
      return srv.exec(path.join(__dirname, "inproc", "library-work.js"), { what: "landing", file: path.join(own, name, `${name}.mkv`) });
    });
    const began = await Promise.all(starts);
    const work = { scan: await scan, landing: await landing };
    await Promise.all(browsing);
    on = false;
    await beat;
    const to = await srv.snap();
    const kept = await srv.exec(path.join(__dirname, "inproc", "library-work.js"), { what: "kept" });
    const file = path.join(srv.root, "evening.cpuprofile");
    await srv.probe(`/cpu/stop?file=${encodeURIComponent(file)}`);
    const all = cut(JSON.parse(fs.readFileSync(file, "utf8")), minMs).map((p) => ({ ...p, atMs: Math.round(p.atMs + to.marks.preloadAt - from.uptimeMs) })).filter((p) => p.atMs > 0);
    const pauses = all.slice().sort((a, b) => b.ms - a.ms);
    const out = {
      at: new Date().toISOString(), ref: ref || "working tree", weak, people: n, seconds,
      longest: pauses.slice(0, 5).map((p) => p.ms), pauses: pauses.length, pausedMs: Math.round(pauses.reduce((a, p) => a + p.ms, 0)),
      cpuSeconds: round((to.cpuTotal.user + to.cpuTotal.system - from.cpuTotal.user - from.cpuTotal.system) / 1e6, 1),
      healthz: { p50: round(median(hz), 1), p95: round(pct(hz, 95), 1), p99: round(pct(hz, 99), 1), max: round(Math.max(...hz), 1) },
      rssMb: Math.round(to.mem.rss / 1048576), heapMb: Math.round(to.mem.heapUsed / 1048576),
      starts: began, work, bad, kept, kinds: Object.entries(times).map(([k, t]) => ({ kind: k, n: t.length, p50: median(t), p95: pct(t, 95), max: t.length ? Math.max(...t) : null })), list: pauses,
    };
    const f = saveJson(`evening${weak ? "-weak" : ""}${label ? `-${label}` : ""}.json`, out);
    console.log(table(pauses.slice(0, 25), [["at ms", "atMs"], ["ms", "ms"], ["begun by", (p) => p.outer.slice(0, 3).join("<br>")], ["in", (p) => p.inner.slice(0, 4).join("<br>")]]));
    console.log(table(out.kinds, [["screen", "kind"], ["n", "n"], ["p50 ms", "p50"], ["p95 ms", "p95"], ["max ms", "max"]]));
    const { list, kinds, ...head } = out;
    console.log(JSON.stringify(head, null, 1));
    console.log(f);
  } finally { await srv.stop(); fs.rmSync(own, { recursive: true, force: true }); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
