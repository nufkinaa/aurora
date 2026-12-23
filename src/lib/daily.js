// The daily round: what Aurora fetches from the outside world goes stale, so each
// source registers a refresh here and it runs once a day.
//
// Last-run times are on disk (data/daily.json), so a restart neither skips a day nor
// runs everything again: a task is due when its last FINISHED run is about a day
// old. Checked hourly; one task at a time, so requests never stack up. A task that
// throws is tried again an hour later.
const path = require("path");
const config = require("../config");
const { JsonStore } = require("./jsonstore");
const { since } = require("./util");

const store = new JsonStore(path.join(config.DATA_DIR, "daily.json"), {});
const DAY_MS = 24 * 3600 * 1000;
const DUE_MS = DAY_MS - 30 * 60 * 1000; // a little slack so the hourly check doesn't drift a day
const CHECK_MS = 60 * 60 * 1000;
const RETRY_MS = CHECK_MS / 2; // (slack too: the tasks before it in a round can take minutes)
const BOOT_DELAY_MS = 3 * 60 * 1000; // let boot, the first scan and enrichment settle

const tasks = new Map(); // name -> fn
let running = null; // name of the task in flight
let round = null; // { force, done }: the round it belongs to
let timer = null;

const rec = (name) => store.data[name] || (store.data[name] = {});

const due = (name, now = Date.now()) => {
  const r = store.data[name] || {};
  return since(r.failedAt, now) >= RETRY_MS && since(r.at, now) >= DUE_MS;
};

// `force` (the admin page's "run it now") runs every task whether or not it is due: after
// the round that is under way, which runs only what was due.
const tick = async (force = false) => {
  while (round) {
    if (!force) return;
    if (round.force) return round.done;
    await round.done;
  }
  const mine = { force, done: runAll(force).finally(() => { round = null; }) };
  round = mine;
  return mine.done;
};
const runAll = async (force) => {
  for (const [name, fn] of tasks) {
    if (!force && !due(name)) continue;
    running = name;
    const started = Date.now();
    try {
      const summary = await fn();
      const r = rec(name);
      r.at = Date.now();
      r.ms = r.at - started;
      r.summary = summary == null ? null : summary;
      delete r.failedAt;
      delete r.error;
      console.log(`[daily] ${name} refreshed in ${Math.round(r.ms / 1000)}s${summary ? ` — ${typeof summary === "string" ? summary : JSON.stringify(summary)}` : ""}`);
    } catch (e) {
      const r = rec(name);
      r.failedAt = Date.now();
      r.error = String((e && e.message) || e).slice(0, 200);
      console.warn(`[daily] ${name} failed: ${r.error}`);
    } finally {
      running = null;
      store.save();
    }
  }
};

// Register a refresh. `fn` is async and may return a short summary (string or
// small object) that the admin shows beside the last-run time.
const register = (name, fn) => {
  tasks.set(name, fn);
};

const start = () => {
  if (timer) return;
  const first = setTimeout(() => tick().catch(() => {}), BOOT_DELAY_MS);
  first.unref?.();
  timer = setInterval(() => tick().catch(() => {}), CHECK_MS);
  timer.unref?.();
};

// For the admin: each task's last run, what it did, and when it's next due.
const status = () =>
  [...tasks.keys()].map((name) => {
    const r = store.data[name] || {};
    return {
      name,
      lastRun: r.at || null,
      tookMs: r.ms || null,
      summary: r.summary || null,
      error: r.error || null,
      nextDue: r.at ? r.at + DUE_MS : null,
      running: running === name,
    };
  });

module.exports = { register, start, status, tick, _internals: { due, store, DUE_MS } };
