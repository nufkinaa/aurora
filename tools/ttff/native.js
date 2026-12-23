#!/usr/bin/env node
// What an iPhone's own player waits for, without an iPhone.
//
//   node tools/ttff/native.js --label mine
//   node tools/ttff/native.js --label pair --trees base,mine        (a snapshot of the app beside it)
//   node tools/ttff/native.js --label mine --lines ML-MB,HL-LB --titles mkv-hevc10 --kinds copy,h264 --runs 5
//
// Apple's player takes HLS a WHOLE segment at a time: what it has loaded grows by whole
// segments, never by parts of one. So the earliest first picture is when the segment with the
// start in it has arrived. This plays that part over a shaped line (run.js's lines), against a
// private instance of this tree: the page's own first ask, then the playlist, the init and the
// segments one after the other, as the phone asks for them.
//
//   first   ms from the press until the first segment is here whole
//   six     ms until six seconds of film after the start are here
//   bytes   the size of that first segment
// (how long the phone itself then thinks about it is not in these numbers)
"use strict";
const fs = require("fs");
const http = require("http");
const path = require("path");
const { CONDITIONS, startInstance, throttle, median } = require("./lib");

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 && process.argv[i + 1] != null ? process.argv[i + 1] : def; };
const list = (name, def) => String(arg(name, def)).split(",").filter(Boolean);
const LABEL = arg("label", "native");
const LINES = list("lines", "LL-HB,ML-MB,HL-LB");
const TITLES = list("titles", "mkv-ac3,mkv-hevc10,mkv-hdr10");
const KINDS = list("kinds", "copy,h264");
const SPOTS = list("spots", "0,0.4"); // where in the film (0 = the top)
const RUNS = Number(arg("runs", 3));
// which trees play, run about ("mine" is the working tree): --trees base,mine
const TREES = list("trees", arg("tree", "mine"));
// (1.16.1 and before: the press on a film an iPhone cannot decode also began the old encode from
// the top of the film, which nobody then watched. --press old asks for that too.)
const OLD_PRESS = arg("press", "") === "old";
// (nobody gets a 10 Mbit/s encode on a thinner line: there it is the 720p or the 480p one)
const kindOn = (kind, line) => (kind !== "h264" ? kind : CONDITIONS[line].down < 6000 ? "h264-480" : CONDITIONS[line].down < 12000 ? "h264-720" : kind);
const OUT = path.join(__dirname, ".runs", `${LABEL}.native.jsonl`);

const get = (agent, url, headers = {}) => new Promise((resolve, reject) => {
  const t0 = performance.now();
  http.get(url, { agent, headers }, (res) => {
    const first = performance.now() - t0;
    const parts = [];
    res.on("data", (d) => parts.push(d));
    res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(parts), first, ms: performance.now() - t0 }));
    res.on("error", reject);
  }).on("error", reject);
});

// a media playlist, as far as a player reads it: the init and [{ uri, at, dur }]
const read = (text) => {
  const out = { init: (/#EXT-X-MAP:URI="([^"]+)"/.exec(text) || [])[1], segs: [] };
  let at = 0;
  let dur = 0;
  for (const line of text.split("\n")) {
    const m = /^#EXTINF:([\d.]+)/.exec(line);
    if (m) dur = parseFloat(m[1]);
    else if (line && line[0] !== "#") { out.segs.push({ uri: line, at, dur }); at += dur; }
  }
  return out;
};

const main = async () => {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const rows = [];
  for (const line of LINES) for (let run = 1; run <= RUNS; run++) for (const tree of TREES) {
    // (one instance a run: every start is the first of its film there)
    const inst = await startInstance({ tree: tree === "mine" ? null : tree });
    const proxy = await throttle.start({ listen: 0, host: "127.0.0.1", to: inst.srv.port, quiet: true, handshake: true, slowstart: true, ...CONDITIONS[line] });
    try {
      for (const key of TITLES) for (const asked of KINDS) for (const spot of SPOTS) {
        const kind = kindOn(asked, line);
        const t = inst.titles[key];
        if (!t) continue;
        const at = Math.round(t.duration * Number(spot));
        const isHevc = t.item.video && t.item.video.codec === "hevc";
        const base = `http://127.0.0.1:${proxy.port}/stream/transcode/${t.id}/jit/`;
        const q = kind === "copy" ? `seg=fmp4${isHevc ? "&vtag=hvc1" : ""}` : `v=${kind}&seg=fmp4`;
        const page = new http.Agent({ keepAlive: true });
        const phone = new http.Agent({ keepAlive: true, maxSockets: 1 });
        await get(page, `http://127.0.0.1:${proxy.port}/api/ping`).catch(() => {}); // the page's connection is up
        const t0 = performance.now();
        const since = () => Math.round(performance.now() - t0);
        const row = { label: LABEL, tree, line, run, title: key, kind, spot, at };
        try {
          if (OLD_PRESS && tree === "base" && asked === "h264") get(new http.Agent(), `http://127.0.0.1:${proxy.port}/stream/transcode/${t.id}/0/index.m3u8?v=h264`).catch(() => {});
          await get(page, `${base}index.m3u8?${q}`, { "X-Aurora-Start": `at=${at}` });
          const until = Math.floor(Date.now() / 1000) + 300;
          const pl = await get(phone, `${base}index.m3u8?${q}${at > 0 ? `&start=${at}&until=${until}` : ""}`);
          if (pl.status !== 200) throw new Error(`playlist ${pl.status}`);
          const p = read(pl.body.toString());
          row.playlist = since();
          await get(phone, new URL(p.init, base));
          row.init = since();
          let k = p.segs.findIndex((s) => s.at + s.dur > at);
          const s0 = await get(phone, new URL(p.segs[k].uri, base));
          if (s0.status !== 200) throw new Error(`segment ${s0.status}`);
          row.first = since();
          row.wait = Math.round(s0.first);
          row.bytes = s0.body.length;
          row.dur = p.segs[k].dur;
          while (p.segs[k + 1] && p.segs[k].at + p.segs[k].dur < at + 6) { k++; await get(phone, new URL(p.segs[k].uri, base)); }
          row.six = since();
        } catch (e) { row.failed = String(e.message); }
        page.destroy();
        phone.destroy();
        await fetch(`${inst.srv.url}/stream/transcode/${t.id}/jit/bye`, { method: "POST" }).catch(() => {});
        await new Promise((r) => setTimeout(r, 900));
        rows.push(row);
        fs.appendFileSync(OUT, `${JSON.stringify(row)}\n`);
        console.log(`  ${tree.padEnd(5)} ${line.padEnd(6)} #${run} ${key.padEnd(12)} ${kind.padEnd(9)} @${String(at).padStart(4)}  ${row.failed ? `FAILED ${row.failed}` : `playlist ${row.playlist}  init ${row.init}  first ${row.first} (waited ${row.wait}, ${Math.round(row.bytes / 1024)}K, ${row.dur.toFixed(1)} s)  six ${row.six}`}`);
      }
    } finally {
      await proxy.close().catch(() => {});
      await inst.srv.stop();
    }
  }
  console.log(`\n${"line title kind spot tree".padEnd(42)} first p50/max   six p50   bytes p50`);
  for (const k of [...new Set(rows.map((r) => `${r.line} ${r.title} ${r.kind} ${r.spot} ${r.tree}`))].sort()) {
    const g = rows.filter((r) => `${r.line} ${r.title} ${r.kind} ${r.spot} ${r.tree}` === k && !r.failed);
    if (g.length) console.log(`${k.padEnd(42)} ${median(g.map((r) => r.first))} / ${Math.max(...g.map((r) => r.first))}   ${median(g.map((r) => r.six))}   ${Math.round(median(g.map((r) => r.bytes)) / 1024)}K`);
  }
};
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
