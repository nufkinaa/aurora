// Code the apps' first requests load, read at a quiet moment after the start instead.
//
// The first request of several kinds loads a module on the spot, a synchronous read
// and compile that holds the event loop for every other client. Measured on a
// Windows PC with a slow disk: /api/me 64 ms, the first Home 22-277 ms, the first
// Calendar 181 ms, the first More like this ~100 ms. A Linux box with a warm page
// cache pays a fraction.
//
// These modules do nothing when loaded but define things (similar.js opens its cache
// file), so only WHEN the cost is paid changes. One per step, `gapMs` apart: one
// short pause at a time, never a burst.
"use strict";

const MODULES = [
  "../media/untouched", // GET /api/me
  "./internalpass", // the server reading its own pictures (blur-up)
  "../media/stills", // the first Home
  "./playprep", // the first title page
  "../media/similar", // More like this
  "../media/calendar", // the Calendar
];

const warm = ({ delayMs = 30 * 1000, gapMs = 250, modules = MODULES, load = require, onDone = null } = {}) => {
  let i = 0;
  const step = () => {
    if (i >= modules.length) { if (onDone) onDone(); return; }
    try { load(modules[i]); } catch {}
    i++;
    const t = setTimeout(step, gapMs);
    t.unref?.();
  };
  const t = setTimeout(step, delayMs);
  t.unref?.();
  return t;
};

module.exports = { warm, MODULES };
