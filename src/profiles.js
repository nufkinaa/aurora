// Profiles with per-profile playback progress and watchlist, stored on the
// server so any device resumes where you left off.
const path = require("path");
const crypto = require("crypto");
const { promisify } = require("util");
const config = require("./config");
const scanner = require("./media/scanner");
const { JsonStore } = require("./lib/jsonstore");
// Imports that have to stay inside functions (circular), asked for once
// instead of on every call — lib/lazy.js has the why.
// (titleKeyOf runs per history row.)
const lazy = require("./lib/lazy");
const identityLib = lazy(require, "./media/identity");
const imdbLib = lazy(require, "./media/imdb");
const discoverLib = lazy(require, "./media/discover");
const continueRowLib = lazy(require, "./media/continuerow");
const introdetectLib = lazy(require, "./media/introdetect");
const skipsegmentsLib = lazy(require, "./media/skipsegments");

// profiles.json is written whole on every change except a playback tick;
// ticks go to the watch journal between full writes (lib/watchjournal.js has
// the whole story, and why).
let journal = null;
const store = new JsonStore(path.join(config.DATA_DIR, "profiles.json"), () => ({
  profiles: [
    { id: "default", name: "Watcher", color: "#e05f2c", avatar: "🍿" },
  ],
  state: {},
}), {
  digestOnLoad: true,
  prepare: () => (journal ? journal.upTo() : 0),
  afterWrite: (text, upTo) => { if (journal) journal.mainWritten(text, upTo); },
});

// Backfill for stores written before profile approval / access logging existed.
if (!Array.isArray(store.data.pending)) store.data.pending = [];
if (!store.data.access || typeof store.data.access !== "object") store.data.access = {};

const stateFor = (profileId) => {
  const s = store.data.state[profileId] || (store.data.state[profileId] = {});
  // Backfill keys so older profiles.json files gain new fields transparently.
  if (!s.progress) s.progress = {};
  if (!s.watchlist) s.watchlist = [];
  if (!s.ratings) s.ratings = {};          // itemKey (id or imdbId) -> 1..5
  if (!s.likedGenres) s.likedGenres = [];  // ["Action", ...]
  if (!s.streamItems) s.streamItems = {};  // torrent id -> play-item meta (for Continue Watching)
  if (!s.upNextDismissed) s.upNextDismissed = {}; // showId -> dismissed NEXT-episode id
  if (!s.titles) s.titles = {};            // title key (imdbId[:s:e]) -> shared history row
  return s;
};

// ---------- ghost states ----------
// Watch state kept under an id that is no profile (and no pending request):
// left by profiles deleted by older builds. Nothing reads it, but every full
// write of profiles.json carried it. At load it is MOVED — first written to
// data/profile-states-orphaned.json (kept, never deleted by Aurora; the
// backups take it like every other store), only then taken out of
// profiles.json — and said once. Returns how many were moved. Pure but for
// the file it writes (tests hand in their own).
const ORPHANS_FILE = path.join(config.DATA_DIR, "profile-states-orphaned.json");
const moveGhostStates = (data, file = ORPHANS_FILE, now = Date.now()) => {
  if (!data || !data.state || typeof data.state !== "object") return 0;
  const known = new Set([...(data.profiles || []).map((p) => p && p.id), ...(data.pending || []).map((r) => r && r.id)].filter(Boolean));
  const ghosts = Object.keys(data.state).filter((id) => !known.has(id));
  if (!ghosts.length) return 0;
  const { atomicWriteSync } = require("./lib/jsonstore");
  let kept = { v: 1, note: "Watch state of profiles that no longer exist, moved out of profiles.json. Aurora never reads or deletes this file.", states: {} };
  try {
    const old = JSON.parse(require("fs").readFileSync(file, "utf8"));
    if (old && old.v === 1 && old.states && typeof old.states === "object") kept = old;
  } catch {}
  for (const id of ghosts) {
    const list = Array.isArray(kept.states[id]) ? kept.states[id] : (kept.states[id] = []);
    list.push({ movedAt: now, state: data.state[id], ...(data.access && data.access[id] ? { access: data.access[id] } : {}) });
  }
  try {
    atomicWriteSync(file, JSON.stringify(kept, null, 1));
  } catch (e) {
    console.warn(`[profiles] ${ghosts.length} watch state(s) of deleted profiles stay in profiles.json: ${path.basename(file)} could not be written (${e.message})`);
    return 0;
  }
  for (const id of ghosts) {
    delete data.state[id];
    if (data.access) delete data.access[id];
  }
  console.log(`[profiles] moved the watch state of ${ghosts.length} profile(s) that no longer exist out of profiles.json, into ${path.basename(file)} (kept there)`);
  return ghosts.length;
};
// (moving ghost states aside is the SERVER's job at boot — bootMaintenance —
// never a side effect of loading this module: a test or a tool that loads it
// must not arm a write of the household's file; incident 2026-10-18)
const bootMaintenance = () => {
  if (store.safeMode) return;
  const moved = moveGhostStates(store.data);
  // kids profiles -> children mode, once (see migrateChildMode)
  let migrated = 0;
  try { migrated = migrateChildMode(store.data); } catch (e) { console.error("[children-mode] migration:", e.message); }
  if (moved || migrated) store.save();
};

{
  const { WatchJournal } = require("./lib/watchjournal");
  journal = new WatchJournal({
    main: store,
    dir: config.DATA_DIR,
    // a profile that is gone (or never was) gets nothing back from the journal
    stateOf: (pid) => (store.data.profiles.some((p) => p.id === pid) || (store.data.state && Object.prototype.hasOwnProperty.call(store.data.state, pid)) ? stateFor(pid) : null),
  });
  journal.boot();
  require("./lib/jsonstore").beforeFlushAll(() => journal.beforeShutdown());
}

// A watchlist entry is either a local library id (string) or a stream ref
// object {stream:true, imdbId, type, title, poster, year}. This key identifies
// either for dedupe/removal.
const entryKey = (entry) =>
  typeof entry === "string" ? entry : "disc:" + entry.imdbId;

// Two stored forms can denote ONE title: a library id, and a stream ref of
// the same film added from Discover before (or after) it was downloaded.
// sameIdentity makes membership checks and removal treat them as one; the
// shared identity matcher does the heavy lifting. `deps` is injectable so
// tests never touch the live store or the scanner.
const sameIdentity = (a, b, deps = null) => {
  if (entryKey(a) === entryKey(b)) return true;
  const str = typeof a === "string" ? a : typeof b === "string" ? b : null;
  const ref = a && typeof a === "object" ? a : b && typeof b === "object" ? b : null;
  if (!str || !ref) return false;
  const findLibrary =
    (deps && deps.findLibrary) ||
    ((r) => identityLib().findLibraryFor(r));
  const lib = findLibrary(ref);
  return !!lib && lib.id === str;
};

// The age limit on a stored profile: children mode on the account
// (`childMode: { maxAge, since }`), or — fail closed — the kids field of a
// profile written before children mode, which the boot migration turns into
// children mode (migrateChildMode below). null = not limited.
const limitOfRaw = (p) => {
  if (!p) return null;
  if (p.childMode && typeof p.childMode.maxAge === "number") return { maxAge: p.childMode.maxAge, since: p.childMode.since || 0 };
  if (p.kids && typeof p.kids.maxAge === "number") return { maxAge: p.kids.maxAge, since: 0 };
  return null;
};

// Public shape sent to clients — NEVER leaks the password hash/salt, just
// whether a password is set.
const pub = (p) => ({
  id: p.id,
  name: p.name,
  color: p.color,
  avatar: p.avatar,
  theme: p.theme || null, // appearance rides the profile across devices
  accent: p.accent || null,
  look: p.look === "legacy" ? "legacy" : "glass", // the glass design is the default; "legacy" is the classic one
  lookNoticeSeen: !!p.lookNoticeSeen, // the one-time "you can switch looks" note
  // A processed image under /avatars/, or null. Kept SEPARATE from `avatar`
  // (emoji): the TV renders `avatar` as literal text, so it stays the
  // universal fallback and never carries a path.
  avatarImage: p.avatarImage || null,
  rows: p.rows || null, // home-row order/visibility prefs (settings UI reads these)
  prefs: p.prefs || {}, // small per-profile switches (smartDownloads …)
  follows: (p.follows || []).map((f) => f.imdbId), // shows whose new episodes download by themselves
  hasPassword: !!p.passwordHash,
  locked: !!p.locked,
  // CHILDREN MODE (2026-11-11, docs/children-mode.md): the account's own
  // switch. `kids` is kept as its mirror — { maxAge } while children mode is
  // on — so the apps released before children mode (TV <= 5.9.4, phone
  // <= 1.1.x) treat the account as the kids profile they know: filtered,
  // badged, locked, a PIN to leave. null for everyone else.
  kids: limitOfRaw(p) ? { maxAge: limitOfRaw(p).maxAge } : null,
  childMode: limitOfRaw(p) ? { maxAge: limitOfRaw(p).maxAge, since: limitOfRaw(p).since || null } : null,
});

// ---------- sign-in identity (prompt 10: ACCOUNT = PROFILE) ----------
// elia's model, second iteration: there is no separate accounts layer. The
// profile IS the account — username, optional email, optional Google, and
// ONE password (the profile's own). "Claimed" = this profile can sign in.
const normUsername = (u) =>
  String(u || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 24);
const normEmail = (e) => String(e || "").trim().toLowerCase().slice(0, 80);
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

const byUsername = (username) => {
  const u = normUsername(username);
  return (u && store.data.profiles.find((p) => p.username === u)) || null;
};
const byEmail = (email) => {
  const e = normEmail(email);
  return (e && store.data.profiles.find((p) => p.email === e)) || null;
};
const byGoogleSub = (sub) =>
  (sub && store.data.profiles.find((p) => p.googleSub === sub)) || null;
const usernameTaken = (username) =>
  !!byUsername(username) ||
  store.data.pending.some((r) => r.username && r.username === normUsername(username));
const emailTaken = (email) => {
  const e = normEmail(email);
  return !!e && (!!byEmail(e) || store.data.pending.some((r) => r.email === e));
};
const isClaimed = (p) => !!(p && (p.username || p.googleSub));

// What /api/me and the login response call "the user" — the profile's
// sign-in identity. Sits beside pub(); hash/salt never leave here either.
const signinPub = (p) => ({
  id: p.id,
  profileId: p.id,
  username: p.username || null,
  name: p.name,
  email: p.email || null,
  hasGoogle: !!p.googleSub,
  claimed: isClaimed(p),
});

// Sign in with username OR email + the profile's password. Same dummy-hash
// trick as unlock: unknown identifiers still cost one scrypt, so timing
// doesn't reveal which usernames exist. An unclaimed or password-less
// profile can never log in.
const login = async (identifier, password) => {
  const p = byUsername(identifier) || byEmail(identifier);
  const ok =
    p && isClaimed(p) && p.passwordHash
      ? await verifyHash(password, p.passwordSalt, p.passwordHash)
      : (await hashPassword(String(password || "x")), false);
  if (!ok) return { error: "That username and password don't match. Check them, or reset your password.", code: "wrong" };
  if (p.locked) return { error: `that profile is locked — talk to ${config.ADMIN_NAME}` };
  return { ok: true, profileId: p.id, user: signinPub(p), profile: pub(p), mustReset: resetDue(p.id) };
};

// Can this profile still be claimed? Seeds the claim UI: a free suggested
// username, and whether a password already exists (then the claim never asks
// for one — the profile password IS the sign-in password).
const claimableFor = (profileId) => {
  const p = getRaw(profileId);
  if (!p || p.locked || isClaimed(p)) return null;
  let suggestion = normUsername(p.name) || `user${p.id.slice(0, 4)}`;
  for (let n = 2; usernameTaken(suggestion) && n < 50; n++) {
    suggestion = `${normUsername(p.name) || "user"}${n}`;
  }
  return { suggestedUsername: suggestion, hasPassword: !!p.passwordHash, name: p.name };
};

// The one-time claim: attach a username (+ optional email) to the profile,
// and set the password IF it doesn't have one yet. Only possible while the
// profile is unclaimed — afterwards changes go through the signed-in paths.
const claimSignin = async ({ profileId, username, email, password }) => {
  const p = getRaw(profileId);
  if (!p) return { error: "no such profile" };
  if (p.locked) return { error: "that profile is locked" };
  if (isClaimed(p)) return { error: "this profile is already set up — sign in instead", claimed: true };
  const uname = normUsername(username);
  if (uname.length < 2) return { error: "pick a username (letters/numbers, 2+ chars)" };
  if (usernameTaken(uname)) return { error: "that username is taken" };
  const e = normEmail(email);
  if (e && !validEmail(e)) return { error: "that email doesn't look right" };
  if (e && emailTaken(e)) return { error: "that email is already in use" };
  if (!p.passwordHash) {
    const bad = require("./lib/passrules").check(password);
    if (bad) return bad;
    const { salt, hash } = await hashPassword(String(password));
    p.passwordHash = hash;
    p.passwordSalt = salt;
    delete p.mustReset; // a password picked just now is what a reset asks for (as in setPassword)
    delete p.mustSetPassword;
  }
  p.username = uname;
  if (e) p.email = e;
  p.claimedAt = Date.now();
  store.save();
  return { ok: true, profileId: p.id, user: signinPub(p), profile: pub(p), mustReset: resetDue(p.id) };
};

const linkGoogle = (profileId, sub) => {
  const p = getRaw(profileId);
  if (!p) return { error: "not found" };
  p.googleSub = sub;
  if (!p.claimedAt) p.claimedAt = Date.now();
  store.save();
  return { ok: true, user: signinPub(p) };
};

const setEmail = (profileId, email) => {
  const p = getRaw(profileId);
  if (!p) return { error: "not found" };
  const e = normEmail(email);
  if (e && !validEmail(e)) return { error: "that email doesn't look right" };
  if (e && emailTaken(e) && byEmail(e) !== p) return { error: "that email is already in use" };
  if (e) p.email = e;
  else delete p.email;
  store.save();
  return { ok: true, user: signinPub(p) };
};

// Admin knob: hand a profile a fresh password without knowing the old one
// (someone forgot theirs; a passwordless profile needs one before Closed).
// Live unlock tokens die with the old password, same as setPassword.
const adminSetPassword = async (profileId, newPassword) => {
  const p = getRaw(profileId);
  if (!p) return { error: "not found" };
  const { salt, hash } = await hashPassword(String(newPassword));
  p.passwordHash = hash;
  p.passwordSalt = salt;
  delete p.mustReset;
  delete p.mustSetPassword;
  for (const [t, pid] of tokens) if (pid === profileId) tokens.delete(t);
  store.save();
  return { ok: true };
};
// (auth-round) A password set without the current one, after the person
// proved who they are another way (a reset token, a trusted signed-in device:
// routes/auth.js decides that, never this). The same as the admin's knob.
const resetPassword = (profileId, newPassword) => adminSetPassword(profileId, newPassword);

// (auth-round) A profile that signs in with Google ONLY owes a password: the
// next Google sign-in sets this, and from then on its credentials are
// restricted ones until a password is saved (resetDue below, lib/resetgate.js)
// — elia: signing up with Google without a password "is not good at all".
// Not for a kids profile (it could not meet it) or one that has a password.
const requirePasswordSetup = (id) => {
  const p = getRaw(id);
  if (!p || p.passwordHash || limitOfRaw(p)) return false;
  if (!p.mustSetPassword) { p.mustSetPassword = true; store.save(); }
  return true;
};
// Is the password that is due a FIRST one (no password yet)?
const setupDue = (id) => {
  const p = getRaw(id);
  return !!(p && p.mustSetPassword && !p.passwordHash && !limitOfRaw(p));
};

// The admin panel's per-profile sign-in roster.
const signinList = () =>
  store.data.profiles.map((p) => ({
    ...signinPub(p),
    avatar: p.avatar,
    color: p.color,
    hasPassword: !!p.passwordHash,
    locked: !!p.locked,
    mustReset: resetDue(p.id),
    passwordSetup: setupDue(p.id),
    claimedAt: p.claimedAt || null,
  }));

const list = () => store.data.profiles;          // internal (raw)
const publicList = () => store.data.profiles.map(pub);
const getRaw = (id) => store.data.profiles.find((x) => x.id === id) || null;
const exists = (id) => !!getRaw(id);
const isProtected = (id) => !!getRaw(id)?.passwordHash;
const isLocked = (id) => !!getRaw(id)?.locked;

// ---------- password hashing (scrypt) + unlock tokens ----------
// A casual household lock, not hardened auth: passwords are salted+hashed so
// they're never stored in the clear, and access to a protected profile's data
// requires a short-lived token issued on unlock. Tokens live in memory only,
// so a server restart simply requires re-entering the password.
// scrypt is deliberately expensive: measured 78ms per call on this machine.
// scryptSync spends all of that ON THE EVENT LOOP, so every profile unlock or
// creation froze the whole server for ~78ms — every other viewer's stream
// requests, websocket traffic and API calls included. The async form does the
// same work on libuv's threadpool instead, leaving the loop free.
const scrypt = promisify(crypto.scrypt);

const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = (await scrypt(password, salt, 64)).toString("hex");
  return { salt, hash };
};
const verifyHash = async (password, salt, hash) => {
  if (!salt || !hash) return false;
  const test = await scrypt(String(password), salt, 64);
  const b = Buffer.from(hash, "hex");
  // Constant-time compare, as before — never a plain === on secrets.
  return test.length === b.length && crypto.timingSafeEqual(test, b);
};

const tokens = new Map(); // token -> profileId
// A token issued to a KIDS profile says so in its own text: "kid.<id>.<hex>".
// Tokens live in RAM, so after a restart a stored one resolves to nothing —
// and "nothing" used to mean "not a kids request": a TV or tab that kept
// going on its old token got the unfiltered library until the profile was
// entered again (found 2026-10-08). The prefix lets the kids gate still read
// WHICH profile a dead token was for (kidsTokenProfile). It proves nothing
// and opens nothing — tokenValid still wants the live entry — it only ever
// keeps a request filtered.
const issueToken = (id) => {
  const rand = crypto.randomBytes(24).toString("hex");
  const t = kidsOf(id) ? `kid.${id}.${rand}` : rand;
  tokens.set(t, id);
  return t;
};
const tokenValid = (id, token) => !!token && tokens.get(token) === id;
// Tokens the ADMIN ended (People → Kick, Reset password), remembered for a
// while after they died. A dead token is otherwise just "no token", and in
// sign-in modes "open" and "transition" a request with no token is a
// visitor's: a TV whose profile had been signed out went on showing Home,
// minus the personal rows. A request that still presents one of these is
// told to sign in again (lib/resetgate.js). RAM only, like the tokens.
const endedTokens = new Map(); // token -> when it was ended
const ENDED_TTL = 30 * 24 * 3600 * 1000;
const ENDED_MAX = 2000;
const rememberEnded = (token) => {
  endedTokens.set(token, Date.now());
  if (endedTokens.size > ENDED_MAX) {
    const cutoff = Date.now() - ENDED_TTL;
    for (const [t, at] of endedTokens) {
      if (at < cutoff || endedTokens.size > ENDED_MAX) endedTokens.delete(t);
      else break; // a Map keeps insertion order: the rest are newer
    }
  }
};
const tokenEnded = (token) => {
  const at = token ? endedTokens.get(String(token)) : null;
  return !!at && Date.now() - at < ENDED_TTL;
};
// One token, ended by the device that holds it (its own sign-out).
const revokeToken = (token) => (token ? tokens.delete(String(token)) : false);
// Which profile an unlock token belongs to (null for an unknown one) — the
// kids gate reads it to know who is asking on routes that name no profile.
const tokenProfile = (token) => (token && tokens.get(String(token))) || null;
// The kids profile a token was issued to, read off the token itself — alive
// or dead. Null for any other token, and for a profile that is no longer a
// kids one.
const kidsTokenProfile = (token) => {
  const m = /^kid\.([\w-]{1,40})\.[a-f0-9]{48}$/.exec(String(token || ""));
  return m && kidsOf(m[1]) ? m[1] : null;
};

// ---------- kids profiles + the household PIN ----------
// `kids: { maxAge }` on a profile turns the age-rating gate on for it
// (lib/kids.js has the rules, routes/api.js the gate). It is NOT one of the
// fields update() accepts: the profile's own password must not be enough to
// switch it off — only the household PIN (routes/profiles.js) or the admin
// (routes/admin.js) reach setKids.
const kidsRules = require("./lib/kids");
// { maxAge } while the profile is limited (children mode, or a kids profile
// not migrated yet), else null. EVERY age check on the server reads this —
// the gate, remarks, Wrapped, household, group pick, sign-in rules.
const kidsOf = (id) => {
  const k = limitOfRaw(getRaw(id));
  return k ? { maxAge: k.maxAge } : null;
};
// When children mode began on the account (ms; 0 for an old kids profile).
const childSince = (id) => {
  const k = limitOfRaw(getRaw(id));
  return k ? k.since || 0 : 0;
};
// Is any account limited? (the gate's one array scan per request)
const anyLimited = () => store.data.profiles.some((p) => !!limitOfRaw(p));
// The old name, kept for the admin route and the pre-children-mode app route:
// it switches CHILDREN MODE now (and drops any old kids field).
const setKids = (id, value) => {
  const p = getRaw(id);
  if (!p) return { error: "not found" };
  const clean = kidsRules.cleanKids(value);
  if (clean === undefined) {
    return { error: `kids must be null or { maxAge: one of ${kidsRules.AGES.join(", ")} }` };
  }
  return setChildMode(id, clean ? clean.maxAge : null);
};

// ---------- children mode (2026-11-11, docs/children-mode.md) ----------
// Per ACCOUNT (account = profile): `childMode: { maxAge, since }` while on,
// and the account's passcode `childPass: { salt, hash, setAt, from? }` —
// scrypt like a password, never in clear, never logged, and KEPT when
// children mode goes off: the parent chose it once, it is not asked again.
// Like the old kids field, neither is one of the fields update() accepts.
const childModeOf = (id) => {
  const p = getRaw(id);
  const k = limitOfRaw(p);
  return k ? { maxAge: k.maxAge, since: k.since || null, migrated: !!(p.childMode && p.childMode.migrated) } : null;
};
const childPassSet = (id) => {
  const p = getRaw(id);
  return !!(p && p.childPass && p.childPass.hash);
};
// On (maxAge: one of AGES) or off (null). `since` moves only when it goes
// from off to on: lowering or raising the age while on is the same stretch.
const setChildMode = (id, maxAge) => {
  const p = getRaw(id);
  if (!p) return { error: "not found" };
  if (maxAge === null) {
    delete p.childMode;
    delete p.kids;
  } else {
    if (!kidsRules.AGES.includes(maxAge)) return { error: `the age is one of ${kidsRules.AGES.join(", ")}` };
    const was = limitOfRaw(p);
    // (0 for a kids profile carried over by the migration: it has been on
    // since before there was a "since", and its devices' locks stand)
    const since = was ? was.since || 0 : Date.now();
    p.childMode = { maxAge, since, ...(p.childMode && p.childMode.migrated ? { migrated: true, migratedAt: p.childMode.migratedAt } : {}) };
    delete p.kids;
  }
  store.save();
  return { ok: true, profile: pub(p) };
};
const setChildPass = async (id, code) => {
  const p = getRaw(id);
  if (!p) return { error: "not found" };
  if (!kidsRules.validPin(code)) return { error: "The passcode is 4 to 6 digits." };
  const { salt, hash } = await hashPassword(code);
  p.childPass = { salt, hash, setAt: Date.now() };
  store.save();
  return { ok: true };
};
// The passcode gone. Children mode can't stand without one (nobody could
// leave it), so it goes off with it: the admin's "Clear passcode" and the
// account's own "Forgot the passcode?" both end here.
const clearChildPass = (id) => {
  const p = getRaw(id);
  if (!p) return { error: "not found" };
  delete p.childPass;
  delete p.childMode;
  delete p.kids;
  store.save();
  return { ok: true, profile: pub(p) };
};
// Is this the account's passcode? A profile still carrying the OLD kids
// field (not migrated yet) answers to the household PIN, as it did. No
// passcode: always false, after the same scrypt (timing says nothing).
const verifyChildPass = async (id, code) => {
  const p = getRaw(id);
  if (p && p.childPass && p.childPass.hash && kidsRules.validPin(code)) {
    return verifyHash(code, p.childPass.salt, p.childPass.hash);
  }
  if (p && !(p.childPass && p.childPass.hash) && p.kids && typeof p.kids.maxAge === "number") return verifyKidsPin(code);
  await hashPassword("0000");
  return false;
};
// An account in children mode with no passcode of its own gets a copy of
// the household PIN (when one is set) — what the migration does, for the
// admin routes from before children mode. True when it got one.
const copyHouseholdPin = (id) => {
  const p = getRaw(id);
  const pin = store.data.kidsPin;
  if (!p || (p.childPass && p.childPass.hash) || !pin || !pin.hash) return false;
  p.childPass = { salt: pin.salt, hash: pin.hash, setAt: Date.now(), from: "household-pin" };
  store.save();
  return true;
};
// Does anything still lean on the household PIN? A passcode the migration
// copied from it and nobody has changed since, or a kids profile not
// migrated yet. Until neither is left the admin page does not offer to
// remove the PIN (it is never removed by itself).
const householdPinNeeded = () =>
  store.data.profiles.some((p) => (p.kids && typeof p.kids.maxAge === "number") ||
    (p.childPass && p.childPass.from === "household-pin"));

// THE MIGRATION (runs at boot, bootMaintenance): every kids profile becomes
// a normal account with children mode ON at its old limit, its passcode a
// copy of the household PIN's hash (the same digits open it — nothing opens
// up for a child). The whole of profiles.json is copied aside first
// (`profiles.pre-children-mode-<ms>.json`, kept, never deleted by Aurora),
// and `migrations.childMode` records each run. scripts/children-mode-undo.js
// turns a run back. Returns how many profiles it changed; with nothing left
// to change it does nothing at all — so it runs once. Pure but for the
// backup file.
const migrateChildMode = (data, { dir = config.DATA_DIR, now = Date.now(), log = console.log } = {}) => {
  if (!data || !Array.isArray(data.profiles)) return 0;
  const isOld = (p) => p && p.kids && typeof p.kids.maxAge === "number";
  const legacy = data.profiles.filter((p) => isOld(p) && !(p.childMode && typeof p.childMode.maxAge === "number"));
  const leftover = data.profiles.filter((p) => p && p.kids !== undefined && !legacy.includes(p));
  if (!legacy.length && !leftover.length) return 0;
  const file = path.join(dir, `profiles.pre-children-mode-${now}.json`);
  try {
    require("./lib/jsonstore").atomicWriteSync(file, JSON.stringify(data, null, 1));
  } catch (e) {
    // no backup, no migration: the kids profiles stay as they are — and as
    // strict (kidsOf still reads the old field)
    console.warn(`[children-mode] migration skipped: the backup ${path.basename(file)} could not be written (${e.message})`);
    return 0;
  }
  const pin = data.kidsPin && data.kidsPin.hash ? data.kidsPin : null;
  const done = [];
  for (const p of legacy) {
    // since 0: on since before children mode existed — the devices locked
    // to it stay locked (lib/kids.js resolveKids reads locks against since)
    p.childMode = { maxAge: p.kids.maxAge, since: 0, migrated: true, migratedAt: now };
    if (!(p.childPass && p.childPass.hash) && pin) p.childPass = { salt: pin.salt, hash: pin.hash, setAt: now, from: "household-pin" };
    delete p.kids;
    done.push({ id: p.id, maxAge: p.childMode.maxAge, passcode: !!(p.childPass && p.childPass.hash) });
  }
  // (an old kids field next to children mode, or a null one: a leftover;
  // children mode keeps the stricter of the two ages)
  for (const p of leftover) {
    if (isOld(p) && p.childMode && p.kids.maxAge < p.childMode.maxAge) p.childMode.maxAge = p.kids.maxAge;
    delete p.kids;
  }
  const m = data.migrations && typeof data.migrations === "object" ? data.migrations : (data.migrations = {});
  const runs = Array.isArray(m.childMode) ? m.childMode : (m.childMode = []);
  runs.push({ at: now, backup: path.basename(file), profiles: done });
  log(`[children-mode] migrated ${done.length} kids profile(s) to children mode` +
    (done.length ? ` (${done.map((d) => `${d.id} at ${d.maxAge}+${d.passcode ? "" : ", no passcode"}`).join("; ")})` : "") +
    `; backup ${path.basename(file)}`);
  return done.length + leftover.length;
};

// ONE PIN for the household, 4–6 digits, kept the way passwords are: salted
// scrypt, never in clear, never logged. It guards switching kids mode on or
// off from the app and leaving a kids profile.
const kidsPinSet = () => !!(store.data.kidsPin && store.data.kidsPin.hash);
const setKidsPin = async (pin) => {
  if (!kidsRules.validPin(pin)) return { error: "The PIN is 4 to 6 digits." };
  const { salt, hash } = await hashPassword(pin);
  store.data.kidsPin = { salt, hash, setAt: Date.now() };
  // (children mode: a migrated account whose passcode is still the copy of
  // the household PIN follows the change — the same digits keep opening it)
  for (const p of store.data.profiles) {
    if (p.childPass && p.childPass.from === "household-pin") p.childPass = { salt, hash, setAt: Date.now(), from: "household-pin" };
  }
  store.save();
  return { ok: true };
};
const clearKidsPin = () => {
  delete store.data.kidsPin;
  store.save();
  return { ok: true };
};
// THE PIN ALSO STANDS IN FOR A MISSING PASSWORD (2026-10-08). Once the house
// has a PIN and a kids profile, a grown-up's profile with NO password is the
// obvious way round both: one tap at the wall and the child is in it. From
// then on such a profile opens with the household PIN (routes/profiles.js
// asks for it wherever an unlock token is handed out). Kids profiles and
// password-protected ones are untouched; with no PIN or no kids profile,
// nothing changes for anyone.
const kidsGuard = () => kidsPinSet() && store.data.profiles.some((p) => !!limitOfRaw(p));
const needsKidsPin = (id) => {
  if (!kidsGuard()) return false;
  const p = getRaw(id);
  return !!p && !p.passwordHash && !limitOfRaw(p);
};

// With no PIN set there is nothing to match: always false (the routes decide
// what an unset PIN means; this never "passes by default"). A wrong-shaped
// guess still costs one scrypt, so timing says nothing about the PIN.
const verifyKidsPin = async (pin) => {
  const k = store.data.kidsPin;
  if (!k || !k.hash || !kidsRules.validPin(pin)) {
    await hashPassword("0000");
    return false;
  }
  return verifyHash(pin, k.salt, k.hash);
};

// Verify a password and, on success, hand back an access token. Profiles with
// no password unlock freely. An admin-locked profile never unlocks — not even
// with the right password.
// (auth-round) Is this the profile's current password? No token, no side effect.
const checkPassword = async (id, password) => {
  const p = getRaw(id);
  return !!(p && p.passwordHash && (await verifyHash(password, p.passwordSalt, p.passwordHash)));
};

const unlock = async (id, password) => {
  const p = getRaw(id);
  if (!p) return { error: "not found" };
  if (p.locked) return { error: "locked by admin" };
  // (auth-round: a Google-only profile asked for a first password stays asked here too)
  if (!p.passwordHash) return { ok: true, token: issueToken(id), mustReset: resetDue(id), ...(setupDue(id) ? { passwordSetup: true } : {}) };
  if (!(await verifyHash(password, p.passwordSalt, p.passwordHash))) {
    return { error: "wrong password" };
  }
  return { ok: true, token: issueToken(id), mustReset: resetDue(id) };
};

// Admin lockdown: a locked profile can't be entered, unlocked, edited, or used
// for any per-profile data until an admin unlocks it. Locking revokes every
// live session token immediately.
const setLocked = (id, locked) => {
  const p = getRaw(id);
  if (!p) return null;
  if (locked) {
    p.locked = true;
    for (const [t, pid] of tokens) if (pid === id) tokens.delete(t);
  } else {
    delete p.locked;
  }
  store.save();
  return pub(p);
};

// Admin: a new password is REQUIRED (People → "Reset password"). From the
// moment the flag is set the profile's sessions and unlock tokens are
// RESTRICTED credentials: the current password still signs in — that is how
// the person proves who they are — but what it yields opens nothing except
// the route that saves a new password (lib/resetgate.js has the rule and the
// list). Saving one clears the flag (setPassword), as does the admin choosing
// a password for them (adminSetPassword).
//
// "Reset" means THE PROFILE'S PASSWORD and nothing else. A profile with no
// password — one that signs in with Google only, or one that opens freely or
// with the household PIN — has nothing to reset: the flag is not set and the
// answer says so (`noPassword`); routes/admin.js still signs it out
// everywhere. The household PIN is a different secret (setKidsPin) and is
// never touched from here.
//
// A KIDS profile is not asked either (`kidsProfile`), password or not: a
// child may not change the profile's password — that is the kids rule
// (lib/kids.js refuses it from inside a kids profile, so a child cannot lock
// the family out) — and a requirement nobody is allowed to meet would shut
// the profile for good. A grown-up gives a kids profile its new password:
// the admin's "Set password". It is signed out everywhere all the same.
const setMustReset = (id, on) => {
  const p = getRaw(id);
  if (!p) return null;
  if (on && !p.passwordHash) return { ...pub(p), noPassword: true };
  if (on && kidsOf(id)) return { ...pub(p), kidsProfile: true };
  if (on) {
    p.mustReset = true;
    // every unlock of the profile ends with the request (and is remembered as
    // ended by the admin — see tokenEnded). Withdrawing ends nothing: what
    // was opened meanwhile was opened with the right password.
    revokeTokensFor(id, { remember: true });
  } else {
    delete p.mustReset;
  }
  store.save();
  return pub(p);
};
// Is a new password due on this profile? Only a profile that HAS a password
// can owe one (a flag left on a password-less profile by an older build means
// nothing) — and never a kids profile, which could not meet it (above): one
// that is made a kids profile while a reset is pending stops owing it.
const resetDue = (id) => {
  const p = getRaw(id);
  if (!p || limitOfRaw(p)) return false;
  // (auth-round) or a first password, owed by a Google-only profile
  return !!((p.mustReset && p.passwordHash) || (p.mustSetPassword && !p.passwordHash));
};
// Admin "kick": every unlock token of this profile, gone. (Sign-in sessions
// are lib/sessions' business; routes/admin.js revokes both.) `remember`:
// a request that still shows one of them is told to sign in again.
const revokeTokensFor = (id, { remember = false } = {}) => {
  for (const [t, pid] of tokens) {
    if (pid !== id) continue;
    tokens.delete(t);
    if (remember) rememberEnded(t);
  }
};

// Followed shows: [{imdbId, title, at}] on the profile. `at` is when the
// follow began — media/follows.js only fetches episodes that aired after it.
const MAX_FOLLOWS = 60;
const followsOf = (id) => (getRaw(id) || {}).follows || [];
const setFollow = (id, imdbId, on, title) => {
  const p = getRaw(id);
  if (!p) return { error: "not found" };
  if (!/^tt\d{5,10}$/.test(String(imdbId || ""))) return { error: "bad title id" };
  const list = (p.follows || []).filter((f) => f.imdbId !== imdbId);
  if (on) {
    if (list.length >= MAX_FOLLOWS) return { error: `following ${MAX_FOLLOWS} shows already` };
    list.push({ imdbId, title: String(title || "").slice(0, 120), at: Date.now() });
  }
  p.follows = list;
  bumpSignals(id); // a follow is a taste signal (recs/person.js)
  store.save();
  return { ok: true, follows: list.map((f) => f.imdbId) };
};

// Recent searches: the profile's own, kept here (not in a browser's storage)
// so the phone, the laptop and the TV show the same list. Newest first, one
// entry per query whatever its capitals, 12 at most.
const MAX_SEARCHES = 12;
const cleanSearch = (q) => String(q == null ? "" : q).replace(/\s+/g, " ").trim().slice(0, 80);
// The pure halves, over one profile's state (pinned in test/search-recents.test.js).
const noteSearch = (s, q, now = Date.now()) => {
  const clean = cleanSearch(q);
  if (clean.length < 2) return false;
  const list = (Array.isArray(s.searches) ? s.searches : []).filter((x) => x.q.toLowerCase() !== clean.toLowerCase());
  // "dun" then "dune": the longer one replaces what was typed on the way to it
  const top = list[0];
  if (top && clean.toLowerCase().startsWith(top.q.toLowerCase()) && now - (top.at || 0) < 60000) list.shift();
  list.unshift({ q: clean, at: now });
  s.searches = list.slice(0, MAX_SEARCHES);
  return true;
};
// One query, or (q null) the whole list.
const dropSearch = (s, q) => {
  const clean = q == null ? null : cleanSearch(q).toLowerCase();
  s.searches = clean == null ? [] : (Array.isArray(s.searches) ? s.searches : []).filter((x) => x.q.toLowerCase() !== clean);
};
const searchesOf = (id) => {
  if (!getRaw(id)) return [];
  const s = stateFor(id);
  return (Array.isArray(s.searches) ? s.searches : []).map((x) => x.q);
};
const addSearch = (id, q) => {
  if (getRaw(id) && noteSearch(stateFor(id), q)) store.save();
  return searchesOf(id);
};
const removeSearch = (id, q) => {
  if (!getRaw(id)) return [];
  dropSearch(stateFor(id), q);
  store.save();
  return searchesOf(id);
};

// Set, change, or remove (empty newPassword) a profile's password. Changing or
// removing an existing password requires the current one.
const setPassword = async (id, newPassword, currentPassword) => {
  const p = getRaw(id);
  if (!p) return { error: "not found" };
  if (p.passwordHash && !(await verifyHash(currentPassword, p.passwordSalt, p.passwordHash))) {
    return { error: "wrong password" };
  }
  // A forced reset asks for a NEW password: not none, and not the old one
  // typed again (the old one may be the very thing that leaked).
  if (resetDue(id)) {
    if (!newPassword) return { error: "Choose a password. This profile can't be used without one now.", code: "needed", field: "newPassword" };
    if (await verifyHash(String(newPassword), p.passwordSalt, p.passwordHash)) {
      return { error: "That's the old password. Choose a different one.", code: "same", field: "newPassword" };
    }
  }
  if (!newPassword) {
    // A claimed profile's password IS its sign-in credential — removing it
    // would brick the login forever (claiming is one-time, and login refuses
    // password-less profiles). Change it, don't delete it.
    if (isClaimed(p)) {
      return { error: "this password is your sign-in now — you can change it, but not remove it" };
    }
    delete p.passwordHash;
    delete p.passwordSalt;
  } else {
    const { salt, hash } = await hashPassword(String(newPassword));
    p.passwordHash = hash;
    p.passwordSalt = salt;
    delete p.mustReset; // a fresh password is what the reset asked for
    delete p.mustSetPassword;
    for (const [t, pid] of tokens) if (pid === id) tokens.delete(t); // invalidate old sessions
  }
  store.save();
  return { ok: true };
};

// ---------- new-profile requests (admin approval) ----------
// A stranger on the LAN can reach the profile gate, so "add profile" is a
// REQUEST, not a creation: nothing enters `profiles` until an admin approves it.
// The password is hashed here, at request time, so approval never needs — and
// the server never stores — the plaintext.
const MAX_PENDING = 40;

// What the admin is shown. Same rule as pub(): the hash and salt never leave.
const pendingPub = (r) => ({
  id: r.id,
  name: r.name,
  color: r.color,
  avatar: r.avatar,
  realName: r.realName,
  note: r.note,
  requestedAt: r.requestedAt,
  ip: r.ip,
  device: r.device,
  username: r.username || null,
  email: r.email || null,
  viaGoogle: !!r.googleSub,
});

const nameTaken = (name) => {
  const n = String(name).trim().toLowerCase();
  return (
    store.data.profiles.some((p) => (p.name || "").trim().toLowerCase() === n) ||
    store.data.pending.some((r) => (r.name || "").trim().toLowerCase() === n)
  );
};

// Two doors feed this queue: the profile wall's "Add profile" (today's flow —
// name + password, no sign-in identity) and the login screen's "Request
// access" (which also carries username / email / a server-verified Google
// identity). Either way it's a REQUEST until the admin approves it.
const requestProfile = async ({ name, color, avatar, password, realName, note, ip, device, username, email, googleSub, googleEmail }) => {
  const clean = String(name || "").trim().slice(0, 24);
  if (!clean) return { error: "Enter your name.", field: "name" };
  if (nameTaken(clean)) return { error: "That name is taken. Add a letter or a number to it.", field: "name", code: "taken" };
  // Sign-in identity (optional — the wall's flow sends none of these).
  const uname = normUsername(username);
  if (username && uname.length < 2) return { error: "Use at least 2 letters or numbers.", field: "username" };
  if (uname && usernameTaken(uname)) return { error: "That username is taken. Try another.", field: "username", code: "taken" };
  const e = normEmail(email);
  if (e && !validEmail(e)) return { error: "That email doesn't look right.", field: "email" };
  if (e && emailTaken(e)) return { error: "That email is already used by a profile.", field: "email", code: "taken" };
  if (googleSub && byGoogleSub(googleSub)) return { error: "That Google account is already linked to a profile. Sign in with it instead." };
  // A password is what makes the profile private, and it is REQUIRED — for a
  // Google request too (auth-round: elia, "you can sign up without putting in
  // a password if you sign in with google that's not good at all"). The
  // rule is lib/passrules.js, the same as every new password.
  const bad = require("./lib/passrules").check(password);
  if (bad) return bad;
  // Without a cap, anyone who can reach the gate could fill the store with
  // requests. Rejecting rather than rotating keeps the admin's queue honest.
  if (store.data.pending.length >= MAX_PENDING) {
    return { error: `The list of requests is full. Ask ${config.ADMIN_NAME} to go through it, then try again.` };
  }
  const hashed = password ? await hashPassword(String(password)) : null;
  const req = {
    id: crypto.randomBytes(6).toString("hex"),
    name: clean,
    color: color || "#e05f2c",
    avatar: avatar || "🙂",
    realName: String(realName || "").trim().slice(0, 60),
    note: String(note || "").trim().slice(0, 200),
    requestedAt: Date.now(),
    ip: String(ip || "?").slice(0, 60),
    device: device || null,
    ...(hashed ? { passwordHash: hashed.hash, passwordSalt: hashed.salt } : {}),
    ...(uname ? { username: uname } : {}),
    ...(e ? { email: e } : {}),
    ...(googleSub ? { googleSub: String(googleSub), googleEmail: normEmail(googleEmail) || null } : {}),
  };
  store.data.pending.push(req);
  store.save();
  return { ok: true, request: pendingPub(req) };
};

const pendingList = () => store.data.pending.map(pendingPub);
const pendingCount = () => store.data.pending.length;

// Promote a request into a real profile, password hash and all. Idempotency
// matters: two clicks on Approve must not create two profiles, so the request is
// spliced out before anything else can see it.
const approveRequest = (reqId) => {
  const i = store.data.pending.findIndex((r) => r.id === reqId);
  if (i === -1) return null;
  // The username/email may have been claimed while the request waited —
  // approving would otherwise mint a login that can never work.
  const r = store.data.pending[i];
  if (r.username && byUsername(r.username)) {
    return { error: `@${r.username} got taken while this request waited — reject it and have them re-request` };
  }
  if (r.email && byEmail(r.email)) {
    return { error: `${r.email} got claimed while this request waited — reject it and have them re-request` };
  }
  const [req] = store.data.pending.splice(i, 1);
  const profile = {
    id: req.id,
    name: req.name,
    color: req.color,
    avatar: req.avatar,
    ...(req.passwordHash ? { passwordHash: req.passwordHash, passwordSalt: req.passwordSalt } : {}),
    // sign-in identity (account = profile): rides straight in, so the person
    // can log in the moment they're approved
    ...(req.username ? { username: req.username, claimedAt: Date.now() } : {}),
    ...(req.email ? { email: req.email } : {}),
    ...(req.googleSub ? { googleSub: req.googleSub, claimedAt: Date.now() } : {}),
    // Kept so the admin can still tell who this profile belongs to later.
    realName: req.realName || undefined,
    approvedAt: Date.now(),
  };
  store.data.profiles.push(profile);
  store.save();
  return pub(profile);
};

const rejectRequest = (reqId) => {
  const i = store.data.pending.findIndex((r) => r.id === reqId);
  if (i === -1) return false;
  store.data.pending.splice(i, 1);
  store.save();
  return true;
};

// ---------- per-profile device / IP log ----------
// Who has been getting into each profile, deduped per (IP, device) so the list
// stays a roster rather than a firehose. Rewriting the store on every request
// would be absurd, so an existing row's `last` is only persisted every few
// minutes; a brand-new row or a failed password is saved immediately (those are
// exactly the events an admin wants to see straight away).
const ACCESS_MAX_ROWS = 30;
const ACCESS_TOUCH_MS = 5 * 60 * 1000;

const rowsFor = (profileId) => {
  const a = store.data.access;
  if (!Array.isArray(a[profileId])) a[profileId] = [];
  return a[profileId];
};

const recordAccess = (profileId, { ip, device, failed = false } = {}) => {
  if (!profileId || typeof profileId !== "string") return;
  // A persisted map key must never be a prototype-polluting name.
  if (["__proto__", "constructor", "prototype"].includes(profileId)) return;
  const addr = String(ip || "?").slice(0, 60);
  const key = `${addr}|${device ? `${device.browser}/${device.os}` : "?"}`;
  const rows = rowsFor(profileId);
  const now = Date.now();
  let row = rows.find((r) => r.key === key);
  if (!row) {
    row = { key, ip: addr, device: device || null, first: now, last: now, count: 0, fails: 0 };
    rows.push(row);
    // Oldest-seen rows fall off first so an attacker cycling IPs can't push the
    // legitimate devices out of the list.
    if (rows.length > ACCESS_MAX_ROWS) {
      rows.sort((a, b) => b.last - a.last);
      rows.length = ACCESS_MAX_ROWS;
    }
    if (failed) row.fails++; else row.count++;
    store.save();
    return;
  }
  const stale = now - (row.last || 0) > ACCESS_TOUCH_MS;
  row.last = now;
  if (failed) row.fails++; else row.count++;
  if (failed || stale) store.save();
};

const accessFor = (profileId) =>
  [...rowsFor(profileId)].sort((a, b) => b.last - a.last);

// When this profile was last used from ANY device, before right now. Read-only
// over the same access rows the admin panel shows — call it BEFORE
// recordAccess() or you'll just get the current moment back.
const lastSeenBefore = (profileId) => {
  let last = 0;
  for (const r of rowsFor(profileId)) if ((r.last || 0) > last) last = r.last;
  return last || 0;
};

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const THEMES = ["aurora", "oled", "warm"];
// The on/off choices a profile carries (see `update` for what each one is).
// (groupTutorialSeen: "What do we watch tonight?" has shown this person its
// first-time explanation — on any device, so it is not shown again on another)
const PREF_SWITCHES = ["smartDownloads", "smartCleanup", "usageStats", "autoplayNext", "subsDefault", "readyNotice", "groupTutorialSeen"];
// Player options that follow the person (2026-10-19), each a closed set:
//   nightMode, dialogueBoost   the sound (default off)
//   subSize … subPos           how subtitles look (defaults: M, white, box,
//                              75 % box, bold, lower)
// (The subtitle DELAY is not here: it belongs to one title's one track, on
// the device — the delay that fixes one file is wrong for the next.)
const PLAYER_OPTIONS = {
  nightMode: [true, false],
  dialogueBoost: [true, false],
  subSize: ["S", "M", "L", "XL"],
  subColor: ["white", "yellow", "cyan", "green"],
  subBg: ["none", "shadow", "outline", "box"],
  subOpacity: [25, 50, 75, 100],
  subWeight: ["normal", "bold"],
  subPos: ["lower", "raised"],
};

const update = (id, fields) => {
  const p = store.data.profiles.find((x) => x.id === id);
  if (!p) return null;
  // `fields.kids` is deliberately NOT read here — see setKids: this route is
  // reachable with the profile's own password, kids mode needs the PIN.
  if (fields.name) p.name = String(fields.name).slice(0, 24);
  if (typeof fields.color === "string" && HEX_COLOR.test(fields.color)) p.color = fields.color;
  // The avatar stays SHORT text (emoji) — the TV prints it literally at
  // fontSize 48, so a path or long string here would render as text there.
  if (typeof fields.avatar === "string" && fields.avatar.length > 0 && fields.avatar.length <= 8) {
    p.avatar = fields.avatar;
  }
  // Appearance follows the profile to every device (additive fields — old
  // profiles and the TV keep working without them).
  if (typeof fields.theme === "string" && THEMES.includes(fields.theme)) p.theme = fields.theme;
  if (typeof fields.accent === "string" && HEX_COLOR.test(fields.accent)) p.accent = fields.accent;
  if (fields.accent === null) delete p.accent; // back to the default violet
  if (fields.look === "glass" || fields.look === "legacy") p.look = fields.look;
  if (fields.lookNoticeSeen === true) p.lookNoticeSeen = true;
  // Boolean switches only, by name — nothing arbitrary lands in the store.
  //
  // WHAT LIVES HERE FOLLOWS THE PERSON to every device (website, every TV):
  //   smartDownloads  get the next episode ready            default on
  //   smartCleanup    tidy up after watching                default on
  //   usageStats      usage stats (ENFORCED in routes/usage.js: a batch
  //                   from a profile that opted out is dropped)  default on
  //   autoplayNext    play the next episode by itself       default on
  //   subsDefault     subtitles on by themselves            default on
  //   readyNotice     tell me when a download is ready (the
  //                   in-app notice and Web Push; media/downloads.js) default on
  //   subLang         subtitle language (any|he|en|ru)      default any
  //   voiceLang       voice search listens in (auto|he|en)  default auto
  //   audioLang, subPick   what was last picked in the player
  //   nightMode, dialogueBoost, subSize, subColor, subBg, subOpacity,
  //   subWeight, subPos    the player options (PLAYER_OPTIONS above)
  // A key that is absent means "the default". What belongs to the SCREEN
  // stays on the device and is never stored here: trailers on the home
  // billboard, a TV's download notices (and the old device-only subtitle
  // keys, cueSize / cueBackground, which the clients move to subSize / subBg).
  if (fields.prefs && typeof fields.prefs === "object") {
    p.prefs = p.prefs || {};
    for (const k of PREF_SWITCHES) {
      if (typeof fields.prefs[k] === "boolean") p.prefs[k] = fields.prefs[k];
    }
    // The subtitle language is a closed set, so it can ride along too.
    if (["any", "he", "en", "ru"].includes(fields.prefs.subLang)) p.prefs.subLang = fields.prefs.subLang;
    // ---- player options (2026-10-19): sound and the look of subtitles ----
    // Closed sets too, by name (PLAYER_OPTIONS above; the same table is
    // public/js/subStyle.js + audiofx.js on the site and tv-native/src/
    // subStyle.ts + audioFx.ts on the TV — test/player-options.test.js holds
    // the three together). A value outside its set changes nothing.
    for (const [k, allowed] of Object.entries(PLAYER_OPTIONS)) {
      if (Object.hasOwn(fields.prefs, k) && allowed.includes(fields.prefs[k])) p.prefs[k] = fields.prefs[k];
    }
    // The language voice search listens in (the site's and the TV's mic):
    // "auto" follows the device's own language. A closed set too.
    if (["auto", "he", "en"].includes(fields.prefs.voiceLang)) p.prefs.voiceLang = fields.prefs.voiceLang;
    // ---- picture and sound on the TV (TV round 2026-10-19; closed sets) ----
    //   matchFrameRate  the TV switches its screen to the film's frame rate
    //                   while it plays: "auto" (default) | "off"
    //   surround        the TV passes Dolby / DTS sound to the TV or soundbar
    //                   as it is when they take it: "auto" (default) |
    //                   "stereo" (always decoded / made stereo) — the server's
    //                   play decision reads it too (routes/avcaps.js)
    // Browsers can do neither; the website shows both under "On the TV".
    if (["auto", "off"].includes(fields.prefs.matchFrameRate)) p.prefs.matchFrameRate = fields.prefs.matchFrameRate;
    if (["auto", "stereo"].includes(fields.prefs.surround)) p.prefs.surround = fields.prefs.surround;
    // What the viewer last picked in the player, so it follows the profile to
    // every title and device (2026-10-07): an audio language tag ("he", "en",
    // "ru", or another dub's tag as the file carries it — "fre"). A short
    // plain string; null clears.
    {
      const v = fields.prefs.audioLang;
      if (v === null) delete p.prefs.audioLang;
      else if (typeof v === "string" && /^[\w .()\-֐-׿]{1,40}$/.test(v)) p.prefs.audioLang = v;
    }
    // The subtitle pick is a closed set: "off" | "he" | "en" | "ru" (2026-10-08
    // — it used to be the track's label, "Hebrew 2", which matched nothing on
    // the next episode). What an older client still sends — a tag ("eng"), a
    // label ("English - SDH", "Hebrew [Forced]") — is folded to its language by
    // the players' own rule (public/js/lang.js normPick); a pick in any other
    // language changes nothing, as in the players. A label an older build left
    // in the store is folded, or dropped, on the way past. null clears.
    {
      const subPick = (v) => {
        if (typeof v !== "string" || v.length > 80) return null;
        const s = v.trim().toLowerCase();
        if (s === "off") return "off";
        const code = { he: "he", heb: "he", iw: "he", en: "en", eng: "en", ru: "ru", rus: "ru" };
        const base = s.split(/[-_]/)[0];
        if (Object.hasOwn(code, base)) return code[base];
        const at = (re) => (re.exec(s) || { index: Infinity }).index;
        const found = [
          ["he", at(/hebrew|עבר|(?:^|[^a-z])heb(?:[^a-z]|$)/)],
          ["en", at(/english|(?:^|[^a-z])eng(?:[^a-z]|$)/)],
          ["ru", at(/russian|русск|(?:^|[^a-z])rus(?:[^a-z]|$)/)],
        ].sort((x, y) => x[1] - y[1])[0];
        return found[1] === Infinity ? null : found[0];
      };
      const v = fields.prefs.subPick;
      const kept = subPick(p.prefs.subPick);
      if (v === null) delete p.prefs.subPick;
      else if (subPick(v)) p.prefs.subPick = subPick(v);
      else if (kept) p.prefs.subPick = kept;
      else delete p.prefs.subPick;
    }
  }
  // Home row composition: {order: [rowIds], hidden: [rowIds]}. Ids are
  // opaque strings (generated rows like liked-<genre> included) — bounded,
  // never interpreted. Empty prefs delete the field (back to defaults).
  if (fields.rows && typeof fields.rows === "object") {
    const clean = (a) =>
      Array.isArray(a)
        ? a.filter((x) => typeof x === "string" && x.length > 0 && x.length <= 40).slice(0, 50)
        : [];
    const rows = { order: clean(fields.rows.order), hidden: clean(fields.rows.hidden) };
    if (rows.order.length || rows.hidden.length) p.rows = rows;
    else delete p.rows;
  }
  store.save();
  return pub(p);
};

// Franchise order (2026-11-09): which order this person watches a franchise
// in ("release" | "story"), per franchise — the franchise page's order
// switch, followed by the title page's "12 of 34", the end card's next title
// and Continue the franchise on every device. Bounded: franchise ids are
// [a-z0-9-], at most 200 kept; "release" (the default) is stored as nothing.
const FRANCHISE_ORDERS = ["release", "story"];
const franchiseOrderOf = (id, franchiseId) => {
  const p = store.data.profiles.find((x) => x.id === id);
  const m = p && p.prefs && p.prefs.franchiseOrder;
  const v = m && typeof m === "object" ? m[franchiseId] : null;
  return FRANCHISE_ORDERS.includes(v) ? v : null;
};
const setFranchiseOrder = (id, franchiseId, order) => {
  const p = store.data.profiles.find((x) => x.id === id);
  if (!p || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(String(franchiseId || "")) || !FRANCHISE_ORDERS.includes(order)) return null;
  p.prefs = p.prefs || {};
  const m = p.prefs.franchiseOrder && typeof p.prefs.franchiseOrder === "object" ? { ...p.prefs.franchiseOrder } : {};
  delete m[franchiseId];
  if (order !== "release") m[franchiseId] = order;
  const keys = Object.keys(m);
  for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete m[k];
  if (Object.keys(m).length) p.prefs.franchiseOrder = m;
  else delete p.prefs.franchiseOrder;
  store.save();
  return order;
};

// The stored home-row prefs for /api/home's composer (null = defaults).
const rowPrefs = (id) => {
  const p = store.data.profiles.find((x) => x.id === id);
  return (p && p.rows) || null;
};

// Monotonic per-profile stamp, bumped whenever a taste signal changes — the
// recommender caches its model against this, so a fresh rating reshapes the
// rows on the next home load without recomputing per request.
const signalStamps = new Map();
const bumpSignals = (profileId) =>
  signalStamps.set(profileId, (signalStamps.get(profileId) || 0) + 1);
const signalsStamp = (profileId) => signalStamps.get(profileId) || 0;

// A stamp for everything about the household that is NOT one profile's watch
// state: who the profiles are, their names, kids limits, locks, row
// preferences, the kids PIN, pending requests. It moves when any of that
// changes and stays put through the progress writes of somebody watching —
// what the Home memo (routes/api.js) needs to know "is this answer still
// right?" without comparing answers. Worked out lazily: a save marks it
// stale, the next reader compares a serialisation of those few kilobytes.
// What one profile's /state answer is built from, as a stamp (the kept
// answer in routes/profiles.js keys on it — perf-server 2026-11-10): every
// write of profiles.json moves it (savedRev, any profile), and so does every
// playback save of THIS profile, which goes to the watch journal instead
// (stateRevs); the library and the IMDb ids decide the title rows a library
// id is filled from (ensureTitles). Conservative by design: a write that does
// not touch this profile still moves it.
let savedRev = 0;
const stateRevs = new Map(); // profile id -> playback saves (bounded by the profiles there are)
const bumpState = (profileId) => {
  if (!stateRevs.has(profileId) && stateRevs.size >= 2000) stateRevs.clear(); // (never in practice; a bound all the same)
  stateRevs.set(profileId, (stateRevs.get(profileId) || 0) + 1);
};
const stateStamp = (profileId) =>
  `${savedRev}.${stateRevs.get(profileId) || 0}.${signalsStamp(profileId)}.${scanner.index.version}.${imdbLib().version()}`;

let shapeStale = true;
let shapeSeen = "";
let shapeN = 0;
{
  const save = store.save.bind(store);
  store.save = () => { shapeStale = true; savedRev++; return save(); };
}
const shapeStamp = () => {
  if (shapeStale) {
    shapeStale = false;
    let now = "";
    try {
      const { state, access, ...rest } = store.data; // (access: a per-device log that moves on every visit)
      now = JSON.stringify(rest);
    } catch {}
    if (now !== shapeSeen) { shapeSeen = now; shapeN++; }
  }
  return shapeN;
};

// Taste signals: titles the person SAID they love (the onboarding picker).
// Stronger than inferred signals; prompt 9's recommender consumes these
// alongside likedGenres. Bounded and validated — stored forever.
const setLikedTitles = (profileId, list) => {
  bumpSignals(profileId);
  const state = stateFor(profileId);
  state.likedTitles = (Array.isArray(list) ? list : [])
    .filter((t) => t && typeof t === "object") // a null entry must not 500 the route
    .slice(0, 100)
    .map((t) => ({
      ...(typeof t.id === "string" && t.id.length <= 40 ? { id: t.id } : {}),
      ...(typeof t.imdbId === "string" && /^tt\d{4,12}$/.test(t.imdbId) ? { imdbId: t.imdbId } : {}),
      title: String(t.title || "").slice(0, 200),
    }))
    .filter((t) => t.title);
  // a title picked as loved in the list is no longer "not for me" or skipped
  const loved = new Set(state.likedTitles.map((t) => t.imdbId).filter(Boolean));
  if (loved.size) {
    if (state.dislikedTitles) state.dislikedTitles = state.dislikedTitles.filter((t) => !loved.has(t.imdbId));
    if (state.tasteSkipped) state.tasteSkipped = state.tasteSkipped.filter((t) => !loved.has(t.imdbId));
  }
  store.save();
  return state.likedTitles;
};
const getLikedTitles = (profileId) => stateFor(profileId).likedTitles || [];

// The swipe picker's three answers (2026-10-17). One title has at most ONE
// answer: "Love" is an entry in likedTitles (above — so everything that
// already reads the picks keeps working), "Not for me" an entry in
// `dislikedTitles` (a small negative signal: recs/person.js), "Haven't seen"
// an entry in `tasteSkipped` (no signal at all — only so the picker does not
// ask about it again). Bounded like the picks; the oldest go first.
const TASTE_MAX = { liked: 100, disliked: 300, skipped: 500 };
const TASTE_VERDICTS = new Set(["love", "nope", "skip"]);
const verdictOf = (profileId, key) => {
  const state = stateFor(profileId);
  if (!key) return null;
  if ((state.likedTitles || []).some((t) => t.imdbId === key || t.id === key)) return "love";
  if ((state.dislikedTitles || []).some((t) => t.imdbId === key)) return "nope";
  if ((state.tasteSkipped || []).some((t) => t.imdbId === key)) return "skip";
  return null;
};
// Answer one title (verdict null = take the answer back — the picker's Undo
// sends the answer the title had before). Returns { verdict, was }.
const setTasteAnswer = (profileId, title, verdict) => {
  const imdbId = title && typeof title.imdbId === "string" && /^tt\d{4,12}$/.test(title.imdbId) ? title.imdbId : null;
  if (!imdbId) return null;
  if (verdict != null && !TASTE_VERDICTS.has(verdict)) return null;
  const state = stateFor(profileId);
  const libId = typeof title.id === "string" && title.id.length <= 40 && title.id !== imdbId ? title.id : null;
  const was = verdictOf(profileId, imdbId) || (libId ? verdictOf(profileId, libId) : null);
  const name = String(title.title || "").slice(0, 200);
  const same = (t) => t.imdbId === imdbId || (libId && t.id === libId);
  state.likedTitles = (state.likedTitles || []).filter((t) => !same(t));
  state.dislikedTitles = (state.dislikedTitles || []).filter((t) => t.imdbId !== imdbId);
  state.tasteSkipped = (state.tasteSkipped || []).filter((t) => t.imdbId !== imdbId);
  const at = Date.now();
  if (verdict === "love" && name) {
    state.likedTitles.push({ ...(libId ? { id: libId } : {}), imdbId, title: name });
    if (state.likedTitles.length > TASTE_MAX.liked) state.likedTitles.splice(0, state.likedTitles.length - TASTE_MAX.liked);
  } else if (verdict === "nope") {
    state.dislikedTitles.push({ imdbId, title: name, at });
    if (state.dislikedTitles.length > TASTE_MAX.disliked) state.dislikedTitles.splice(0, state.dislikedTitles.length - TASTE_MAX.disliked);
  } else if (verdict === "skip") {
    state.tasteSkipped.push({ imdbId, at });
    if (state.tasteSkipped.length > TASTE_MAX.skipped) state.tasteSkipped.splice(0, state.tasteSkipped.length - TASTE_MAX.skipped);
  }
  if (!state.dislikedTitles.length) delete state.dislikedTitles;
  if (!state.tasteSkipped.length) delete state.tasteSkipped;
  // a skip says nothing about taste; love and "not for me" do
  if (verdict === "love" || verdict === "nope" || was === "love" || was === "nope") bumpSignals(profileId);
  store.save();
  return { verdict: verdict || null, was };
};
const getDislikedTitles = (profileId) => stateFor(profileId).dislikedTitles || [];
const getTasteSkipped = (profileId) => stateFor(profileId).tasteSkipped || [];
const tasteCounts = (profileId) => ({
  love: getLikedTitles(profileId).length,
  nope: getDislikedTitles(profileId).length,
  skip: getTasteSkipped(profileId).length,
});

// Set (or clear) the processed avatar image URL — written only by the upload
// route, which owns validation and the file on disk.
const setAvatarImage = (id, url) => {
  const p = store.data.profiles.find((x) => x.id === id);
  if (!p) return null;
  if (url) p.avatarImage = url;
  else delete p.avatarImage;
  store.save();
  return pub(p);
};

const remove = (id) => {
  const i = store.data.profiles.findIndex((x) => x.id === id);
  if (i === -1) return false;
  store.data.profiles.splice(i, 1);
  delete store.data.state[id];
  delete store.data.access[id]; // no orphan device log for a profile that's gone
  store.save();
  return true;
};

// `meta` (optional) is the play-item for a torrent stream, stored so Continue
// Watching can render + resume it (torrent ids aren't in the scanner).
//
// `opts.at` (cw-fix, 2026-11-19): when the position was really reached, for a
// save delivered late — a copy watched with no server, its minutes queued on
// the device and sent once the server is back. Such a save was stamped "now"
// and so beat everything watched since on other devices: Continue Watching
// jumped back to the episode from the plane, a finished title came back
// unfinished. Now a late save older than what this title's history already
// holds is dropped, and a newer one keeps its own time (never later than now).
// `opts.undo`: the Undo of a ✕ on Continue Watching — the series that ✕ took
// off the row comes back with the row (hideSeries, below).
// -> false when the save was dropped as older than the history.
const setProgress = (profileId, itemId, position, duration, meta, opts = {}) => {
  const state = stateFor(profileId);
  const now = Date.now();
  let stamp = now;
  const at = Number(opts && opts.at);
  if (Number.isFinite(at) && at > 0) {
    // `sentAt`: the device's clock when it sent this — `at` is on the same
    // clock, so how long ago it was watched is sentAt − at, whatever the
    // device's clock is off by (a phone running minutes behind the server
    // had its real offline progress dropped as "older"). Without it, `at`
    // is taken as it is.
    const sentAt = Number(opts && opts.sentAt);
    stamp = Number.isFinite(sentAt) && sentAt > 0
      ? now - Math.max(0, Math.floor(sentAt - at))
      : Math.min(now, Math.floor(at));
    const cur = state.progress[itemId];
    const tkey = titleKeyOf(itemId, (meta && typeof meta === "object" ? meta : null) || state.streamItems[itemId]);
    const t = tkey ? state.titles[tkey] : null;
    if (Math.max((cur && cur.updatedAt) || 0, (t && t.updatedAt) || 0) > stamp) return false;
  }
  bumpSignals(profileId);
  const finished = duration > 0 && position / duration > 0.95;
  const row = {
    position: Math.floor(position),
    duration: Math.floor(duration),
    finished,
    updatedAt: stamp,
  };

  const urgent = !isPlaybackTick(state.progress[itemId], row);
  // A rewatch: this title was FINISHED by watching it (not by a mark), at
  // least six hours ago, and is now being played from the first half again.
  // Counted once per return and carried on the row from then on — the
  // recommender reads it as "liked enough to come back to" (recs/person.js).
  const plays = rewatchCount(state.progress[itemId], row);
  if (plays > 0) row.plays = plays;
  state.progress[itemId] = row;
  // `torrent|…` is something that was actually played; `stream|…` is a title
  // marked watched by hand without ever playing it here (you saw it elsewhere).
  // Both need their meta kept, because that is what streamEpisodeProgress reads
  // to answer "have I seen this episode?" for a title that isn't in the library.
  let metaKept = false;
  if (meta && typeof meta === "object" && /^(torrent|stream)\|/.test(itemId)) {
    state.streamItems[itemId] = meta;
    metaKept = true;
  }
  // (after the play-item is back: a stream's series is read from it)
  if (opts && opts.undo) unhideSeries(state, itemId);
  // The shared history row for the TITLE, whatever was played (see titles).
  const key = titleKeyOf(itemId, state.streamItems[itemId]);
  const titled = key ? writeTitle(state, key, row, itemId) : false;
  // Not a rewrite of profiles.json: the journal (lib/watchjournal.js).
  bumpState(profileId);
  journal.note(profileId, { progress: [itemId], titles: titled ? [key] : [], streamItems: metaKept ? [itemId] : [] }, { urgent });
  // (an Undo lifted the ✕'s hidden stamp, which the journal does not carry:
  // profiles.json is written now, or a restart before the next full write
  // brought the hide back — newer than the row Undo restored at its old time)
  if (opts && opts.undo) store.save();
  return true;
};

// Is this save one more tick of steady playback of the same title? Not when
// it starts (no row, or the last one is older than a pause), seeks (the
// position is not where playback would have it), or finishes. Pure.
const TICK_GAP_MS = 90 * 1000;
const TICK_SLACK_SEC = 30;
const isPlaybackTick = (prev, next) => {
  if (!prev || typeof prev.position !== "number") return false;
  if (prev.marked) return false;
  if (!!prev.finished !== !!next.finished) return false;
  const gapMs = (next.updatedAt || 0) - (prev.updatedAt || 0);
  if (!(gapMs >= 0 && gapMs <= TICK_GAP_MS)) return false;
  const moved = next.position - prev.position;
  return moved >= -5 && moved <= gapMs / 1000 + TICK_SLACK_SEC;
};

// The player of a device signed in to this profile stopped, or the device
// went away (realtime.js): the journal is written now, and so is the
// player's last save if it follows straight on.
const noteStop = (profileId) => { if (journal) journal.noteStop(profileId); };

// Pure: how many times the title under `prev` has been come back to, once
// `next` replaces it.
const REWATCH_GAP_MS = 6 * 3600 * 1000;
const rewatchCount = (prev, next) => {
  if (!prev) return 0;
  const had = prev.plays || 0;
  const restarted =
    !!prev.finished && !prev.marked && !next.finished &&
    next.duration > 0 && next.position / next.duration < 0.5 &&
    (next.updatedAt || 0) - (prev.updatedAt || 0) >= REWATCH_GAP_MS;
  return restarted ? had + 1 : had;
};

// ---------- one history per title ----------
//
// `state.progress` is keyed by what was PLAYED (library id, torrent file,
// hand-ticked stream key). `state.titles` is keyed by what it WAS — the IMDb
// id, plus season+episode for an episode — and holds the freshest row across
// every alias. The player, Continue Watching and the watched flags read the
// title, so a show streamed on Monday and downloaded on Tuesday is one
// history, and dismissing it dismisses it everywhere.
const titleKeyOf = (itemId, meta) => identityLib().titleKeyFor(itemId, meta);

const writeTitle = (state, key, row, itemId) => {
  const cur = state.titles[key];
  if (cur && (cur.updatedAt || 0) >= (row.updatedAt || 0)) return false;
  state.titles[key] = {
    position: row.position,
    duration: row.duration,
    finished: !!row.finished,
    // `??`, not `||`: a row a mark created carries 0 on purpose (never
    // "just now" — see markTitle) and must not be re-stamped by a later fold
    updatedAt: row.updatedAt ?? Date.now(),
    itemId,
  };
  if (row.plays > 0) state.titles[key].plays = row.plays;
  return true;
};

// Fold every progress row of one profile into its title rows (newest wins).
// Pure over the state + a key resolver so tests can pin it; the live caller
// runs it whenever the library or the IMDb cache changes, since either can
// make a row resolvable that wasn't before (a show's id learned, a download
// landed) — and that is also the migration for stores written before titles.
const foldTitles = (state, keyFor) => {
  let changed = false;
  for (const [itemId, prog] of Object.entries(state.progress || {})) {
    if (!prog) continue;
    const key = keyFor(itemId, state.streamItems && state.streamItems[itemId]);
    if (key && writeTitle(state, key, prog, itemId)) changed = true;
  }
  return changed;
};

// The progress map a client should see: the raw alias rows, plus every
// library item filled in from its title row when that is what's freshest —
// so `progress[libraryId]` answers for a title first watched as a stream.
// Read-only: nothing here is written back.
const pickRow = (t) => ({ position: t.position, duration: t.duration, finished: !!t.finished, updatedAt: t.updatedAt });
const materializeProgress = (state, titleKeys) => {
  const out = { ...(state.progress || {}) };
  for (const [libId, key] of titleKeys) {
    const t = state.titles && state.titles[key];
    if (!t) continue;
    const cur = out[libId];
    if (!cur || (cur.updatedAt || 0) < (t.updatedAt || 0)) out[libId] = pickRow(t);
  }
  return out;
};

// Everything filed under one title: the title row itself and every alias row
// that resolves to it (their stream meta too). Pure, for the same reason.
const clearTitle = (state, itemId, keyFor) => {
  const key = keyFor(itemId, state.streamItems && state.streamItems[itemId]);
  delete state.progress[itemId];
  delete state.streamItems[itemId];
  if (!key) return;
  delete state.titles[key];
  for (const id of Object.keys(state.progress || {})) {
    if (keyFor(id, state.streamItems && state.streamItems[id]) === key) {
      delete state.progress[id];
      delete state.streamItems[id];
    }
  }
};

// Keep every profile's title rows current with the library and the IMDb
// cache. Memoized on the same stamp identity.js uses, so it is a no-op on the
// hot path and a full fold exactly when something changed.
let titlesFor = null;
const ensureTitles = () => {
  const identity = identityLib();
  const keys = identity.ensureStamped();
  const imdb = imdbLib();
  const stamp = `${scanner.index.version}|${imdb.version()}`;
  if (stamp === titlesFor) return keys;
  let changed = false;
  // (only the profiles there are: a state left behind by an old version for
  // an id that is no profile is not folded again on every library change)
  for (const profileId of Object.keys(store.data.state || {})) {
    if (!exists(profileId)) continue;
    if (foldTitles(stateFor(profileId), identity.titleKeyFor)) changed = true;
  }
  titlesFor = stamp;
  if (changed) store.save();
  return keys;
};
scanner.events.on("scanned", () => {
  try { ensureTitles(); } catch (e) {
    console.warn("[profiles] title history fold failed:", e && e.message ? e.message : e);
  }
});

// Raw alias rows — what was played, as played. Aggregators (Wrapped, taste)
// read this so a title is never counted twice.
const getProgress = (profileId) => stateFor(profileId).progress;

// The whole stored state of one profile, for the recommender (recs/person.js
// reads titles, ratings, My List, picks and dismissals in one pass). Read-only
// by contract: callers never write to it.
const stateOf = (profileId) => stateFor(profileId);

// The client-facing view: raw rows plus library ids filled from their title.
const getProgressView = (profileId) => materializeProgress(stateFor(profileId), ensureTitles());

// Title rows split the way the browser reads them: episodes keyed
// "imdbId:season:episode", films keyed by IMDb id. Covers library-played
// titles too (the stamp gives library ids their IMDb identity), so a show's
// episode bars on the Discover page know about the copies on disk as well.
const titleRows = (profileId, wantEpisodes) => {
  ensureTitles();
  const out = {};
  for (const [key, t] of Object.entries(stateFor(profileId).titles)) {
    if (key.includes(":") !== wantEpisodes) continue;
    out[key] = pickRow(t);
  }
  return out;
};

// One title's shared history row as stored ("tt123" / "tt123:1:4"), marks
// and all — My List downloads asks "has anyone watched this since …?"
// (media/mylistdl.js). Null when this profile has no history of it.
const getTitleRow = (profileId, key) => {
  ensureTitles();
  return stateFor(profileId).titles[key] || null;
};

// The stored play-item for a streamed title (used to rebuild a torrent item
// after a page refresh, when the client's in-memory pendingItems is gone).
const getStreamItem = (profileId, itemId) => stateFor(profileId).streamItems[itemId] || null;

// The whole map. Home needs it to turn `torrent|<hash>|<idx>` progress keys back
// into IMDb ids, which is the only way to tell whether a streamed title has been
// watched — the key itself names a torrent, not a title.
const getStreamItems = (profileId) => stateFor(profileId).streamItems;

// Raw watchlist entries (local id strings / stream refs), for callers that need
// the entry rather than the rendered card watchlistItems() returns.
const getWatchlist = (profileId) => stateFor(profileId).watchlist;

// Keyed "imdbId:season:episode", so the Discover show page can draw a progress
// bar per episode regardless of which source (or file) was used.
const streamEpisodeProgress = (profileId) => titleRows(profileId, true);

// The film counterpart, keyed by IMDb id: what the browser needs to tell whether
// a streamable title has been watched, which no amount of looking at
// `progress[item.id]` can answer (see watchState in public/js/state.js).
const streamTitleProgress = (profileId) => titleRows(profileId, false);

// `item` is a local id string or a stream ref object (see entryKey).
const toggleWatchlist = (profileId, item, add) => {
  bumpSignals(profileId);
  const state = stateFor(profileId);
  // Adds dedupe on the EXACT stored key only — an identity twin in the OTHER
  // form is welcome, because each form carries keys the other lacks (the
  // stream ref holds imdbId/genres that New Episodes and the genre filter
  // need; the library id survives the stream cache expiring). The read path
  // (materializeWatchlist) collapses twins to one card, and removal is
  // identity-aware so one remove takes every costume of the title with it.
  const exact = state.watchlist.some((e) => entryKey(e) === entryKey(item));
  if (add && !exact) state.watchlist.push(item);
  if (!add) {
    // Build the library maps ONCE for the whole sweep — bare sameIdentity
    // rebuilds them per stream-ref entry (O(watchlist × library) per click).
    const identity = identityLib();
    const maps = identity._internals.libraryMaps();
    const deps = { findLibrary: (r) => identity.findLibraryFor(r, maps) };
    state.watchlist = state.watchlist.filter((e) => !sameIdentity(e, item, deps));
  }
  store.save();
  return state.watchlist;
};

// 1..5 stars; 0/null clears the rating.
const setRating = (profileId, itemId, stars) => {
  bumpSignals(profileId);
  const state = stateFor(profileId);
  const n = Math.round(Number(stars) || 0);
  if (n >= 1 && n <= 5) state.ratings[itemId] = n;
  else delete state.ratings[itemId];
  store.save();
  return state.ratings;
};

const getRatings = (profileId) => stateFor(profileId).ratings;

// The one question at the end of a film or a season: "Loved it / It was good /
// Not for me". The answer is kept as stars, so everything that reads a rating
// understands it. A title is asked about ONCE, on whichever screen gets there
// first, and never when it already has stars.
const VERDICT_STARS = { loved: 5, good: 4, notforme: 1 };
const ASKED_MAX = 2000;
// What was playing (an episode, a stream, a file) -> the title it belongs to:
// every id its stars may be kept under, the one they are WRITTEN under first
// (the library's own id when we have the title — what its page reads).
const titleIdsOf = (profileId, itemId) => {
  const identity = identityLib();
  const tt = (v) => (/^tt\d{4,12}/.exec(String(v || "")) || [null])[0];
  let lib = scanner.findById(itemId);
  if (lib && lib.showId) lib = scanner.findById(lib.showId);
  const imdbId = tt(itemId) || tt(titleKeyOf(itemId, stateFor(profileId).streamItems[itemId])) || (lib && identity.imdbIdFor(lib)) || null;
  if (!lib && imdbId) lib = identity.findLibraryFor({ imdbId });
  return [...new Set([lib && lib.id, imdbId].filter(Boolean))];
};
// May this title be asked about now? A yes counts as asked.
const askVerdict = (profileId, itemId) => {
  const state = stateFor(profileId);
  const ids = titleIdsOf(profileId, itemId);
  const asked = state.verdictAsked || {};
  if (!ids.length || kidsOf(profileId) || ids.some((id) => state.ratings[id] || asked[id])) return false;
  const kept = Object.entries(asked).sort((a, b) => a[1] - b[1]).slice(-(ASKED_MAX - 1));
  state.verdictAsked = Object.fromEntries([...kept, [ids[ids.length - 1], Date.now()]]);
  store.save();
  return true;
};
// The answer (null takes it back). -> { itemId, stars } or null
const setVerdict = (profileId, itemId, verdict) => {
  const ids = titleIdsOf(profileId, itemId);
  if (!ids.length || (verdict !== null && !Object.hasOwn(VERDICT_STARS, verdict))) return null;
  const { ratings } = stateFor(profileId);
  for (const id of ids) delete ratings[id];
  const stars = verdict === null ? 0 : VERDICT_STARS[verdict];
  setRating(profileId, ids[0], stars);
  return { itemId: ids[0], stars };
};

const setLikedGenres = (profileId, genres) => {
  bumpSignals(profileId);
  const state = stateFor(profileId);
  state.likedGenres = Array.isArray(genres) ? genres.filter((g) => typeof g === "string").slice(0, 40) : [];
  store.save();
  return state.likedGenres;
};

const getLikedGenres = (profileId) => stateFor(profileId).likedGenres;

// Items for the Continue Watching row: in-progress videos, most recent first,
// one card per series (its newest episode, or the next one not yet finished),
// nothing finished. The rules live in media/continuerow.js.
const continueWatching = (profileId) => {
  const state = stateFor(profileId);
  // The title view: a library episode first watched as a stream shows up
  // under its library id here, with the stream's position.
  const view = getProgressView(profileId);
  const items = continueRowLib().pick(Object.entries(view), continueDeps(state, view));
  return items.map(realEpisodeName);
};

// The lookups the Continue Watching rules need, over one profile's state.
const continueDeps = (state, view = null) => {
  const identity = identityLib();
  const maps = identity._internals.libraryMaps();
  let goneIndex = null;
  return {
    streamMeta: (id) => state.streamItems[id] || null,
    ownedPlayable: (meta) => {
      try { return identity.findLibraryPlayable(meta, maps); } catch { return null; }
    },
    libraryItem: (id) => scanner.findById(id),
    show: (id) => scanner.findById(id),
    showImdb: (show) => show.imdbId || identity.imdbIdFor(show) || null,
    libraryShowFor: ({ imdbId, title, year }) => {
      try {
        const lib = identity.findLibraryFor({ imdbId, type: "series", title, year }, maps);
        return lib && lib.type === "show" ? lib : null;
      } catch { return null; }
    },
    progressOf: (id) => (view ? view[id] : state.progress[id]) || null,
    creditsLibrary: (episodeId, showId, prog) => libraryCreditsAt(episodeId, showId, prog),
    creditsStream: (meta, prog) => streamCreditsAt(meta, prog),
    upNextDismissed: state.upNextDismissed,
    hidden: state.cwHidden || {},
    // ("torrents": false in config.json: a stream card could not be played)
    streamsOff: () => { try { return !require("./lib/torrentgate").enabled(); } catch { return false; } },
    // A library episode id whose file is gone: which episode its history
    // says it was (the title row it last wrote), or null.
    goneEpisode: (id) => {
      if (!goneIndex) {
        goneIndex = new Map();
        for (const [key, t] of Object.entries(state.titles || {})) {
          const m = t && t.itemId && /^(tt\d+):(\d+):(\d+)$/.exec(key);
          if (m && !/^(torrent|stream)\|/.test(t.itemId)) goneIndex.set(t.itemId, { imdbId: m[1], season: Number(m[2]), episode: Number(m[3]) });
        }
      }
      return goneIndex.get(id) || null;
    },
  };
};

// Where a library episode's end credits start, as measured on its file — when
// the row's length is that file's (a row carried over from a stream of
// another cut is not timed by this file's credits).
const libraryCreditsAt = (episodeId, showId, prog) => {
  try {
    const ep = scanner.findById(episodeId);
    if (ep && ep.duration > 0 && prog && prog.duration > 0 && Math.abs(ep.duration - prog.duration) > 90) return null;
    return introdetectLib().creditsStart(episodeId, showId);
  } catch {
    return null;
  }
};

// A streamed title's credits, from the skip databases' cached answer for that
// runtime (never a network call from here).
const streamCreditsAt = (meta, prog) => {
  try {
    if (!meta || !/^tt\d+$/.test(String(meta.imdbId || ""))) return null;
    const ask = { imdbId: meta.imdbId, season: meta.season ?? null, episode: meta.episode ?? null };
    const sk = skipsegmentsLib();
    const r = sk.cached({ ...ask, duration: prog && prog.duration }) || sk.cached({ ...ask, duration: meta.duration });
    return r && r.credits && Number.isFinite(r.credits.start) ? r.credits.start : null;
  } catch {
    return null;
  }
};

// A library episode whose file carried no name is "Episode 3" in the scanner;
// the title page shows its real name from Cinemeta, and the Continue Watching
// card and the player's header said "Episode 3" beside it (the Mi TV pass,
// 2026-10-06). When the show's metadata is already in memory — never a fetch
// from here — the card gets the real name too.
const realEpisodeName = (entry) => {
  try {
    if (!entry || !entry.showId || !/^Episode \d+$/.test(entry.title || "")) return entry;
    const show = scanner.findById(entry.showId);
    const imdbId = identityLib().imdbIdFor(show);
    const meta = imdbId ? discoverLib().metaCached("series", imdbId) : null;
    const season = meta && meta.seasons && meta.seasons.find((se) => se.number === entry.season);
    const ep = season && season.episodes.find((e) => e.episode === entry.episode);
    return ep && ep.title && !/^Episode \d+$/.test(ep.title) ? { ...entry, title: ep.title } : entry;
  } catch {
    return entry;
  }
};

const nextEpisode = (showId, episodeId) => {
  const show = scanner.findById(showId);
  if (!show || !show.seasons) return null;
  const flat = show.seasons.flatMap((s) => s.episodes);
  const i = flat.findIndex((e) => e.id === episodeId);
  if (i === -1 || i + 1 >= flat.length) return null;
  return { ...flat[i + 1], showId: show.id, showTitle: show.title, cover: show.cover };
};

// "Because you watched X": take the most recently watched title with genres,
// suggest same-genre titles the profile hasn't started.
const recommendations = (profileId) => {
  const state = stateFor(profileId);
  const entries = Object.entries(state.progress).sort(
    (a, b) => b[1].updatedAt - a[1].updatedAt
  );

  let source = null;
  for (const [itemId] of entries) {
    let item = scanner.findById(itemId);
    if (item && item.showId) item = scanner.findById(item.showId);
    if (item && (item.genres || []).length > 0) {
      source = item;
      break;
    }
  }
  if (!source) return null;

  const sourceGenres = new Set(source.genres);
  const touched = new Set();
  for (const [itemId] of entries) {
    touched.add(itemId);
    const it = scanner.findById(itemId);
    if (it && it.showId) touched.add(it.showId);
  }

  const items = scanner
    .allItems()
    .filter(
      (i) =>
        i.id !== source.id &&
        !touched.has(i.id) &&
        (i.genres || []).some((g) => sourceGenres.has(g))
    )
    .sort((a, b) => (b.rating || 0) - (a.rating || 0))
    .slice(0, 14);

  // `genres` lets the caller match streamable titles to the same taste — this
  // module only has the library index to work from.
  return { source: source.title, genres: source.genres || [], items };
};

// Resolve watchlist entries to renderable card items: local ids via the
// scanner, stream refs normalised to a card shape that opens the Discover page.
// Pure materializer (deps injected; tests use fakes): stored entries → cards.
// One title, one card (elia's item 11): a stream ref whose title the library
// now OWNS becomes the LIBRARY card — its own cover — carrying BOTH keys
// (id + imdbId) so both detail pages' membership checks recognize it, plus
// `listKey` (the ORIGINAL stored key). Deliberately NO source:"stream" on a
// library-backed card: that is exactly what makes openItem route it to the
// library page instead of Discover. Read-time only — stored entries are
// never rewritten here.
const materializeWatchlist = (entries, deps) => {
  const out = [];
  const seen = new Set();
  for (const entry of entries) {
    let card = null;
    if (typeof entry === "string") {
      const item = deps.findById(entry);
      if (!item) continue;
      card = { ...item, listKey: entry };
      const imdbId = deps.imdbIdFor(item);
      if (imdbId) card.imdbId = imdbId;
    } else {
      const lib = deps.findLibrary(entry);
      if (lib) {
        card = {
          ...lib,
          // rare gap: a library item scanned without artwork still shows the
          // poster the stream ref stored at add-time
          cover: lib.cover || entry.poster || null,
          imdbId: entry.imdbId,
          listKey: "disc:" + entry.imdbId,
        };
      } else {
        card = {
          id: "disc:" + entry.imdbId,
          imdbId: entry.imdbId,
          type: entry.type || "movie",
          title: entry.title || "",
          cover: entry.poster || null,
          year: entry.year || null,
          genres: entry.genres || [],
          rating: entry.rating || null,
          source: "stream",
          listKey: "disc:" + entry.imdbId,
        };
      }
    }
    // Collapse twins WITHIN the list (both forms stored by design now) — safe
    // because removal is identity-aware and takes both. imdbId joins the seen
    // set only for STREAM-STORED entries: two distinct library items whose
    // cached IMDb lookups ever collide must both stay visible.
    const fromStream = card.listKey.startsWith("disc:");
    if (seen.has(card.id) || (fromStream && card.imdbId && seen.has(card.imdbId)))
      continue;
    seen.add(card.id);
    if (fromStream && card.imdbId) seen.add(card.imdbId);
    out.push(card);
  }
  return out.reverse();
};

const watchlistItems = (profileId) => {
  const identity = identityLib();
  const maps = identity._internals.libraryMaps();
  return materializeWatchlist(stateFor(profileId).watchlist, {
    findById: scanner.findById,
    findLibrary: (ref) => identity.findLibraryFor(ref, maps),
    imdbIdFor: identity.imdbIdFor,
  });
};

// Clears the TITLE: every alias of it goes too (the torrent it was streamed
// from, the file it was later downloaded as), or the card would come straight
// back from whichever row was left behind.
const clearProgress = (profileId, itemId) => {
  bumpSignals(profileId);
  const state = stateFor(profileId);
  ensureTitles();
  noteDismissed(state, itemId, titleKeyOf);
  hideSeries(state, itemId);
  clearTitle(state, itemId, titleKeyOf);
  store.save();
};

// The ✕ on an episode's card takes its WHOLE series off Continue Watching
// (one card per series — without this an older episode of it took the
// card's place): stamped now, read by media/continuerow.js, which shows the
// series again once something of it is watched after the stamp. Bounded.
const CW_HIDDEN_MAX = 200;
const hideSeries = (state, itemId, now = Date.now()) => {
  let key = null;
  try {
    const cr = continueRowLib();
    const ser = cr.seriesFor(itemId, continueDeps(state));
    key = ser ? cr.hiddenKey(ser) : null;
  } catch { key = null; }
  if (!key) return;
  if (!state.cwHidden) state.cwHidden = {};
  state.cwHidden[key] = now;
  const keys = Object.keys(state.cwHidden);
  if (keys.length > CW_HIDDEN_MAX) {
    keys.sort((a, b) => state.cwHidden[a] - state.cwHidden[b]);
    for (const k of keys.slice(0, keys.length - CW_HIDDEN_MAX)) delete state.cwHidden[k];
  }
};

// The Undo of that ✕: the series' stamp goes again (with the "did not want to
// go on" note the ✕ left for the recommender, noteDismissed below).
const unhideSeries = (state, itemId) => {
  try {
    const cr = continueRowLib();
    const ser = cr.seriesFor(itemId, continueDeps(state));
    if (ser && state.cwHidden) {
      if (ser.imdb) delete state.cwHidden[ser.imdb];
      if (ser.title) delete state.cwHidden[`t:${ser.title}`];
    }
  } catch {}
  try {
    const key = titleKeyOf(itemId, state.streamItems && state.streamItems[itemId]);
    if (key && state.dismissed) delete state.dismissed[String(key).split(":")[0]];
  } catch {}
};

// Removing a title from Continue Watching deletes its history — and with it
// the only trace that the person did NOT want to go on with it. That trace is
// kept here: title id (the show's, for an episode) -> when. Only for something
// left unfinished (taking a finished film off the row says nothing), bounded,
// and read by the recommender alone (recs/person.js), which ignores it once
// the title has been watched again.
const DISMISSED_MAX = 200;
const noteDismissed = (state, itemId, keyFor, now = Date.now()) => {
  const key = keyFor(itemId, state.streamItems && state.streamItems[itemId]);
  if (!key) return;
  const row = (state.titles && state.titles[key]) || (state.progress && state.progress[itemId]);
  if (!row || row.finished) return;
  if (!state.dismissed) state.dismissed = {};
  state.dismissed[String(key).split(":")[0]] = now;
  const keys = Object.keys(state.dismissed);
  if (keys.length > DISMISSED_MAX) {
    keys.sort((a, b) => state.dismissed[a] - state.dismissed[b]);
    for (const k of keys.slice(0, keys.length - DISMISSED_MAX)) delete state.dismissed[k];
  }
};

// ---------- marked watched, not watched ----------
//
// "Mark watched" is a statement about the PAST ("I've seen it"), not playback:
// it must never look like "finished it just now". So a mark sets the finished
// flag and nothing else that the watching path drives — no smart download
// (media/smartdl.js), no smart cleanup, no fresh updatedAt (Continue Watching,
// "Because you watched", /api/popular and taste recency all sort on it), no
// telemetry. A row it creates carries the title's existing stamp, or 0.
//
// And it is reversible: the first mark of a row keeps what was there in
// `prior` ({position, duration, finished, updatedAt}, or null when the mark
// created the row), so unmarking puts it back — a half-watched episode keeps
// its resume point through a season mark + unmark. A row that is finished
// from real watching (no prior) unmarks by clearing the flag only; its
// position stays, unless it sits in the credits (>95%), where it goes to 0 —
// there is nothing to resume at the end. Real progress after a mark replaces
// the row wholesale (setProgress / writeTitle), which drops the mark with it.
const snapRow = (r) =>
  r ? { position: r.position || 0, duration: r.duration || 0, finished: !!r.finished, updatedAt: r.updatedAt || 0 } : null;

const markRow = (row, dur, now) => {
  if (row.finished) return;
  if (!row.marked) row.prior = snapRow(row);
  const d = row.duration > 0 ? row.duration : dur;
  row.duration = d;
  row.position = d;
  row.finished = true;
  row.marked = true;
  row.markedAt = now;
};

// true = the mark created this row, so it goes
const unmarkRow = (row) => {
  if (row.marked) {
    const prior = row.prior;
    delete row.marked;
    delete row.markedAt;
    delete row.prior;
    if (!prior) return true;
    row.position = prior.position;
    row.duration = prior.duration;
    row.finished = !!prior.finished;
    row.updatedAt = prior.updatedAt;
    return false;
  }
  if (row.finished) {
    row.finished = false;
    if (row.duration > 0 && row.position / row.duration > 0.95) row.position = 0;
  }
  return false;
};

// Pure over the state + a key resolver (like clearTitle): the row played
// under `itemId`, every alias of the same title, and the title row itself.
const markTitle = (state, itemId, watched, opts, keyFor) => {
  const { duration, meta, now = Date.now() } = opts || {};
  const dur = Number.isFinite(duration) && duration > 0 ? Math.floor(duration) : 1;
  if (meta && typeof meta === "object" && /^(torrent|stream)\|/.test(itemId)) state.streamItems[itemId] = meta;
  const key = keyFor(itemId, state.streamItems[itemId]);
  const ids = new Set([itemId]);
  if (key) {
    for (const id of Object.keys(state.progress || {})) {
      if (keyFor(id, state.streamItems && state.streamItems[id]) === key) ids.add(id);
    }
  }
  if (watched) {
    const base = key && state.titles[key];
    if (!state.progress[itemId]) {
      state.progress[itemId] = {
        position: dur, duration: dur, finished: true,
        updatedAt: base ? base.updatedAt || 0 : 0,
        marked: true, markedAt: now, prior: null,
      };
    }
    for (const id of ids) if (state.progress[id]) markRow(state.progress[id], dur, now);
    if (key) {
      const t = state.titles[key];
      if (!t) {
        state.titles[key] = {
          position: dur, duration: dur, finished: true,
          updatedAt: state.progress[itemId].updatedAt || 0, itemId,
          marked: true, markedAt: now, prior: null,
        };
      } else markRow(t, dur, now);
    }
    return;
  }
  for (const id of ids) {
    const row = state.progress[id];
    if (row && unmarkRow(row)) {
      delete state.progress[id];
      if (id.startsWith("stream|")) delete state.streamItems[id];
    }
  }
  if (key && state.titles[key] && unmarkRow(state.titles[key])) delete state.titles[key];
};

// Unmark, then lay the client's own snapshot (what it saw before it marked)
// over the row it names — the snapshot wins for that row; the server's
// `prior` rule covers every alias. A null snapshot means "nothing was there",
// which the prior rule already handles (a mark-created row has prior null).
const restoreTitle = (state, itemId, snap, opts, keyFor) => {
  markTitle(state, itemId, false, opts, keyFor);
  if (!snap || typeof snap !== "object") return;
  const num = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const row = {
    position: num(snap.position),
    duration: num(snap.duration),
    finished: !!snap.finished,
    updatedAt: num(snap.updatedAt),
  };
  state.progress[itemId] = row;
  const key = keyFor(itemId, state.streamItems[itemId]);
  if (key) state.titles[key] = { ...row, itemId };
};

// entries: [{ itemId, watched, duration?, meta?, restore? }] — one save for
// a whole season. `restore` (present, watched false) is a snapshot row/null.
const markProgress = (profileId, entries) => {
  bumpSignals(profileId); // the recommender's cache stamp only — not a watch
  const state = stateFor(profileId);
  ensureTitles();
  for (const e of entries) {
    const opts = { duration: e.duration, meta: e.meta };
    if (!e.watched && "restore" in e) restoreTitle(state, e.itemId, e.restore, opts, titleKeyOf);
    else markTitle(state, e.itemId, !!e.watched, opts, titleKeyOf);
  }
  store.save();
};

// Hide the synthesized "up next" card for one show. clearProgress cannot do
// this — the card's id is the NEXT episode's, while the progress row that
// spawns it lives under the PREVIOUS one, so deleting by the card's id was a
// silent no-op and the card came straight back. Stored per (show, episode):
// watching past the dismissed episode changes the candidate and un-hides it.
const dismissUpNext = (profileId, showId, episodeId) => {
  bumpSignals(profileId); // Continue Watching changes: the Home memo's stamp for this profile
  const state = stateFor(profileId);
  state.upNextDismissed[String(showId)] = String(episodeId);
  store.save();
};

module.exports = {
  bootMaintenance,
  PREF_SWITCHES,
  PLAYER_OPTIONS,
  shapeStamp,
  followsOf,
  setFollow,
  searchesOf,
  addSearch,
  removeSearch,
  list,
  publicList,
  exists,
  isProtected,
  isLocked,
  setLocked,
  setMustReset,
  resetDue,
  checkPassword,
  setupDue,
  requirePasswordSetup,
  resetPassword,
  revokeTokensFor,
  revokeToken,
  tokenEnded,
  tokenValid,
  tokenProfile,
  kidsTokenProfile,
  kidsGuard,
  needsKidsPin,
  kidsOf,
  setKids,
  kidsPinSet,
  setKidsPin,
  clearKidsPin,
  verifyKidsPin,
  childModeOf,
  childSince,
  anyLimited,
  childPassSet,
  setChildMode,
  setChildPass,
  clearChildPass,
  verifyChildPass,
  householdPinNeeded,
  copyHouseholdPin,
  migrateChildMode,
  unlock,
  setPassword,
  requestProfile,
  pendingList,
  pendingCount,
  approveRequest,
  rejectRequest,
  recordAccess,
  accessFor,
  lastSeenBefore,
  update,
  setAvatarImage,
  rowPrefs,
  franchiseOrderOf,
  setFranchiseOrder,
  setLikedTitles,
  getLikedTitles,
  setTasteAnswer,
  getDislikedTitles,
  getTasteSkipped,
  tasteCounts,
  signalsStamp,
  stateStamp,
  remove,
  setProgress,
  noteStop,
  getProgress,
  stateOf,
  getProgressView,
  getStreamItem,
  getTitleRow,
  getStreamItems,
  getWatchlist,
  streamEpisodeProgress,
  streamTitleProgress,
  clearProgress,
  markProgress,
  dismissUpNext,
  toggleWatchlist,
  continueWatching,
  watchlistItems,
  nextEpisode,
  recommendations,
  setRating,
  getRatings,
  askVerdict,
  setVerdict,
  setLikedGenres,
  getLikedGenres,
  // sign-in identity (prompt 10: account = profile)
  pub,
  signinPub,
  byUsername,
  byEmail,
  byGoogleSub,
  usernameTaken,
  emailTaken,
  isClaimed,
  login,
  claimableFor,
  claimSignin,
  linkGoogle,
  setEmail,
  adminSetPassword,
  signinList,
  issueToken,
  // Test-only: the pure halves of the watchlist identity work, plus the
  // store handle + norms so auth tests can run on a stubbed store.
  _internals: { journal: () => journal, continueDeps, hideSeries, isPlaybackTick, moveGhostStates, entryKey, sameIdentity, materializeWatchlist, foldTitles, materializeProgress, clearTitle, markTitle, restoreTitle, rewatchCount, noteDismissed, store, normUsername, normEmail, validEmail, hashPassword, verifyHash, noteSearch, dropSearch },
};
