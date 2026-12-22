// The CPU priority of the work a viewer is waiting on (streams being copied or
// encoded). On Windows it runs a step below the server and can be raised again when
// the viewer needs it NOW (jit promote, leadprio).
//
// On Linux and macOS raising a process needs privileges the server usually does not
// have: once lowered, a stream would stay at nice 10 for the rest of the film, about
// a tenth of a busy core, and segments would be made slower than the film plays.
// There viewer work stays at normal: level with the server, still above the
// background work (media/cpuwork.js).
"use strict";
const os = require("os");

const deps = {
  platform: () => process.platform,
  uid: () => (typeof process.getuid === "function" ? process.getuid() : -1),
};

// May this process raise a child's priority back after lowering it?
const canRaise = () => deps.platform() === "win32" || deps.uid() === 0;

// Where viewer work runs once it may yield.
const viewer = () => (canRaise() ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_NORMAL);

module.exports = { canRaise, viewer, _deps: deps };
