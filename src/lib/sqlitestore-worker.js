// The SQLite work that waits on the disk, off the event loop (lib/sqlitestore.js): the WAL
// brought to the disk, and into the main file (a checkpoint). Its own connection; the
// server's keeps writing meanwhile (WAL).
"use strict";
const fs = require("fs");
const path = require("path");
const { parentPort, workerData } = require("worker_threads");

const emit = process.emitWarning;
process.emitWarning = function (w, ...rest) {
  const msg = typeof w === "string" ? w : w && w.message;
  if (/SQLite is an experimental feature/i.test(String(msg || ""))) return;
  return emit.call(this, w, ...rest);
};
const { DatabaseSync } = require("node:sqlite");
process.emitWarning = emit;

const db = new DatabaseSync(workerData.file);
db.exec("PRAGMA busy_timeout = 5000");

// Is there less than `bytes` left on its disk? (Asked here: a disk can be slow to say.)
const littleRoom = (bytes) => { try { const s = fs.statfsSync(path.dirname(workerData.file)); return s.bavail * s.bsize < bytes; } catch { return false; } };
const sync = () => {
  const fd = fs.openSync(`${workerData.file}-wal`, "r+"); // (no lock of SQLite's is on this file: closing it lets go of none)
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
};

parentPort.on("message", (m) => {
  let { op } = m;
  if (op === "sync" && littleRoom(m.littleRoom)) op = "checkpoint";
  if (op === "sync") { try { sync(); return parentPort.postMessage({ id: m.id, ok: true }); } catch { op = "checkpoint"; } } // (which syncs it too)
  try {
    if (op === "checkpoint") {
      let r = db.prepare("PRAGMA wal_checkpoint(PASSIVE)").get();
      // (this one keeps the server from writing while it runs: with nothing left to carry over it is short)
      if (m.mode === "TRUNCATE") r = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
      parentPort.postMessage({ id: m.id, ok: true, r });
    } else {
      parentPort.postMessage({ id: m.id, ok: false, error: `unknown op ${op}` });
    }
  } catch (e) {
    parentPort.postMessage({ id: m.id, ok: false, error: (e && e.message) || String(e) });
  }
});
