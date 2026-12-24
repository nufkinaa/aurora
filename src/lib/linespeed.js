// The server's internet line, for Admin → Server → Network:
//
//   view()         what goes out and comes in this moment, the last measurement, how many
//                  people the line has room for, what people were sent at the busiest
//   measure(why)   what the line can do, both ways (linespeed-child.js, about 20 s)
//   meter(socket)  server.js hands over every connection: what goes to people over the
//                  internet is counted, a minute at a time
//   start()        that minute's round; once a week it also measures by itself, in the
//                  quiet hours, when nobody has watched for ten minutes and nothing downloads
//
// THIS MOMENT is read when somebody asks (the page does, every 3 s) and at no other time:
// the counters of the adapter the internet is reached by. Linux has them in
// /proc/net/dev; Windows is asked with netsh, whose numbers are 64 bits wide and whose
// answer reads the same in every language (netstat -e counts all adapters together, a VPN
// twice, and starts again after 4 GB).
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { since } = require("./util");
const lazy = require("./lazy");
const configLib = lazy(require, "../config");
const netaddr = require("./netaddr");

const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;
const PLACE = "https://speed.cloudflare.com";
const CHILD = path.join(__dirname, "linespeed-child.js");
const WEEK = 7 * DAY - 6 * 60 * MIN; // (some slack: the same night of the week again)
const TRY_AGAIN = 20 * 60 * MIN; // one that failed in the night: the next night
const QUIET = 10 * MIN;
const KEEP_DAYS = 30;
const SPARE = 0.8; // of the upload, for films: a fifth stays free
// Mbit/s of a usual file, until the library has a few of its own to go by.
const USUAL = { hd: 8, uhd: 25 };
const ENOUGH = 5;

const deps = {
  platform: () => process.platform,
  now: () => Date.now(),
  measures: () => configLib().MEASURE,
  url: () => PLACE,
  outside: () => require("./lanaddr").outside(),
  interfaces: () => os.networkInterfaces(),
  procNetDev: () => fs.readFileSync("/proc/net/dev", "utf8"),
  run: (file, args, opts) => require("./spawner").run(file, args, opts),
  library: () => require("../media/scanner").index,
  watching: () => { const rt = require("../realtime"); return [...rt.clients.values()].filter((c) => rt.presenceOf(c) === "watching").length; },
  busyWhy: () => require("./audience").busyWhy(),
  downloading: () => require("../media/downloads").rawJobs().some((j) => j && j.status === "downloading"),
  quietHours: (t) => { const plan = require("../media/overnightplan"); return plan.inWindow(t, plan.settingsOf(require("./settings").data.overnight)); },
};
const soft = (fn, none) => { try { return fn(); } catch { return none; } };

let store = null;
const kept = () => {
  if (!store) {
    const { JsonStore } = require("./jsonstore");
    store = new JsonStore(path.join(configLib().DATA_DIR, "linespeed.json"), { last: null, failed: null, busiest: {} });
    if (!store.data.busiest || typeof store.data.busiest !== "object") store.data.busiest = {};
  }
  return store;
};

// ---------- this moment ----------
// "  eth0: 1234 5 0 0 0 0 0 0 5678 …": received bytes first, sent bytes ninth
const ofProc = (text, name) => {
  const line = String(text).split("\n").find((l) => l.trim().startsWith(`${name}:`));
  const v = line ? line.slice(line.indexOf(":") + 1).trim().split(/\s+/).map(Number) : [];
  return v.length >= 9 ? { in: v[0], out: v[8] } : null;
};
// "  1500    1   92086165779   43065176042  Wi-Fi 2": size, state, received, sent
const ofNetsh = (text) => {
  const m = /^\s*\d+\s+\d+\s+(\d+)\s+(\d+)\s+\S/m.exec(String(text));
  return m ? { in: Number(m[1]), out: Number(m[2]) } : null;
};

let adapter = null; // { name, v6, at }: which one, asked once a minute
const theAdapter = async () => {
  if (adapter && deps.now() - adapter.at < MIN) return adapter;
  const ip = await deps.outside();
  const found = Object.entries(deps.interfaces()).find(([, all]) => (all || []).some((a) => a.address === ip));
  adapter = found ? { name: found[0], v6: found[1].some((a) => (a.family === "IPv6" || a.family === 6) && !/^f[cde]/i.test(a.address)), at: deps.now() } : null;
  return adapter;
};
const netsh = async (family, name) => {
  const r = await deps.run("netsh", ["interface", family, "show", "subinterfaces", `interface=${name}`], { timeoutMs: 5000, name: "netsh" });
  return ofNetsh(r.stdout.toString("latin1"));
};
const counters = async () => {
  const a = await theAdapter();
  if (!a) return null;
  if (deps.platform() === "linux") {
    const c = ofProc(deps.procNetDev(), a.name);
    return c && { ...c, name: a.name, at: deps.now() };
  }
  if (deps.platform() !== "win32") return null;
  const [v4, v6] = await Promise.all([netsh("ipv4", a.name), a.v6 ? netsh("ipv6", a.name) : null]);
  return v4 && { in: v4.in + (v6 ? v6.in : 0), out: v4.out + (v6 ? v6.out : 0), name: a.name, at: deps.now() };
};

let before = null; // the last reading
let rate = null; // { in, out } in Mbit/s, between the last two
let reading = null;
const thisMoment = () => (reading = reading || (async () => {
  if (before && deps.now() - before.at < 1.5 * SEC) return rate; // (two pages open: one reading does)
  // (the first look, or the first in a while: the next one has something to measure against)
  if (!before || deps.now() - before.at > 15 * SEC) { before = await counters(); return (rate = null); }
  const c = await counters();
  const ms = c ? c.at - before.at : 0;
  const mbps = (k) => ((c[k] - before[k]) * 8) / ms / 1000;
  // (another adapter, or one that began again at nothing: the next answer has it)
  rate = c && ms > 0 && c.name === before.name && c.in >= before.in && c.out >= before.out ? { in: mbps("in"), out: mbps("out") } : null;
  before = c;
  return rate;
})().catch(() => null).finally(() => { reading = null; }));

// ---------- what the line can do ----------
const WHY = [
  [/^status 429$/, "It was asked too often. Try again in an hour."],
  [/^(ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED)$/, "This server did not reach the internet."],
];
let running = null; // since when
const measure = async (why = "asked") => {
  if (running) return { error: "It is measuring already." };
  running = deps.now();
  try {
    // (who else was using the line: then it can do more than this says)
    const beside = { watching: soft(deps.watching, 0), downloading: soft(deps.downloading, false) };
    const r = await deps.run(process.execPath, [CHILD, JSON.stringify({ url: deps.url() })], { timeoutMs: 60 * SEC, name: "line speed", lower: true });
    const said = soft(() => JSON.parse(r.stdout.toString("utf8")), null) || { error: r.timedOut ? "too slow" : "no answer" };
    const at = deps.now();
    if (said.ok && said.up > 0 && said.down > 0) {
      kept().data.last = { at, down: said.down, up: said.up, beside };
      kept().data.failed = null;
      console.log(`[line] measured (${why}): ${said.down} Mbit/s down, ${said.up} Mbit/s up, ${Math.round(said.bytes / 1e6)} MB used`);
    } else {
      const error = String(said.error || "no answer").slice(0, 200);
      kept().data.failed = { at, why: (WHY.find(([re]) => re.test(error)) || [0, "The measurement got no proper answer."])[1] };
      console.warn(`[line] measuring failed (${why}): ${error}`);
    }
    kept().save();
    return { ok: !!said.ok };
  } finally { running = null; }
};

// ---------- room for ----------
const isUhd = (f) => f.width >= 3000 || f.height >= 1600;
const isHd = (f) => !isUhd(f) && (f.width >= 1700 || f.height >= 900);
let rates = null; // { of, at, value }: worked out anew when the library was read again, or after a minute
const ownRates = () => {
  const lib = soft(deps.library, null) || {};
  if (rates && rates.of === lib.scannedAt && deps.now() - rates.at < MIN) return rates.value;
  const sums = { hd: [0, 0, 0], uhd: [0, 0, 0], all: [0, 0, 0] }; // bytes, seconds, files
  const add = (f) => {
    if (!f || !(f.sizeBytes > 0) || !(f.duration > 0)) return;
    for (const k of ["all", isUhd(f) ? "uhd" : isHd(f) ? "hd" : null]) if (k) { sums[k][0] += f.sizeBytes; sums[k][1] += f.duration; sums[k][2]++; }
  };
  (lib.movies || []).forEach(add);
  for (const s of lib.shows || []) for (const season of s.seasons || []) (season.episodes || []).forEach(add);
  const of = ([bytes, sec, files], least) => (files >= least ? (bytes * 8) / sec / 1e6 : null);
  rates = { of: lib.scannedAt, at: deps.now(), value: { hd: of(sums.hd, ENOUGH), uhd: of(sums.uhd, ENOUGH), all: of(sums.all, 1) } };
  return rates.value;
};
// How many can watch at once over the internet: [{ id, mbps, own, people }]
const room = (up, own = ownRates()) =>
  [["hd", own.hd || USUAL.hd, !!own.hd], ["uhd", own.uhd || USUAL.uhd, !!own.uhd], ["all", own.all, true]]
    .filter(([, mbps]) => mbps > 0)
    .map(([id, mbps, isOwn]) => ({ id, mbps: Math.round(mbps * 10) / 10, own: isOwn, people: Math.floor((up * SPARE) / mbps) }));

// ---------- what people were sent ----------
const open = new Map(); // socket -> its bytes at the last round
let sent = 0;
const meter = (socket) => {
  const from = String(socket.remoteAddress || "").replace("::ffff:", "");
  if (netaddr.isPrivate(from) && !netaddr.isTrustedProxy(from)) return; // at home: not over the line
  open.set(socket, 0);
  socket.once("close", () => { sent += socket.bytesWritten - open.get(socket); open.delete(socket); });
};
let lastRound = null;
const keepBusiest = (t) => {
  for (const [s, was] of open) { const b = s.bytesWritten; sent += b - was; open.set(s, b); }
  const mbps = lastRound && t > lastRound ? Math.round((sent * 8) / (t - lastRound) / 100) / 10 : 0;
  sent = 0;
  lastRound = t;
  const days = kept().data.busiest;
  const day = Math.floor(t / DAY);
  // (written down when it is clearly more than today's most so far)
  if (mbps < 1 || mbps < ((days[day] || {}).mbps || 0) * 1.05) return;
  days[day] = { mbps, at: t };
  for (const d of Object.keys(days)) if (!(d > day - KEEP_DAYS && d <= day)) delete days[d];
  kept().save({ within: 10 * MIN });
};
const busiest = () => Object.entries(kept().data.busiest).filter(([d]) => d > Math.floor(deps.now() / DAY) - KEEP_DAYS)
  .map(([, x]) => x).sort((a, b) => b.mbps - a.mbps)[0] || null;

// ---------- by itself ----------
let quietSince = null;
let timer = null;
const round = () => {
  const t = deps.now();
  keepBusiest(t);
  if (deps.busyWhy() || quietSince == null) quietSince = t;
  const { last, failed } = kept().data;
  if (!deps.measures() || running || t - quietSince < QUIET || since(last && last.at, t) < WEEK || since(failed && failed.at, t) < TRY_AGAIN) return null;
  if (!deps.quietHours(t) || deps.downloading()) return null;
  return measure("by itself, once a week");
};
const start = () => {
  if (timer) return;
  timer = setInterval(() => { try { const r = round(); if (r) r.catch(() => {}); } catch (e) { console.warn(`[line] ${e.message}`); } }, MIN);
  timer.unref?.();
};

const view = async () => {
  const now = await thisMoment();
  const { last, failed } = kept().data;
  return { now, measuring: running, last, failed, room: last ? room(last.up) : null, busiest: busiest(), watching: soft(deps.watching, 0) };
};

module.exports = {
  view, measure, meter, start,
  _internals: {
    deps, ofProc, ofNetsh, room, ownRates, thisMoment, round, keepBusiest, busiest, kept,
    reset: () => { adapter = before = rate = reading = running = rates = lastRound = quietSince = null; sent = 0; open.clear(); store = null; },
  },
};
