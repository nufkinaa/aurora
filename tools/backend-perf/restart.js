#!/usr/bin/env node
// A RESTART as everybody feels it: the server under its keeper, people asking all the time (each
// question on a line of its own, and one on a kept line), and the keeper told to restart it. How
// many were turned away, for how long, and how long until somebody has their Home, their history
// and a title's page again.
//
//   [EFF_LIVED=1] node tools/backend-perf/restart.js [--runs 3] [--weak] [--ref <commit>] [--label x]
//   -> <results>/restart[-weak][-label].json
const fs = require("fs");
const path = require("path");
const http = require("http");
const { start } = require("./instance");
const { round, saveJson, arg, table, sleep, median } = require("./lib");

(async () => {
  const weak = !!arg("weak");
  const ref = arg("ref") === true ? undefined : arg("ref");
  const label = arg("label") === true ? undefined : arg("label");
  const runs = +arg("runs", 3);
  const srv = await start({ weak, ref, probe: "light", loop: false, keeper: true, config: { scanIntervalMinutes: 24 * 60 } });
  const rows = [];
  try {
    if (arg("soon")) await sleep(15000); else await srv.waitWarm(); // (--soon: a machine without ffmpeg is never "warm")
    const state = () => { try { return JSON.parse(fs.readFileSync(path.join(srv.root, "data", "keeper-state.json"), "utf8")); } catch { return {}; } };
    const ask = (p, i = 0, agent = false) => new Promise((resolve) => {
      const t = performance.now();
      const q = http.get(srv.url + p, { agent, headers: { ...srv.session(i), "Accept-Encoding": "br" }, timeout: 60000 }, (r) => { r.resume(); r.on("end", () => resolve({ ok: r.statusCode < 500, ms: performance.now() - t, at: t })); r.on("error", () => resolve({ ok: false, at: t, ms: performance.now() - t })); });
      q.on("error", () => resolve({ ok: false, at: t, ms: performance.now() - t }));
      q.on("timeout", () => q.destroy());
    });
    const P = (i) => srv.profile(i);
    for (let k = 0; k < runs; k++) {
      await sleep(4000);
      const was = state().childPid;
      let on = true;
      const seen = [];
      const line = new http.Agent({ keepAlive: true, maxSockets: 1 });
      const everybody = [false, false, line].map(async (agent, j) => { await sleep(j * 17); while (on) { seen.push(await ask("/api/me", j, agent)); await sleep(50); } });
      const t0 = performance.now();
      fs.writeFileSync(path.join(srv.root, "data", "keeper-control.json"), JSON.stringify({ cmd: "restart", at: Date.now() }));
      while (state().childPid === was || !state().port) { await sleep(5); if (performance.now() - t0 > 60000) throw new Error("no restart"); }
      const pages = [];
      for (const [name, p] of [["home", `/api/home?profile=${P(0)}`], ["state", `/api/profiles/${P(0)}/state`], ["library", "/api/library?slim=1"], ["home, another person", `/api/home?profile=${P(1)}`, 1]]) pages.push([name, round((await ask(p, name === "home, another person" ? 1 : 0)).ms, 0)]);
      await sleep(4000);
      on = false;
      await Promise.all(everybody);
      const lost = seen.filter((r) => !r.ok);
      const slow = seen.filter((r) => r.ok && r.ms > 250);
      const away = [...lost, ...slow];
      const from = Math.min(...away.map((r) => r.at)), to = Math.max(...away.map((r) => r.at + r.ms));
      rows.push({ turnedAway: lost.length, waited: slow.length, longestWait: round(Math.max(0, ...seen.filter((r) => r.ok).map((r) => r.ms)), 0), goneMs: away.length ? round(to - from, 0) : 0, ...Object.fromEntries(pages) });
      const said = srv.log().filter((l) => /\[shutdown\]|\[keeper\]/.test(l)).slice(-6);
      process.stderr.write(`[restart] ${JSON.stringify(rows[k])}\n${said.map((l) => `     ${l}\n`).join("")}`);
    }
  } finally { await srv.stop(); }
  const f = saveJson(`restart${weak ? "-weak" : ""}${label ? `-${label}` : ""}.json`, { at: new Date().toISOString(), ref: ref || "working tree", weak, rows });
  console.log(table(rows.concat([Object.fromEntries(Object.keys(rows[0]).map((k) => [k, median(rows.map((r) => r[k]))]))]), Object.keys(rows[0]).map((k) => [k, k])));
  console.log(f);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
