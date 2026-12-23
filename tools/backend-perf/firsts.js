#!/usr/bin/env node
// FIRSTS: what the first person waits for when the server has to ask the outside world, which
// is made up here (fakenet.js) and as slow as you say. After a start: Movies in three
// categories, the genres, Home and the pictures of its first screen; then title pages nobody
// opened before: the words, the picture behind them, and what stands under them (the cast,
// "More like this", the films of its series; on a TV the trailer), and one person's page.
//
//   node tools/backend-perf/firsts.js [--weak] [--net 250] [--pic 250] [--titles 20] [--after 0]
//                                     [--ref <commit>] [--label x]
//   -> <results>/firsts[-weak][-label].json
//
// --after s: people come s seconds after the server listens (what it does ahead by itself counts).
const http = require("http");
const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const { start } = require("./instance");
const { WORK, which, round, saveJson, arg, table, sleep, median, pct } = require("./lib");

const pictures = () => {
  const dir = path.join(WORK, "pics1");
  const make = (name, size, args) => {
    const f = path.join(dir, name);
    if (!fs.existsSync(f)) execFileSync(which("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", `mandelbrot=size=${size}:rate=1:start_scale=0.3`, "-frames:v", "1", ...args, f]);
  };
  fs.mkdirSync(dir, { recursive: true });
  make("poster.jpg", "300x450", ["-q:v", "3"]);
  make("small.jpg", "1280x720", ["-q:v", "4"]);
  make("wide.jpg", "1920x1080", ["-q:v", "4"]);
  make("logo.png", "800x310", ["-vf", "format=rgba"]);
  return dir;
};

(async () => {
  const weak = !!arg("weak");
  const label = arg("label") === true ? undefined : arg("label");
  const ref = arg("ref") === true ? undefined : arg("ref");
  const nTitles = +arg("titles", 20);
  const after = +arg("after", 0);
  const net = String(+arg("net", 250)), pic = String(+arg("pic", 250));
  const srv = await start({
    weak, ref, probe: "light", loop: false, config: { tmdbApiKey: "made-up", scanIntervalMinutes: 24 * 60 },
    env: { EFF_NET_MS: net, EFF_PIC_MS: pic, EFF_PICS: pictures() }, nodeArgs: ["-r", path.join(__dirname, "fakenet.js")],
  });
  const agent = new http.Agent({ keepAlive: true, maxSockets: 6 });
  const ask = (p, h = {}) => new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    http.get(srv.url + p, { agent, headers: { ...srv.session(0), "Accept-Encoding": "gzip, br", ...h } }, (r) => {
      const parts = [];
      r.on("data", (d) => parts.push(d));
      r.on("end", () => resolve({ ms: Number(process.hrtime.bigint() - t0) / 1e6, status: r.statusCode, bytes: Buffer.concat(parts).length, body: Buffer.concat(parts), shed: /max-age=60$/.test(String(r.headers["cache-control"])), type: r.headers["content-type"] }));
    }).on("error", (e) => resolve({ ms: Number(process.hrtime.bigint() - t0) / 1e6, status: 0, error: e.message }));
  });
  const plain = { "Accept-Encoding": "identity" };
  const rows = [];
  const add = (what, list) => rows.push({ what, n: list.length, p50: round(median(list.map((x) => x.ms)), 0), p90: round(pct(list.map((x) => x.ms), 90), 0), last: round(Math.max(...list.map((x) => x.ms)), 0), kb: round(list.reduce((a, x) => a + (x.bytes || 0), 0) / 1024, 0), unsized: list.filter((x) => x.shed).length, failed: list.filter((x) => x.status !== 200).length });
  const ext = (u, w) => (u.startsWith("/img/") ? `${u}${/^\/img\/(meta\/)?[\w.-]+$/.test(u) ? `?w=${w}` : ""}` : `/img/ext?u=${encodeURIComponent(u)}&w=${w}`);
  try {
    const P = srv.profile(0);
    if (after) {
      // a house whose screens have asked before: Home was opened, and pictures of other titles in these sizes
      await ask(`/api/home?profile=${P}`);
      for (let i = 0; i < 6; i++) await Promise.all([["poster/small", 360], ["background/medium", 1920]].map(([k, w]) => ask(ext(`https://images.metahub.space/${k}/tt300000${i}/img`, w))));
      await sleep(after * 1000);
    }
    // Movies, the way its page asks
    for (const c of ["trending", "top", "new"]) add(`Movies: ${c}`, [await ask(`/api/catalog?type=movie&category=${c}&page=0`)]);
    add("Movies: genres", [await ask("/api/catalog/genres?type=movie")]);
    // Home and its first screen
    const home = await ask(`/api/home?profile=${P}`, plain);
    add("Home: the answer", [home]);
    const h = JSON.parse(home.body.toString());
    const lead = h.hero.find((i) => /^https/.test(i.backdrop || "")) || h.rows.flatMap((r) => r.items).find((i) => /^https/.test(i.backdrop || ""));
    if (lead) add("Home: the first picture behind a title", [await ask(ext(lead.backdrop, 1920))]);
    const cards = h.rows.flatMap((r) => r.items.slice(0, 6)).filter((i) => i.cover || i.poster).slice(0, 24);
    const t0 = Date.now();
    const got = await Promise.all([...new Set(cards.map((i) => i.cover || i.poster))].map((u) => ask(ext(u, 360))));
    add("Home: the first 24 posters", got);
    rows[rows.length - 1].last = Date.now() - t0;
    // the same posters half a minute later, their originals pushed out of the cache meanwhile (a house
    // that browses fetches thousands a day, and the cache keeps 4,000)
    for (let i = 0; i < 40 && (await srv.exec(path.join(__dirname, "inproc", "pictures-idle.js"))) === false; i++) await sleep(500);
    const originals = path.join(srv.root, "data", "cache", "posters-web");
    for (const f of fs.readdirSync(originals)) if (f.endsWith(".img")) fs.rmSync(path.join(originals, f), { force: true, maxRetries: 20, retryDelay: 100 });
    await sleep(31000);
    add("Home: the same 24, their originals gone", await Promise.all([...new Set(cards.map((i) => i.cover || i.poster))].map((u) => ask(ext(u, 360)))));
    // title pages nobody opened: words and the picture behind them, asked when the words are there
    const words = [], behind = [], both = [];
    for (let i = 0; i < nTitles; i++) {
      const id = `tt4${String(i * 7919).padStart(6, "0")}`;
      const t = Date.now();
      const w = await ask(`/api/discover/meta/movie/${id}`, plain);
      words.push(w);
      const m = JSON.parse(w.body.toString());
      behind.push(await ask(ext(m.backdrop || `https://images.metahub.space/background/medium/${id}/img`, 1920)));
      both.push({ ms: Date.now() - t, status: 200 });
      await sleep(300);
    }
    add("Title page: the words", words);
    add("Title page: then the picture", behind);
    add("Title page: press to picture", both);
    // the same, now everything that page asks for as soon as it has its words
    const under = { cast: [], alike: [], series: [], trailer: [] }, people = [];
    for (let i = 0; i < nTitles; i++) {
      const id = `tt42${String(i * 7919).padStart(6, "0")}`;
      const m = JSON.parse((await ask(`/api/discover/meta/movie/${id}`, plain)).body.toString());
      const [cast, alike, series, trailer] = await Promise.all([
        ask(`/api/xray?type=movie&imdbId=${id}&keys=`, plain), ask(`/api/discover/similar/movie/${id}?tmdbId=${m.tmdbId || ""}&profile=${P}`, plain),
        ask(`/api/franchises/for/${id}?type=movie&tmdbId=${m.tmdbId || ""}&profile=${P}`, plain), ask(`/api/trailer?imdbId=${id}&type=movie`, plain),
      ]);
      under.cast.push(cast); under.alike.push(alike); under.series.push(series); under.trailer.push(trailer);
      const p = i < 6 && (JSON.parse(cast.body.toString()).cast || []).find((c) => c.id);
      if (p && p.id) people.push(await ask(`/api/person/${encodeURIComponent(p.id)}?of=${id}&type=movie`, plain));
      await sleep(300);
    }
    add("Title page: then the cast", under.cast);
    add("Title page: then More like this", under.alike);
    add("Title page: then its series", under.series);
    add("Title page: then the trailer (TV)", under.trailer);
    if (people.length) add("A person's page", people);
    const stills = [];
    for (let i = 0; i < 5; i++) {
      const m = JSON.parse((await ask(`/api/discover/meta/series/tt43${String(i * 7919).padStart(6, "0")}`, plain)).body.toString());
      await sleep(100); // (the page draws itself)
      const got = await Promise.all(m.seasons[0].episodes.slice(0, 6).map((e) => ask(ext(e.thumbnail, 256))));
      if (i) stills.push(...got); // (the size this screen asks for is known from the first one on)
      await sleep(300);
    }
    add("A series page: its first 6 episode pictures", stills);
    const { movies } = JSON.parse((await ask("/api/library", plain)).body.toString());
    const found = [];
    for (const m of movies.filter((x) => x.imdbId).slice(40, 46)) {
      found.push(await ask(`/api/search?v=2&wait=1&commit=1&q=${encodeURIComponent(m.title)}`, plain));
      await sleep(300);
    }
    add("A film searched by name: the whole answer, with what is like it", found);
    const s = await srv.snap();
    const asked = await srv.exec(path.join(__dirname, "inproc", "net-counts.js")); // calls to the outside, per host
    const f = saveJson(`firsts${weak ? "-weak" : ""}${label ? `-${label}` : ""}.json`, { at: new Date().toISOString(), ref: ref || "working tree", weak, net, pic, after, rows, asked, cpuMs: (s.cpuTotal.user + s.cpuTotal.system) / 1000 });
    console.log(table(rows, [["", "what"], ["n", "n"], ["p50 ms", "p50"], ["p90 ms", "p90"], ["last ms", "last"], ["KB", "kb"], ["not in its size", "unsized"], ["failed", "failed"]]));
    console.log(`\n${f}`);
  } finally { agent.destroy(); await srv.stop(); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
