// Reading a library file for a viewer, the way a spinning disk likes it.
// With reads of 64 KB (Node's own) five viewers of one hard disk keep its head moving
// between five places. Here every read is bigger, and reads from ONE spinning disk take
// turns: at most a few at once, the rest in order of arrival. Each viewer has at most one
// read outstanding, so the queue is round robin between the viewers. Disks are told apart
// by lib/disktype.js diskKey. The reads themselves: lib/filebytes.js.
"use strict";

// device -> { busy, queue }
const gates = new Map();
const gateFor = (dev) => {
  let g = gates.get(dev);
  if (!g) gates.set(dev, (g = { busy: 0, queue: [], reads: 0, waits: 0 }));
  return g;
};
const releaseGate = (g) => {
  const next = g.queue.shift();
  if (next) next(); // the slot passes straight to the next reader in line
  else g.busy--;
};

/** One read of a disk in its turn: fn(done) is called when it may begin (at once when a
 *  place is free), and calls done() when it has ended. */
const turnOf = (dev, limit, fn) => {
  const g = gateFor(dev);
  const go = () => { g.reads++; fn(() => releaseGate(g)); };
  if (g.busy < limit) { g.busy++; return go(); }
  g.waits++;
  g.queue.push(go);
};

// How a disk is read, by its kind (lib/disktype.js), from measurements:
//   hdd      1 MB reads, 2 at once per disk: 13 → 45 viewers at 12 Mbit/s on a
//            7,200 rpm disk
//   ssd      no turns (limit null): they cost throughput on an NVMe disk (1.5–2.2 GB/s
//            against 3.1–3.4)
//   network, unknown   the middle: 4 at once per disk
const POLICY = {
  hdd: { read: 1024 * 1024, limit: 2 },
  ssd: { read: 512 * 1024, limit: null },
  network: { read: 512 * 1024, limit: 4 },
  unknown: { read: 512 * 1024, limit: 4 },
};
const policyFor = (kind) => (kind in POLICY ? POLICY[kind] : POLICY.unknown);
const limitFor = (kind) => policyFor(kind).limit;

// For the admin page / tests: per disk, reads in flight, waiting, and totals.
const stats = () => {
  const out = {};
  for (const [dev, g] of gates) out[String(dev)] = { busy: g.busy, waiting: g.queue.length, reads: g.reads, waits: g.waits };
  return out;
};

module.exports = { turnOf, stats, policyFor, limitFor };
