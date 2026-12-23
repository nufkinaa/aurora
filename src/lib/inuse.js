// Which library files are being played RIGHT NOW: every request for a file's bytes
// stamps its library id here, and goes on stamping it while its answer is going out: a
// whole film can go over one request (a browser, the TV's player, a download for
// offline). So a stamp younger than WINDOW_MS means "someone is on it" and the file is
// not deleted. In memory only, bounded: a restart ends every stream too.
const WINDOW_MS = 5 * 60 * 1000;
const RENEW_MS = 30 * 1000;
const MAX = 5000;

const seen = new Map(); // library id -> last request (ms)

const touch = (id, t = Date.now()) => {
  if (!id) return;
  const key = String(id);
  seen.delete(key); // re-insert: the Map's order is oldest-first
  seen.set(key, t);
  if (seen.size > MAX) seen.delete(seen.keys().next().value);
};

// touch(), and again until the answer `res` has gone out or its client is gone.
const open = new Map(); // library id -> answers still going out
let timer = null;
const renew = () => { for (const id of open.keys()) touch(id); };
const hold = (id, res) => {
  if (!id) return;
  const key = String(id);
  touch(key);
  if (res.destroyed) return; // (gone while the route was still looking something up: no "close" comes any more)
  open.set(key, (open.get(key) || 0) + 1);
  if (!timer) { timer = setInterval(renew, RENEW_MS); timer.unref?.(); }
  res.once("close", () => {
    const n = open.get(key) - 1;
    if (n > 0) open.set(key, n); else open.delete(key);
    if (!open.size) { clearInterval(timer); timer = null; }
  });
};

// When this id was last asked for, or 0.
const lastAt = (id) => seen.get(String(id || "")) || 0;

const streamingNow = (id, t = Date.now()) => {
  const at = lastAt(id);
  return at > 0 && t - at < WINDOW_MS;
};

module.exports = { touch, hold, lastAt, streamingNow, WINDOW_MS, _internals: { seen } };
