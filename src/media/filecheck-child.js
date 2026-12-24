// The process that reads films for filecheck.js: small reads, one at a time, and after every
// tenth of a second of them a rest as long as they took.
//   message { file, size, mtimeMs, from, found, duration }
//     ->  { at, found } about once a second, so that a stopped look goes on from there
//     ->  { result } (brokenparts.js) | { changed: true } | { error }
"use strict";
const fs = require("fs");
const { lookThrough } = require("./brokenparts");

const WORK_MS = 100;
const SAY_MS = 1000;

const same = (st, m) => st.size === m.size && Math.abs(st.mtimeMs - m.mtimeMs) < 1;

const look = async (m, say) => {
  const fd = await fs.promises.open(m.file, "r");
  try {
    if (!same(await fd.stat(), m)) return { changed: true };
    let worked = 0;
    let said = Date.now();
    const read = async (at, length) => {
      if (worked >= WORK_MS) { await new Promise((r) => setTimeout(r, worked)); worked = 0; }
      const t = performance.now();
      const b = Buffer.allocUnsafe(length);
      let have = 0;
      try {
        while (have < length) {
          const { bytesRead } = await fd.read(b, have, length - have, at + have);
          if (!bytesRead) throw new Error("the file is shorter than it was");
          have += bytesRead;
        }
      } finally { worked += performance.now() - t; }
      return b;
    };
    const onAt = (at, found) => {
      if (Date.now() - said < SAY_MS) return;
      said = Date.now();
      say({ at, found });
    };
    const result = await lookThrough(read, m.size, { from: m.from, found: m.found, duration: m.duration, onAt });
    // (somebody is still writing it: what was found may be what is still to come)
    return same(await fs.promises.stat(m.file), m) ? { result } : { changed: true };
  } finally { await fd.close().catch(() => {}); }
};

process.on("message", async (m) => {
  const say = (x) => { try { process.send(x); } catch {} };
  say(await look(m, say).catch((e) => ({ error: String((e && e.message) || e) })));
});
process.on("disconnect", () => process.exit(0));
