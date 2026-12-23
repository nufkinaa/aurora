// The CPU priority of the work a viewer is waiting on (streams being copied or
// encoded). On Windows it runs a step below the server and can be raised again when
// the viewer needs it NOW (jit promote, leadprio).
//
// On Linux and macOS raising a process needs privileges the server usually does not
// have: once lowered, a stream would stay at nice 10 for the rest of the film, about
// a tenth of a busy core, and segments would be made slower than the film plays.
// There viewer work stays at normal: level with the server, still above the
// background work (media/cpuwork.js). Root may raise it, but not the root of a container:
// Docker leaves CAP_SYS_NICE out unless it is asked for, and an unprivileged one (LXC as
// Proxmox makes them, rootless Podman) has it for itself only, which the kernel does not count.
"use strict";
const fs = require("fs");
const os = require("os");

const deps = {
  platform: () => process.platform,
  uid: () => (typeof process.getuid === "function" ? process.getuid() : -1),
  status: () => { try { return fs.readFileSync("/proc/self/status", "utf8"); } catch { return ""; } },
  uidMap: () => { try { return fs.readFileSync("/proc/self/uid_map", "utf8"); } catch { return ""; } },
};
const CAP_SYS_NICE = 1n << 23n;
// Are its users somebody else's outside? (The machine's own: "0 0 4294967295".)
const mapped = () => /\d/.test(deps.uidMap()) && !/^\s*0\s+0\s+4294967295\s*$/.test(deps.uidMap());
// (macOS has no such lists: root may)
const rootMay = () => { const m = /^CapEff:\s*([0-9a-f]+)/m.exec(deps.status()); return !m || (BigInt(`0x${m[1]}`) & CAP_SYS_NICE) !== 0n; };

// May this process raise a child's priority back after lowering it?
const canRaise = () => deps.platform() === "win32" || (deps.uid() === 0 && rootMay() && !mapped());

// Where viewer work runs once it may yield.
const viewer = () => (canRaise() ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_NORMAL);

module.exports = { canRaise, viewer, _deps: deps };
