// Which library files are being played RIGHT NOW: every request for a file's bytes
// stamps its library id here. A player that is playing asks again every few seconds,
// so a stamp younger than WINDOW_MS means "someone is on it" and the file is not
// deleted. In memory only, bounded: a restart ends every stream too.
const WINDOW_MS = 5 * 60 * 1000;
const MAX = 5000;

const seen = new Map(); // library id -> last request (ms)

const touch = (id, t = Date.now()) => {
  if (!id) return;
  const key = String(id);
  seen.delete(key); // re-insert: the Map's order is oldest-first
  seen.set(key, t);
  if (seen.size > MAX) seen.delete(seen.keys().next().value);
};

// When this id was last asked for, or 0.
const lastAt = (id) => seen.get(String(id || "")) || 0;

const streamingNow = (id, t = Date.now()) => {
  const at = lastAt(id);
  return at > 0 && t - at < WINDOW_MS;
};

module.exports = { touch, lastAt, streamingNow, WINDOW_MS, _internals: { seen } };
