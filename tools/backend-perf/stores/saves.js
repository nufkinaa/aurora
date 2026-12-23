#!/usr/bin/env node
// What one save of profiles.json costs, in one process; another version of it beside, in turns.
//   node tools/backend-perf/stores/saves.js [--rounds 25] [--people 60] [--rows 1500] [--old <src folder of another version>]
// hold  = the longest moment the event loop could answer nobody during the save and what follows it
// CPU   = the whole process, its other threads too
const fs = require("fs");
const os = require("os");
const path = require("path");
const { performance } = require("perf_hooks");
const { arg, median, round, table } = require("../lib");
const SRC = path.join(__dirname, "..", "..", "..", "src");
const { md5 } = require(path.join(SRC, "lib", "jsonstore"));
const make = require("./household");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "eff-saves-"));
const house = make({ people: +arg("people", 60), rows: +arg("rows", 1500) });
const text = JSON.stringify(house.data);
const ids = Object.keys(house.data.state);
console.log(`${process.version} ${process.platform}; profiles.json ${(text.length / 1048576).toFixed(1)} MB, ${ids.length} people`);

// a store as profiles.js makes it (the md5 of the whole after each write is the journal's base)
const open = (name, srcDir) => {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "profiles.json"), text);
  const { JsonStore } = require(path.join(srcDir, "lib", "jsonstore"));
  const s = new JsonStore(path.join(dir, "profiles.json"), () => ({ profiles: [], state: {} }), { digestOnLoad: true, afterWrite: (t, _token, sum) => { s.base = sum || md5(t); } });
  s.lastGoodAt = Date.now(); // (the last-good copy is measured by itself)
  return s;
};

// run `fn` with a ticker on the loop: { hold, wall, cpu } in ms
const watch = async (fn) => {
  let on = true, last = performance.now(), hold = 0;
  const tick = () => { const t = performance.now(); if (t - last > hold) hold = t - last; last = t; if (on) setImmediate(tick); };
  setImmediate(tick);
  await new Promise((r) => setImmediate(r));
  const cpu0 = process.cpuUsage();
  const t0 = last = performance.now();
  hold = 0;
  await fn();
  const wall = performance.now() - t0;
  await new Promise((r) => setImmediate(() => setImmediate(r)));
  on = false;
  const cpu = process.cpuUsage(cpu0);
  return { hold, wall, cpu: (cpu.user + cpu.system) / 1000 };
};

(async () => {
  const ways = [["this version", open("new", SRC)], ...(arg("old") ? [["the other", open("old", path.resolve(String(arg("old"))))]] : [])];
  const out = {};
  const add = (k, v) => (out[k] = out[k] || []).push(v);
  const settled = async (s) => { while (s._goodBusy) await new Promise((r) => setTimeout(r, 5)); };
  for (const [, s] of ways) await settled(s);
  let n = 0;
  for (let i = 0; i < +arg("rounds", 25); i++) {
    for (const [name, s] of i % 2 ? ways : [...ways].reverse()) {
      const st = s.data.state[ids[(i * 7) % ids.length]];
      st.ratings[house.films[(++n * 13) % house.films.length].id] = 1 + (n % 5);
      add(`a star | ${name}`, await watch(() => s.persist()));
      for (let k = 0; k < 30; k++) { const e = house.eps[(n * 31 + k) % house.eps.length]; st.progress[e.id] = { position: 1, duration: 2, finished: true, updatedAt: house.now + n }; st.titles[e.key] = { ...st.progress[e.id], itemId: e.id }; }
      add(`a season marked | ${name}`, await watch(() => s.persist()));
      if (i % 5 === 0) {
        st.ratings.good = n;
        s.lastGoodAt = 1;
        add(`a star, a last-good copy due | ${name}`, await watch(async () => { await s.persist(); await settled(s); }));
        s.lastGoodAt = Date.now();
      }
      if (fs.readFileSync(s.filePath, "utf8") !== JSON.stringify(s.data)) throw new Error(`${name}: the file does not hold what memory holds`);
    }
  }
  const f = (a, k) => `${round(Math.min(...a.map((x) => x[k])), 1)} / ${round(median(a.map((x) => x[k])), 1)} / ${round(Math.max(...a.map((x) => x[k])), 1)}`;
  console.log(table(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, a]) => ({ k, hold: f(a, "hold"), cpu: f(a, "cpu"), wall: f(a, "wall") })),
    [["save", "k"], ["hold ms, fastest / median / slowest", "hold"], ["CPU ms", "cpu"], ["on disk after ms", "wall"]]));
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(0);
})();
