// Helper processes that decode and fingerprint for introdetect.js
// (introprint-child.js), started when wanted and gone after a minute idle. Should a
// helper not start (or die), the read happens in this process instead.
//   read(file, start, length, { urgent }) -> { codes, valid } | null
"use strict";
const path = require("path");
const { fork } = require("child_process");
const config = require("../config");
const cpuwork = require("./cpuwork");
const introprint = require("./introprint");
const { decode } = require("./introprint-child");

const IDLE_MS = 60 * 1000;
const CHILD = path.join(__dirname, "introprint-child.js");

// Two lanes: the background one (up to cpuwork's intro slots, the lowest priority)
// and the urgent one, for somebody who pressed Play on an episode with no answer:
// one helper, one step below normal, level with the viewers' own encoders, so it is
// done in seconds.
const lanes = {
  background: { helpers: [], queue: [], max: () => { try { return cpuwork.background.introSlots(); } catch { return 1; } }, lower: (child) => cpuwork.background.lower(child, "intro-print") },
  urgent: { helpers: [], queue: [], max: () => 1, lower: (child) => { try { require("os").setPriority(child.pid, require("os").constants.priority.PRIORITY_BELOW_NORMAL); } catch {} } },
};
let seq = 0;
const pending = new Map(); // id -> { resolve, helper, retry }
let broken = false; // a helper could not be started: read in-process from now on

const toPrint = (m) => {
  if (!m || !m.codes || !m.valid) return null;
  const c = Buffer.from(m.codes);
  const v = Buffer.from(m.valid);
  const l = m.level ? Buffer.from(m.level) : null;
  return {
    codes: new Uint32Array(c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength - (c.byteLength % 4))),
    valid: new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)),
    ...(l ? { level: new Uint8Array(l.buffer.slice(l.byteOffset, l.byteOffset + l.byteLength)) } : {}),
  };
};

// an idle helper never keeps the server (or a test) alive; a busy one does
const hold = (h, on) => {
  try { if (h.child.channel) { if (on) h.child.channel.ref(); else h.child.channel.unref(); } } catch {}
};
const startHelper = (lane) => {
  const child = fork(CHILD, [], { serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true, execArgv: [] });
  try { lane.lower(child); } catch {}
  const h = { child, busy: false, idleTimer: null };
  child.on("message", (m) => {
    const p = m && pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    h.busy = false;
    hold(h, false);
    p.resolve(m.error ? null : toPrint(m));
    pump(lane);
  });
  const gone = () => {
    clearTimeout(h.idleTimer);
    const i = lane.helpers.indexOf(h);
    if (i >= 0) lane.helpers.splice(i, 1);
    for (const [id, p] of pending) if (p.helper === h) { pending.delete(id); p.retry(); }
    pump(lane);
  };
  child.on("exit", gone);
  // (one that never started; not a message that could not be sent)
  child.on("error", () => { if (!child.pid) broken = lane.helpers.length <= 1; gone(); });
  if (child.unref) child.unref();
  hold(h, false);
  lane.helpers.push(h);
  return h;
};

const pump = (lane) => {
  while (lane.queue.length) {
    let h = lane.helpers.find((x) => !x.busy);
    if (!h && lane.helpers.length < lane.max() && !broken) {
      try { h = startHelper(lane); } catch { broken = true; }
    }
    if (!h) break;
    const job = lane.queue.shift();
    h.busy = true;
    clearTimeout(h.idleTimer);
    h.idleTimer = null;
    const id = ++seq;
    pending.set(id, { resolve: job.resolve, helper: h, retry: () => job.local() });
    try {
      hold(h, true);
      h.child.send({ id, ...job.msg });
    } catch {
      pending.delete(id);
      h.busy = false;
      job.local();
    }
  }
  for (const h of lane.helpers) {
    if (h.busy || h.idleTimer) continue;
    h.idleTimer = setTimeout(() => {
      h.idleTimer = null;
      if (h.busy) return;
      // (off the list at once: a read in the moment before it is gone goes to another)
      lane.helpers.splice(lane.helpers.indexOf(h), 1);
      try { h.child.disconnect(); } catch {}
    }, IDLE_MS);
    if (h.idleTimer.unref) h.idleTimer.unref();
  }
  if (broken) while (lane.queue.length) lane.queue.shift().local();
};

// How long one decode may take. Nobody waits for the background's: a quarter of a large
// 4K episode is gigabytes, read beside five others at the lowest priority, often from a
// slow drive.
const timeoutFor = (length, urgent) => (urgent ? Math.max(60 * 1000, length * 100) : Math.max(10 * 60 * 1000, length * 1000));

// Without a helper: decode at the lowest priority, fingerprint cooperatively.
const readHere = async (file, start, length, timeoutMs) => {
  const pcm = await decode(config.FFMPEG, file, start, length, timeoutMs, (child) => { try { cpuwork.background.lower(child); } catch {} });
  return pcm && introprint.fingerprintAsync(pcm);
};

const read = (file, start, length, { urgent = false } = {}) =>
  new Promise((resolve) => {
    const timeoutMs = timeoutFor(length, urgent);
    const job = { msg: { file, start, length, ffmpeg: config.FFMPEG, timeoutMs }, resolve, local: () => readHere(file, start, length, timeoutMs).then(resolve) };
    if (broken) return job.local();
    const lane = urgent ? lanes.urgent : lanes.background;
    lane.queue.push(job);
    pump(lane);
  });

module.exports = { read, _internals: { readHere, lanes, broken: () => broken } };
