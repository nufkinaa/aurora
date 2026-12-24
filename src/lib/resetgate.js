// A forced password reset, enforced on the server.
//
// THE RULE. When the admin asks a profile for a new password, its sessions and
// unlock tokens end on the spot. The current password still signs in, but until a
// new one is saved every credential of that profile is RESTRICTED: it may only call
//     GET  /api/ping, /api/me, /api/server-info
//     POST /api/auth/logout
//     POST /api/auth/password                       (save the new password, by session)
//     POST /api/profiles/<that profile>/password    (the same, by session or unlock token)
// Every other /api, /stream, /img, /avatars, /offline and /proxy request gets
//     401 { error, signinRequired: true, passwordResetRequired: true, profileId }
// A client reads `passwordResetRequired` FIRST; one that does not know it goes to
// its sign-in screen by `signinRequired`.
//
// SIGNING IN AGAIN stays possible: the routes a device with NO sign-in may call
// (SIGN_IN_AGAIN below) run with the restricted credential TAKEN OFF. A must-reset
// session that arrives there as a cookie is ended too, or it would ride along on
// every picture the next profile asks for.
//
// WHICH CREDENTIAL SPEAKS. A request can carry a cookie, an X-Session and an
// X-Profile-Token header, and the TV's HTTP stack keeps sending an old cookie beside
// its headers:
//   - a live header credential of a must-reset profile → restricted;
//   - live header credentials, none restricted → they speak; a must-reset COOKIE beside
//     them is taken off and its session ended;
//   - no live header credential → the cookie decides (a browser's <img> and <video>).
//
// In sign-in modes "open" and "transition" somebody who presents no credential is a
// visitor like any other: this gate cannot stop that.
//
// SIGNED OUT BY THE ADMIN. A header credential the admin ended, with no live one
// beside it, is told 401 { error, signinRequired: true, signedOut: true }, so the
// device does not carry on as a visitor. Not for cookies: a dead one stays in a
// browser, and the profile wall must keep working around it.
const sessions = require("./sessions");
const profiles = require("../profiles");
const authz = require("./authz");

// Everything that serves DATA: the API, video, avatars, the picture cache (/img/*),
// prepared offline copies (/offline/*, whole films). The sign-in wall (server.js) asks
// the same. Express finds a route whatever the case, so /API/library is one of them.
const GATED = (p) => /^\/(api|stream|avatars|img|offline)\//i.test(p);

// What the request carries, and whose it is while it is LIVE.
const read = (req) => {
  const h = req.headers || {};
  const cookieSid = authz.readCookie(req);
  const headerSid = h["x-session"] ? String(h["x-session"]) : null;
  const token = h["x-profile-token"] ? String(h["x-profile-token"]) : null;
  const rowOf = (sid) => (sid ? sessions.get(sid) : null);
  const cookieRow = rowOf(cookieSid);
  const headerRow = rowOf(headerSid);
  return {
    headerSid, token,
    cookie: cookieRow ? cookieRow.profileId : null,
    header: [headerRow ? headerRow.profileId : null, token ? profiles.tokenProfile(token) : null].filter(Boolean),
  };
};

// Take the sign-in credentials off a request (the session cookie alone, or the
// headers too). `end`: the cookie's session is a must-reset one the device has left
// behind; it is ended on the server, and the browser is told to forget it.
const dropCookie = (req, res = null, { end = false } = {}) => {
  const raw = req.headers && req.headers.cookie;
  if (!raw) return;
  if (end) {
    const sid = authz.readCookie(req);
    if (sid) sessions.revoke(sid);
    // (a route that sets a cookie of its own — a sign-in — replaces this)
    if (res && !res.headersSent) { try { authz.clearSessionCookie(req, res); } catch {} }
  }
  const kept = String(raw).split(";").filter((part) => part.trim().split("=")[0] !== authz.COOKIE);
  if (kept.length) req.headers.cookie = kept.join(";");
  else delete req.headers.cookie;
};
const dropAll = (req, res = null, { end = false } = {}) => {
  dropCookie(req, res, { end });
  if (req.headers) {
    delete req.headers["x-session"];
    delete req.headers["x-profile-token"];
  }
};

// The must-reset profile this request is made as, or null ("which credential
// speaks", above). Works on a bare http.IncomingMessage too. NOTE it may take a
// stale must-reset cookie off the request and end its session: call it before
// reading the session.
const restrictedProfile = (req, res = null) => {
  // (a household with no reset pending pays one array scan and no more)
  if (!profiles.list().some((p) => p.mustReset || p.mustSetPassword)) return null;
  const c = read(req);
  for (const id of c.header) if (profiles.resetDue(id)) return id;
  const cookieDue = !!c.cookie && profiles.resetDue(c.cookie);
  if (c.header.length) {
    if (cookieDue) dropCookie(req, res, { end: true });
    return null;
  }
  return cookieDue ? c.cookie : null;
};

// As that profile: the way to a new password, and out.
const allowedWhileRestricted = (req, id) => {
  const p = req.path;
  if (req.method === "GET") return /^\/api\/(ping|me|server-info|auth\/password\/options)$/.test(p);
  if (req.method !== "POST") return false;
  if (p === "/api/auth/logout" || p === "/api/auth/password") return true;
  const m = /^\/api\/profiles\/([^/]+)\/password$/.exec(p);
  if (!m) return false;
  try { return decodeURIComponent(m[1]) === id; } catch { return false; }
};

// As nobody: what a device with no sign-in may ask, to get one. Pairing: start /
// poll / describe, NOT approve, which acts with a session.
const SIGN_IN_AGAIN = [
  ["POST", /^\/api\/auth\/(login|signup|google\/(start|poll|web-finish|app-finish)|device\/(start|poll)|reset\/(request|status|code|email|check|complete))$/],
  ["GET", /^\/api\/auth\/(google\/(web-start|web-callback|app-start)|device\/describe\/[^/]+|reset\/options)$/],
  ["GET", /^\/api\/(profiles|kids\/status)$/],
  ["POST", /^\/api\/(profiles\/[^/]+\/unlock|kids\/(enter|exit))$/],
  ["GET", /^\/avatars\//],
];
const signingInAgain = (req) => SIGN_IN_AGAIN.some(([method, re]) => req.method === method && re.test(req.path));
// ...unless the request says it was asked EARLY: the website sends its first
// questions from the page itself, before any of its code knows that a new password
// is due (public/index.html, X-Early). Read as a decision to leave, the wall's list
// would end the very sign-in the "pick a new password" screen is about to save with.
// So it is refused, and the page asks again in its turn. The header can only make
// this gate stricter.
const askedEarly = (req) => !!(req.headers && req.headers["x-early"]);

// A header credential the admin ended, and nothing live beside it.
const signedOut = (req) => {
  const c = read(req);
  const ended =
    (c.headerSid && sessions.wasEnded(c.headerSid)) || (c.token && profiles.tokenEnded(c.token));
  return !!ended && !c.cookie && c.header.length === 0;
};
// What a signed-out device may still ask: everything it needs to sign in
// again or to pick a profile at the wall.
const OPEN_WHEN_SIGNED_OUT =
  /^\/api\/(ping|me|server-info|profiles|kids\/(status|enter|exit))$|^\/api\/auth\/|^\/api\/profiles\/[^/]+\/unlock$/;

const RESET_REFUSAL = "A new password is needed before this profile can be used again.";
const refusal = (profileId) => ({
  error: RESET_REFUSAL,
  signinRequired: true,
  passwordResetRequired: true,
  profileId,
});

const middleware = (req, res, next) => {
  if (!GATED(req.path)) return next();
  // An AirPlay link carries no credential, but it was asked for AS a profile: it opens
  // nothing while that profile owes a new password (lib/airtoken.js refuses it first).
  if (req.air) return req.air.profile && profiles.resetDue(req.air.profile) ? res.status(401).json(refusal(req.air.profile)) : next();
  const rid = restrictedProfile(req, res);
  const out = rid ? false : signedOut(req);
  if (!rid && !out) return next();
  // The admin page may be open in the very browser that is being asked (its
  // own calls carry the admin password), and the server reads its own /img.
  if (require("../realtime").isAdmin(req)) return next();
  if (require("./internalpass").ok(req)) return next();
  if (rid) {
    if (allowedWhileRestricted(req, rid)) return next();
    if (signingInAgain(req) && !askedEarly(req)) {
      // only a session that came as the COOKIE is ended: a header was put there by a
      // client that may be sitting on its "new password" screen; and not for a face on the
      // wall, since a picture is not a decision to leave
      const c = read(req);
      dropAll(req, res, { end: !!c.cookie && profiles.resetDue(c.cookie) && !req.path.startsWith("/avatars/") });
      return next();
    }
    return res.status(401).json(refusal(rid));
  }
  if (OPEN_WHEN_SIGNED_OUT.test(req.path)) return next();
  res.status(401).json({ error: "You were signed out — sign in again.", signinRequired: true, signedOut: true });
};

// The new password is saved (profiles.setPassword cleared the flag and ended every
// unlock token). Now every session of the profile goes, and THIS device, which just
// proved the old password, gets fresh credentials: an unlock token always, a sign-in
// session when the profile signs in. The profile's other open sockets are told.
const finish = (req, res, id) => {
  const realtime = require("../realtime");
  const here = authz.sessionFor(req);
  sessions.revokeAllExcept(id, here && here.sessionKey);
  sessions.revokeAllFor(id); // (this device's: replaced below)
  const raw = profiles.list().find((x) => x.id === id);
  // (`session`: the TV stores this and sends it as X-Session)
  const signin = (raw && authz.wallSession(req, res, raw, {
    ip: realtime.clientIp(req),
    device: realtime.parseDevice(req.headers["user-agent"] || ""),
  })) || {};
  const out = { token: authz.tokenFor(req, id, signin.session), passwordReset: "done", ...signin };
  tellSignedOut(id, { except: (req.body || {}).clientId, req });
  return out;
};

// The profile's other open screens hear that sign-ins of theirs have ended. A client
// that hears it asks the server before it acts, so a tab that is still in stays.
// `except`: the client that asked; `req`: its request (the apps do not say which client they are).
// `unlocks`: every unlock of the profile ended with this, and what a line proved with one
// (realtime.proveProfile) too: it is closed, and the device connects again as who it is now.
const tellSignedOut = (id, { except = "", req = null, unlocks = profiles.isProtected(id) } = {}) => {
  let told = 0;
  try {
    const realtime = require("../realtime");
    const by = req && require("./viewer").viewerOf(req);
    const msg = JSON.stringify({ type: "profile_signed_out", profileId: id });
    for (const c of realtime.clientsOfProfile(profiles.list().find((x) => x.id === id) || { id })) {
      if ((except && c.id === String(except)) || (by && c.ws.viewer === by)) continue;
      try {
        c.ws.send(msg);
        told++;
        if (unlocks && !c.ws.isAdmin) c.ws.close(1000, "signed out");
      } catch {}
    }
  } catch {}
  return told;
};

module.exports = {
  middleware, restrictedProfile, signedOut, allowedWhileRestricted, signingInAgain, finish, tellSignedOut, GATED,
};
