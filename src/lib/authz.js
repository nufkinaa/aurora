// "Who is making this request?", for the auth routes AND every route that gates on
// it. Not in routes/auth.js, so data routes never import a router.
const sessions = require("./sessions");
const profiles = require("../profiles");
// Imports that have to stay inside functions (circular), asked for once
// instead of on every call — lib/lazy.js has the why.
const lazy = require("./lazy");
const authmodeLib = lazy(require, "./authmode");

const COOKIE = "aurora_session";

const isHttps = (req) =>
  req.secure || String(req.headers["x-forwarded-proto"] || "").toLowerCase() === "https";

const readCookie = (req) => {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) {
      // a hand-mangled cookie value ("%zz") must read as "no session",
      // not throw 500s out of every route that resolves sessions
      try { return decodeURIComponent(v.join("=")); } catch { return null; }
    }
  }
  return null;
};

// Secure is added on HTTPS origins; on the LAN's plain HTTP it cannot be.
// "Keep me signed in on this device" comes with every website sign-in as `keep`.
// true, or not said (the apps): 90 days from the last use. false: this visit only,
// the cookie goes with the browser.
const keepSaid = (req) => (req.body && typeof req.body.keep === "boolean" ? req.body.keep : null);
const visitOnly = (req) => keepSaid(req) === false;

const setSessionCookie = (req, res, sid, { visit = visitOnly(req) } = {}) => {
  const attrs = [
    `${COOKIE}=${sid}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    ...(visit ? [] : [`Max-Age=${90 * 24 * 3600}`]),
  ];
  if (isHttps(req)) attrs.push("Secure");
  res.setHeader("Set-Cookie", attrs.join("; "));
};
const clearSessionCookie = (req, res) => {
  res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
};
// The cookie of somebody who keeps coming back is given again, for 90 days from now. (Not to an
// app, which says in X-Session who it is: the cookie beside that may be an earlier person's, whose
// sign-in would never run out on a TV that others use.)
const renewCookie = (req, res) => {
  const sid = req.headers["x-session"] ? null : readCookie(req);
  if (sid && sessions.get(sid) && sessions.cookieDue(sid)) setSessionCookie(req, res, sid, { visit: false });
};

// The X-Session header first (the apps say in it who is asking), the cookie second
// (browsers send no header). The other way round, the cookie an app's HTTP stack still
// keeps of somebody's earlier sign-in spoke for whoever signed in after them. Works on a
// plain http.IncomingMessage too (the WebSocket upgrade).
// A DEAD cookie must not shadow a live header: RN's HTTP stack keeps whatever cookie
// a sign-in set, and it goes stale while the TV pairs afresh and sends a newer sid.
// Every request of such a TV would answer 401, pictures included.
const liveRow = (sid) => (sid ? sessions.get(String(sid)) : null);
const sessionFor = (req) => {
  const row = liveRow(req.headers["x-session"]) || liveRow(readCookie(req));
  if (!row) return null;
  const p = profiles.list().find((x) => x.id === row.profileId);
  if (!p || p.locked) return null; // a locked profile's sessions are dead air
  // kept on this device before it had a username: no way in once the server is closed
  if (row.unnamed && !profiles.isClaimed(p) && authmodeLib().get() === "closed") return null;
  return {
    profile: p, user: profiles.signinPub(p), sessionKey: row.key,
    // how and where this session began: trustedForReset reads them
    kind: row.kind || null, via: row.via || null, createdAt: row.createdAt || 0, device: row.device || null,
  };
};

// What a password proved at the wall leaves on this device besides the tab's unlock
// token: a sign-in session, or nothing.
//   keep true   a session for 90 days, whether the profile has a username or not
//   keep false  none where faces are picked freely (every new tab asks again);
//               one for this visit where the server is closed (it needs one).
//               Whoever was kept on this browser before no longer is: it is one
//               person's at a time, so no request speaks for two
//   not said    a session when the profile has a sign-in of its own (the apps)
// Never for an unnamed profile in Children mode. -> { session, user } or null
const wallSession = (req, res, p, { via, ...about } = {}) => {
  const keep = keepSaid(req);
  const closed = authmodeLib().get() === "closed";
  const old = readCookie(req);
  const row = old ? sessions.get(old) : null;
  if (keep === false && !closed) {
    if (old) { sessions.revoke(old); clearSessionCookie(req, res); }
    return null;
  }
  if (!p.passwordHash) return null;
  const named = profiles.isClaimed(p);
  if (!named && !(keep === true && !closed && !profiles.kidsOf(p.id))) return null;
  // the cookie being replaced dies with its replacement — otherwise every
  // unlock leaves a dead row in the list of signed-in devices
  if (old) sessions.revoke(old);
  const visit = keep === false || (keep === null && !!row && !!row.visit);
  const sid = sessions.create(p.id, { ...about, kind: appKind(req), via, visit, unnamed: !named });
  setSessionCookie(req, res, sid, { visit });
  return { session: sid, user: profiles.signinPub(p) };
};

// What asked: the apps say so in X-Aurora-App, a browser by its user agent. Anything
// else (an old app build, a script) counts as a TV, the most careful answer.
const appKind = (req) => {
  const h = String((req.headers && req.headers["x-aurora-app"]) || "").toLowerCase();
  if (h === "phone" || h === "tv") return h;
  return /mozilla\//i.test(String((req.headers && req.headers["user-agent"]) || "")) ? "web" : "tv";
};

// May this signed-in session set a new password WITHOUT the current one? Yes when:
//   - the person proved who they are on THIS device a moment ago (under
//     RECENT_PROOF_MS), on any device, the TV included; or
//   - it is their own phone app or browser (never a TV, a shared screen), signed in
//     by them (not a TV pairing) within the last TRUSTED_DAYS days.
// Never a kids profile (a child may not change the profile's password).
// -> { ok, why }: `why` names the reason it is refused, for the client's words.
const RECENT_PROOF_MS = 10 * 60 * 1000;
const TRUSTED_DAYS = 30;
const PROOFS = new Set(["password", "google", "claim", "reset", "unlock"]);
const trustedForReset = (s, now = Date.now()) => {
  if (!s) return { ok: false, why: "signed-out" };
  if (profiles.kidsOf && profiles.kidsOf(s.profile.id)) return { ok: false, why: "kids" };
  const age = now - (s.createdAt || 0);
  if (PROOFS.has(s.via) && age < RECENT_PROOF_MS) return { ok: true, why: "recent" };
  // an old session carries no kind: a real browser's user agent is the one sign it was a browser's
  const kind = s.kind || (s.device && s.device.browser && s.device.browser !== "Other" ? "web" : "tv");
  if (kind === "tv") return { ok: false, why: "tv" };
  if (s.via === "pair") return { ok: false, why: "paired" };
  if (age > TRUSTED_DAYS * 24 * 3600 * 1000) return { ok: false, why: "old" };
  return { ok: true, why: "trusted" };
};

// An unlock token for the device that has just signed in with `sid`, or that asks as this
// profile: it ends when that sign-in is ended from the list of devices.
const tokenFor = (req, id, sid = null) => {
  const s = sid ? null : sessionFor(req);
  return sessions.holdToken(sid || (s && s.profile.id === id ? s.sessionKey : ""), profiles.issueToken(id));
};

// May this request touch this profile's data? Only "closed" mode asks for a session.
const profileAllowed = (req, profileId) => {
  if (authmodeLib().get() !== "closed") return true;
  const s = sessionFor(req);
  return !!s && s.profile.id === profileId;
};

// May this request do something in this person's name? What opening their profile takes
// (routes/profiles.js gate): their sign-in, or their unlock token when they have a password.
const mayActAs = (req, profileId) => {
  if (!profileId || !profileAllowed(req, profileId) || profiles.isLocked(profileId)) return false;
  const s = sessionFor(req);
  return (!!s && s.profile.id === profileId) || !profiles.isProtected(profileId) || profiles.tokenValid(profileId, req.get("X-Profile-Token"));
};

// Whose request this is. On a closed server: the session's person, whatever it says. Where the
// faces are picked freely: the one picked now, who may be somebody else than the one this
// browser was kept signed in as; without a word, that one.
const askerId = (req, named) => {
  const s = sessionFor(req);
  const id = typeof named === "string" && /^[\w-]{1,40}$/.test(named) ? named : null;
  if (id && authmodeLib().get() !== "closed") return id;
  return s ? s.profile.id : id;
};

module.exports = {
  appKind, trustedForReset,
  COOKIE,
  isHttps,
  readCookie,
  keepSaid, visitOnly, wallSession,
  setSessionCookie,
  clearSessionCookie,
  renewCookie,
  sessionFor,
  tokenFor,
  profileAllowed,
  askerId,
  mayActAs,
};
