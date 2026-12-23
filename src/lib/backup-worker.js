// The backups' work off the event loop (offLoop in lib/backup.js): one message, one call.
"use strict";
const { parentPort } = require("worker_threads");
const backup = require("./backup");

parentPort.on("message", async ({ id, op, args }) => {
  try { parentPort.postMessage({ id, value: await backup[op](...args) }); } catch (e) { parentPort.postMessage({ id, error: (e && e.message) || String(e) }); }
});
