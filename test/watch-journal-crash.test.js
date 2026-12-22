// The watch journal under a HARD KILL (kill -9 / TerminateProcess) and a
// graceful stop, with the real profiles.js: a child process plays a film (a
// progress save every 20 ms, a seek every 50 saves), is killed right after a
// seek of its own reached the disk, and a fresh process reads what survived.
// Each time: profiles.json and the journal load without recovery, the
// household is whole, and the resume point is what the disk held at the kill
// or later, never beyond the last save. A graceful stop keeps the very last
// save, in profiles.json itself (what an older build would read).
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-journal-crash-"));
const DATA = path.join(root, "data");
after(() => { try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} });
fs.mkdirSync(path.join(DATA, "cache"), { recursive: true });
fs.writeFileSync(path.join(root, "config.json"), "{}");
const progress = {};
for (let i = 0; i < 300; i++) progress[`old${i}`] = { position: i, duration: 6000, finished: false, updatedAt: 1000 + i };
fs.writeFileSync(path.join(DATA, "profiles.json"), JSON.stringify({
  profiles: [{ id: "ann", name: "Ann" }, { id: "bob", name: "Bob" }],
  state: { ann: { progress, titles: {}, streamItems: {} } }, pending: [], access: {},
}));

const SRC = JSON.stringify(path.join(__dirname, "..", "src"));
const CHILD = `
const profiles = require(${SRC} + "/profiles");
const js = require(${SRC} + "/lib/jsonstore");
js.ownSignals(true);
if (process.argv[2] === "read") {
  const st = profiles.stateOf("ann");
  process.stdout.write(JSON.stringify({ film: st.progress.film || null, rows: Object.keys(st.progress).length, profiles: profiles.list().length, recoveries: js.status().recoveries.length }) + "\\n");
  process.exit(0);
}
let pos = Number(process.argv[2]), n = 0;
setInterval(() => {
  pos += ++n % 50 === 0 ? 600 : 1;
  profiles.setProgress("ann", "film", pos, 1e9, null);
  process.stdout.write(pos + "\\n");
}, 20);
process.stdin.on("data", () => { js.flushAll(); process.exit(0); });
`;
const childFile = path.join(root, "child.js");
fs.writeFileSync(childFile, CHILD);
const env = { ...process.env, AURORA_HOME: root };
delete env.NODE_TEST_CONTEXT;

const read = () => {
  const r = spawnSync(process.execPath, [childFile, "read"], { env, encoding: "utf8", timeout: 60000 });
  try { return JSON.parse(r.stdout.trim().split(/\r?\n/).pop()); } catch { throw new Error(`reader said: ${r.stdout}\n${r.stderr}`); }
};
// where the film stands on the disk: the journal, or profiles.json after a checkpoint
const onDisk = () => {
  let best = 0;
  for (const f of ["watch-journal.json", "profiles.json"]) {
    try { best = Math.max(best, Number((/"film":\{"position":(\d+)/.exec(fs.readFileSync(path.join(DATA, f), "utf8")) || [])[1]) || 0); } catch {}
  }
  return best;
};
const play = async (start) => {
  const child = spawn(process.execPath, [childFile, String(start)], { env, stdio: ["pipe", "pipe", "pipe"] });
  const run = { child, last: 0, stderr: "", gone: new Promise((r) => child.on("exit", r)) };
  let buf = "";
  child.stdout.on("data", (d) => { buf += d; const lines = buf.split("\n"); buf = lines.pop(); for (const l of lines) if (/^\d+\s*$/.test(l)) run.last = Number(l); });
  child.stderr.on("data", (d) => { run.stderr += d; });
  const t0 = Date.now();
  while (!run.last) { if (Date.now() - t0 > 30000) throw new Error(`the child did not play: ${run.stderr}`); await new Promise((r) => setTimeout(r, 20)); }
  return run;
};

test("killed at any moment: the household is whole and the resume point is what had reached the disk, or later", { timeout: 120000 }, async () => {
  for (let round = 1; round <= 3; round++) {
    const start = round * 1e6;
    const r = await play(start);
    while (onDisk() <= start) await new Promise((ok) => setTimeout(ok, 25)); // (a seek is written within the store's 1.5 s)
    await new Promise((ok) => setTimeout(ok, Math.random() * 900)); // any moment of the next write
    const floor = onDisk();
    r.child.kill("SIGKILL");
    await r.gone;
    const got = read();
    assert.equal(got.recoveries, 0, "nothing had to be recovered");
    assert.equal(got.profiles, 2, "the household is whole");
    assert.equal(got.rows, 301, "the history is whole");
    assert.ok(got.film.position >= floor && got.film.position <= r.last + 700, `round ${round}: resume ${got.film.position}, on disk ${floor}, last save ${r.last}`);
  }
});

test("a graceful stop keeps the very last save, in profiles.json itself for an older build", { timeout: 60000 }, async () => {
  const r = await play(9e6);
  await new Promise((ok) => setTimeout(ok, 300));
  r.child.stdin.write("quit\n");
  await r.gone;
  assert.equal(read().film.position, r.last);
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATA, "profiles.json"), "utf8")).state.ann.progress.film.position, r.last, "profiles.json holds it (no journal needed)");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(DATA, "watch-journal.json"), "utf8")).rows, {}, "and the journal is empty");
});
