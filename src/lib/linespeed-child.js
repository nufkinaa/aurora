// What the internet line can do, measured in a process of its own (lib/linespeed.js
// starts it), so that nobody's film waits for it:
//
//   node linespeed-child.js '{"url":"https://…"}'  -> one line of JSON:
//   { ok: true, down, up, bytes }                     Mbit/s, and what it cost
//   { ok: false, error }
//
// Several connections at once, first down (GET /__down?bytes=n), then up (POST /__up),
// `ms` each way and `most` bytes at most. The first `skip` ms do not count: a connection
// begins slowly. Sent is random bytes, and nothing about this server or its people.
//
// UP is counted by what the other side has answered for. What a program has handed over
// says little: megabytes of it can wait in the system, seconds of a slow line. So it goes
// in pieces of about a second, and each counts evenly over the time it took.
"use strict";
const crypto = require("crypto");

const DEFAULTS = { conns: 6, ms: 8000, skip: 2500, grace: 4000, most: 1e9 };
const STEP = 50; // ms: how finely time is kept
const HEADERS = { "User-Agent": "speed-test/1.0", Accept: "*/*" };
const PIECE = 256 * 1024;
const UP_FIRST = 64 * 1024;
const UP_MOST = 16 * 1024 * 1024;
const DOWN_FIRST = 10e6;
const DOWN_MOST = 50e6;

// Bytes over time -> Mbit/s between the slow start and the end.
const tally = () => {
  const steps = [];
  const put = (i, bytes) => { steps[i] = (steps[i] || 0) + bytes; };
  return {
    at: (t, bytes) => put(Math.floor(t / STEP), bytes),
    over: (from, to, bytes) => {
      const [a, b] = [Math.floor(from / STEP), Math.max(Math.floor(from / STEP), Math.floor(to / STEP))];
      for (let i = a; i <= b; i++) put(i, bytes / (b - a + 1));
    },
    // (over early, its bytes used up on a very fast line: less is left out)
    rate: (end, skip) => {
      const [a, b] = [Math.round(Math.min(skip, end * 0.4) / STEP), Math.floor(end / STEP)];
      let bytes = 0;
      for (let i = a; i < b; i++) bytes += steps[i] || 0;
      return b > a ? (bytes * 8) / ((b - a) * STEP * 1000) : 0;
    },
  };
};

const one = async (way, o) => {
  const web = require(o.url.startsWith("https:") ? "https" : "http");
  const agent = new web.Agent({ keepAlive: true, maxSockets: o.conns });
  const noise = way === "up" ? crypto.randomBytes(PIECE) : null;
  const kept = tally();
  const began = performance.now();
  const t = () => performance.now() - began;
  const open = new Set();
  let used = 0; // bytes asked for, also those still on their way
  let got = 0;
  let end = o.ms;
  let error = null;

  const ask = (size) => new Promise((resolve, reject) => {
    const from = t();
    const req = way === "down"
      ? web.request(`${o.url}/__down?bytes=${size}`, { agent, headers: HEADERS })
      : web.request(`${o.url}/__up`, { agent, method: "POST", headers: { ...HEADERS, "Content-Type": "application/octet-stream", "Content-Length": size } });
    open.add(req);
    req.on("close", () => open.delete(req));
    req.on("error", reject);
    req.on("response", (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(Object.assign(new Error(`status ${res.statusCode}`), { refused: true })); }
      res.on("data", (d) => { if (way === "down") { got += d.length; kept.at(t(), d.length); } });
      res.on("error", reject);
      res.on("end", () => { if (way === "up") { got += size; kept.over(from, t(), size); } resolve(t() - from); });
    });
    if (way === "down") return req.end();
    let left = size;
    const more = () => {
      while (left > 0 && !req.destroyed) {
        const n = Math.min(left, PIECE);
        left -= n;
        if (!req.write(n === PIECE ? noise : noise.subarray(0, n))) { req.once("drain", more); return; }
      }
      if (!req.destroyed) req.end();
    };
    more();
  });

  const connection = async () => {
    let size = way === "up" ? UP_FIRST : DOWN_FIRST;
    let tries = 0;
    while (t() < end) {
      if (used + size > o.most) { end = Math.min(end, t()); return; }
      used += size;
      try {
        const took = await ask(size);
        tries = 0;
        size = way === "up" ? Math.round(Math.max(UP_FIRST, Math.min(UP_MOST, size * 4, (size * 800) / Math.max(1, took))))
          : took < 1500 ? Math.min(DOWN_MOST, size * 2) : size;
      } catch (e) {
        if (t() >= end) return;
        error = e;
        // (refused: what comes after says nothing about the line)
        if (e.refused) { end = Math.min(end, t()); return; }
        if (++tries >= 3) return;
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  };
  // (what is on its way up when the time is over may still arrive: it counts for the part before)
  const stop = () => { for (const r of open) r.destroy(); };
  const timer = setTimeout(stop, o.ms + (way === "up" ? o.grace : 0));
  await Promise.all(Array.from({ length: o.conns }, connection));
  clearTimeout(timer);
  stop();
  agent.destroy();
  // (refused at the very beginning, or nothing came at all: that is no speed)
  if (!(got > 0) || (error && error.refused && end < o.skip)) throw error || new Error("no answer");
  return { mbps: Math.round(kept.rate(end, o.skip) * 10) / 10, bytes: got };
};

const measure = async (opts) => {
  const o = { ...DEFAULTS, ...opts };
  const down = await one("down", o);
  const up = await one("up", o);
  return { ok: true, down: down.mbps, up: up.mbps, bytes: down.bytes + up.bytes };
};

measure(JSON.parse(process.argv[2] || "{}"))
  .catch((e) => ({ ok: false, error: String((e && (e.code || e.message)) || e) }))
  .then((r) => { process.stdout.write(`${JSON.stringify(r)}\n`, () => process.exit(0)); });
