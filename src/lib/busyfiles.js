// "Is something working on this file right now?" — the one question every
// removal asks besides "is somebody playing it" (lib/fileinuse.js).
//
// A part of the server that moves or rewrites library files (the drive mover)
// registers a question once: busyfiles.register((abs) => reason | null). The
// admin's delete suggestions never offer a busy file, and the deletes refuse one.
"use strict";
const providers = [];

// A question asked on every check: (absPath) => a reason (string) or null.
const register = (fn) => {
  if (typeof fn === "function" && !providers.includes(fn)) providers.push(fn);
  return () => { const i = providers.indexOf(fn); if (i >= 0) providers.splice(i, 1); };
};

// Why this file is busy, or null.
const busyWhy = (abs) => {
  if (!abs) return null;
  for (const fn of providers) {
    try { const r = fn(abs); if (r) return typeof r === "string" ? r : "being worked on"; } catch {}
  }
  return null;
};

module.exports = { register, busyWhy };
