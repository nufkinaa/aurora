// The admin's "Add a title" page sending a file in pieces (public/admin/add.js), on a line that
// is not what it was: the page runs here as it is written, with a made-up server.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const until = require("./support/until");

const MB = 1 << 20;
const answer = (status, body) => ({ status, ok: status < 300, json: async () => { if (!body) throw new SyntaxError("no JSON"); return body; } });

// One upload of `size` bytes. `onPiece({ at, bytes, n })` is the server: the answer to that piece.
// `clock` is what the page takes the time from; its waits pass at once and are noted in `waits`.
const page = async (size, onPiece) => {
  const seen = { pieces: [], waits: [], clock: 0 };
  const server = { received: 0 };
  const job = () => ({ id: "u1", kind: "file", status: "uploading", updatedAt: 1, parts: [{ name: "Film.mkv", size, received: server.received }] });
  class Fail extends Error {}
  const none = () => "";
  const core = {
    h: none, nm: none, raw: none, row: none, btn: none, words: none, section: none, toggle: none, track: none, icon: none, ask: none, bytes: none, dur: none, ago: none, Fail,
    toast: () => {}, pick: none,
    post: async () => ({ job: job() }),
    call: async (url, o = {}) => {
      if (o.method !== "PUT") return { job: job() };
      const piece = { at: Number(/offset=(\d+)/.exec(url)[1]), bytes: o.blob.size, n: seen.pieces.length };
      seen.pieces.push(piece);
      return onPiece(piece, server, seen);
    },
  };
  globalThis.__addPage = {
    core, addEventListener: () => {}, performance: { now: () => seen.clock },
    setTimeout: (fn, ms) => { seen.waits.push(ms); seen.clock += ms; setImmediate(fn); },
  };
  const src = fs.readFileSync(path.join(__dirname, "..", "public", "admin", "add.js"), "utf8")
    .replace(/^import (\{[^}]+\}) from "[^"]+";/gm, "const $1 = globalThis.__addPage.core;");
  const head = "const { addEventListener, performance, setTimeout } = globalThis.__addPage;\n";
  const mod = await import(`data:text/javascript,${encodeURIComponent(`${head}${src}\n// ${Math.random()}`)}`);
  const file = { name: "Film.mkv", size, slice: (a, b) => ({ size: b - a }) };
  const s = { ui: { items: [{ title: "Film", year: "", root: "0", lookup: true, show: false, video: file, subs: [] }] }, data: { jobs: [] }, live: false, draw() {} };
  await mod.default.add.on.go(null, s);
  return { seen, server };
};
const took = (seen, seconds) => { seen.clock += seconds * 1000; };

test("a line that gets slow in the middle of a big piece: smaller pieces from where it stopped, not an end", async () => {
  // (a fast start: the pieces grow to 32 MB; then the line falls to 1 Mbit/s and the server ends
  // the request after its two minutes, with 408, keeping what came: 15 MB)
  const { seen, server } = await page(200 * MB, (p, srv, seen) => {
    assert.equal(p.at, srv.received);
    if (srv.received < 88 * MB) { srv.received += p.bytes; took(seen, 2); return answer(200, { offset: srv.received }); }
    const secs = (p.bytes * 8) / 1e6;
    if (secs > 120) { srv.received += Math.floor(1e6 / 8) * 120; took(seen, 120); return answer(408, null); }
    srv.received += p.bytes;
    took(seen, secs);
    return answer(200, { offset: srv.received });
  });
  await until(() => server.received === 200 * MB, "the whole file on the server", 5000);
  assert.ok(seen.pieces.length < 100, `${seen.pieces.length} pieces`);
});

test("while the server still holds the piece that was cut off, the page waits: it does not send the next one over and over", async () => {
  // (the Wi-Fi went away for a moment: the server learns only at its time limit that the first one is dead)
  const { seen, server } = await page(24 * MB, (p, srv, seen) => {
    if (p.n === 0) { took(seen, 5); throw new Error("the line dropped"); }
    if (seen.clock < 120e3) { took(seen, 0.3); return answer(409, { error: "Another chunk of this upload is still arriving.", offset: srv.received }); }
    srv.received += p.bytes;
    took(seen, 2);
    return answer(200, { offset: srv.received });
  });
  await until(() => server.received === 24 * MB, "the whole file on the server", 5000);
  const sent = seen.pieces.reduce((n, p) => n + p.bytes, 0);
  assert.ok(sent < 24 * MB * 3, `${Math.round(sent / MB)} MB sent for a file of 24 MB`);
});
