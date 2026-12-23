// A library file is looked at off the event loop before anything looks at it on the loop.
// The first look at a file of a disk that went to sleep takes five to ten seconds, and one on
// a network drive that hangs takes for ever; made with statSync it holds the whole server that
// long, not only who asked.
//
//   awake(file, { waitMs }) → true: it was looked at, another look answers at once
//                             false: its drive is known to be down, or no answer in waitMs
"use strict";
const fs = require("fs");
const path = require("path");
const lazy = require("./lazy");
const drivesLib = lazy(require, "./drives");

const KEEP_MS = 5 * 60 * 1000; // (the system remembers what it was told far longer)
const KEPT = 5000;
const OUT = 4; // looks at once on one drive: each holds one of the few threads that read files for everybody
const deps = { stat: (file) => fs.promises.stat(file), now: () => Date.now() };

const looked = new Map(); // file -> { at } | { going: promise }
const lanes = new Map(); // drive -> { out, line: [resolve] }

const look = async (file, drive) => {
  const lane = lanes.get(drive) || { out: 0, line: [] };
  lanes.set(drive, lane);
  if (lane.out < OUT) lane.out++;
  else await new Promise((go) => lane.line.push(go));
  await deps.stat(file).catch(() => {}); // (not there: that is an answer too)
  const next = lane.line.shift();
  if (next) next();
  else lane.out--;
  looked.delete(file);
  if (looked.size >= KEPT) looked.delete(looked.keys().next().value);
  looked.set(file, { at: deps.now() });
};

const awake = async (file, { waitMs = 0 } = {}) => {
  const o = drivesLib().onPath(file);
  if (o && o.network && !o.answering) return false;
  const known = looked.get(file);
  if (known && known.at && deps.now() - known.at < KEEP_MS) return true;
  const going = (known && known.going) || look(file, o ? o.drive.id : path.parse(file).root);
  if (!known || !known.going) looked.set(file, { going });
  if (!waitMs) return going.then(() => true);
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, waitMs, false); });
  return Promise.race([going.then(() => true), late]).finally(() => clearTimeout(timer));
};

const NOT_ANSWERING = "The drive this is on isn't answering right now — try again when it is back.";

module.exports = { awake, NOT_ANSWERING, _internals: { deps, looked, lanes } };
