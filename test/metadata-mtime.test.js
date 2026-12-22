// media/metadata.js needsProbe: a file REPLACED under the same name (a new
// date) needs a new probe — the old one (length, tracks, codecs) was kept for
// ever, because only the probe version was compared (server round, 2026-10-18).
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const metadata = require("../src/media/metadata");

test("needsProbe: no entry, an old probe version, or another date", () => {
  const p = "Z:/nowhere/needsprobe-test.mkv";
  const store = metadata._store.data;
  try {
    assert.equal(metadata.needsProbe(p), true, "never probed");
    store[p] = { v: 0, mtime: 100 };
    assert.equal(metadata.needsProbe(p, 100), true, "an old probe version");
    for (let v = 1; v < 100 && metadata.needsProbe(p, 100); v++) store[p] = { v, mtime: 100 }; // (the probe version in force)
    assert.equal(metadata.needsProbe(p), false, "no date given: as before");
    assert.equal(metadata.needsProbe(p, 100), false, "the same date");
    assert.equal(metadata.needsProbe(p, 200), true, "replaced: another date");
  } finally {
    delete store[p];
  }
});
