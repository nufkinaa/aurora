// A stream producer (a jit rendition, a TV offset copy) that is well AHEAD of its
// viewer steps down to the lowest CPU priority, and back up when the viewer comes
// near. When everybody presses Play at once, the copies running ahead would
// otherwise keep the CPU from the viewers still waiting for their FIRST segment (TV
// starts p95 7 to 13 s at 20 to 30 viewers).
//
// Windows only: on Linux / macOS raising a process again needs privileges, so one
// lowered could not be raised when its viewer caught up.
"use strict";
const os = require("os");

const LOW_AT = 6; // segments ahead of the reader (~36–60 s of film)
const BACK_AT = 3;
const deps = {
  platform: () => process.platform,
  get: (pid) => os.getPriority(pid),
  set: (pid, p) => os.setPriority(pid, p),
};

// holder: the run / job object (keeps its own state on it). → "low" | "back" | null
const step = (holder, pid, lead) => {
  if (!holder || !pid || deps.platform() !== "win32" || !Number.isFinite(lead)) return null;
  // held at the idle class for somebody's start (lib/startfirst.js): nothing
  // changes until it is let go (which puts back what leadLow says)
  if (holder.sfHeld) return null;
  if (!holder.leadLow && lead >= LOW_AT) {
    try {
      holder.leadPrio = deps.get(pid);
      deps.set(pid, os.constants.priority.PRIORITY_LOW);
      holder.leadLow = true;
      return "low";
    } catch { return null; }
  }
  if (holder.leadLow && lead < BACK_AT) {
    try {
      deps.set(pid, holder.leadPrio != null ? holder.leadPrio : os.constants.priority.PRIORITY_BELOW_NORMAL);
      holder.leadLow = false;
      return "back";
    } catch { return null; }
  }
  return null;
};

module.exports = { step, LOW_AT, BACK_AT, _deps: deps };
