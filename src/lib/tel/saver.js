// The file of one of the measurements (errors, timings, controls): read at the start, written
// a while after something changed, off the loop (lib/jsonstore.js FileWriter), and at once by
// a server that stops, overtaking a write under way. No file: memory only (tests).
"use strict";

// what: its name in a warning; everyMs: how long a change may wait; body(): what is written
module.exports = ({ what, everyMs, body }) => {
  let file = null;
  let timer = null;
  let dirty = false;
  let writer = null;
  const writerFor = () => (writer && writer.file === file ? writer : (writer = new (require("../jsonstore").FileWriter)(file, { durable: false })));
  const failed = (e) => console.warn(`[telemetry] could not save the ${what}:`, e && e.message);
  const stop = () => { if (timer) clearTimeout(timer); timer = null; };
  const save = () => {
    timer = null;
    if (!file || !dirty) return;
    dirty = false;
    writerFor().write(JSON.stringify(body())).catch((e) => { dirty = true; failed(e); });
  };
  return {
    changed: () => { dirty = true; },
    soon: (ms = everyMs) => {
      if (!file || timer) return;
      timer = setTimeout(save, ms);
      timer.unref?.();
    },
    now: () => {
      stop();
      if (!file || (!dirty && !(writer && writer.inflight))) return;
      dirty = false;
      try { writerFor().writeSync(JSON.stringify(body())); } catch (e) { failed(e); }
    },
    // what the file holds, or null
    open: (filePath) => {
      file = filePath || null;
      try {
        const raw = file && require("../jsonstore").readChecked(file).data; // (waits for one that is held a moment)
        return raw && raw.v === 1 ? raw : null;
      } catch { return null; }
    },
    reset: () => { stop(); file = null; dirty = false; },
  };
};
