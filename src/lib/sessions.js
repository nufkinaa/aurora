// Server-side sessions. A session belongs to a PROFILE (account = profile). Two
// transports: an HttpOnly cookie for browsers and a header (X-Session) for the TV
// app.
//   - the session id is 32 random bytes; only its sha256 is STORED, so a leaked
//     sessions.json cannot be replayed;
//   - sliding expiry; lastSeenAt is written at most every few minutes.
const crypto = require("crypto");
const path = require("path");
const config = require("../config");
const { JsonStore } = require("./jsonstore");

const store = new JsonStore(path.join(config.DATA_DIR, "sessions.json"), {});

const TTL_MS = 90 * 24 * 3600 * 1000; // sliding 90 days: household devices
// "Keep me signed in on this device" switched off: this visit only. The cookie goes
// with the browser (authz.setSessionCookie); this is for a browser that brings its
// cookies back, or is never closed.
const VISIT_MS = 12 * 3600 * 1000;
const lifeOf = (row) => (row.visit ? VISIT_MS : TTL_MS);
const TOUCH_EVERY_MS = 5 * 60 * 1000;
// A browser keeps its cookie for 90 days from when it was GIVEN: it is given again this
// often (authz.renewCookie), or a daily visitor is signed out on day 90.
const COOKIE_AGAIN_MS = 7 * 24 * 3600 * 1000;

const hash = (sid) => crypto.createHash("sha256").update(sid).digest("hex");
const keyOf = (sidOrKey) => (sidOrKey.length === 64 && store.data[sidOrKey] ? sidOrKey : hash(sidOrKey));

// `kind`: "web" | "phone" | "tv", what asked for it (authz.appKind).
// `via`: how the person proved who they are: "password", "google", "claim", "reset",
// "pair" (a TV handed a phone's sign-in), "unlock". Both decide whether this session
// may later change the password WITHOUT the old one (authz.trustedForReset).
// `visit`: see VISIT_MS. `unnamed`: the profile had no username yet (authz.sessionFor).
const create = (profileId, { device = null, ip = null, kind = null, via = null, visit = false, unnamed = false } = {}) => {
  const sid = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  store.data[hash(sid)] = {
    profileId,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + (visit ? VISIT_MS : TTL_MS),
    device,
    ip,
    ...(kind ? { kind } : {}),
    ...(via ? { via } : {}),
    ...(visit ? { visit: true } : {}),
    ...(unnamed ? { unnamed: true } : {}),
  };
  prune();
  store.save();
  return sid; // the caller hands this to the client; we never see it again
};

// The session row for a presented sid, or null. Slides the expiry.
const get = (sid) => {
  if (!sid || typeof sid !== "string" || sid.length !== 64) return null;
  const key = hash(sid);
  const row = store.data[key];
  if (!row) return null;
  const now = Date.now();
  if (row.expiresAt < now) {
    delete store.data[key];
    store.save();
    return null;
  }
  if (now - row.lastSeenAt > TOUCH_EVERY_MS) {
    row.lastSeenAt = now;
    // a signed-in device is connected (media/untouched.js)
    try { require("../media/untouched").seen(row.profileId, now); } catch {}
    row.expiresAt = now + lifeOf(row);
    store.save({ within: TOUCH_EVERY_MS }); // (all that a crash loses is this step of a 90-day window)
  }
  return { ...row, key };
};

// Is it time to give this browser its cookie again? (Asking says that it is done.)
const cookieDue = (sid) => {
  const row = store.data[hash(sid)];
  const now = Date.now();
  if (!row || row.visit || now - (row.cookieAt || row.createdAt) < COOKIE_AGAIN_MS) return false;
  row.cookieAt = now;
  store.save();
  return true;
};

// The unlock tokens a signed-in device was given (authz.tokenFor), in memory as the tokens
// themselves are: signed out from the list of devices, a TV must not go on with its token.
const held = new Map(); // key -> [tokens]
const holdToken = (sidOrKey, token) => {
  const key = keyOf(sidOrKey);
  if (store.data[key]) held.set(key, [...(held.get(key) || []), token]);
  return token;
};
const tokensOf = (key) => held.get(key) || [];

const revoke = (sidOrKey, { remember = false } = {}) => {
  const key = keyOf(sidOrKey);
  const existed = !!store.data[key];
  delete store.data[key];
  held.delete(key);
  if (remember) ended.set(key, Date.now());
  store.save();
  return existed;
};

// Sessions ended from elsewhere (Kick, Reset password, the list of devices), remembered for a while by their
// stored key (the sha256, never a usable id): outside sign-in mode "closed" a dead
// session looks like no session at all (see profiles.tokenEnded). RAM only.
const ended = new Map(); // key -> when
const ENDED_TTL = 30 * 24 * 3600 * 1000;
const ENDED_MAX = 2000;
const wasEnded = (sid) => {
  if (!sid || typeof sid !== "string" || sid.length !== 64) return false;
  const at = ended.get(hash(sid));
  return !!at && Date.now() - at < ENDED_TTL;
};

const revokeAllFor = (profileId, { remember = false } = {}) => {
  let n = 0;
  for (const [key, row] of Object.entries(store.data)) {
    if (row.profileId === profileId) {
      delete store.data[key];
      held.delete(key);
      if (remember) ended.set(key, Date.now());
      n++;
    }
  }
  if (ended.size > ENDED_MAX) {
    const cutoff = Date.now() - ENDED_TTL;
    for (const [k, at] of ended) {
      if (at < cutoff || ended.size > ENDED_MAX) ended.delete(k);
      else break; // insertion order: the rest are newer
    }
  }
  if (n) store.save();
  return n;
};

// A browser's session (one from before `kind` was kept is known by its browser).
const isWeb = (row) => (row.kind ? row.kind === "web" : !!(row.device && row.device.browser && row.device.browser !== "Other"));

// Every session of a profile but one (the device that just changed the
// password keeps its own); `web`: only the browsers'. -> how many ended.
const revokeAllExcept = (profileId, keepSid, { web = false } = {}) => {
  const keep = keepSid ? keyOf(keepSid) : null;
  let n = 0;
  for (const [key, row] of Object.entries(store.data)) {
    if (row.profileId === profileId && key !== keep && (!web || isWeb(row))) { delete store.data[key]; held.delete(key); ended.set(key, Date.now()); n++; }
  }
  if (n) store.save();
  return n;
};

// "Sessions on my account": safe rows only — the key is exposed as the
// revocation handle (it's the sha256, not the usable sid).
const listFor = (profileId) =>
  Object.entries(store.data)
    .filter(([, r]) => r.profileId === profileId && r.expiresAt > Date.now())
    .map(([key, r]) => ({
      key,
      visit: !!r.visit, // not kept: gone when the browser closes
      createdAt: r.createdAt,
      lastSeenAt: r.lastSeenAt,
      device: r.device,
      kind: r.kind || null,
      ip: r.ip,
    }))
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt);

const prune = () => {
  const now = Date.now();
  for (const [key, row] of Object.entries(store.data)) {
    if (row.expiresAt < now) { delete store.data[key]; held.delete(key); }
  }
};

module.exports = { create, get, cookieDue, holdToken, tokensOf, revoke, revokeAllFor, revokeAllExcept, wasEnded, listFor, _internals: { hash, store, TTL_MS, VISIT_MS, prune, ended } };
