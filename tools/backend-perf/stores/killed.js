#!/usr/bin/env node
// What a hard kill in the MIDDLE of an evening costs: 30 people playing, a save every 5 s each
// through the real profiles.js, the process killed at a moment that has nothing to do with the
// saves, and a fresh one reads what is there. With --star, one of them also presses something
// kept every second, so that a whole profiles.json (28 MB) is on its way most of the time.
//   node tools/backend-perf/stores/killed.js [--rounds 6] [--viewers 30] [--star] [--old <src folder of another version>]
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { arg, sleep, median, table } = require("../lib");
const make = require("./household");
const SRC = path.join(__dirname, "..", "..", "..", "src");
const child = (src) => `
const profiles = require(${JSON.stringify(src)} + "/profiles");
const { status } = require(${JSON.stringify(src)} + "/lib/jsonstore");
const ids = profiles.list().map((p) => p.id).slice(0, ${+arg("viewers", 30)});
if (process.argv[2] === "read") {
  process.stdout.write("READ " + JSON.stringify({ ...Object.fromEntries(ids.map((id) => [id, (profiles.getProgress(id).film || {}).position || 0])), people: profiles.list().length, stars: Object.keys(profiles.stateOf(ids[0]).ratings).filter((k) => /^star/.test(k)).length, recovered: status().recoveries.length }) + "\\n");
  process.exit(0);
}
const t0 = Date.now();
let stars = 0;
if (${!!arg("star")}) setInterval(() => { profiles.setRating(ids[0], "star" + ++stars, 4); process.stdout.write("STAR 0 " + stars + "\\n"); }, 1000);
ids.forEach((id, i) => setTimeout(() => { const save = () => { const pos = 100 + (Date.now() - t0) / 1000; profiles.setProgress(id, "film", pos, 1e6, null); process.stdout.write("SAVED " + id + " " + pos + "\\n"); }; save(); setInterval(save, 5000); }, (i * 5000) / ids.length));
`;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "eff-killed-"));
const house = make({ people: 60, rows: 1500 });
const text = JSON.stringify(house.data);
const WAYS = [{ name: "this", say: "this version", src: SRC }, ...(arg("old") ? [{ name: "other", say: "the other", src: path.resolve(String(arg("old"))) }] : [])];
const one = async (way, n, lives) => {
  const home = path.join(root, `${way.name}-${n}`);
  fs.mkdirSync(path.join(home, "data", "cache"), { recursive: true });
  fs.writeFileSync(path.join(home, "config.json"), "{}");
  fs.writeFileSync(path.join(home, "data", "profiles.json"), text);
  const file = path.join(home, "child.js");
  fs.writeFileSync(file, child(way.src));
  const env = { ...process.env, AURORA_HOME: home };
  const c = spawn(process.execPath, [file, "play"], { env, stdio: ["ignore", "pipe", "ignore"] });
  const said = new Map();
  let buf = "", first = 0, stars = 0;
  c.stdout.on("data", (d) => { buf += d; const l = buf.split("\n"); buf = l.pop(); for (const x of l) { const [word, id, pos] = x.trim().split(" "); if (word === "STAR") stars = Number(pos); if (word === "SAVED") { first = first || Date.now(); said.set(id, Math.floor(Number(pos))); /* (profiles.js keeps whole seconds) */ } } });
  const gone = new Promise((r) => c.on("exit", r));
  while (!first) await sleep(50);
  await sleep(lives);
  c.kill("SIGKILL");
  await gone;
  const r = spawnSync(process.execPath, [file, "read"], { env, encoding: "utf8", maxBuffer: 1 << 26 });
  const got = JSON.parse(r.stdout.split(/\r?\n/).find((x) => x.startsWith("READ ")).slice(5));
  if (got.people !== 60 || got.recovered) throw new Error(`${way.say}: ${got.people} people, ${got.recovered} stores recovered`);
  for (const id of said.keys()) if (!Number.isFinite(got[id])) throw new Error(`${id} is not in what was read`);
  return { film: [...said].map(([id, pos]) => Math.max(0, pos - got[id])), stars: stars - got.stars };
};
(async () => {
  const jobs = [];
  for (let n = 0; n < +arg("rounds", 6); n++) { const lives = 40000 + n * 7300; for (const way of WAYS) jobs.push(one(way, n, lives).then((l) => [way.say, l])); await sleep(1500); }
  const by = {};
  for (const [k, l] of await Promise.all(jobs)) (by[k] = by[k] || []).push(l);
  console.log(`${process.version} ${process.platform}; what a kill in the middle loses`);
  const all = (runs, k) => runs.map((r) => r[k]);
  console.log(table(Object.entries(by).map(([k, runs]) => ({ k, n: runs.length, mid: median(all(runs, "film").flat()).toFixed(1), worst: Math.max(...all(runs, "film").flat()).toFixed(1), stars: all(runs, "stars").join(", ") })), [["", "k"], ["kills", "n"], ["seconds of a film, middle", "mid"], ["the most", "worst"], ["seconds of presses, each kill", "stars"]]));
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(0);
})();
