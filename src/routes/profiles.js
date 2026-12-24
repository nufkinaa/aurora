// Profile management + per-profile playback state.
const express = require("express");
const config = require("../config");
const profiles = require("../profiles");
const scanner = require("../media/scanner");
const realtime = require("../realtime");
const telemetry = require("../telemetry");
const authz = require("../lib/authz");
const authlimit = require("../lib/authlimit");
const { deviceWord } = require("../lib/util");
const { viewerOf } = require("../lib/viewer");
const { wallOf } = require("../lib/wallclock");

const router = express.Router();
// Imports that have to stay inside functions (circular), asked for once instead of
// on every call (lib/lazy.js): a progress save arrives every 5 s per viewer.
const lazy = require("../lib/lazy");
const authmodeLib = lazy(require, "../lib/authmode");
const smartdlLib = lazy(require, "../media/smartdl");
const untouchedLib = lazy(require, "../media/untouched");
const sessionsLib = lazy(require, "../lib/sessions");
const downloadsLib = lazy(require, "../media/downloads");
const apiRoutes = lazy(require, "./api");

// Who is on the other end of this request — used for the per-profile device log
// and for stamping a new-profile request with where it came from.
const whoIs = (req) => ({
  ip: realtime.clientIp(req),
  device: realtime.parseDevice(req.headers["user-agent"] || ""),
});

// A guess at a profile's password counts for its address and for the profile
// (lib/authlimit.js, the same windows as routes/auth.js; profiles.gotInFrom).
const unlockKeys = (req, id) => {
  const ip = realtime.clientIp(req);
  return ["unlock:" + ip, ...(profiles.gotInFrom(id, ip) ? [] : ["unlock:p:" + id])];
};
const wrongPassword = (r) => r.error === "wrong password";

// Gate for a protected profile's data: profiles with a password require a valid
// unlock token (X-Profile-Token). Admin-locked profiles are refused outright.
const gate = (req, res, next) => {
  const id = req.params.id;
  // No profile, no access: stateFor() CREATES a state entry for whatever id it is
  // asked, so without this check anyone could grow profiles.json one junk key at a
  // time, or read a pending (unapproved) profile's state.
  if (!profiles.exists(id)) return res.status(404).json({ error: "Not found" });
  // authMode "closed": the request must carry a session that OWNS this profile (else
  // profileAllowed is always true). The password below is a second layer.
  if (!authz.profileAllowed(req, id)) {
    return res.status(401).json({ error: "sign in first", signinRequired: true });
  }
  if (profiles.isLocked(id)) return res.status(403).json({ error: "locked by admin" });
  // A session FOR this profile is stronger proof than an unlock token: it was minted
  // by the very same password.
  const s = authz.sessionFor(req);
  if (s && s.profile.id === id) return next();
  if (!profiles.isProtected(id)) return next();
  if (profiles.tokenValid(id, req.get("X-Profile-Token"))) return next();
  return res.status(401).json({ error: "locked" });
};

router.get("/api/profiles", (req, res) => {
  // The profile wall:
  //   open / transition   everyone sees every profile
  //   closed              no session: 401 (clients show the login screen); with one:
  //                       only the account's own profile
  if (authmodeLib().get() !== "closed") {
    return res.json(profiles.publicList());
  }
  const s = authz.sessionFor(req);
  if (!s) return res.status(401).json({ error: "sign in first", signinRequired: true });
  // account = profile: signed in, you ARE your profile — the wall is just you
  res.json(profiles.publicList().filter((p) => p.id === s.profile.id));
});

// Verify a password and get an access token (no-op token for open profiles).
// Rate-limited like login: this password IS the sign-in credential.
router.post("/api/profiles/:id/unlock", async (req, res) => {
  // closed mode: unlocking someone else's profile needs their session, not
  // just their profile password
  if (!authz.profileAllowed(req, req.params.id)) {
    return res.status(401).json({ error: "sign in first", signinRequired: true });
  }
  const keys = unlockKeys(req, req.params.id);
  if (authlimit.anyTooMany(keys)) {
    return res.status(429).json({ error: "too many attempts — try again in a few minutes" });
  }
  // A grown-up's profile with no password, in a house with a kids profile and a PIN:
  // the PIN opens it (profiles.needsKidsPin). Checked HERE, where the token is handed
  // out; the wall's own prompt is only for show. `pinRequired` tells a client to ask
  // for it.
  const guarded = await kidsPinGuard(req, req.params.id);
  if (guarded) return res.status(guarded.status).json(guarded.body);
  const result = await authlimit.guess(keys, () => profiles.unlock(req.params.id, (req.body || {}).password), wrongPassword);
  if (result.error) {
    const status =
      result.error === "not found" ? 404 : result.error === "locked by admin" ? 403 : 401;
    // A wrong password is the most useful signal that someone is poking at a profile, so
    // it goes in the device log. "not found" has no profile to log it against.
    if (result.error !== "not found") {
      profiles.recordAccess(req.params.id, { ...whoIs(req), failed: true });
    }
    return res.status(status).json(result);
  }
  profiles.recordAccess(req.params.id, whoIs(req));
  // ACCOUNT = PROFILE: unlocking a CLAIMED profile just verified its sign-in password,
  // so the device gets a session too. By the time the admin closes the wall, every
  // device that kept using the app is already signed in. The website says whether the
  // device may keep it: `keep`, authz.wallSession.
  let signin = null;
  try {
    const raw = profiles.list().find((x) => x.id === req.params.id);
    if (raw) signin = authz.wallSession(req, res, raw, { ...whoIs(req), via: "unlock" });
    if (signin) sessionsLib().holdToken(signin.session, result.token);
  } catch {}
  res.json({ ...result, ...signin });
});

// Shortest password accepted anywhere (mirrored client-side in
// public/js/screens/profiles.js — keep the two in step).
const MIN_PASSWORD = 4;

// Set / change / remove a profile's password (not while admin-locked). An empty
// newPassword removes it. GATED: setPassword accepts any currentPassword when none
// exists, so without the gate anyone could SET one on a password-less profile and
// lock its owner out.
//
// THE FORCED RESET ends here (lib/resetgate.js): a profile that owes a new password
// may still call this route with its restricted session or unlock token. Identity is
// proven by the CURRENT password; someone who no longer knows it needs the admin's
// "Set password". The new one must be a password and not the old one again (400 with
// `code` "needed" / "same"). The answer carries fresh credentials for this device, {
// token, session?, user? }, and every other session and token of the profile is gone
// (resetgate.finish).
// A wrong current password counts against the unlock limiter.
router.post("/api/profiles/:id/password", gate, async (req, res) => {
  const id = req.params.id;
  const { newPassword, currentPassword } = req.body || {};
  if (newPassword && String(newPassword).length < MIN_PASSWORD) {
    return res.status(400).json({ error: `Passwords need at least ${MIN_PASSWORD} characters.` });
  }
  const keys = unlockKeys(req, id);
  if (authlimit.anyTooMany(keys)) {
    return res.status(429).json({ error: "too many attempts — try again in a few minutes" });
  }
  const due = profiles.resetDue(id);
  const result = await authlimit.guess(keys, () => profiles.setPassword(id, newPassword || "", currentPassword || "", { but: req.get("X-Profile-Token") }), wrongPassword);
  if (result.error) {
    return res.status(result.error === "not found" ? 404 : result.code ? 400 : 401).json(result);
  }
  require("../lib/pwreset").closeAllFor(id); // (a link, a code, a request to the admin: as in /api/auth/password)
  if (due) return res.json({ ...result, ...require("../lib/resetgate").finish(req, res, id) });
  // Every other device, TVs and phones too, asks for the new password; this one goes on, with a
  // new unlock in place of the one the change ended. (Taken away: the profile stands open to all.)
  const s = authz.sessionFor(req);
  const mine = s && s.profile.id === id ? s.sessionKey : null;
  if (newPassword) sessionsLib().revokeAllExcept(id, mine);
  const { clientId } = req.body || {}; // (a page with an unlock alone that does not say which it is would put itself out)
  if (newPassword && (clientId || mine || authz.appKind(req) !== "web")) require("../lib/resetgate").tellSignedOut(id, { except: clientId, req });
  res.json({ ...result, ...(newPassword ? { token: authz.tokenFor(req, id) } : {}) });
});

// Asking for a profile does NOT create one: anyone who can reach the gate can post
// here, so it files a request an admin has to approve. The password is hashed at
// request time; the plaintext is never stored. A real name is required: it is the
// only thing that tells the admin who is asking.
router.post("/api/profiles", async (req, res) => {
  // closed mode: new watch profiles are requested by signed-in people
  // (account signup is the separate /api/auth/signup flow)
  if (authmodeLib().get() === "closed" && !authz.sessionFor(req)) {
    return res.status(401).json({ error: "sign in first", signinRequired: true });
  }
  const body = req.body || {};
  const password = typeof body.password === "string" ? body.password : "";
  if (password.length < MIN_PASSWORD) {
    return res.status(400).json({
      error: `${MIN_PASSWORD} characters. That is the entire requirement, and somehow you are still here reading this.`,
    });
  }
  const realName = typeof body.realName === "string" ? body.realName.trim() : "";
  if (realName.length < 2) {
    return res.status(400).json({ error: "The admin needs your real name — mysteries don't get approved." });
  }
  const result = await profiles.requestProfile({
    name: body.name,
    color: body.color,
    avatar: body.avatar,
    password,
    realName,
    note: body.note,
    ...whoIs(req),
  });
  if (result.error) return res.status(400).json({ error: result.error });
  // The admin panel updates live — a request sitting invisible until a manual
  // refresh reads as "signup is broken" to whoever just filed it.
  realtime.broadcastAdmins({ type: "profile_request_new", request: result.request });
  // `pending: true` is what tells the client to show "waiting for approval"
  // instead of dropping the new profile into the picker.
  res.json({ pending: true, request: result.request });
});

// Set / change / clear the profile's email (a sign-in identifier).
router.post("/api/profiles/:id/email", gate, (req, res) => {
  const r = profiles.setEmail(req.params.id, (req.body || {}).email);
  if (r.error) return res.status(r.error === "not found" ? 404 : 400).json(r);
  res.json(r);
});

router.put("/api/profiles/:id", gate, (req, res) => {
  const p = profiles.update(req.params.id, req.body || {});
  if (!p) return res.status(404).json({ error: "Not found" });
  if (p.error) return res.status(400).json(p);
  // A setting changed: this person's other devices read the profile again. Only the id
  // goes out; each device asks for the record itself.
  if (req.body && req.body.prefs && typeof req.body.prefs === "object") {
    try {
      realtime.broadcastAll({ type: "profile_updated", profileId: p.id });
    } catch {}
  }
  res.json(p);
});

// ---------- kids profiles ----------
// The rating gate itself is lib/kids.js + the middleware at the top of
// routes/api.js. These routes are the household's side: mark a profile as a kids one
// (PIN), lock this browser to it on entry, lift the lock (PIN).
const kidsRules = require("../lib/kids");

// One PIN guess, rate-limited like unlock attempts (same window, same counters). Per
// address: a child hammering the pad on the tablet does not lock the parents' phones
// out.
const pinAttempt = async (ip, pin) => {
  const key = "kidspin:" + ip;
  if (authlimit.tooMany(key)) return { status: 429, error: "too many attempts — try again in a few minutes" };
  if (await authlimit.guess([key], () => profiles.verifyKidsPin(typeof pin === "string" ? pin : ""), (right) => !right)) return { ok: true };
  return { status: 401, error: "That's not the PIN.", wrongPin: true };
};

// The household PIN in place of a password (profiles.needsKidsPin): null when this
// request may go on, else the answer to send. A device that already holds a LIVE
// unlock token for this very profile is inside it, so "Switch profile" and straight
// back does not ask again. A missing PIN is a question ("pinRequired"), not a wrong
// guess: it doesn't count against the limiter.
const PIN_OPENS = "This profile has no password, so the household PIN opens it.";
async function kidsPinGuard(req, id) {
  if (!profiles.needsKidsPin(id)) return null;
  if (profiles.isLocked(id)) return null; // the route's own "locked by admin" answers
  if (profiles.tokenValid(id, req.get("X-Profile-Token"))) return null;
  const pin = (req.body || {}).pin;
  if (pin == null || pin === "") {
    return { status: 401, body: { error: PIN_OPENS, pinRequired: true } };
  }
  const r = await pinAttempt(realtime.clientIp(req), pin);
  return r.ok ? null : { status: r.status, body: { error: r.error, pinRequired: true, wrongPin: !!r.wrongPin } };
}

// The lock this browser carries, if it still means something: the cookie names a
// profile that exists and is (still) a kids one. Sign-in "closed" never uses the
// cookie: there the session is the person. Asked through the gate's own resolver
// (resolveKids), so the wall and the gate cannot disagree about whether a lock is in
// force.
const liveLock = (req) => {
  const k = apiRoutes()._internals.kidsFor(req);
  return k && k.source === "lock" ? { profile: k.profile, maxAge: k.maxAge } : null;
};
// The kids profile this browser is SIGNED IN as, while that still restricts it (no
// lock needed: the session names the profile on every request). Null once the PIN
// has taken the browser out of it, and always under sign-in "closed", where no PIN
// changes who the session is.
const kidsSession = (req) => {
  if (authmodeLib().get() === "closed") return null;
  const sess = apiRoutes()._internals.kidsSession(req);
  const k = sess ? profiles.kidsOf(sess.profileId) : null;
  if (!k) return null;
  const out = kidsRules.readRelease(req);
  if (out && out.profile === sess.profileId && out.at >= (sess.createdAt || 0) && out.at >= profiles.childSince(sess.profileId)) return null;
  return { profile: sess.profileId, maxAge: k.maxAge };
};

// What the wall and the edit modal need to know before they ask for a PIN.
router.get("/api/kids/status", (req, res) => {
  res.set("Cache-Control", "no-store");
  // `lock` is what the wall asks the PIN for: the device lock, or, with none in force,
  // the kids profile this browser is signed in as.
  // (an app older than children mode asks "is a PIN set?" here, to know whether to ask
  // for one or offer to choose one: the account it names answers with its own
  // passcode)
  const lock = liveLock(req) || kidsSession(req);
  const asked = [lock && lock.profile, typeof req.query.profile === "string" ? req.query.profile : null,
    typeof req.headers["x-profile"] === "string" ? req.headers["x-profile"] : null].filter(Boolean);
  res.json({
    pinSet: profiles.kidsPinSet() || asked.some((id) => profiles.childPassSet(id)),
    ages: kidsRules.AGES,
    lock,
    // true: profiles with no password open with the PIN (profiles.needsKidsPin)
    guard: profiles.kidsGuard(),
    // What the PIN does and doesn't promise, for the places it is set — one
    // honest sentence instead of an implied guarantee.
    scope: kidsRules.scopeNote(authmodeLib().get() === "closed"),
  });
});

// Entering a kids profile needs nothing extra: it only ever restricts. The one
// exception: hopping from a kids profile to a LESS restricted one is a way out, so
// that asks for the PIN like leaving does.
router.post("/api/kids/enter", async (req, res) => {
  const id = String((req.body || {}).profile || "");
  const k = profiles.kidsOf(id);
  if (!k) return res.status(400).json({ error: "not a kids profile" });
  const lock = liveLock(req);
  const cur = lock || kidsSession(req); // (signed in as one, from another device's switch: no lock here)
  if (cur && cur.profile !== id && k.maxAge > cur.maxAge && (canLeave(cur.profile) || profiles.kidsPinSet())) {
    const r = await passAttempt(req, cur.profile, (req.body || {}).pin);
    if (!r.ok) return res.status(r.status).json({ error: r.error, pinRequired: true });
  }
  // re-entering the same profile keeps the original stamp (see resolveKids:
  // the stamp is compared with sign-ins made after it)
  const at = lock && lock.profile === id ? kidsRules.readLock(req).at : Date.now();
  // (back inside a kids profile: the "left it" mark of an earlier PIN goes)
  res.setHeader("Set-Cookie", [kidsRules.lockCookie(id, { secure: authz.isHttps(req), at }), kidsRules.clearRelease()]);
  res.json({ ok: true, lock: { profile: id, maxAge: k.maxAge } });
});

// Leaving a kids profile: the household PIN lifts this browser's lock. With no PIN
// set there is nothing to check (the admin page says so).
//
// The TV app carries no cookie lock: it remembers which kids profile it is in and
// says so here ({ pin, profile }). The answer lets the app open its profile wall to
// the other profiles (its own gate; tv-native ProfileGate.tsx).
//
// CHILDREN MODE: apps older than it call this route to leave what they see as a kids
// profile. It takes the passcode of THAT account and only lifts this device's lock;
// children mode stays on for the account, and the gate goes on filtering every
// request that names it. An account with no passcode is not left from here at all:
// the admin turns it off.
router.post("/api/kids/exit", async (req, res) => {
  const signedIn = kidsSession(req);
  const namedId = String((req.body || {}).profile || "");
  const named = !!profiles.kidsOf(namedId);
  const lock = liveLock(req);
  const target = (lock && lock.profile) || (signedIn && signedIn.profile) || (named ? namedId : null);
  if (target) {
    if (!canLeave(target)) return res.status(403).json({ error: NO_PASSCODE(), pinRequired: true, noPasscode: true });
    const r = await passAttempt(req, target, (req.body || {}).pin);
    if (!r.ok) return res.status(r.status).json({ error: r.error, pinRequired: true, ...(r.wrongPin ? { wrongPin: true } : {}) });
    // two limited accounts at once (a lock on one, a session on another): both are left with ITS passcode only
    for (const other of [lock && lock.profile, signedIn && signedIn.profile, named ? namedId : null]) {
      if (other && other !== target) {
        const r2 = await passAttempt(req, other, (req.body || {}).pin);
        if (!r2.ok) return res.status(r2.status).json({ error: r2.error, pinRequired: true });
      }
    }
  }
  // Lifting the lock is not the whole of leaving: a browser signed in AS the kids
  // profile is still named a kids one by its session on every request, so the
  // grown-up's profile picked next would get the child's filtered library. The PIN,
  // just checked, takes it out of that profile too; entering the profile again puts it
  // back.
  const cookies = [kidsRules.clearCookie()];
  if (signedIn) cookies.push(kidsRules.releaseCookie(signedIn.profile, { secure: authz.isHttps(req) }));
  res.setHeader("Set-Cookie", cookies);
  res.json({ ok: true });
});

// ---------- children mode (docs/children-mode.md) ----------
// The ACCOUNT's own switch. On: one click with an age; the first time the parent
// also chooses the passcode, which stays on the account. While on, everything signed
// in to the account is filtered to that age (lib/kids.js, through kidsOf). Lowering
// the age is free (it only restricts); raising it, or leaving, takes the passcode.
// "Forgot the passcode?" takes the account's own password or its Google sign-in.
const childmode = require("../lib/childmode");
const passAttempt = (req, id, code) => childmode.attempt(realtime.clientIp(req), id, code, profiles.verifyChildPass);
const googleLib = lazy(require, "../lib/googleauth");
const googleReady = () => { try { const g = googleLib().ids(); return !!(g.web || g.tv); } catch { return false; } };
// Can this account be left at all? A passcode, or (a kids profile not
// migrated yet) the household PIN that still opens it.
const canLeave = (id) => {
  if (profiles.childPassSet(id)) return true;
  const raw = profiles.list().find((x) => x.id === id);
  return !!(raw && raw.kids && !raw.childMode && profiles.kidsPinSet());
};
const NO_PASSCODE = () => `This account has no passcode. Ask ${config.ADMIN_NAME} to turn Children mode off in the admin page.`;
const childView = (id) => {
  const k = profiles.childModeOf(id);
  const raw = profiles.list().find((x) => x.id === id) || {};
  return {
    on: !!k,
    maxAge: k ? k.maxAge : null,
    since: k ? k.since : null,
    passcodeSet: profiles.childPassSet(id),
    ages: kidsRules.AGES,
    // what "Forgot the passcode?" can use on this account
    forgot: { password: !!raw.passwordHash, google: !!raw.googleSub && googleReady() },
  };
};
// This browser follows the account: locked while on (its <video> and <img>
// requests name no profile of their own), unlocked when off.
const lockThisBrowser = (req, res, id) =>
  res.setHeader("Set-Cookie", [kidsRules.lockCookie(id, { secure: authz.isHttps(req) }), kidsRules.clearRelease()]);
const unlockThisBrowser = (res) => res.setHeader("Set-Cookie", [kidsRules.clearCookie(), kidsRules.clearRelease()]);
// (the sign-in log, read per person in the admin's People tab: no secret in it)
const authlogLib = lazy(require, "../lib/authlog");
const logChild = (type, req, id, via) => {
  try { authlogLib().add(type, { profileId: id, via, ip: realtime.clientIp(req), device: realtime.parseDevice(req.headers["user-agent"] || "") }); } catch {}
};
const changed = (id, on) => {
  // ratings brought up to the strictest-age shape in the background
  if (on) { try { require("../media/discover").refreshCertificates(); } catch {} }
  childmode.tell(id);
};

router.get("/api/profiles/:id/child-mode", gate, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(childView(req.params.id));
});

// Turn on, or change the age while on.
//   body: { maxAge }                 a passcode is set (one click)
//         { maxAge, newPasscode }    the first time on this account
//         { maxAge, passcode }       raising the age while on
router.post("/api/profiles/:id/child-mode", gate, async (req, res) => {
  const id = req.params.id;
  const b = req.body || {};
  const maxAge = typeof b.maxAge === "number" ? b.maxAge : Number.NaN;
  if (!kidsRules.AGES.includes(maxAge)) {
    return res.status(400).json({ error: `Choose who is watching: ${kidsRules.AGES.map((a) => (a ? a + "+" : "All ages")).join(", ")}.` });
  }
  const cur = profiles.kidsOf(id);
  if (cur) {
    if (maxAge > cur.maxAge) {
      if (!canLeave(id)) return res.status(403).json({ error: NO_PASSCODE(), noPasscode: true });
      const r = await passAttempt(req, id, b.passcode);
      if (!r.ok) return res.status(r.status).json({ ...r, status: undefined, passcodeRequired: true });
    }
  } else if (!profiles.childPassSet(id)) {
    if (!kidsRules.validPin(b.newPasscode)) {
      return res.status(400).json({ error: "Choose a passcode of 4 to 6 digits.", passcodeNeeded: true });
    }
    const set = await profiles.setChildPass(id, b.newPasscode);
    if (set.error) return res.status(400).json(set);
  }
  const r = profiles.setChildMode(id, maxAge);
  if (r.error) return res.status(r.error === "not found" ? 404 : 400).json(r);
  lockThisBrowser(req, res, id);
  changed(id, true);
  logChild(cur ? "child-mode-age" : "child-mode-on", req, id, `${maxAge}+`);
  res.json({ ok: true, profile: r.profile, childMode: childView(id) });
});

// Leave children mode — for the whole account, on every device.
router.post("/api/profiles/:id/child-mode/off", gate, async (req, res) => {
  const id = req.params.id;
  if (!profiles.kidsOf(id)) {
    unlockThisBrowser(res);
    return res.json({ ok: true, profile: profiles.pub(profiles.list().find((x) => x.id === id)), childMode: childView(id) });
  }
  if (!canLeave(id)) return res.status(403).json({ error: NO_PASSCODE(), noPasscode: true });
  const r = await passAttempt(req, id, (req.body || {}).passcode);
  if (!r.ok) return res.status(r.status).json({ ...r, status: undefined, passcodeRequired: true });
  const done = profiles.setChildMode(id, null);
  unlockThisBrowser(res);
  changed(id, false);
  logChild("child-mode-off", req, id, "passcode");
  res.json({ ok: true, profile: done.profile, childMode: childView(id) });
});

// "Forgot the passcode?": the account's own password, or a token from a verified
// Google sign-in of this very account (intent "childmode", routes/auth.js). Clears
// the passcode and turns children mode off. A child who knows the account's password
// can leave this way, by design: that password is the parent's secret.
router.post("/api/profiles/:id/child-mode/forgot", gate, async (req, res) => {
  const id = req.params.id;
  const b = req.body || {};
  if (!profiles.kidsOf(id) && !profiles.childPassSet(id)) return res.json({ ok: true, childMode: childView(id) });
  let via = "";
  if (typeof b.googleToken === "string" && b.googleToken) {
    if (!childmode.takeResetToken(b.googleToken, id)) {
      return res.status(401).json({ error: "That Google sign-in didn't match this account. Try again.", wrongGoogle: true });
    }
    via = "google";
  } else {
    const raw = profiles.list().find((x) => x.id === id);
    if (!raw || !raw.passwordHash) {
      return res.status(400).json({ error: `This account has no password. Ask ${config.ADMIN_NAME} to clear the passcode in the admin page.`, noPassword: true });
    }
    const keys = unlockKeys(req, id);
    if (authlimit.anyTooMany(keys)) return authlimit.refuse(res, keys);
    if (!(await authlimit.guess(keys, () => profiles.checkPassword(id, String(b.password || "")), (ok) => !ok))) {
      return res.status(401).json({ error: "That's not the password.", wrongPassword: true, field: "password" });
    }
    via = "password";
  }
  const done = profiles.clearChildPass(id);
  unlockThisBrowser(res);
  changed(id, false);
  logChild("child-passcode-reset", req, id, via);
  res.json({ ok: true, profile: done.profile, childMode: childView(id) });
});

router.delete("/api/profiles/:id", gate, (req, res) => {
  if (profiles.list().length <= 1) {
    return res.status(400).json({ error: "That's the last profile standing — someone has to watch things." });
  }
  if (!profiles.remove(req.params.id)) {
    return res.status(404).json({ error: "Not found" });
  }
  // its sign-ins go with it, rather than lingering until they expire
  sessionsLib().revokeAllFor(req.params.id);
  res.json({ ok: true });
});

// The answer is kept (lib/answermemo.js, its own pool) until something it is built
// from moves (profiles.stateStamp). It is asked on every title page, My List and
// grid visit, and composing, serialising and compressing it takes 6–15 ms of the
// event loop and ~11 ms of compression for a profile with a long history. (It names
// no picture, so the blur-up placeholders are not in the stamp.)
const answermemo = require("../lib/answermemo");
const stateKept = answermemo.pool({ name: "profile state", maxEntries: 32, maxAgeMs: 120 * 1000 });
router.get("/api/profiles/:id/state", gate, (req, res) => {
  const id = req.params.id;
  const kid = req.kids ? `${req.kids.profile}:${req.kids.maxAge}` : "";
  const blur = req.get("X-Blur") === "1" ? "blur" : "";
  if (stateKept.begin(req, res, { key: `state|${id}|${kid}|${blur}`, stamp: () => profiles.stateStamp(id) })) return;
  res.json({
    ...profiles.clientHistory(req.params.id),
    ratings: profiles.getRatings(req.params.id),
    likedGenres: profiles.getLikedGenres(req.params.id),
  });
});

// itemId must be a real string (a number crashes itemId.startsWith downstream),
// bounded (it becomes a persisted map key), and not a prototype-polluting key.
const badItemId = (itemId) =>
  typeof itemId !== "string" || !itemId || itemId.length > 300 ||
  ["__proto__", "constructor", "prototype"].includes(itemId);

// Whoever recommended it hears that it was loved (media/household.js).
const toldLoved = (id, itemId, yes) => {
  try { require("../media/household").instance().loved(id, profiles.titleIdsOf(id, itemId).map((k) => (/^tt\d{4,12}$/.test(k) ? k : `lib:${k}`)), yes); } catch {}
};

// 1..5 stars (0/null clears). itemId is a library id or an IMDb id.
router.post("/api/profiles/:id/rating", gate, (req, res) => {
  const { itemId, stars } = req.body || {};
  if (badItemId(itemId)) return res.status(400).json({ error: "itemId required" });
  const ratings = profiles.setRating(req.params.id, itemId, stars);
  toldLoved(req.params.id, itemId, Number(stars) === 5);
  res.json({ ratings });
});

// The question at the end of a film or a season. itemId: whatever was playing
// (a film, an episode, a stream) or the title itself.
//   { itemId, ask: true }                                  -> { ask } true at most once per title: show it now
//   { itemId, verdict: "loved" | "good" | "notforme" | null } -> { itemId, stars, ratings } (null = undo)
router.post("/api/profiles/:id/verdict", gate, (req, res) => {
  const { itemId, ask, verdict } = req.body || {};
  if (badItemId(itemId)) return res.status(400).json({ error: "itemId required" });
  if (ask === true) return res.json({ ask: profiles.askVerdict(req.params.id, itemId) });
  const done = verdict === undefined ? null : profiles.setVerdict(req.params.id, itemId, verdict);
  if (!done) return res.status(400).json({ error: "a title Aurora knows, and loved, good, notforme or null" });
  toldLoved(req.params.id, itemId, verdict === "loved");
  res.json({ ...done, ratings: profiles.getRatings(req.params.id) });
});

// Liked genres for recommendations.
router.post("/api/profiles/:id/preferences", gate, (req, res) => {
  const { likedGenres } = req.body || {};
  const saved = profiles.setLikedGenres(req.params.id, likedGenres || []);
  res.json({ likedGenres: saved });
});

// Mark watched / unwatched: "I've seen it", never "I watched it just now". Goes
// through profiles.markProgress and touches nothing the watching path drives (no
// smart download, no smart cleanup, no fresh updatedAt, no telemetry). Unwatched
// puts back what the mark replaced, and `restore` lets a client send its own
// snapshot of the row instead. Body: one { itemId, watched, duration?, item?,
// restore? } or { items: [those] } for a season in one write.
const MARK_MAX = 300;
const markEntry = (e) => {
  if (!e || typeof e !== "object" || badItemId(e.itemId)) return null;
  const out = { itemId: e.itemId, watched: e.watched === true };
  if (typeof e.duration === "number" && Number.isFinite(e.duration)) out.duration = e.duration;
  if (e.item && typeof e.item === "object" && !Array.isArray(e.item)) out.meta = e.item;
  if (!out.watched && "restore" in e) {
    const r = e.restore;
    out.restore = r && typeof r === "object" && !Array.isArray(r) ? r : null;
  }
  return out;
};
router.post("/api/profiles/:id/progress/mark", gate, (req, res) => {
  const body = req.body || {};
  const raw = Array.isArray(body.items) ? body.items : [body];
  if (!raw.length || raw.length > MARK_MAX) return res.status(400).json({ error: "1-300 items" });
  const entries = raw.map(markEntry);
  if (entries.some((e) => !e)) return res.status(400).json({ error: "itemId required" });
  profiles.markProgress(req.params.id, entries);
  realtime.homeMoved(req.params.id, viewerOf(req));
  res.json({ ok: true, count: entries.length });
});

// The file this person plays a title with, when there are several of it
// (media/versions.js). Body: { itemId } — the version's own library id.
router.post("/api/profiles/:id/version", gate, (req, res) => {
  const { itemId } = req.body || {};
  if (badItemId(itemId)) return res.status(400).json({ error: "itemId required" });
  if (!require("../media/versions").choose(req.params.id, itemId)) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true, itemId });
});

router.post("/api/profiles/:id/progress", gate, (req, res) => {
  const { itemId, position, duration, item } = req.body || {};
  if (badItemId(itemId) || typeof position !== "number" || typeof duration !== "number") {
    return res.status(400).json({ error: "itemId, position, duration required" });
  }
  // An older client marking by hand says so with `marked: true`: the same rule as
  // /progress/mark, never the watching path below.
  if (req.body.marked === true) {
    const watched =
      typeof req.body.finished === "boolean" ? req.body.finished : duration > 0 && position / duration > 0.95;
    profiles.markProgress(req.params.id, [markEntry({ itemId, watched, duration, item })]);
    realtime.homeMoved(req.params.id, viewerOf(req));
    return res.json({ ok: true });
  }
  // the row before this save: did this one PLAY? (media/untouched.js: the admin's
  // "nobody watched for 45 days" counts real play only, not opening)
  const prevRow = (profiles.getProgress(req.params.id) || {})[itemId] || null;
  const prev = prevRow ? { position: prevRow.position, finished: !!prevRow.finished } : null;
  const stood = profiles.homeStage(req.params.id, itemId, prevRow);
  // `at`: when a late save (a queued offline one) was really made; `undo`:
  // the Undo of a ✕ on Continue Watching (profiles.setProgress)
  const at = typeof req.body.at === "number" && Number.isFinite(req.body.at) && req.body.at > 0 ? req.body.at : null;
  const sentAt = at && typeof req.body.sentAt === "number" && Number.isFinite(req.body.sentAt) && req.body.sentAt > 0 ? req.body.sentAt : null;
  const saved = profiles.setProgress(req.params.id, itemId, position, duration, item, { at, sentAt, undo: req.body.undo === true });
  // (older than what the history holds: nothing was written, and nothing downstream is told)
  if (saved === false) return res.json({ ok: true, stale: true });
  res.json({ ok: true });
  // (begun, really watched, over, or gone on with: the only saves that change what a Home holds)
  const row = profiles.getProgress(req.params.id)[itemId];
  if (stood !== profiles.homeStage(req.params.id, itemId, row) || profiles.takenUpAgain(req.params.id, prevRow, row)) realtime.homeMoved(req.params.id, viewerOf(req));
  untouchedLib().notePlay(req.params.id, itemId, prev, position, item);
  // a title with no Hebrew subtitles played by somebody who watches with Hebrew ones:
  // one is translated (media/subai.js; only with an AI key, and a title is queued
  // once)
  try { require("../media/subai").played(req.params.id, itemId); } catch {}
  // …and one that had only just landed is "ready to watch" no more
  downloadsLib().played(itemId, profiles.list().find((p) => p.id === req.params.id));
  // Most of the way through an episode? Queue the next one (media/smartdl.js).
  // After the response, never on its critical path.
  smartdlLib()
    .onProgress(req.params.id, itemId, position, duration, item)
    .catch((e) => console.warn("[smart] failed:", e && e.message ? e.message : e));
});

// What a saved copy PLAYED while there was no server (the phone's offline queue,
// tv-native/src/phone/offline/store.ts): one closed viewing session per report,
// bounded like a live one (telemetry.addOfflinePlay). Up to 50 at once; each carries
// its own id, so a retry counts once.
router.post("/api/profiles/:id/watched", gate, (req, res) => {
  const list = Array.isArray(req.body && req.body.reports) ? req.body.reports.slice(0, 50) : [];
  if (!list.length) return res.status(400).json({ error: "reports required" });
  const p = profiles.list().find((x) => x.id === req.params.id);
  const d = (req.body && req.body.device) || {};
  const device = { device: "Mobile", browser: deviceWord(d.build, 24) || "Aurora phone", os: deviceWord(d.model, 40) || "Android phone" };
  const ip = require("../realtime").clientIp(req);
  const out = list.map((r) => {
    if (!r || typeof r !== "object") return { error: "bad report" };
    const x = telemetry.addOfflinePlay({
      reportId: r.reportId, content: r.label, played: r.played, position: r.position, duration: r.duration,
      firstAt: r.firstAt, lastAt: r.lastAt, profile: p ? p.name : null, profileId: req.params.id, device, ip,
    });
    return x.error ? { reportId: r.reportId || null, error: x.error } : { reportId: r.reportId, ok: true, ...(x.duplicate ? { duplicate: true } : {}) };
  });
  res.json({ ok: true, results: out });
});

router.delete("/api/profiles/:id/progress/:itemId", gate, (req, res) => {
  profiles.clearProgress(req.params.id, req.params.itemId);
  realtime.homeMoved(req.params.id, viewerOf(req));
  res.json({ ok: true });
});

// What this person has watched, one line per film or show: read, one line gone, or all of it.
// A child does not clear it (the parent reads it on this very list).
// ?n=15 (the page "You"): only the newest of them, how much there is in all, and what was loved last.
// What somebody loves: said of a title ("Loved it", five stars), or picked on "Pick a few you
// loved"; once each, whichever of its two ids it was kept under. A title nothing here can name
// is counted and not shown.
const lovedOf = (id, items, n) => {
  const said = Object.entries(profiles.getRatings(id)).filter(([, stars]) => stars === 5).map(([k]) => [k]);
  const picked = profiles.getLikedTitles(id).map((t) => [t.imdbId, t.id].filter(Boolean));
  const known = new Map();
  const know = (c) => { for (const k of [c.imdbId, c.libraryId]) if (k && !known.has(k)) known.set(k, c); };
  items.forEach(know);
  const all = [...said.reverse(), ...picked.reverse()];
  if (all.some((ks) => !ks.some((k) => known.has(k)))) {
    for (const c of tastePool()) know({ key: c.imdbId, type: c.type, title: c.title, year: c.year, cover: c.poster, libraryId: c.id || null, imdbId: c.imdbId });
  }
  const out = new Map();
  for (const ks of all) {
    const c = ks.map((k) => known.get(k)).find(Boolean) || null;
    const key = c ? c.imdbId || c.libraryId : ks[0];
    if (!out.has(key)) out.set(key, c);
  }
  return { loved: out.size, loves: [...out.values()].filter(Boolean).slice(0, n) };
};
const notAChild = (req, res, next) =>
  profiles.kidsOf(req.params.id) ? res.status(403).json({ error: "Not in Children mode", childMode: true }) : next();
router.get("/api/profiles/:id/watch-history", gate, (req, res) => {
  const id = req.params.id;
  const items = profiles.watchHistory(id);
  const n = Math.floor(Number(req.query.n)) || 0;
  // (a child is sent all of it: the kids gate takes out what is not for that age, and only then may it be cut)
  if (n <= 0 || profiles.kidsOf(id)) return res.json({ items });
  const shows = items.reduce((k, i) => k + (i.type === "show" ? 1 : 0), 0);
  const me = profiles.list().find((p) => p.id === id) || { id };
  let love = { loved: 0, loves: [] };
  try { love = lovedOf(id, items, n); } catch {} // (the rest is told all the same)
  res.json({ items: items.slice(0, n), movies: items.length - shows, shows, ...love, sec: Math.round(telemetry.secondsOf(me)) });
});
router.delete("/api/profiles/:id/watch-history", gate, notAChild, (req, res) => {
  const removed = profiles.forgetHistory(req.params.id);
  realtime.homeMoved(req.params.id, viewerOf(req));
  res.json({ ok: true, removed });
});
router.delete("/api/profiles/:id/watch-history/:key", gate, notAChild, (req, res) => {
  if (badItemId(req.params.key)) return res.status(400).json({ error: "key required" });
  const removed = profiles.forgetHistory(req.params.id, req.params.key);
  realtime.homeMoved(req.params.id, viewerOf(req));
  res.json({ ok: true, removed });
});

// What this person reported and the admin has closed since: each is told once.
router.post("/api/profiles/:id/reports/told", gate, (req, res) => {
  // (in Children mode only the child's own: it would read the parent's words, and the parent never)
  res.json({ reports: require("./reports").tell(req.params.id, profiles.childSince(req.params.id)) });
});

router.post("/api/profiles/:id/watchlist", gate, (req, res) => {
  const { itemId, stream, add } = req.body || {};
  // Local library item (validated) OR a stream ref {imdbId, type, title, poster, year,
  // genres, rating}. Genres and rating ride along because a stream ref is all My List
  // knows about the title: its genre filter and rating sort need them.
  let item = null;
  if (stream && stream.imdbId) {
    item = {
      stream: true,
      imdbId: String(stream.imdbId),
      type: stream.type === "show" ? "show" : "movie",
      title: String(stream.title || "").slice(0, 200),
      poster: stream.poster || null,
      year: stream.year || null,
      genres: Array.isArray(stream.genres)
        ? stream.genres
            .filter((g) => typeof g === "string" && g)
            .slice(0, 12)
            .map((g) => g.slice(0, 40))
        : [],
      rating: Number.isFinite(Number(stream.rating)) && Number(stream.rating) > 0
        ? Number(stream.rating)
        : null,
    };
  } else if (itemId && scanner.findById(itemId)) {
    item = itemId;
  }
  if (!item) return res.status(400).json({ error: "valid itemId or stream ref required" });
  const adding = add !== false;
  const watchlist = profiles.toggleWatchlist(req.params.id, item, adding);
  realtime.homeMoved(req.params.id, viewerOf(req));
  res.json({ watchlist });
});

// Hide one show's synthesized "up next" card. Deleting the card's id from progress
// does nothing: the row lives under the PREVIOUS episode's id. { undo: true } brings it back.
router.post("/api/profiles/:id/upnext-dismiss", gate, (req, res) => {
  const { showId, episodeId, undo } = req.body || {};
  if (badItemId(showId) || badItemId(episodeId)) {
    return res.status(400).json({ error: "showId and episodeId required" });
  }
  profiles.dismissUpNext(req.params.id, showId, episodeId, undo !== true);
  realtime.homeMoved(req.params.id, viewerOf(req));
  res.json({ ok: true });
});

// `?has=<id>&imdb=<tt…>`: is this title on it. `?slim=1`: cards, and of a show's episodes only which there
// are (My List says what is watched to the end). Without either: whole items, for the website and older apps.
router.get("/api/profiles/:id/watchlist", gate, (req, res) => {
  const items = profiles.watchlistItems(req.params.id);
  const { has, imdb, slim } = req.query;
  if (has || imdb) return res.json({ on: items.some((i) => i.id === has || (!!imdb && i.imdbId === imdb)) });
  if (slim !== "1") return res.json({ items });
  const { tvStrip } = apiRoutes()._internals;
  const which = (s) => ({ number: s.number, episodes: s.episodes.map((e) => ({ id: e.id, episode: e.episode })) });
  res.json({ items: items.map((i) => (i.seasons ? { ...tvStrip(i), seasons: i.seasons.map(which) } : tvStrip(i))) });
});

// ---------- custom avatar image ----------
// A user file upload, treated as hostile input end to end: size-capped raw body,
// magic-byte sniff (the claimed content-type is ignored), re-encoded through ffmpeg
// to a fresh 256px JPEG (the ORIGINAL bytes are never stored or served), and a
// server-chosen filename.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const rawImage = express.raw({
  limit: "2mb",
  type: ["image/jpeg", "image/png", "image/webp", "application/octet-stream"],
});
const AVATAR_DIR = path.join(config.DATA_DIR, "avatars");
const SAFE_ID = /^[\w-]{1,40}$/; // profile ids are server-generated, but the id is used in a filename — belt anyway

router.post("/api/profiles/:id/avatar-image", gate, rawImage, (req, res) => {
  if (!config.ffmpegAvailable) {
    return res.status(503).json({ error: "image processing isn't available on this server (ffmpeg missing)" });
  }
  if (!SAFE_ID.test(req.params.id)) return res.status(400).json({ error: "bad id" });
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length < 100) {
    return res.status(400).json({ error: "no image received (2MB max)" });
  }
  if (!require("../lib/imgcheck").magicOk(buf)) {
    return res.status(400).json({ error: "that file isn't a JPEG, PNG or WebP" });
  }
  fs.mkdirSync(AVATAR_DIR, { recursive: true });
  // unique suffixes so two simultaneous uploads to one profile can't write
  // through each other; the rename at the end is the atomic publish
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpIn = path.join(os.tmpdir(), `aurora-avatar-${req.params.id}-${nonce}`);
  const out = path.join(AVATAR_DIR, `${req.params.id}.jpg`);
  const tmpOut = `${out}.${nonce}.tmp`;
  try {
    fs.writeFileSync(tmpIn, buf);
  } catch {
    return res.status(500).json({ error: "couldn't stage the upload" });
  }
  execFile(
    config.FFMPEG,
    ["-y", "-i", tmpIn,
      // center-crop square, then 256px — every avatar comes out identical
      "-vf", "crop='min(iw,ih)':'min(iw,ih)',scale=256:256",
      // -f image2: ffmpeg infers the output muxer from the extension, and the
      // atomic-publish tmp name ends in ".tmp" ("unable to find a suitable output
      // format"). State the format.
      "-frames:v", "1", "-q:v", "4", "-f", "image2", tmpOut],
    { timeout: 20000, windowsHide: true },
    (err) => {
      try { fs.unlinkSync(tmpIn); } catch {}
      if (err) {
        try { fs.unlinkSync(tmpOut); } catch {}
        return res.status(400).json({ error: "couldn't process that image — try another file" });
      }
      try { fs.renameSync(tmpOut, out); } catch {
        try { fs.unlinkSync(tmpOut); } catch {} // never strand a servable .tmp
        return res.status(500).json({ error: "couldn't save the avatar" });
      }
      // ?v busts the long-cache on re-upload (the static mount is immutable)
      const url = `/avatars/${req.params.id}.jpg?v=${Date.now()}`;
      res.json({ ok: true, profile: profiles.setAvatarImage(req.params.id, url) });
    },
  );
});

router.delete("/api/profiles/:id/avatar-image", gate, (req, res) => {
  if (SAFE_ID.test(req.params.id)) {
    try { fs.unlinkSync(path.join(AVATAR_DIR, `${req.params.id}.jpg`)); } catch {}
  }
  res.json({ ok: true, profile: profiles.setAvatarImage(req.params.id, null) });
});

// Taste onboarding: the titles this profile SAID they love. Read by the picker (to
// show current picks) and by the recommender.
// ?new=1 -> { fresh }: nothing watched, saved or said yet, and enough posters to ask with.
router.get("/api/profiles/:id/taste", gate, (req, res) => {
  if (req.query && req.query.new) {
    const { love, nope, skip } = profiles.tasteCounts(req.params.id);
    return res.json({ fresh: !love && !nope && !skip && !tasteExclude(req.params.id).size && tastePool().length >= 12 });
  }
  // each answer with the picture the picker showed (the list draws them)
  let byKey = null;
  try {
    byKey = new Map();
    for (const c of tastePool()) {
      byKey.set(c.imdbId, c.poster);
      if (c.id) byKey.set(c.id, c.poster);
    }
  } catch { byKey = null; }
  const pic = (t) => (byKey && (byKey.get(t.imdbId) || byKey.get(t.id))) || null;
  res.json({
    liked: profiles.getLikedTitles(req.params.id).map((t) => ({ ...t, ...(pic(t) ? { poster: pic(t) } : {}) })),
    disliked: profiles.getDislikedTitles(req.params.id).map((t) => ({ imdbId: t.imdbId, title: t.title, ...(pic(t) ? { poster: pic(t) } : {}) })),
    counts: profiles.tasteCounts(req.params.id),
  });
});
router.post("/api/profiles/:id/taste", gate, (req, res) => {
  res.json({ liked: profiles.setLikedTitles(req.params.id, (req.body || {}).liked) });
});

// The swipe picker: one card at a time, three answers.
//   GET  /api/profiles/:id/taste/deck?n=6&queued=tt1,tt2
//        -> { cards, goal, more, counts }
//   POST /api/profiles/:id/taste/answer { imdbId, id?, title, verdict, queued?, n? }
//        verdict "love" | "nope" | "skip" | null (null = take the answer back;
//        Undo sends the answer the title had before, which the reply names)
//        -> { verdict, was, counts, cards }   (cards: n more, when n > 0)
// Which titles, and why, is media/tastedeck.js; this gathers its inputs.
const tastedeck = require("../media/tastedeck");
const wellknownLib = lazy(require, "../media/wellknown");
const titleindexLib = lazy(require, "../media/recs/titleindex");
const identityLib = lazy(require, "../media/identity");
const discoverLib = lazy(require, "../media/discover");
const kidsLib = lazy(require, "../lib/kids");
let deckPool = { key: null, pool: [] };
const tastePool = () => {
  const key = `${wellknownLib().stamp()}|${scanner.index.version}`;
  if (deckPool.key === key) return deckPool.pool;
  const identity = identityLib();
  const library = [];
  for (const it of scanner.allItems()) {
    let imdbId = it.imdbId || null;
    try { imdbId = imdbId || identity.imdbIdFor(it); } catch {}
    if (imdbId) library.push({ id: it.id, imdbId, type: it.type, title: it.title, year: it.year, cover: it.cover, genres: it.genres, synopsis: it.synopsis, rating: it.rating });
  }
  const describe = (imdbId) => {
    try { const r = titleindexLib().get(imdbId); return (r && r.ov) || null; } catch { return null; }
  };
  deckPool = { key, pool: tastedeck.buildPool({ known: wellknownLib().all(), library, describe }) };
  return deckPool.pool;
};
// Everything this profile already has a relationship with: never asked about.
const tasteExclude = (profileId) => {
  const st = profiles.stateOf(profileId) || {};
  const out = new Set();
  for (const key of Object.keys(st.titles || {})) out.add(key.split(":")[0]);
  for (const key of Object.keys(st.ratings || {})) out.add(key);
  for (const key of Object.keys(st.progress || {})) out.add(key);
  for (const sm of Object.values(st.streamItems || {})) if (sm && sm.imdbId) out.add(sm.imdbId);
  for (const e of st.watchlist || []) out.add(typeof e === "string" ? e : e && e.imdbId);
  return out;
};
const tasteAnswers = (profileId, pool) => {
  const byLib = new Map();
  for (const c of pool) if (c.id) byLib.set(c.id, c.imdbId);
  const out = [];
  for (const t of profiles.getLikedTitles(profileId)) {
    const imdbId = t.imdbId || byLib.get(t.id);
    if (imdbId) out.push({ imdbId, verdict: "love" });
  }
  for (const t of profiles.getDislikedTitles(profileId)) out.push({ imdbId: t.imdbId, verdict: "nope" });
  for (const t of profiles.getTasteSkipped(profileId)) out.push({ imdbId: t.imdbId, verdict: "skip" });
  return out;
};
// A kids profile (its own setting, or the device's kids lock, the stricter): only
// what it may see. A title with no known rating is out, as everywhere; a few of
// those are looked up in the background so the deck fills up.
const tasteAllow = (req, profileId) => {
  const own = profiles.kidsOf(profileId);
  const ages = [own && own.maxAge, req.kids && req.kids.maxAge].filter((a) => typeof a === "number");
  if (!ages.length) return null;
  const maxAge = Math.min(...ages);
  const kids = kidsLib();
  const certOf = apiRoutes()._internals.kidsCertOf;
  let warmed = 0;
  return (c) => {
    const item = { imdbId: c.imdbId, type: c.type, ...(c.id ? { id: c.id } : {}) };
    const age = kids.ageOf(certOf(item));
    if (age == null) {
      if (warmed < 30 && c.pop > 0.5) { try { if (discoverLib().warmCertificate(c.type, c.imdbId)) warmed++; } catch {} }
      return false;
    }
    return age <= maxAge;
  };
};
const tasteCards = (req, profileId, { n, queued }) => {
  const pool = tastePool();
  const answers = tasteAnswers(profileId, pool);
  const counts = profiles.tasteCounts(profileId);
  const day = Math.floor(Date.now() / 86400000);
  const cards = tastedeck.pick({
    pool, answers, exclude: tasteExclude(profileId), queued, n,
    allow: tasteAllow(req, profileId),
    seed: `${profileId}|${day}|${counts.love + counts.nope + counts.skip}`,
  });
  return cards.map(tastedeck.cardOf);
};
const queuedOf = (v) => (Array.isArray(v) ? v : String(v || "").split(","))
  .map((s) => String(s).trim()).filter((s) => /^tt\d{4,12}$/.test(s)).slice(0, 120);
const countOf = (v, dflt) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.max(0, Math.min(20, n)) : dflt;
};
router.get("/api/profiles/:id/taste/deck", gate, (req, res) => {
  const id = req.params.id;
  res.json({
    cards: tasteCards(req, id, { n: countOf(req.query.n, 6), queued: queuedOf(req.query.queued) }),
    goal: tastedeck.GOAL,
    more: tastedeck.MORE,
    counts: profiles.tasteCounts(id),
  });
});
router.post("/api/profiles/:id/taste/answer", gate, (req, res) => {
  const id = req.params.id;
  const b = req.body || {};
  const verdict = b.verdict == null ? null : String(b.verdict);
  const done = profiles.setTasteAnswer(id, { imdbId: b.imdbId, id: b.id, title: b.title }, verdict);
  if (!done) return res.status(400).json({ error: "a title (imdbId) and an answer (love, nope, skip or null)" });
  const n = countOf(b.n, 0);
  res.json({
    ...done,
    counts: profiles.tasteCounts(id),
    cards: n ? tasteCards(req, id, { n, queued: queuedOf(b.queued) }) : [],
  });
});

// Aurora Wrapped: this profile's viewing in the year the apps name, aggregated from the
// telemetry sessions (a ring buffer, so the payload carries `since` and the UI never
// pretends it is a full year), plus started/finished counts from progress and best-effort
// genres through the library. ?tz= (an IANA zone): the hours, the days and the year are
// the asking device's; left out, the server's.
router.get("/api/profiles/:id/wrapped", gate, (req, res) => {
  const p = profiles.list().find((x) => x.id === req.params.id);
  // genres: match the watched titles against the library, weight by seconds. A title
  // no longer on disk falls back to what the metadata cache knows about that name
  // (media/online.js).
  // (\p{L}, not a-z: otherwise every Hebrew title folds to "" and so to each other)
  const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const online = require("../media/online");
  const cached = (name) => online.get("show", name) || online.get("movie", name);
  const libOf = new Map();
  for (const item of scanner.allItems()) if (!libOf.has(norm(item.title))) libOf.set(norm(item.title), item);
  // in Children mode: the year without what is not for that age
  const child = profiles.kidsOf(p.id);
  const fits = new Map();
  const allows = child && ((name, isShow) => {
    if (!fits.has(name)) {
      const item = libOf.get(norm(name));
      const age = kidsLib().ageOf(item ? apiRoutes()._internals.kidsCertOf(item) : discoverLib().certificateByTitle(isShow ? "show" : "movie", name));
      fits.set(name, age != null && age <= child.maxAge);
    }
    return fits.get(name);
  });
  const wall = wallOf(req.query.tz);
  const year = telemetry.wrapYear(wall);
  const w = telemetry.wrappedFor(p, allows, { wall, year });
  if (w.empty) return res.json({ empty: true });
  const genreSec = new Map();
  for (const t of w.titlesFull || []) {
    const item = libOf.get(norm(t.name));
    const genres = (item && item.genres && item.genres.length ? item.genres : (cached(t.name) || {}).genres) || [];
    for (const g of genres) {
      genreSec.set(g, (genreSec.get(g) || 0) + t.sec);
    }
  }
  // The top five's pictures: the library copy's cover and id, else the poster this
  // profile played it with (a streamed title's kept play-item), else the cached
  // metadata poster. Never a network call; a title with none of them has none.
  const streamed = new Map();
  try {
    for (const meta of Object.values(profiles.stateOf(req.params.id).streamItems || {})) {
      if (meta && meta.title && meta.poster && !streamed.has(norm(meta.title))) streamed.set(norm(meta.title), meta.poster);
    }
  } catch {}
  w.topTitles = (w.topTitles || []).map((t) => {
    const item = libOf.get(norm(t.name));
    const c = cached(t.name);
    const poster = (item && item.cover) || streamed.get(norm(t.name)) || (c && c.poster ? `/img/meta/${c.poster}` : null);
    return { ...t, ...(item ? { id: item.id } : {}), ...(poster ? { poster } : {}) };
  });
  w.topGenres = [...genreSec.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([name, sec]) => ({ name, sec }));
  delete w.titlesFull;

  // commitment issues: how many shows were started vs actually finished, that year
  const progress = profiles.getProgress(req.params.id);
  const may = apiRoutes()._internals.mayFor(child);
  const streams = profiles.getStreamItems(req.params.id);
  let started = 0;
  let finished = 0;
  for (const [id, row] of Object.entries(progress)) {
    // (marked by hand and never played: the day it was marked)
    if (wall(row.updatedAt || row.markedAt || 0).getUTCFullYear() !== year) continue;
    if (may && !may(scanner.findById(id) || { ...streams[id], id })) continue;
    if (row.finished) finished++;
    else if (row.position > 0) started++;
  }
  w.started = started;
  w.finished = finished;
  // The leaderboard: this person's own place on this server by time watched, and
  // distances, never a name or another person's hours (lib/wrappedrank.js).
  // Children-mode accounts are not in the field, nor is anyone under an hour.
  try {
    if (!profiles.kidsOf(p.id)) {
      const rows = profiles.list().filter((x) => !profiles.kidsOf(x.id)).map((x) => ({ id: x.id, sec: telemetry.secondsOf(x, undefined, year) }));
      // (this person's own seconds are the ones just counted: the place always agrees with the hours shown)
      const mine = rows.find((r) => r.id === p.id);
      if (mine) mine.sec = w.totalSec;
      const rank = require("../lib/wrappedrank").rankOf(p.id, rows);
      if (rank) w.rank = rank;
    }
  } catch {}
  // ready roast cards, different takes per visit (src/lib/remarks/roasts.js)
  try { w.roasts = remarksLib().roastsFor({ id: p.id, name: p.name, kids: !!profiles.kidsOf(p.id) }, w); } catch {}
  res.json(w);
});

// Home's remark (lib/remarks): one line in Aurora's voice, picked for this person on
// this visit and held for ten minutes. The app sends its own clock (?tzo=
// getTimezoneOffset minutes, ?tz= IANA zone, for which days are the weekend) and the
// ids it was shown lately (?seen=a-1,b-2).
//   GET → { id, text, kind } (204 when there is nothing to say)
router.get("/api/profiles/:id/remark", gate, (req, res) => {
  const p = profiles.list().find((x) => x.id === req.params.id);
  const tzo = req.query.tzo == null || req.query.tzo === "" ? undefined : Number(req.query.tzo);
  const tz = /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(String(req.query.tz || "")) ? String(req.query.tz) : "";
  const r = remarksLib().remarkFor({ id: p.id, name: p.name, kids: !!profiles.kidsOf(p.id) }, { tzo, tz, seen: req.query.seen });
  res.set("Cache-Control", "no-store");
  if (!r) return res.status(204).end();
  res.json(r);
});

// ---------- the calendar, push notifications, sign out everywhere ----------
// The apps before TV 6.0.0 and phone 2.0.0 still have a Follow button: My List it is.
router.post("/api/profiles/:id/follow", gate, (req, res) => {
  const { imdbId, title, on } = req.body || {};
  if (!/^tt\d{5,10}$/.test(String(imdbId || ""))) return res.status(400).json({ error: "bad title id" });
  if (on !== false) {
    const m = discoverLib().metaCached("series", imdbId) || {};
    profiles.toggleWatchlist(req.params.id, { stream: true, imdbId, type: "show", title: m.title || String(title || "").slice(0, 120), poster: m.poster || null, year: m.year || null }, true);
    realtime.homeMoved(req.params.id, viewerOf(req));
  }
  res.json({ ok: true, follows: on !== false ? [imdbId] : [] });
});

// The Calendar (media/calendar.js): what comes out of this person's My List, of the
// shows they are more than half through, and of the films whose others they watched,
// grouped by day. Cache-only. ?locale= (a BCP-47 tag) names the weekdays and picks the week's
// first day; ?tz= (an IANA zone) makes the days the asking device's (left out: the
// household's); ?grid=1 adds the month grid and the next-up line, for the apps that
// draw the month.
//   GET  → { upcoming: [{ day, label, date, items }], recent: [...], counts, pending, empty }
//   ?grid=1 → … + grid: { from, to, weekStart, weekdays, months, byDay }, next
//   POST /calendar/save { imdbId, type, season?, episode? } → Save & watch for
//        one entry (the title page's own pick and request); never by itself.
const calendarLib = lazy(require, "../media/calendar");
const remarksLib = lazy(require, "../lib/remarks");
router.get("/api/profiles/:id/calendar", gate, (req, res) => {
  const cal = calendarLib();
  const locale = typeof req.query.locale === "string" ? req.query.locale.slice(0, 35) : null;
  const tz = typeof req.query.tz === "string" ? req.query.tz.slice(0, 64) : null;
  try {
    const r = cal.forProfile(req.params.id, { locale, tz, grid: req.query.grid === "1" });
    res.set("Cache-Control", "no-cache");
    const E = cal.EMPTY;
    // the line under the days: dates still being looked up, or that nothing more is on its way
    const pending = r.pending ? E.pending(r.pending) : r.counts.titles && !r.counts.upcoming ? E.upcoming : null;
    res.json({ ...r, empty: { noTitles: E.noTitles, upcoming: E.upcoming, recent: E.recent, month: E.month, day: E.day, pending } });
  } catch (e) {
    console.warn("[calendar] could not build:", e && e.message);
    res.status(500).json({ error: "Couldn't put the calendar together right now." });
  }
});
router.post("/api/profiles/:id/calendar/save", gate, async (req, res) => {
  const b = req.body || {};
  try {
    const r = await calendarLib().save(req.params.id, {
      imdbId: typeof b.imdbId === "string" ? b.imdbId : null,
      type: b.type === "show" || b.type === "series" ? "show" : "movie",
      season: b.season,
      episode: b.episode,
    });
    // "nothing to save" is an answer, not a failure: the card says its line
    if (r.why === "off" || r.why === "bad") return res.status(r.why === "off" ? 403 : 400).json({ ...r, error: r.line });
    res.json(r);
  } catch (e) {
    console.warn("[calendar] save failed:", e && e.message);
    res.status(500).json({ ok: false, why: "failed", error: "Couldn't ask for that download right now.", line: "Couldn't ask for that download right now." });
  }
});

// Recent searches, on the server so every device of a profile shows the same list.
//   GET    → { items: ["dune", …] }      newest first
//   POST   { q }  → remembers one        (a search that found something)
//   DELETE { q }  → forgets one;  DELETE with no q → forgets them all
// In Children mode the list is neither shown, nor added to, nor cleaned: it is the parent's.
router.get("/api/profiles/:id/searches", gate, (req, res) => {
  res.json({ items: profiles.kidsOf(req.params.id) ? [] : profiles.searchesOf(req.params.id) });
});
router.post("/api/profiles/:id/searches", gate, (req, res) => {
  const q = (req.body || {}).q;
  if (typeof q !== "string" || q.trim().length < 2) return res.status(400).json({ error: "q required" });
  res.json({ items: profiles.kidsOf(req.params.id) ? [] : profiles.addSearch(req.params.id, q) });
});
router.delete("/api/profiles/:id/searches", gate, notAChild, (req, res) => {
  const q = (req.body || {}).q != null ? (req.body || {}).q : req.query.q;
  res.json({ items: profiles.removeSearch(req.params.id, typeof q === "string" ? q : null) });
});

// Web Push. The key is public by design; a subscription is filed under the
// profile that switched it on, and the service worker reads its waiting
// messages by the hash of its own endpoint (lib/push.js).
const push = require("../lib/push");
router.get("/api/push/key", (req, res) => res.json({ publicKey: push.publicKey() }));
router.post("/api/profiles/:id/push", gate, (req, res) => {
  const b = req.body || {};
  if (b.on === false) return res.json(push.unsubscribe(String(b.endpoint || "")));
  const s = authz.sessionFor(req); // (where faces are picked freely it may be somebody else's)
  const r = push.subscribe(req.params.id, String(b.endpoint || ""), req.headers["user-agent"], req.headers.origin, s && s.profile.id === req.params.id ? s.sessionKey : null);
  if (r.error) return res.status(400).json(r);
  if (b.test) push.sendToKey(req.params.id, push.keyOf(b.endpoint), { title: "Aurora", body: "Notifications are on for this device.", url: "/", tag: "aurora-test" });
  res.json({ ...r, devices: push.countFor(req.params.id) });
});
router.get("/api/push/pending", (req, res) => {
  const k = String(req.query.k || "");
  if (!/^[0-9a-f]{64}$/.test(k)) return res.status(400).json({ error: "bad key" });
  res.set("Cache-Control", "no-store");
  res.json({ messages: push.takePending(k) });
});

// Sign out everywhere else: every other session and unlock token of this
// profile dies; the device asking keeps its session and gets a fresh token.
router.post("/api/profiles/:id/signout-everywhere", gate, async (req, res) => {
  const id = req.params.id;
  // this hands out an unlock token too — same PIN rule as unlock
  const guarded = await kidsPinGuard(req, id);
  if (guarded) return res.status(guarded.status).json(guarded.body);
  const sessions = sessionsLib();
  const mine = authz.sessionFor(req);
  // Remembered as ended (as in admin.js kickProfile), or a TV that was asleep goes on as a
  // visitor where faces are picked freely. A profile without a password opens for anybody.
  const remember = profiles.isProtected(id);
  let ended = 0;
  for (const row of sessions.listFor(id)) {
    if (mine && row.key === mine.sessionKey) continue;
    sessions.revoke(row.key, { remember });
    ended++;
  }
  profiles.revokeTokensFor(id, { remember, but: req.get("X-Profile-Token") });
  const told = require("../lib/resetgate").tellSignedOut(id, { except: (req.body || {}).clientId, req });
  res.json({ ok: true, ended, told, token: authz.tokenFor(req, id) });
});

// Test-only: the PIN attempt limiter (test/kids.test.js).
router._internals = { pinAttempt, kidsPinGuard, markEntry, gate }; // (gate: routes/household.js guards its routes the same way)

// ---------- "save it to this device too" before the server has it ----------
// A device's standing request for a title still on its way to the library
// (media/offlinewish.js; the contract: docs/downloads.md).
//   GET    ?device=<id>   → { wishes: [wish] }   (no device: all of this person's)
//   POST   { deviceId, scope, type, imdbId?, jobId?, season?, episode?, quality, hevc?, … } → { wish }
//   DELETE /:wishId       → { ok }   Cancel / Dismiss
//   POST   /:wishId/saved → { ok }   the device has its copy now
router.get("/api/profiles/:id/offline-wishes", gate, (req, res) => {
  const device = req.query.device ? String(req.query.device) : null;
  res.setHeader("Cache-Control", "no-store");
  res.json({ wishes: require("../media/offlinewish").list(req.params.id, device) });
});
router.post("/api/profiles/:id/offline-wishes", gate, (req, res) => {
  const r = require("../media/offlinewish").add(req.params.id, req.body || {});
  if (r.error) return res.status(400).json(r);
  res.json(r);
});
router.delete("/api/profiles/:id/offline-wishes/:wishId", gate, (req, res) => {
  const r = require("../media/offlinewish").remove(req.params.id, String(req.params.wishId));
  if (r.error) return res.status(404).json(r);
  res.json(r);
});
router.post("/api/profiles/:id/offline-wishes/:wishId/saved", gate, (req, res) => {
  const r = require("../media/offlinewish").remove(req.params.id, String(req.params.wishId), { saved: true });
  if (r.error) return res.status(404).json(r);
  res.json(r);
});

module.exports = router;
