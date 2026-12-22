// Is anybody using the server for something a restart would cut off?
//
// One answer for everything that waits for a quiet moment (the watchdog's own
// restart; the overnight work and the drives' speed check ask the first half):
//
//   somebody's player is playing           (realtime.presenceOf)
//   bytes of a title were asked for in the last minute  (lib/inuse.js — a
//                                           player whose socket is down)
//   a viewer's stream is being converted   (media/cpuwork.js)
//
// (Downloads, uploads and moves between drives pick up where they were.)
"use strict";

const STREAM_MS = 60 * 1000;

const deps = {
  clients: () => { const rt = require("../realtime"); return [...rt.clients.values()].filter((c) => rt.presenceOf(c) === "watching").length; },
  streams: (now) => { let n = 0; for (const at of require("./inuse")._internals.seen.values()) if (now - at < STREAM_MS) n++; return n; },
  converting: () => !!require("../media/cpuwork").viewer.busy(),
};
const ask = (fn, none) => { try { return fn(); } catch { return none; } };

// How many are watching (at least 1 when a title is being streamed to a
// player whose socket is not there).
const watching = (now = Date.now()) => ask(deps.clients, 0) || (ask(() => deps.streams(now), 0) ? 1 : 0);

// Why now is not a quiet moment, or null.
const busyWhy = (now = Date.now()) => {
  const n = ask(deps.clients, 0);
  if (n) return n === 1 ? "someone is watching" : `${n} people are watching`;
  if (ask(() => deps.streams(now), 0)) return "a title is being streamed";
  if (ask(deps.converting, false)) return "a viewer's stream is being converted";
  return null;
};

module.exports = { watching, busyWhy, _deps: deps };
