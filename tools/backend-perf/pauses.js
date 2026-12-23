#!/usr/bin/env node
// PAUSES: every stretch in which the server answered nobody, from its first line on,
// and what it was doing. A CPU profile of the whole start (and the minutes after it) is
// cut at every idle moment and every turn of the event loop; each busy stretch longer
// than --min ms is one pause.
//
//   node tools/backend-perf/pauses.js [--weak] [--seconds 100] [--min 20] [--ref <commit>] [--label x] [--script file.js] [--after 60]
//   -> <results>/pauses[-weak][-label].json and a table on stdout
//
// --script file.js: exports async (srv) => {}, run once the server is warm (what people do
// meanwhile); the pauses then show who it was. --after 60: a minute after the start instead
// of when it is warm (a machine without ffmpeg never is).
const path = require("path");
const fs = require("fs");
const { start } = require("./instance");
const { round, saveJson, arg, table, sleep } = require("./lib");

const cut = (profile, minMs) => {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const where = (n) => {
    const u = String(n.callFrame.url || "").replace(/\\/g, "/").replace(/^file:\/\/\//, "");
    const at = /\/((?:src|node_modules)\/.*|ui-instance\.js)$/.exec(u);
    return at ? at[1] : null;
  };
  // of a sample: the outermost and the innermost function that are the server's own
  const own = new Map();
  const ownOf = (id) => {
    if (own.has(id)) return own.get(id);
    let inner = null, outer = null;
    for (let i = id; i != null; i = parent.get(i)) {
      const n = byId.get(i);
      const f = where(n);
      if (!f) continue;
      const s = `${n.callFrame.functionName || "(anonymous)"} ${f}:${n.callFrame.lineNumber + 1}`;
      if (!inner) inner = s;
      outer = s;
    }
    const r = { inner: inner || `[${byId.get(id).callFrame.functionName || "?"}]`, outer: outer || `[${byId.get(id).callFrame.functionName || "?"}]` };
    own.set(id, r);
    return r;
  };
  const out = [];
  let t = profile.startTime;
  let cur = null;
  const turns = profile.turns || [];
  let turn = 0;
  const close = () => { if (cur && cur.ms >= minMs) out.push(cur); cur = null; };
  for (let i = 0; i < profile.samples.length; i++) {
    const dt = profile.timeDeltas[i] / 1000;
    const id = profile.samples[i];
    t += dt * 1000;
    const at = (t - profile.startTime) / 1000;
    if (turns[turn] <= at) { close(); while (turns[turn] <= at) turn++; }
    if (byId.get(id).callFrame.functionName === "(idle)") { close(); continue; }
    if (!cur) cur = { atMs: at, ms: 0, inner: new Map(), outer: new Map() };
    cur.ms += dt;
    const o = ownOf(id);
    cur.inner.set(o.inner, (cur.inner.get(o.inner) || 0) + dt);
    cur.outer.set(o.outer, (cur.outer.get(o.outer) || 0) + dt);
  }
  close();
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${Math.round(v)} ${k}`);
  return out.map((p) => ({ atMs: Math.round(p.atMs), ms: round(p.ms, 0), outer: top(p.outer, 4), inner: top(p.inner, 6) }));
};

module.exports = { cut };

if (require.main === module) (async () => {
  const weak = !!arg("weak");
  const ref = arg("ref") === true ? undefined : arg("ref");
  const label = arg("label") === true ? undefined : arg("label");
  const seconds = +arg("seconds", 100);
  const minMs = +arg("min", 20);
  const script = arg("script") && arg("script") !== true ? require(path.resolve(String(arg("script")))) : null;
  const srv = await start({ weak, ref, probe: "light", loop: false, env: { EFF_BOOT_PROFILE: "1" } });
  try {
    if (script) { await (arg("after") ? sleep(1000 * +arg("after")) : srv.waitWarm()); await script(srv); }
    const s = await srv.snap();
    if (s.uptimeMs < seconds * 1000) await sleep(seconds * 1000 - s.uptimeMs);
    const file = path.join(srv.root, "boot.cpuprofile");
    await srv.probe(`/cpu/stop?file=${encodeURIComponent(file)}`);
    const profile = JSON.parse(fs.readFileSync(file, "utf8"));
    const end = await srv.snap();
    const pauses = cut(profile, minMs).map((p) => ({ ...p, atMs: Math.round(p.atMs + end.marks.preloadAt) }));
    const listening = end.marks.listeningAt;
    const after = pauses.filter((p) => p.atMs > listening);
    const f = saveJson(`pauses${weak ? "-weak" : ""}${label ? `-${label}` : ""}.json`, { at: new Date().toISOString(), ref: ref || "working tree", weak, listeningMs: listening, pauses, log: srv.log().slice(-400) });
    console.log(table(pauses, [["at ms", "atMs"], ["ms", "ms"], ["begun by", (p) => p.outer.slice(0, 3).join("<br>")], ["in", (p) => p.inner.slice(0, 4).join("<br>")]]));
    console.log(`\nlistening at ${Math.round(listening)} ms; after that ${after.length} pauses over ${minMs} ms, ${Math.round(after.reduce((a, p) => a + p.ms, 0))} ms in all, the longest ${after.length ? Math.max(...after.map((p) => p.ms)) : 0} ms\n${f}`);
  } finally { await srv.stop(); }
})().catch((e) => { console.error(e); process.exit(1); });
