// Profiles with per-profile playback progress and watchlist, stored on the
// server so any device resumes where you left off.
const path = require("path");
const crypto = require("crypto");
const { promisify } = require("util");
const config = require("./config");
const scanner = require("./media/scanner");
const { JsonStore } = require("./lib/jsonstore");
const { freshFace } = require("./lib/faces");
// Imports that have to stay inside functions (circular), asked for once instead of
// on every call (lib/lazy.js): titleKeyOf runs per history row.
const lazy = require("./lib/lazy");
const identityLib = lazy(require, "./media/identity");
const imdbLib = lazy(require, "./media/imdb");
const discoverLib = lazy(require, "./media/discover");
const continueRowLib = lazy(require, "./media/continuerow");
const watchHistoryLib = lazy(require, "./media/watchhistory");
const introdetectLib = lazy(require, "./media/introdetect");
const scoresLib = lazy(require, "./media/scores");
const skipsegmentsLib = lazy(require, "./media/skipsegments");
const torrentgateLib = lazy(require, "./lib/torrentgate");
const telemetryLib = lazy(require, "./telemetry");

// profiles.json is written whole on every change except a playback tick; ticks go to
// the watch journal between full writes (lib/watchjournal.js).
let journal = null;
const store = new JsonStore(path.join(config.DATA_DIR, "profiles.json"), () => ({
  profiles: [
    { id: "default", name: "Watcher", color: "#e05f2c", avatar: "🍿" },
  ],
  state: {},
}), {
  digestOnLoad: true,
  prepare: () => (journal ? journal.upTo() : 0),
  afterWrite: (text, upTo, sum) => { if (journal) journal.mainWritten(text, upTo, sum); },
});

// Backfill for stores written before profile approval / access logging existed.
if (!Array.isArray(store.data.pending)) store.data.pending = [];
if (!store.data.access || typeof store.data.access !== "object") store.data.access = {};

const stateFor = (profileId) => {
  // (the id often comes from a request as it is: whoever is no profile has an empty history, not kept)
  const all = store.data.state;
  const s = Object.hasOwn(all, profileId) ? all[profileId]
    : store.data.profiles.some((p) => p.id === profileId) ? (all[profileId] = {}) : {};
  // Older profiles.json files gain new fields here.
  if (!s.progress) s.progress = {};
  if (!s.watchlist) s.watchlist = [];
  if (!s.ratings) s.ratings = {};          // itemKey (id or imdbId) -> 1..5
  if (!s.likedGenres) s.likedGenres = [];  // ["Action", ...]
  if (!s.streamItems) s.streamItems = {};  // torrent id -> play-item meta (for Continue Watching)
  if (!s.upNextDismissed) s.upNextDismissed = {}; // showId -> dismissed NEXT-episode id
  if (!s.titles) s.titles = {};            // title key (imdbId[:s:e]) -> shared history row
  if (!s.versions) s.versions = {};        // title key -> the library file chosen to play it (media/versions.js)
  return s;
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

// A watchlist entry is a local library id (string) or a stream ref {stream:true,
// imdbId, type, title, poster, year}. This key identifies either.
const entryKey = (entry) =>
  typeof entry === "string" ? entry : "disc:" + entry.imdbId;

// Two stored forms can denote ONE title: a library id, and a stream ref of the same
// film added from Discover. sameIdentity makes membership checks and removal treat
// them as one. `deps` is injectable, so tests never touch the live store or the
// scanner.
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

// The age limit on a stored profile: children mode on the account (`childMode: {
// maxAge, since }`), or, to fail closed, the kids field of a profile written before
// children mode (an old backup restored). null = not limited.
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
  look: "glass", lookNoticeSeen: true, // constants: old cached copies of the website ask for them
  // A processed image under /avatars/, or null. SEPARATE from `avatar` (emoji): the TV
  // renders `avatar` as literal text, so that one never carries a path.
  avatarImage: p.avatarImage || null,
  prefs: p.prefs || {}, // small per-profile switches (smartDownloads …)
  hasPassword: !!p.passwordHash,
  locked: !!p.locked,
  // CHILDREN MODE (docs/children-mode.md): the account's own switch. `kids` mirrors
  // it, { maxAge } while it is on, so that apps older than children mode (TV <= 5.9.4,
  // phone <= 1.1.x) treat the account as the kids profile they know. null for everyone
  // else.
  kids: limitOfRaw(p) ? { maxAge: limitOfRaw(p).maxAge } : null,
  childMode: limitOfRaw(p) ? { maxAge: limitOfRaw(p).maxAge, since: limitOfRaw(p).since || null } : null,
});

// ---------- sign-in identity: ACCOUNT = PROFILE ----------
// There is no separate accounts layer: a username, an optional email, an optional
// Google identity, and ONE password (the profile's own). "Claimed" = this profile
// can sign in.
const normUsername = (u) =>
  String(u || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 24);
const normEmail = (e) => String(e || "").trim().toLowerCase().slice(0, 80);
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

// A name typed at the sign-in, as it is looked up (whether or not somebody has it).
const normName = (name) => (validEmail(normEmail(name)) ? normEmail(name) : normUsername(name));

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
// Has a way to sign in of its own: a username, Google, or an email with a password (the door
// asks a newcomer for an email first).
const isClaimed = (p) => !!(p && (p.username || p.googleSub || (p.email && p.passwordHash)));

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

// Sign in with username OR email + the profile's password. An unknown identifier
// still costs one scrypt, so timing does not reveal which usernames exist. An
// unclaimed or password-less profile can never sign in.
const login = async (identifier, password) => {
  const p = byUsername(identifier) || byEmail(identifier);
  const ok =
    p && isClaimed(p) && p.passwordHash
      ? await opens(p, password)
      : (await hashPassword(String(password || "x")), false);
  if (!ok) return { error: "That username and password don't match. Check them, or reset your password.", code: "wrong" };
  if (p.locked) return { error: `that profile is locked — talk to ${config.ADMIN_NAME}` };
  return { ok: true, profileId: p.id, user: signinPub(p), profile: pub(p), mustReset: resetDue(p.id) };
};

// Can this profile still be claimed? For the claim form: a free suggested username,
// and whether a password exists (then the claim never asks for one).
const claimableFor = (profileId) => {
  const p = getRaw(profileId);
  if (!p || p.locked || isClaimed(p)) return null;
  let suggestion = normUsername(p.name) || `user${p.id.slice(0, 4)}`;
  for (let n = 2; usernameTaken(suggestion) && n < 50; n++) {
    suggestion = `${normUsername(p.name) || "user"}${n}`;
  }
  return { suggestedUsername: suggestion, hasPassword: !!p.passwordHash, name: p.name };
};

// The one-time claim: attach a username (+ optional email), and set the password IF
// there is none yet. Afterwards changes go through the signed-in paths.
const claimSignin = async ({ profileId, username, email, password }) => {
  const p = getRaw(profileId);
  if (!p) return { error: "no such profile" };
  const uname = normUsername(username);
  const e = normEmail(email);
  const refusal = () => {
    if (p.locked) return { error: "that profile is locked" };
    if (isClaimed(p)) return { error: "this profile is already set up — sign in instead", claimed: true };
    if (uname.length < 2) return { error: "pick a username (letters/numbers, 2+ chars)" };
    if (usernameTaken(uname)) return { error: "that username is taken" };
    if (e && !validEmail(e)) return { error: "that email doesn't look right" };
    if (e && emailTaken(e)) return { error: "that email is already in use" };
    return null;
  };
  const refused = refusal();
  if (refused) return refused;
  if (!p.passwordHash) {
    const bad = require("./lib/passrules").check(password);
    if (bad) return bad;
    const { salt, hash } = await hashPassword(String(password));
    // (the hash takes a moment: another device may have been quicker)
    const late = refusal();
    if (late) return late;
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
  // Where everybody signs in, the only name somebody signs in with stays.
  if (!e && !p.username && !p.googleSub && require("./lib/authmode").get() === "closed") {
    return { error: "This email is how you sign in. You can change it, but not take it off." };
  }
  if (e) p.email = e;
  else delete p.email;
  store.save();
  return { ok: true, user: signinPub(p) };
};

// Admin: give a profile a new password without knowing the old one. Live unlock
// tokens end with the old password, as in setPassword. `end`: how (revokeTokensFor).
const adminSetPassword = async (profileId, newPassword, end) => {
  const p = getRaw(profileId);
  if (!p) return { error: "not found" };
  const { salt, hash } = await hashPassword(String(newPassword));
  p.passwordHash = hash;
  p.passwordSalt = salt;
  delete p.mustReset;
  delete p.mustSetPassword;
  revokeTokensFor(profileId, end);
  store.save();
  return { ok: true };
};
// A password set without the current one, after the person proved who they are
// another way (a reset token, a trusted signed-in device). routes/auth.js decides
// that, never this.
const resetPassword = (profileId, newPassword, end) => adminSetPassword(profileId, newPassword, end);

// A profile that signs in with Google ONLY owes a password: the next Google sign-in
// sets this, and until a password is saved its credentials are restricted ones
// (resetDue below, lib/resetgate.js). Not for a kids profile (it could not meet it)
// or one that has a password.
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

const list = () => store.data.profiles;          // internal (raw)
const publicList = () => store.data.profiles.map(pub);
const getRaw = (id) => store.data.profiles.find((x) => x.id === id) || null;
const exists = (id) => !!getRaw(id);
const isProtected = (id) => !!getRaw(id)?.passwordHash;
const isLocked = (id) => !!getRaw(id)?.locked;

// ---------- password hashing (scrypt) + unlock tokens ----------
// Passwords are salted and hashed. A protected profile's data needs a token issued
// on unlock; tokens live in memory only, so after a restart the password is asked
// again. scrypt takes about 78 ms: always the async form (libuv's threadpool),
// because scryptSync would hold every other viewer's requests that long.
// And two at a time: each keeps one of the pool's threads busy, which every read of a film goes
// through too. Whoever sends guesses from a thousand addresses waits in line with the others.
const CHECKS = 2;
const turns = [];
const checksWaiting = () => turns.length;
let checking = 0;
const rawScrypt = promisify(crypto.scrypt);
const scrypt = async (...a) => {
  if (checking < CHECKS) checking++;
  else await new Promise((go) => turns.push(go));
  try { return await rawScrypt(...a); } finally {
    const next = turns.shift();
    if (next) next(); else checking--;
  }
};

const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = (await scrypt(password, salt, 64)).toString("hex");
  return { salt, hash };
};
const verifyHash = async (password, salt, hash) => {
  if (!salt || !hash) return false;
  const test = await scrypt(String(password), salt, 64);
  const b = Buffer.from(hash, "hex");
  // Constant-time compare: never a plain === on secrets.
  return test.length === b.length && crypto.timingSafeEqual(test, b);
};

// Does this password open the profile? Not when it was changed while it was being checked: the
// sign-ins that a new password ends would miss the one that is made after them.
const opens = async (p, password) => {
  const { passwordSalt, passwordHash } = p;
  return (await verifyHash(password, passwordSalt, passwordHash)) && p.passwordHash === passwordHash;
};

const tokens = new Map(); // token -> profileId
// A token issued to a KIDS profile says so in its own text: "kid.<id>.<hex>". After
// a restart a stored token resolves to nothing, and without the prefix a TV or tab
// going on with it would get the unfiltered library. The prefix lets the kids gate
// read WHICH profile a dead token was for (kidsTokenProfile). It opens nothing
// (tokenValid wants the live entry); it only keeps a request filtered.
const issueToken = (id) => {
  const rand = crypto.randomBytes(24).toString("hex");
  const t = kidsOf(id) ? `kid.${id}.${rand}` : rand;
  tokens.set(t, id);
  return t;
};
const tokenValid = (id, token) => !!token && tokens.get(token) === id;
// Tokens the ADMIN ended (People → Kick, Reset password), remembered for a while. In
// sign-in modes "open" and "transition" a request with a dead token would pass as a
// visitor's, and a signed-out TV would go on showing Home. One that still presents
// one of these is told to sign in again (lib/resetgate.js). RAM only.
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
// The kids profile a token was issued to, read off the token itself, alive or dead.
// Null for any other token, and for a profile no longer a kids one.
const kidsTokenProfile = (token) => {
  const m = /^kid\.([\w-]{1,40})\.[a-f0-9]{48}$/.exec(String(token || ""));
  return m && kidsOf(m[1]) ? m[1] : null;
};

// ---------- kids profiles + the household PIN ----------
// `kids: { maxAge }` turns the age-rating gate on (rules in lib/kids.js, the gate in
// routes/api.js). update() does NOT accept it: the profile's own password must not
// be enough to switch it off. Only the household PIN (routes/profiles.js) or the
// admin (routes/admin.js) reach setChildMode.
const kidsRules = require("./lib/kids");
// { maxAge } while the profile is limited (children mode, or an old kids profile),
// else null. EVERY age check on the server reads this.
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

// ---------- children mode (docs/children-mode.md) ----------
// Per ACCOUNT: `childMode: { maxAge, since }` while on, and the passcode `childPass:
// { salt, hash, setAt, from? }`, scrypt like a password, never logged, and KEPT when
// children mode goes off, so the parent is not asked to choose one again. update()
// accepts neither.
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
    // (0 for a kids profile carried over by the migration: it has been on since before
    // there was a "since", and its devices' locks stand)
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
// The passcode gone. Children mode can't stand without one (nobody could leave it),
// so it goes off too: the admin's "Clear passcode" and the account's own "Forgot the
// passcode?" both end here.
const clearChildPass = (id) => {
  const p = getRaw(id);
  if (!p) return { error: "not found" };
  delete p.childPass;
  delete p.childMode;
  delete p.kids;
  store.save();
  return { ok: true, profile: pub(p) };
};
// Is this the account's passcode? A profile still carrying the OLD kids field
// answers to the household PIN. No passcode: always false, after the same scrypt
// (timing says nothing).
const verifyChildPass = async (id, code) => {
  const p = getRaw(id);
  if (p && p.childPass && p.childPass.hash && kidsRules.validPin(code)) {
    return verifyHash(code, p.childPass.salt, p.childPass.hash);
  }
  if (p && !(p.childPass && p.childPass.hash) && p.kids && typeof p.kids.maxAge === "number") return verifyKidsPin(code);
  await hashPassword("0000");
  return false;
};
// Does anything still lean on the household PIN: a passcode the migration copied
// from it and nobody has changed since, or a kids profile not migrated yet? Until
// neither is left the admin page does not offer to remove the PIN.
const householdPinNeeded = () =>
  store.data.profiles.some((p) => (p.kids && typeof p.kids.maxAge === "number") ||
    (p.childPass && p.childPass.from === "household-pin"));

// ONE PIN for the household, 4–6 digits: salted scrypt, never logged. It guards
// switching kids mode on or off from the app and leaving a kids profile.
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
// THE PIN ALSO STANDS IN FOR A MISSING PASSWORD. Once the house has a PIN and a kids
// profile, a grown-up's profile with NO password is the way round both: one tap at
// the wall. Such a profile then opens with the household PIN (routes/profiles.js
// asks for it wherever an unlock token is handed out). Kids profiles and
// password-protected ones are untouched.
const kidsGuard = () => kidsPinSet() && store.data.profiles.some((p) => !!limitOfRaw(p));
const needsKidsPin = (id) => {
  if (!kidsGuard()) return false;
  const p = getRaw(id);
  return !!p && !p.passwordHash && !limitOfRaw(p);
};

// With no PIN set: always false (the routes decide what an unset PIN means). A
// wrong-shaped guess still costs one scrypt, so timing says nothing.
const verifyKidsPin = async (pin) => {
  const k = store.data.kidsPin;
  if (!k || !k.hash || !kidsRules.validPin(pin)) {
    await hashPassword("0000");
    return false;
  }
  return verifyHash(pin, k.salt, k.hash);
};

// Is this the profile's current password? No token, no side effect.
const checkPassword = async (id, password) => {
  const p = getRaw(id);
  return !!(p && p.passwordHash && (await verifyHash(password, p.passwordSalt, p.passwordHash)));
};

const unlock = async (id, password) => {
  const p = getRaw(id);
  if (!p) return { error: "not found" };
  if (p.locked) return { error: "locked by admin" };
  // no password: it opens freely (a Google-only one is still asked for its first password)
  if (!p.passwordHash) return { ok: true, token: issueToken(id), mustReset: resetDue(id), ...(setupDue(id) ? { passwordSetup: true } : {}) };
  if (!(await opens(p, password))) return { error: "wrong password" };
  return { ok: true, token: issueToken(id), mustReset: resetDue(id) };
};

// Admin lockdown: a locked profile can't be entered, unlocked, edited, or used for
// any per-profile data until an admin unlocks it. Locking ends every live unlock
// token at once.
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

// Admin: a new password is REQUIRED (People → "Reset password"). While the flag is
// set, the profile's sessions and unlock tokens are RESTRICTED: the current password
// still signs in, but opens nothing except the route that saves a new one
// (lib/resetgate.js). Saving one clears the flag (setPassword), as does the admin
// choosing one (adminSetPassword).
//
// The flag is not set, and the answer says why, in two cases (routes/admin.js still
// signs the profile out everywhere):
//   noPassword   there is nothing to reset. The household PIN is a different secret
//                (setKidsPin), never touched from here.
//   kidsProfile  a child may not change the profile's password (lib/kids.js), and a
//                requirement nobody can meet would shut the profile for good. A grown-up
//                sets it: the admin's "Set password".
const setMustReset = (id, on) => {
  const p = getRaw(id);
  if (!p) return null;
  if (on && !p.passwordHash) return { ...pub(p), noPassword: true };
  if (on && kidsOf(id)) return { ...pub(p), kidsProfile: true };
  if (on) {
    p.mustReset = true;
    // every unlock of the profile ends with the request (remembered: see tokenEnded).
    // Withdrawing ends nothing: what was opened meanwhile was opened with the right
    // password.
    revokeTokensFor(id, { remember: true });
  } else {
    delete p.mustReset;
  }
  store.save();
  return pub(p);
};
// Is a new password due on this profile? Only one that HAS a password can owe one,
// and never a kids profile, which could not meet it.
const resetDue = (id) => {
  const p = getRaw(id);
  if (!p || limitOfRaw(p)) return false;
  // or a first password, owed by a Google-only profile
  return !!((p.mustReset && p.passwordHash) || (p.mustSetPassword && !p.passwordHash));
};
// Admin "kick": every unlock token of this profile, gone (routes/admin.js revokes
// the sign-in sessions too). `remember`: a request that still shows one of them is
// told to sign in again (`but`: not the one of the device that asked for this).
const revokeTokensFor = (id, { remember = false, but = null } = {}) => {
  for (const [t, pid] of tokens) {
    if (pid !== id) continue;
    tokens.delete(t);
    if (remember && t !== but) rememberEnded(t);
  }
  if (remember) require("./lib/push").unlocksEnded(id);
};

// "Follow" is gone (1.16.0): My List is the one list. What somebody followed goes to its old end, once.
const followsToList = () => {
  const { metaCached } = discoverLib();
  let people = 0;
  for (const p of store.data.profiles) {
    if (!p.follows) continue;
    const { watchlist } = stateFor(p.id);
    for (const f of p.follows) {
      const m = metaCached("series", f.imdbId) || {};
      const ref = { stream: true, imdbId: f.imdbId, type: "show", title: m.title || f.title || "", poster: m.poster || null, year: m.year || null };
      if (!watchlist.some((e) => sameIdentity(e, ref))) watchlist.unshift(ref);
    }
    delete p.follows;
    bumpSignals(p.id);
    people++;
  }
  if (people) store.save();
  return people;
};

// Recent searches, kept on the profile so every device shows the same list. Newest
// first, one entry per query whatever its capitals, 12 at most.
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
  if (getRaw(id) && noteSearch(stateFor(id), q)) store.save(id);
  return searchesOf(id);
};
const removeSearch = (id, q) => {
  if (!getRaw(id)) return [];
  dropSearch(stateFor(id), q);
  store.save(id);
  return searchesOf(id);
};

// Set, change, or remove (empty newPassword) a profile's password. Changing or
// removing an existing password requires the current one.
const setPassword = async (id, newPassword, currentPassword, { but = null } = {}) => {
  const p = getRaw(id);
  if (!p) return { error: "not found" };
  if (p.passwordHash && !(await verifyHash(currentPassword, p.passwordSalt, p.passwordHash))) {
    return { error: "wrong password" };
  }
  // A forced reset asks for a NEW password: the old one may be the very thing that leaked.
  if (resetDue(id)) {
    if (!newPassword) return { error: "Choose a password. This profile can't be used without one now.", code: "needed", field: "newPassword" };
    if (await verifyHash(String(newPassword), p.passwordSalt, p.passwordHash)) {
      return { error: "That's the old password. Choose a different one.", code: "same", field: "newPassword" };
    }
  }
  if (!newPassword) {
    // A claimed profile's password IS its sign-in credential: removing it would end the
    // sign-in for good (claiming is one-time, and login refuses password-less profiles).
    // (known by an email alone, where faces are picked freely: it stays theirs to remove)
    if (p.username || p.googleSub || (isClaimed(p) && require("./lib/authmode").get() === "closed")) {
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
    revokeTokensFor(id, { remember: true, but }); // (the sign-ins: whoever calls this)
  }
  store.save();
  return { ok: true };
};

// ---------- new-profile requests (admin approval) ----------
// A stranger on the LAN can reach the profile gate, so "add profile" is a REQUEST:
// nothing enters `profiles` until an admin approves it. The password is hashed at
// request time; the plaintext is never stored.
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

const NAME_TAKEN = { error: "That name is taken. Add a letter or a number to it.", field: "name", code: "taken" };
const nameTaken = (name, by = null) => {
  const n = String(name).trim().toLowerCase();
  return (
    store.data.profiles.some((p) => p !== by && (p.name || "").trim().toLowerCase() === n) ||
    store.data.pending.some((r) => (r.name || "").trim().toLowerCase() === n)
  );
};

// Two doors feed this queue: the profile wall's "Add profile" (name + password) and
// the login screen's "Request access" (also username / email / a server-verified
// Google identity).
const requestProfile = async ({ name, color, avatar, password, realName, note, ip, device, username, email, googleSub, googleEmail }) => {
  const clean = String(name || "").trim().slice(0, 24);
  if (!clean) return { error: "Enter your name.", field: "name" };
  // Sign-in identity (optional — the wall's flow sends none of these).
  const uname = normUsername(username);
  const e = normEmail(email);
  const refusal = () => {
    if (nameTaken(clean)) return NAME_TAKEN;
    if (username && uname.length < 2) return { error: "Use at least 2 letters or numbers.", field: "username" };
    if (uname && usernameTaken(uname)) return { error: "That username is taken. Try another.", field: "username", code: "taken" };
    if (e && !validEmail(e)) return { error: "That email doesn't look right.", field: "email" };
    if (e && emailTaken(e)) return { error: "That email is already used by a profile.", field: "email", code: "taken" };
    if (googleSub && byGoogleSub(googleSub)) return { error: "That Google account is already linked to a profile. Sign in with it instead." };
    return null;
  };
  const refused = refusal();
  if (refused) return refused;
  // A password is what makes the profile private: REQUIRED, for a Google request too.
  // The rule is lib/passrules.js, as for every new password.
  const bad = require("./lib/passrules").check(password);
  if (bad) return bad;
  // Without a cap, anyone who can reach the gate could fill the store with
  // requests. Rejecting rather than rotating keeps the admin's queue honest.
  if (store.data.pending.length >= MAX_PENDING) {
    return { error: "The list of requests is full. Ask the admin to go through it, then try again." }; // (strangers read this: it names nobody)
  }
  const hashed = password ? await hashPassword(String(password)) : null;
  // (the hash takes a moment: a double tap's second request is in by now)
  const late = refusal();
  if (late) return late;
  const face = freshFace(store.data.profiles.map((p) => p.avatar));
  const req = {
    id: crypto.randomBytes(6).toString("hex"),
    name: clean,
    color: isColour(color) ? color : face.colour,
    avatar: isFace(avatar) ? avatar : face.id,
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

// Promote a request into a real profile, password hash and all. The request is
// spliced out before anything else can see it: two clicks on Approve must not create
// two profiles.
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
  if (byGoogleSub(r.googleSub)) {
    return { error: "That Google account got linked to a profile while this request waited — reject it and have them re-request" };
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
// Who has been getting into each profile, deduped per (IP, device). An existing
// row's `last` is only persisted every few minutes; a new row or a failed password
// is saved at once, since those are what an admin wants to see.
const ACCESS_MAX_ROWS = 30;
const ACCESS_MAX_GUESSES = 10; // of them, rows that never got in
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
    row = { key, ip: addr, device: device || null, first: now, last: now, count: failed ? 0 : 1, fails: failed ? 1 : 0, ...(failed ? {} : { in: now }) };
    rows.push(row);
    // The one not seen for the longest goes: an old guess while there are many of them,
    // so that an attacker cycling IPs can't push the person's own devices out.
    if (rows.length > ACCESS_MAX_ROWS) {
      const guesses = rows.filter((r) => !r.count);
      const from = guesses.length > ACCESS_MAX_GUESSES ? guesses : rows.filter((r) => r.count);
      rows.splice(rows.indexOf(from.reduce((a, b) => (b.last < a.last ? b : a))), 1);
    }
    store.save(profileId);
    return;
  }
  const stale = now - (row.last || 0) > ACCESS_TOUCH_MS;
  if (failed) { row.fails++; row.in = row.in || (row.count && row.last) || 0; }
  else { row.count++; row.in = now; }
  row.last = now;
  if (failed || stale) store.save(profileId);
};

const accessFor = (profileId) =>
  [...rowsFor(profileId)].sort((a, b) => b.last - a.last);

// Has this profile been opened from this address before? There its own count of wrong tries
// (lib/authlimit.js) is not asked, only the address's: a stranger who guesses at somebody's
// password all day from elsewhere must not keep the person out at home.
const gotInFrom = (profileId, ip) => {
  const rows = store.data.access[profileId];
  return Array.isArray(rows) && rows.some((r) => r.count > 0 && require("./lib/authlimit").sameLine(r.ip, ip));
};

// When this profile was last used from ANY device, before right now. Call it BEFORE
// recordAccess(), or you just get the current moment back. (`in`: the row's last time with the
// right password; a guess is nobody's visit. A row from before that says so by its `count`.)
const lastSeenBefore = (profileId) => {
  let last = 0;
  for (const r of rowsFor(profileId)) last = Math.max(last, r.in || (r.count && r.last) || 0);
  return last;
};

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const isColour = (v) => typeof v === "string" && HEX_COLOR.test(v);
// The avatar stays SHORT text (emoji) — the TV prints it literally at
// fontSize 48, so a path or long string here would render as text there.
const isFace = (v) => typeof v === "string" && v.length > 0 && v.length <= 8;
const THEMES = ["aurora", "oled", "warm"];
// The on/off choices a profile carries (see `update` for each).
// (groupTutorialSeen: "What do we watch tonight?" has shown this person its
// first-time explanation. tasteAsked: "Pick a few you loved" has been offered once,
// before the first Home.)
const PREF_SWITCHES = ["smartDownloads", "smartCleanup", "usageStats", "autoplayNext", "subsDefault", "readyNotice", "groupTutorialSeen", "tasteAsked", "skipIntros", "homeTrailers"];
// Player options that follow the person, each a closed set:
//   nightMode, dialogueBoost   the sound (default off)
//   subSize … subPos           how subtitles look (defaults: M, white, box,
//                              75 % box, bold, lower)
// (The subtitle DELAY is not here: it belongs to one title's one track, on the device.)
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
  // `fields.kids` is deliberately NOT read here — see setChildMode: this route is
  // reachable with the profile's own password, kids mode needs the PIN.
  // (one name, one person, as when the profile was asked for: the admin's lists and what
  // was watched go by it)
  const name = String(fields.name || "").trim().slice(0, 24);
  if (name && name !== p.name) {
    if (nameTaken(name, p)) return NAME_TAKEN;
    const was = p.name;
    p.name = name;
    // (what was watched under the old name alone stays theirs; two of one name: nobody can say whose)
    if (!store.data.profiles.some((x) => x.name === was)) telemetryLib().renamed(id, was);
  }
  if (isColour(fields.color)) p.color = fields.color;
  if (isFace(fields.avatar)) p.avatar = fields.avatar;
  // Appearance follows the profile to every device.
  if (typeof fields.theme === "string" && THEMES.includes(fields.theme)) p.theme = fields.theme;
  if (isColour(fields.accent)) p.accent = fields.accent;
  if (fields.accent === null) delete p.accent; // back to the default violet
  // Boolean switches only, by name: nothing arbitrary lands in the store.
  // WHAT LIVES HERE FOLLOWS THE PERSON to every device (website, every TV):
  //   smartDownloads  get the next episode ready            default on
  //   smartCleanup    tidy up after watching                default on
  //   usageStats      usage stats (ENFORCED in routes/usage.js: a batch
  //                   from a profile that opted out is dropped)  default on
  //   autoplayNext    play the next episode by itself       default on
  //   subsDefault     subtitles on by themselves            default on
  //   readyNotice     tell me when a download is ready (the
  //                   in-app notice and Web Push; media/downloads.js) default on
  //   skipIntros      skip intros and recaps by itself       default off
  //   homeTrailers    a suggestion shows its trailer, without
  //                   sound, on Home (TV and computer)       default on
  //   subLang         subtitle language (any|he|en|ru)      default any
  //   subLang2        the language after it, for a title that has nothing
  //                   in the first (none|he|en|ru)          default none
  //   voiceLang       voice search listens in (auto|he|en)  default auto
  //   audioLang, subPick   what was last picked in the player
  //   nightMode, dialogueBoost, subSize, subColor, subBg, subOpacity,
  //   subWeight, subPos    the player options (PLAYER_OPTIONS above)
  // A key that is absent means "the default". What belongs to the SCREEN stays on the
  // device and is never stored here: a TV's download notices.
  if (fields.prefs && typeof fields.prefs === "object") {
    p.prefs = p.prefs || {};
    for (const k of PREF_SWITCHES) {
      if (typeof fields.prefs[k] === "boolean") p.prefs[k] = fields.prefs[k];
    }
    // The subtitle language is a closed set, so it can ride along too.
    if (["any", "he", "en", "ru"].includes(fields.prefs.subLang)) p.prefs.subLang = fields.prefs.subLang;
    if (["none", "he", "en", "ru"].includes(fields.prefs.subLang2)) p.prefs.subLang2 = fields.prefs.subLang2;
    // ---- player options: sound and the look of subtitles ----
    // Closed sets too (PLAYER_OPTIONS above). The same table is public/js/subStyle.js +
    // audiofx.js on the site and tv-native/src/subStyle.ts + audioFx.ts on the TV;
    // test/player-options.test.js holds the three together. A value outside its set
    // changes nothing.
    for (const [k, allowed] of Object.entries(PLAYER_OPTIONS)) {
      if (Object.hasOwn(fields.prefs, k) && allowed.includes(fields.prefs[k])) p.prefs[k] = fields.prefs[k];
    }
    // The language voice search listens in (the site's and the TV's mic):
    // "auto" follows the device's own language. A closed set too.
    if (["auto", "he", "en"].includes(fields.prefs.voiceLang)) p.prefs.voiceLang = fields.prefs.voiceLang;
    // ---- picture and sound on the TV (closed sets) ----
    //   matchFrameRate  the TV switches its screen to the film's frame rate
    //                   while it plays: "auto" (default) | "off"
    //   surround        the TV passes Dolby / DTS sound to the TV or soundbar
    //                   as it is when they take it: "auto" (default) |
    //                   "stereo" (always decoded / made stereo). The server's
    //                   play decision reads it too (routes/avcaps.js)
    // Browsers can do neither; the website shows both under "On the TV".
    if (["auto", "off"].includes(fields.prefs.matchFrameRate)) p.prefs.matchFrameRate = fields.prefs.matchFrameRate;
    if (["auto", "stereo"].includes(fields.prefs.surround)) p.prefs.surround = fields.prefs.surround;
    // Shows whose intro is skipped by itself ("Always skip for this show?", asked in the
    // player): show ids, the newest first.
    if (Array.isArray(fields.prefs.skipShows)) {
      const ids = fields.prefs.skipShows.filter((x) => typeof x === "string" && /^[\w-]{1,80}$/.test(x));
      p.prefs.skipShows = [...new Set(ids)].slice(0, 200);
    }
    // What the viewer last picked in the player, so it follows the profile: an audio
    // language tag ("he", "en", "ru", or another dub's tag as the file carries it,
    // "fre"). A short plain string; null clears.
    {
      const v = fields.prefs.audioLang;
      if (v === null) delete p.prefs.audioLang;
      else if (typeof v === "string" && /^[\w .()\-֐-׿]{1,40}$/.test(v)) p.prefs.audioLang = v;
    }
    // The subtitle pick is a closed set: "off" | "he" | "en" | "ru". What an older
    // client still sends, a tag ("eng") or a label ("English - SDH", "Hebrew [Forced]"),
    // is folded to its language by the players' own rule (public/js/lang.js normPick);
    // any other language changes nothing. A label an older build left in the store is
    // folded, or dropped, on the way past. null clears.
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
  // Home row composition: {order: [rowIds], hidden: [rowIds]}. Ids are opaque strings,
  // bounded and never interpreted. Empty prefs delete the field (back to defaults).
  store.save(id);
  return pub(p);
};

// Franchise order: which order this person watches a franchise in ("release" |
// "story"), per franchise. The franchise page's switch, the title page's "12 of 34",
// the end card's next title and Continue the franchise all follow it. Ids are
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
  store.save(id);
  return order;
};

// Moves whenever a taste signal changes. The recommender caches its model against
// it, so a fresh rating reshapes the rows on the next home load.
const signalStamps = new Map();
const bumpSignals = (profileId) =>
  signalStamps.set(profileId, (signalStamps.get(profileId) || 0) + 1);
const signalsStamp = (profileId) => signalStamps.get(profileId) || 0;

// Two stamps, for "is this kept answer still right?" without comparing answers.
//
// shapeStamp: everything about the household that is NOT one profile's watch state
// (profiles, names, kids limits, locks, row preferences, the kids PIN, pending
// requests). The writes of somebody watching do not move it; the Home memo
// (routes/api.js) needs that. Worked out lazily: a save marks it stale, the next
// reader compares a serialisation of a few kilobytes.
//
// stateStamp: what one profile's /state answer is built from (routes/profiles.js).
// Every write that names THIS profile (`store.save(id)`) or nobody (savedRev) moves it, and
// every playback save of it, which goes to the watch journal (stateRevs); the library and the
// IMDb ids decide the title rows a library id is filled from (ensureTitles).
let savedRev = 0;
const stateRevs = new Map(); // profile id -> its own writes (bounded by the profiles there are)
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
  store.save = (of = null) => { shapeStale = true; if (of) bumpState(of); else savedRev++; return save(); };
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

// Taste signals: titles the person SAID they love (the onboarding picker). Stronger
// than inferred signals; the recommender reads them beside likedGenres. Bounded and
// validated.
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
  store.save(profileId);
  return state.likedTitles;
};
const getLikedTitles = (profileId) => stateFor(profileId).likedTitles || [];

// The swipe picker's three answers. One title has at most ONE: "Love" is an entry in
// likedTitles, "Not for me" one in `dislikedTitles` (a small negative signal:
// recs/person.js), "Haven't seen" one in `tasteSkipped` (no signal, only so the
// picker does not ask again). Bounded; the oldest go first.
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
  store.save(profileId);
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
  try { require("./lib/groupdealt").forget(id); } catch {} // and what Pick together dealt them
  delete store.data.access[id]; // no orphan device log for a profile that's gone
  store.save();
  try { require("./lib/push").dropProfile(id); } catch {} // nor a phone still asking for its pushes
  try { require("fs").rmSync(path.join(config.DATA_DIR, "avatars", `${id}.jpg`), { force: true }); } catch {} // nor their photo
  return true;
};

// `meta` (optional): the play-item for a torrent stream, stored so Continue Watching
// can render + resume it (torrent ids aren't in the scanner).
//
// `opts.at`: when the position was really reached, for a save delivered late (a copy
// watched with no server, its minutes queued on the device). Stamped "now" it would
// beat everything watched since on other devices, so a late save older than what
// this title's history holds is dropped, and a newer one keeps its own time (never
// later than now).
// `opts.undo`: the Undo of a ✕ on Continue Watching: the series comes back with the
// row (hideSeries, below).
// -> false when the save was dropped as older than the history.
const setProgress = (profileId, itemId, position, duration, meta, opts = {}) => {
  const state = stateFor(profileId);
  const now = Date.now();
  let stamp = now;
  const at = Number(opts && opts.at);
  if (Number.isFinite(at) && at > 0) {
    // `sentAt`: the device's clock when it sent this. `at` is on the same clock, so how
    // long ago it was watched is sentAt − at, whatever that clock is off by. Without it,
    // `at` is taken as it is.
    const sentAt = Number(opts && opts.sentAt);
    stamp = Number.isFinite(sentAt) && sentAt > 0
      ? now - Math.max(0, Math.floor(sentAt - at))
      : Math.min(now, Math.floor(at));
    const cur = state.progress[itemId];
    const item = (meta && typeof meta === "object" ? meta : null) || state.streamItems[itemId];
    const tkey = titleKeyOf(itemId, item);
    const t = tkey ? state.titles[tkey] : null;
    // (a mark by hand and the ✕ are history too: a mark keeps the row's old stamp, and
    // a film's ✕ takes the row away. A series the ✕ hid stays hidden by itself.)
    let off = 0;
    if (!(opts && opts.undo)) {
      if (state.dismissed && tkey && !tkey.includes(":")) off = state.dismissed[tkey] || 0;
      // (and so is taking it out of the history, a line or all of it)
      const f = state.forgotten;
      if (f) off = Math.max(off, f.all || 0, f[watchHistoryLib().lineOf(itemId, item, historyDeps())] || 0);
    }
    const last = (r) => (r ? Math.max(r.updatedAt || 0, (r.marked && r.markedAt) || 0) : 0);
    if (Math.max(last(cur), last(t), off) > stamp) return false;
  }
  // Seen to its end, and opened again for a moment: it stays seen, whichever copy was opened.
  if (!continueRowLib().begun({ position }) && seenBefore(state, itemId, meta)) return true;
  bumpSignals(profileId);
  const finished = duration > 0 && position / duration > 0.95;
  const row = {
    position: Math.floor(position),
    duration: Math.floor(duration),
    finished,
    updatedAt: stamp,
  };

  // A rewatch: this title was FINISHED by watching it (not by a mark), at least six
  // hours ago, and is played from the first half again. Counted once per return and
  // carried on the row; the recommender reads it as "liked enough to come back to"
  // (recs/person.js).
  const plays = rewatchCount(state.progress[itemId], row);
  if (plays > 0) row.plays = plays;
  state.progress[itemId] = row;
  // `torrent|…` was actually played; `stream|…` is a title marked watched by hand
  // without playing it here. Both keep their meta: streamEpisodeProgress reads it to
  // answer "have I seen this episode?" for a title that isn't in the library.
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
  journal.note(profileId, { progress: [itemId], titles: titled ? [key] : [], streamItems: metaKept ? [itemId] : [] });
  // (an Undo lifted the ✕'s hidden stamp, which the journal does not carry: without a
  // full write now, a restart would bring the hide back)
  if (opts && opts.undo) store.save();
  return true;
};

const seenBefore = (state, itemId, meta) => {
  const key = titleKeyOf(itemId, state.streamItems[itemId] || (typeof meta === "object" ? meta : null));
  const row = (key && state.titles[key]) || state.progress[itemId];
  return !!row && (!!row.finished || leftInCredits(state, key || itemId, row));
};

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
// `state.progress` is keyed by what was PLAYED (library id, torrent file,
// hand-ticked stream key). `state.titles` is keyed by what it WAS, the IMDb id plus
// season+episode for an episode, and holds the freshest row across every alias. The
// player, Continue Watching and the watched flags read the title: a show streamed on
// Monday and downloaded on Tuesday is one history.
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
  // (marked before anybody knew which title it was: still a mark, not a watch)
  if (row.marked) Object.assign(state.titles[key], { marked: true, markedAt: row.markedAt, prior: row.prior || null });
  return true;
};

// Fold every progress row of one profile into its title rows (newest wins). Pure
// over the state + a key resolver. Run whenever the library or the IMDb cache
// changes, since either can make a row resolvable (a show's id learned, a download
// landed); it is also the migration for stores written before titles.
const foldTitles = (state, keyFor) => {
  let changed = false;
  for (const [itemId, prog] of Object.entries(state.progress || {})) {
    if (!prog) continue;
    const key = keyFor(itemId, state.streamItems && state.streamItems[itemId]);
    if (key && writeTitle(state, key, prog, itemId)) changed = true;
  }
  return changed;
};

// The progress map a client should see: the raw alias rows, plus every library item
// filled in from its title row when that is the freshest, so `progress[libraryId]`
// answers for a title first watched as a stream. Read-only: nothing is written back.
const pickRow = (t) => ({ position: t.position, duration: t.duration, finished: !!t.finished, updatedAt: t.updatedAt, ...(t.marked ? { marked: true } : {}) });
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

// Keep a profile's title rows current with the library and the IMDb cache.
// Memoized on identity.js's stamp: a no-op on the hot path, a full fold when
// something changed. After a scan everybody's are folded, a person at a time.
// (A file that was taken for another title: its row leaves that one, or a title nobody
// saw would go on counting as watched.)
const titlesFor = new Map(); // profileId -> the stamp its rows were folded under
const ensureTitles = (profileId) => {
  const identity = identityLib();
  const keys = identity.ensureStamped();
  const stamp = `${scanner.index.version}|${imdbLib().version()}`;
  if (titlesFor.get(profileId) === stamp) return keys;
  const state = stateFor(profileId);
  const wrong = [];
  for (const key of Object.keys(state.titles)) {
    const row = state.titles[key];
    if ((keys.get(row.itemId) || key) !== key) { wrong.push(row); delete state.titles[key]; }
  }
  for (const row of wrong) writeTitle(state, keys.get(row.itemId), row, row.itemId);
  if (foldTitles(state, identity.titleKeyFor) || wrong.length) store.save(profileId);
  titlesFor.set(profileId, stamp);
  return keys;
};
scanner.events.on("scanned", () => {
  require("./lib/slices").slowly((function* () {
    // (only the profiles there are, not a state left behind for an id that is no profile)
    for (const id of Object.keys(store.data.state || {})) if (exists(id)) { ensureTitles(id); yield; }
  })()).catch((e) => console.warn("[profiles] title history fold failed:", e && e.message ? e.message : e));
});
scanner.events.on("swapped", (before, after) => {
  try { keepForGone(before, after); } catch (e) {
    console.warn("[profiles] lists and stars of gone files:", e && e.message ? e.message : e);
  }
});

// A library id that left the listing (the file deleted or renamed, or its film's other
// file now stands for it): My List and the stars people have under it go on under the
// title. (A drive that is away keeps its titles listed: scanner.js keepDownRoots.)
const titlesById = ({ movies, shows }) => new Map([...movies, ...shows].flatMap((t) => [t.id, ...(t.copies || [])].map((id) => [id, t])));
const keepForGone = (before, after) => {
  const here = titlesById(after);
  const gone = new Map(); // id -> the title, as My List keeps one that is not in the library
  for (const [id, t] of titlesById(before)) {
    const imdbId = here.has(id) ? null : t.imdbId || identityLib().imdbIdFor(t);
    if (imdbId) gone.set(id, { stream: true, imdbId, type: t.type, title: t.title, poster: null, year: t.year || null, genres: t.genres || [], rating: t.rating || null });
  }
  if (!gone.size) return;
  let changed = false;
  for (const p of store.data.profiles) {
    const s = stateFor(p.id);
    const starred = Object.keys(s.ratings).filter((id) => gone.has(id));
    if (!starred.length && !s.watchlist.some((e) => gone.has(e))) continue;
    s.watchlist = s.watchlist.map((e) => gone.get(e) || e);
    for (const id of starred) {
      const { imdbId } = gone.get(id);
      if (!s.ratings[imdbId]) s.ratings[imdbId] = s.ratings[id];
      delete s.ratings[id];
    }
    bumpSignals(p.id);
    changed = true;
  }
  if (changed) store.save();
};

// Raw alias rows — what was played, as played. Aggregators (Wrapped, taste)
// read this so a title is never counted twice.
const getProgress = (profileId) => stateFor(profileId).progress;

// The whole stored state of one profile, for the recommender (recs/person.js reads
// it in one pass). Read-only by contract: callers never write to it.
const stateOf = (profileId) => stateFor(profileId);

// The client-facing view: raw rows plus library ids filled from their title.
const getProgressView = (profileId) => materializeProgress(stateFor(profileId), ensureTitles(profileId));

// Title rows split the way the browser reads them: episodes keyed
// "imdbId:season:episode", films keyed by IMDb id. Covers library-played titles too.
const titleRows = (profileId, wantEpisodes) => {
  ensureTitles(profileId);
  const out = {};
  for (const [key, t] of Object.entries(stateFor(profileId).titles)) {
    if (key.includes(":") !== wantEpisodes) continue;
    out[key] = pickRow(t);
  }
  return out;
};

// The history as the apps get it (GET …/state). A stop in the end credits is
// "finished" here by the same rule as Home's row (continuerow.isDone), so a title's
// page and Home name the same episode. A film is said to be finished only where its credits are
// known: the row may leave out one stopped at 92 %, but opened again it goes on from there and
// not from the beginning. The stored rows stay as they are.
const clientHistory = (profileId) => ({
  progress: getSeenView(profileId),
  episodeProgress: asSaid(profileId, titleRows(profileId, true)),
  streamProgress: asSaid(profileId, titleRows(profileId, false)),
});
const asSaid = (profileId, rows) => {
  const state = stateFor(profileId);
  for (const [id, p] of Object.entries(rows)) if (leftInCredits(state, id, p)) rows[id] = { ...p, finished: true };
  return rows;
};
// The title view alone, told the same way: what Home counts as seen.
const getSeenView = (profileId) => asSaid(profileId, getProgressView(profileId));
// `id`: what was played, or a title's key.
const leftInCredits = (state, id, p) => {
  if (!p || p.finished || !(p.duration > 0) || p.position < p.duration * 0.6) return false;
  const { isDone, inCredits } = continueRowLib();
  const stream = (meta) => ({ episode: !!meta && meta.season != null && meta.season !== "", creditsAt: streamCreditsAt(meta, p) });
  const what = () => {
    if (/^(torrent|stream)\|/.test(id)) return stream(state.streamItems[id]);
    if (/^tt\d/.test(id)) {
      const [imdbId, season, episode] = id.split(":");
      return stream(season == null ? { imdbId } : { imdbId, season: Number(season), episode: Number(episode) });
    }
    const it = scanner.findById(id);
    return it && it.showId ? { episode: true, creditsAt: libraryCreditsAt(id, it.showId, p) } : { episode: false, creditsAt: null };
  };
  const { episode, creditsAt } = what();
  return episode ? isDone(p, { episode, creditsAt }) : inCredits(p, creditsAt);
};

// One title's shared history row as stored ("tt123" / "tt123:1:4"), marks
// and all. Null when this profile has no history of it.
const getTitleRow = (profileId, key) => {
  ensureTitles(profileId);
  return stateFor(profileId).titles[key] || null;
};
/** All of them, as stored: title key -> row. Read-only. */
const titlesOf = (profileId) => { ensureTitles(profileId); return stateFor(profileId).titles; };

// The stored play-item for a streamed title: it rebuilds a torrent item after a page
// refresh, when the client's in-memory pendingItems is gone.
const getStreamItem = (profileId, itemId) => stateFor(profileId).streamItems[itemId] || null;

// The whole map. Home needs it to turn `torrent|<hash>|<idx>` progress keys back
// into IMDb ids: the key names a torrent, not a title.
const getStreamItems = (profileId) => stateFor(profileId).streamItems;

// Raw watchlist entries (local id strings / stream refs), for callers that need
// the entry rather than the rendered card watchlistItems() returns.
const getWatchlist = (profileId) => stateFor(profileId).watchlist;

// One show in one person's history, episode by episode (media/smartclean.js). A mark
// by hand counts from the moment it was made.
const showHistory = (profileId, imdbId) => showHistories(profileId).get(imdbId) || [];
/** Every show of theirs at once: imdbId -> the same rows. */
const showHistories = (profileId) => {
  ensureTitles(profileId);
  const out = new Map();
  const state = stateFor(profileId);
  for (const [key, t] of Object.entries(state.titles)) {
    if (!t || !key.includes(":")) continue;
    const [id, s, e] = key.split(":");
    const season = Number(s);
    const episode = Number(e);
    if (!Number.isFinite(season) || !Number.isFinite(episode)) continue;
    if (!out.has(id)) out.set(id, []);
    out.get(id).push({ season, episode, position: t.position || 0, finished: !!t.finished || [t.itemId, key].some((k) => leftInCredits(state, k, t)), updatedAt: (t.marked && t.markedAt) || t.updatedAt || 0 });
  }
  return out;
};
const streamEpisodeProgress = (profileId) => titleRows(profileId, true);

// Watched flags for streamed films, keyed by IMDb id (streamEpisodeProgress, above:
// keyed "imdbId:season:episode"). `progress[item.id]` cannot answer this for a
// streamable title (see watchState in public/js/state.js).
const streamTitleProgress = (profileId) => titleRows(profileId, false);

// `item` is a local id string or a stream ref object (see entryKey).
const toggleWatchlist = (profileId, item, add) => {
  bumpSignals(profileId);
  const state = stateFor(profileId);
  // Dedupe on the EXACT stored key only: an identity twin in the OTHER form is
  // welcome, because each carries what the other lacks (the stream ref holds
  // imdbId/genres that New Episodes and the genre filter need; the library id survives
  // the stream cache expiring). materializeWatchlist collapses twins to one card, and
  // removal is identity-aware, so one remove takes both.
  const exact = state.watchlist.some((e) => entryKey(e) === entryKey(item));
  if (add && !exact) state.watchlist.push(item);
  if (!add) {
    // Build the library maps ONCE for the whole sweep — bare sameIdentity
    // rebuilds them per stream-ref entry (O(watchlist × library) per click).
    const identity = identityLib();
    const maps = identity._internals.libraryMaps();
    const deps = { findLibrary: (r) => identity.findLibraryFor(r, maps) };
    // (two folders of one film are two library ids: the card pressed may be the other one's)
    const known = (e) => (typeof e === "string" ? scanner.findById(e) : e) || {};
    const it = known(item);
    const imdbId = it.imdbId || identity.imdbIdFor(it);
    const twin = (e) => {
      const o = known(e);
      if (!imdbId || (o.imdbId || identity.imdbIdFor(o)) !== imdbId) return false;
      // (two library titles that were given one id by mistake stay two)
      return typeof e !== "string" || typeof item !== "string" || o.title === it.title || identity.titlesMatch(o.title, o.year, it.title, it.year);
    };
    state.watchlist = state.watchlist.filter((e) => !sameIdentity(e, item, deps) && !twin(e));
  }
  store.save(profileId);
  return state.watchlist;
};

// 1..5 stars; 0/null clears the rating. A title has one rating: what stands under its other
// id goes (the answer at the end of a film is kept under the library's id, its page rates
// by the IMDb id, and shows whichever there is).
const setRating = (profileId, itemId, stars) => {
  bumpSignals(profileId);
  const state = stateFor(profileId);
  const n = Math.round(Number(stars) || 0);
  const ids = titleIdsOf(profileId, itemId);
  if (ids.includes(itemId)) for (const id of ids) delete state.ratings[id];
  if (n >= 1 && n <= 5) state.ratings[itemId] = n;
  else delete state.ratings[itemId];
  store.save(profileId);
  return state.ratings;
};

const getRatings = (profileId) => stateFor(profileId).ratings;

// The one question at the end of a film or a season: "Loved it / It was good / Not
// for me". Kept as stars, so everything that reads a rating understands it. Asked
// ONCE per title, and never when it already has stars.
const VERDICT_STARS = { loved: 5, good: 4, notforme: 1 };
const ASKED_MAX = 2000;
// What was playing (an episode, a stream, a file) -> the title it belongs to: every
// id its stars may be kept under, the one they are WRITTEN under first (the
// library's own id when we have the title: what its page reads).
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
  store.save(profileId);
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
  store.save(profileId);
  return state.likedGenres;
};

const getLikedGenres = (profileId) => stateFor(profileId).likedGenres;

// Items for the Continue Watching row: in-progress videos, most recent first, one
// card per series, nothing finished. The rules live in media/continuerow.js.
const continueWatching = (profileId, { allow = null } = {}) => {
  const state = stateFor(profileId);
  // The title view: a library episode first watched as a stream shows up
  // under its library id here, with the stream's position.
  const view = getProgressView(profileId);
  const items = continueRowLib().pick(Object.entries(view), continueDeps(state, view), { allow });
  return items.map(realEpisodeName);
};

// Where a row stands in those rules (continuerow.stageOf): only when that changes does a
// save change what a Home holds.
const homeStage = (profileId, itemId, row) => {
  const e = continueRowLib().resolve(itemId, row, continueDeps(stateFor(profileId)), { keepOwned: true });
  return continueRowLib().stageOf(row, { episode: !!(e && e.ser), creditsAt: row && e ? e.creditsAt() : null });
};
const TICK_GAP_MS = 90 * 1000; // (a player says where it is every few seconds: longer than this apart, it was taken up again)
// …or one begun earlier is gone on with after something else was played: its card comes first
// again, and a show's card turns into that episode.
const takenUpAgain = (profileId, was, is) =>
  !!was && !!is && is.updatedAt - was.updatedAt > TICK_GAP_MS &&
  Object.values(stateFor(profileId).progress).some((r) => r.updatedAt > was.updatedAt && r.updatedAt < is.updatedAt);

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
    progressOfTitle: (imdbId, season, episode) => (imdbId && state.titles[`${imdbId}:${season}:${episode}`]) || null,
    // The show's real episode list, when the catalogue's answer is in memory
    // (never asked for from here).
    seasonsOf: (imdbId) => {
      try { const m = imdbId ? discoverLib().metaCached("series", imdbId) : null; return (m && m.seasons) || null; } catch { return null; }
    },
    creditsLibrary: (episodeId, showId, prog) => libraryCreditsAt(episodeId, showId, prog),
    creditsStream: (meta, prog) => streamCreditsAt(meta, prog),
    upNextDismissed: state.upNextDismissed,
    hidden: state.cwHidden || {},
    // ("torrents": false in config.json: a stream card could not be played)
    streamsOff: () => { try { return !torrentgateLib().enabled(); } catch { return false; } },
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

// Where a library episode's end credits start, as measured on its file, when the
// row's length is that file's (another cut's row is not timed by this file's
// credits).
const libraryCreditsAt = (episodeId, showId, prog) => {
  try {
    const ep = scanner.findById(episodeId);
    if (ep && ep.duration > 0 && prog && prog.duration > 0 && Math.abs(ep.duration - prog.duration) > 90) return null;
    return introdetectLib().creditsStart(episodeId, showId);
  } catch {
    return null;
  }
};

// Is this file of the library watched to the end, by the rule of Continue Watching (stopped in
// the credits is)? `prog`: the person's row of it.
const seenThrough = (id, prog) => {
  if (!prog) return false;
  if (prog.finished) return true;
  const it = scanner.findById(id);
  const episode = !!(it && it.showId);
  return continueRowLib().isDone(prog, { episode, creditsAt: episode ? libraryCreditsAt(id, it.showId, prog) : null });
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

// A library episode whose file carried no name is "Episode 3" in the scanner. When
// the show's metadata is already in memory (never a fetch from here) the card gets
// the real name, as the title page does.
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
  if (i === -1) return null;
  // (another version of the same episode is not the next one)
  const next = flat.slice(i + 1).find((e) => e.season !== flat[i].season || e.episode !== flat[i].episode);
  return next ? { ...next, showId: show.id, showTitle: show.title, cover: show.cover } : null;
};

// Resolve watchlist entries to card items: local ids via the scanner, stream refs
// normalised to a card that opens the Discover page. Pure (deps injected).
// One title, one card: a stream ref whose title the library OWNS becomes the LIBRARY
// card, carrying BOTH keys (id + imdbId) so both detail pages recognize it, plus
// `listKey` (the ORIGINAL stored key). It gets NO source:"stream": that is what
// makes openItem route it to the library page. Stored entries are never rewritten
// here.
// (kept without a picture: the catalogue's own, which every title has at its IMDb number)
const posterOf = (e) => e.poster || (/^tt\d{5,10}$/.test(e.imdbId) ? `https://images.metahub.space/poster/small/${e.imdbId}/img` : null);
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
          cover: lib.cover || posterOf(entry),
          imdbId: entry.imdbId,
          listKey: "disc:" + entry.imdbId,
        };
      } else {
        card = {
          id: "disc:" + entry.imdbId,
          imdbId: entry.imdbId,
          type: entry.type || "movie",
          title: entry.title || "",
          cover: posterOf(entry),
          year: entry.year || null,
          genres: entry.genres || [],
          rating: entry.rating || null,
          source: "stream",
          listKey: "disc:" + entry.imdbId,
        };
      }
    }
    // Collapse twins WITHIN the list (removal takes both). imdbId joins the seen set
    // only for STREAM-STORED entries: two distinct library items whose cached IMDb
    // lookups collide must both stay visible.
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
  }).map(scoresLib().scored); // (kept with the number of the day it was added)
};

// Clears the TITLE: every alias goes too (the torrent it was streamed from, the file
// it was later downloaded as), or the card would come straight back.
const clearProgress = (profileId, itemId) => {
  bumpSignals(profileId);
  const state = stateFor(profileId);
  ensureTitles(profileId);
  noteDismissed(state, itemId, titleKeyOf);
  hideSeries(state, itemId);
  // (a film nobody knows the IMDb id of: each of its files has a row of its own)
  const files = titleKeyOf(itemId, state.streamItems[itemId]) ? null : require("./media/versions").group(itemId);
  for (const id of files ? files.ids : [itemId]) clearTitle(state, id, titleKeyOf);
  store.save(profileId);
};

// ---------- what you've watched (Settings, Watching; media/watchhistory.js) ----------
const historyDeps = () => {
  const identity = identityLib();
  const maps = identity._internals.libraryMaps();
  return {
    titleKey: titleKeyOf,
    libraryItem: (id) => scanner.findById(id) || null,
    byImdb: (id) => maps.byImdb.get(id) || null,
    catalogue: (type, id) => { try { return discoverLib().metaCached(type === "show" ? "series" : "movie", id); } catch { return null; } },
  };
};
const watchHistory = (profileId) => {
  ensureTitles(profileId);
  return watchHistoryLib().list(stateFor(profileId), historyDeps());
};
const FORGOTTEN_MAX = 100;
// One line of it (a film, or a show with all its episodes), or all of it with no key.
const forgetHistory = (profileId, key = null) => {
  ensureTitles(profileId);
  const state = stateFor(profileId);
  const n = key ? watchHistoryLib().forget(state, key, historyDeps()) : watchHistoryLib().forgetAll(state);
  if (!n) return 0;
  // (when: minutes of before that a phone still has to deliver do not bring it back. `setProgress`)
  const kept = key ? Object.entries(state.forgotten || {}).sort((a, b) => b[1] - a[1]).slice(0, FORGOTTEN_MAX) : [];
  state.forgotten = { ...Object.fromEntries(kept), [key || "all"]: Date.now() };
  bumpSignals(profileId);
  store.save(profileId);
  return n;
};

// The ✕ on an episode's card takes its WHOLE series off Continue Watching (else an
// older episode of it takes the card's place): stamped now, read by
// media/continuerow.js, which shows the series again once something of it is watched
// after the stamp. Bounded.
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

// Removing a title from Continue Watching deletes its history, and with it the only
// trace that the person did NOT want to go on with it. That trace is kept here:
// title id (the show's, for an episode) -> when. Only for something left unfinished,
// bounded, and read by the recommender alone (recs/person.js), which ignores it once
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

// When this person last took a title off Continue Watching, by any of its ids (0: never).
const letGoAt = (profileId, { id = null, imdbId = null } = {}) => {
  const state = stateFor(profileId);
  return Math.max(0, ...[id, imdbId].filter(Boolean).flatMap((k) => [state.dismissed, state.cwHidden, state.upNextAt].map((m) => (m && m[k]) || 0)));
};

// ---------- marked watched, not watched ----------
// "Mark watched" is a statement about the PAST, not playback: it must never look
// like "finished it just now". A mark sets the finished flag and nothing else that
// watching drives: no smart download (media/smartdl.js), no smart cleanup, no
// telemetry, no fresh updatedAt (Continue Watching, "Because you watched",
// /api/popular and taste recency all sort on it). A row it creates carries the
// title's existing stamp, or 0.
//
// It is reversible: the first mark of a row keeps what was there in `prior`
// ({position, duration, finished, updatedAt}, or null when the mark created the
// row), and unmarking puts it back. A row finished by real watching (no prior)
// unmarks by clearing the flag; its position stays, unless it sits in the credits,
// where it goes to 0. Real progress after a mark replaces the row wholesale
// (setProgress / writeTitle), mark included.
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

// true = the mark created this row, so it goes. `over`: it stands in the end credits
// without being finished, which every app shows as watched (clientHistory).
const unmarkRow = (row, over = () => false) => {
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
  } else if (row.finished) {
    row.finished = false;
    if (row.duration > 0 && row.position / row.duration > 0.95) row.position = 0;
  }
  if (over(row)) row.position = 0;
  return false;
};

// The rows played under each title, `itemId`'s own with them: one walk of the history,
// however many episodes are marked at once.
const rowsByTitle = (state, keyFor) => {
  const by = new Map();
  const rowsOf = (key, itemId) => {
    const ids = by.get(key);
    if (!ids) by.set(key, [itemId]);
    else if (!ids.includes(itemId)) ids.push(itemId);
    return by.get(key);
  };
  for (const id of Object.keys(state.progress || {})) {
    const key = keyFor(id, state.streamItems && state.streamItems[id]);
    if (key) rowsOf(key, id);
  }
  return rowsOf;
};

// Pure over the state + a key resolver (like clearTitle): the row played
// under `itemId`, every alias of the same title, and the title row itself.
const markTitle = (state, itemId, watched, opts, keyFor, rowsOf = rowsByTitle(state, keyFor)) => {
  const { duration, meta, now = Date.now(), over = () => false } = opts || {};
  const dur = Number.isFinite(duration) && duration > 0 ? Math.floor(duration) : 1;
  if (meta && typeof meta === "object" && /^(torrent|stream)\|/.test(itemId)) state.streamItems[itemId] = meta;
  const key = keyFor(itemId, state.streamItems[itemId]);
  const ids = key ? rowsOf(key, itemId) : [itemId];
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
    if (row && unmarkRow(row, (r) => over(id, r))) {
      delete state.progress[id];
      if (id.startsWith("stream|")) delete state.streamItems[id];
    }
  }
  if (key && state.titles[key] && unmarkRow(state.titles[key], (r) => over(key, r))) delete state.titles[key];
};

// Unmark, then lay the client's own snapshot (what it saw before it marked) over the
// row it names: the snapshot wins for that row, the server's `prior` rule covers
// every alias. A null snapshot means "nothing was there", which the prior rule
// already handles.
const restoreTitle = (state, itemId, snap, opts, keyFor, rowsOf) => {
  markTitle(state, itemId, false, opts, keyFor, rowsOf);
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
  ensureTitles(profileId);
  const rowsOf = rowsByTitle(state, titleKeyOf);
  for (const e of entries) {
    const opts = { duration: e.duration, meta: e.meta };
    if (!e.watched && "restore" in e) restoreTitle(state, e.itemId, e.restore, opts, titleKeyOf, rowsOf);
    else markTitle(state, e.itemId, !!e.watched, { ...opts, over: (id, row) => leftInCredits(state, id, row) }, titleKeyOf, rowsOf);
  }
  store.save(profileId);
};

// Which file of a title this person plays, when the library holds several
// (media/versions.js finds the title's key and checks the file is still there).
const chosenVersions = () => new Set(Object.values(store.data.state || {}).flatMap((s) => Object.values((s && s.versions) || {})));
// (`ids`, the files of the title: one of them chosen under another key, before the server learnt or
// corrected which title it is, is the chosen one still)
const versionFor = (profileId, key, ids) => {
  if (!profileId || !exists(profileId)) return null;
  const { versions } = stateFor(profileId);
  return versions[key] || Object.values(versions).find((id) => ids.includes(id)) || null;
};
const setVersion = (profileId, key, itemId) => {
  const { versions } = stateFor(profileId);
  if ((versions[key] || null) === (itemId || null)) return;
  if (itemId) versions[key] = String(itemId);
  else delete versions[key];
  store.save(profileId);
};

// Hide the synthesized "up next" card for one show. clearProgress cannot do this:
// the card's id is the NEXT episode's, while the progress row that spawns it lives
// under the PREVIOUS one. Stored per (show, episode): watching past the dismissed
// episode changes the candidate and un-hides it. `hidden` false: the way back.
// (Filed under its number and not its file, which may be downloaded again, or deleted, before
// the show is watched again; and with the time: watched again after it, it is offered again.)
// `upNextAt`: when, so that "Ready to watch" does not bring the show back at once (letGoAt).
const dismissUpNext = (profileId, showId, episodeId, hidden = true) => {
  bumpSignals(profileId); // Continue Watching changes: the Home memo's stamp for this profile
  const state = stateFor(profileId);
  const ep = scanner.findById(episodeId);
  const [season, episode] = ep ? [ep.season, ep.episode] : String(episodeId).split("|").slice(2); // ("stream|tt…|1|7": one that is not here)
  const id = season != null && episode != null ? `stream|${Date.now()}|${season}|${episode}` : String(episodeId);
  if (!state.upNextAt) state.upNextAt = {};
  for (const [map, value] of [[state.upNextDismissed, id], [state.upNextAt, Date.now()]]) {
    if (hidden) map[String(showId)] = value;
    else delete map[String(showId)];
  }
  store.save(profileId);
};

module.exports = {
  versionFor,
  streamCreditsAt,
  chosenVersions,
  setVersion,
  PREF_SWITCHES,
  PLAYER_OPTIONS,
  shapeStamp,
  followsToList,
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
  unlock,
  setPassword,
  requestProfile,
  pendingList,
  approveRequest,
  rejectRequest,
  recordAccess,
  accessFor,
  gotInFrom,
  checksWaiting,
  normName,
  lastSeenBefore,
  update,
  setAvatarImage,
  franchiseOrderOf,
  setFranchiseOrder,
  setLikedTitles,
  getLikedTitles,
  setTasteAnswer,
  getDislikedTitles,
  getTasteSkipped,
  tasteCounts,
  signalsStamp,
  letGoAt,
  seenThrough,
  stateStamp,
  remove,
  setProgress,
  getProgress,
  stateOf,
  getProgressView,
  getSeenView,
  clientHistory,
  getStreamItem,
  getTitleRow,
  titlesOf,
  getStreamItems,
  getWatchlist,
  streamEpisodeProgress,
  showHistory, showHistories,
  streamTitleProgress,
  clearProgress,
  markProgress,
  dismissUpNext,
  watchHistory,
  forgetHistory,
  toggleWatchlist,
  continueWatching,
  homeStage,
  takenUpAgain,
  watchlistItems,
  nextEpisode,
  realEpisodeName,
  setRating,
  getRatings,
  askVerdict,
  setVerdict,
  titleIdsOf,
  setLikedGenres,
  getLikedGenres,
  // sign-in identity (account = profile)
  pub,
  signinPub,
  byUsername,
  byEmail,
  byGoogleSub,
  isClaimed,
  login,
  claimableFor,
  claimSignin,
  linkGoogle,
  setEmail,
  adminSetPassword,
  issueToken,
  // Test-only: the pure halves of the watchlist identity work, plus the
  // store handle + norms so auth tests can run on a stubbed store.
  _internals: { journal: () => journal, continueDeps, hideSeries, entryKey, sameIdentity, materializeWatchlist, foldTitles, materializeProgress, clearTitle, markTitle, restoreTitle, rewatchCount, noteDismissed, store, normUsername, normEmail, validEmail, hashPassword, verifyHash, noteSearch, dropSearch },
};
