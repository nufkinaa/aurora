// WebSocket hub: client presence + activity for the admin panel,
// notifications, and IP bans.
const path = require("path");
const crypto = require("crypto");
const WebSocket = require("ws");
const config = require("./config");
const telemetry = require("./telemetry");
const { JsonStore } = require("./lib/jsonstore");
const netaddr = require("./lib/netaddr");
const authlimit = require("./lib/authlimit");
const { deviceWord } = require("./lib/util");
const { viewerOf } = require("./lib/viewer");
// Imports that have to stay inside functions (circular), asked for once instead of
// on every call (lib/lazy.js): one runs per socket per broadcast.
const lazy = require("./lib/lazy");
const authmodeLib = lazy(require, "./lib/authmode");
const resetgateLib = lazy(require, "./lib/resetgate");
const sessionsLib = lazy(require, "./lib/sessions");
const authzLib = lazy(require, "./lib/authz");
const profilesLib = lazy(require, "./profiles");
const settingsLib = lazy(require, "./lib/settings");
const colourOf = (id) => { try { return profilesLib().list().find((p) => p.id === id)?.color || null; } catch { return null; } };
const untouchedLib = lazy(require, "./media/untouched");

const bans = new JsonStore(path.join(config.DATA_DIR, "bans.json"), {});

const clients = new Map(); // clientId -> {id, ip, device, profile, activity, ws...}
const stats = {
  startedAt: Date.now(),
  totalConnections: 0,
  peakConcurrent: 0,
};

let wss = null;

// ---------- staying healthy (WebSocket hygiene) ----------
//   MESSAGES ARE SMALL: at most maxMessageKb (64 kB; the biggest real one is under
//     1 kB; ws's own default is 100 MB).
//   A DEAD PEER IS NOTICED: every HEARTBEAT_MS each socket is pinged; one that has not
//     answered the previous ping is ended (browsers and OkHttp answer by themselves).
//   A SLOW READER DOES NOT GROW MEMORY: bufferedAmount is looked at before each send.
//     Above SEND_SKIP_BYTES a broadcast is skipped for that socket (it only says
//     "something changed"; the next one catches it up); above SEND_CLOSE_BYTES it is ended.
//   A CHATTY CLIENT IS SLOWED: MSG_RATE messages a second (MSG_BURST at once) are read,
//     the rest dropped, and a socket that keeps on is closed (1008).
// Plus at most maxPerAddress (64) sockets from one address (LAN addresses four times
// that): counted and logged in "log" mode, refused in "enforce" (config "ws": {
// "mode" }, else "rateLimits"'s mode).
const wsCfg = () => (config.WS && typeof config.WS === "object" ? config.WS : {});
const HEARTBEAT_MS = 30 * 1000;
const SEND_SKIP_BYTES = 1024 * 1024;
const SEND_CLOSE_BYTES = 8 * 1024 * 1024;
const MSG_RATE = 50;
const MSG_BURST = 200;
const MSG_DROP_CLOSE = 1000; // dropped within MSG_DROP_WINDOW_MS before the socket is closed
const MSG_DROP_WINDOW_MS = 10 * 1000;
const maxMessageBytes = () => Math.max(1, Number(wsCfg().maxMessageKb) || 64) * 1024;
const maxPerAddress = () => Math.max(1, Number(wsCfg().maxPerAddress) || 64);
const wsMode = () => {
  const m = wsCfg().mode;
  if (["log", "enforce", "off"].includes(m)) return m;
  const r = config.RATE_LIMITS;
  const rm = typeof r === "string" ? r : r && typeof r === "object" ? r.mode : null;
  return ["log", "enforce", "off"].includes(rm) ? rm : "enforce"; // (the rate limits' own default)
};
const hygiene = { deadPeers: 0, missedBeats: 0, skippedSends: 0, closedSlow: 0, oversize: 0, droppedMessages: 0, closedChatty: 0, overAddressLimit: 0, refusedAddressLimit: 0 };
let saidAddressAt = 0;

// One beat: a socket that has not answered the last ping is ended, the
// others are pinged.
const heartbeat = () => {
  if (!wss) return;
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      hygiene.deadPeers++;
      try { ws.terminate(); } catch {}
      return;
    }
    ws.isAlive = false;
    if (signInEnded(ws)) return;
    try { ws.ping(); } catch {}
  });
};

// Every send goes through here. `skippable`: a broadcast a slow reader can
// miss. Returns whether it was sent.
const send = (ws, msg, skippable = false) => {
  if (!ws || ws.readyState !== WebSocket.OPEN || signInEnded(ws)) return false;
  const queued = ws.bufferedAmount || 0;
  if (queued > SEND_CLOSE_BYTES) {
    hygiene.closedSlow++;
    try { ws.terminate(); } catch {}
    return false;
  }
  if (skippable && queued > SEND_SKIP_BYTES) {
    hygiene.skippedSends++;
    return false;
  }
  try { ws.send(msg); return true; } catch { return false; }
};

const parseDevice = (ua = "") => {
  // (on an iPhone Chrome calls itself CriOS and Firefox FxiOS, and both say Safari too)
  const browser = /edg/i.test(ua) ? "Edge"
    : /chrome|crios/i.test(ua) ? "Chrome"
    : /firefox|fxios/i.test(ua) ? "Firefox"
    : /safari/i.test(ua) ? "Safari" : "Other";
  const os = /web0s|webos|smarttv|smart-tv/i.test(ua) ? "TV"
    : /android/i.test(ua) ? "Android"
    : /iphone|ipad/i.test(ua) ? "iOS"
    : /windows/i.test(ua) ? "Windows"
    : /mac/i.test(ua) ? "macOS"
    : /linux/i.test(ua) ? "Linux" : "Other";
  // (Android says "Mobile" on a phone only; an iPad that says it is one says "Mobile" too)
  const device = os === "TV" ? "TV"
    : /ipad/i.test(ua) || (os === "Android" && !/mobile/i.test(ua)) ? "Tablet"
    : /mobile/i.test(ua) ? "Mobile"
    : browser === "Other" && os === "Other" ? "Other" : "Desktop"; // (no browser: the TV app's "okhttp" says nothing)
  return { browser, os, device };
};

const publicClient = (c) => ({
  id: c.id,
  ip: c.ip,
  device: c.device,
  profile: c.profile,
  profileId: c.profileId || null,
  activity: c.activity,
  details: c.details,
  position: c.position,
  posAt: c.posAt || null, // when that position was heard (lastSeen moves with a bare heartbeat too)
  mediaDuration: c.mediaDuration,
  streamDuration: c.streamDuration,
  streamReady: c.streamReady,
  connectedAt: c.connectedAt,
  lastSeen: c.lastSeen,
  // what the screen is doing as last heard, and whether this client keeps a heartbeat
  // at all (old ones don't)
  presence: presenceOf(c),
  playState: c.playState || null,
  rate: c.rate || 1,
  visible: c.visible !== false,
  app: c.app || null,
  hb: c.hb || null,
  lastBeatAt: c.lastMsgAt ? new Date(c.lastMsgAt).toISOString() : c.lastSeen,
});

// ---------- presence: who is really there ----------
// A client is CONNECTED while its socket is open AND it keeps answering:
//   - every socket is pinged every HEARTBEAT_MS; one that misses a ping is ended
//   - a client that said it keeps a heartbeat (hello `hb`, seconds) and then says NOTHING
//     for BEAT_MISSES heartbeats is ended too: its page is frozen or its app killed while
//     the operating system kept the socket half open
// What it is doing (presenceOf):
//   watching   the player is open and playing (playState from the session)
//   paused     the player is open, not playing (paused, buffering, end screen)
//   browsing   the app or page is in front, no player
//   away       the page is hidden / the app is in the background
//   wall       the app is on the profile wall: nobody signed in yet
const ADMIN_EVERY_MS = 20 * 1000; // a watching client's position, to the admins, at most this often
const JUMP_SEC = 6; // …unless it is this far from where the admins' page has it by now
const jumped = (c, nowMs) => {
  const t = c.adminTold;
  if (!t || typeof c.position !== "number" || typeof t.position !== "number") return false;
  return Math.abs(c.position - t.position - (t.playing ? ((nowMs - c.adminToldAt) / 1000) * t.rate : 0)) > JUMP_SEC;
};
const BEAT_MISSES = 2.5; // heartbeats missed before a client counts as gone
const BEAT_MIN_SEC = 30;
const BEAT_MAX_SEC = 300;
//   quiet      the player said "Watching" but has sent nothing for SILENT_MS:
//              not counted as watching; gone at the heartbeat deadline
const SILENT_MS = 45 * 1000;
const SILENT_STILL_MS = 2 * 60 * 1000; // (…and not playing: a silent tab out of sight speaks once a minute; telemetry.js STALE_STILL_MS)
const presenceOf = (c, nowMs = Date.now()) => {
  if (c.activity === "Watching" && c.lastMsgAt && nowMs - c.lastMsgAt > (c.playState === "playing" ? SILENT_MS : SILENT_STILL_MS)) return "quiet";
  if (c.activity === "Watching") return c.playState === "playing" ? "watching" : "paused";
  if (c.visible === false) return "away";
  if (!c.profile && !c.profileId) return "wall";
  return "browsing";
};
// The deadline a heartbeat client is held to, in ms (null: none).
const beatDeadlineMs = (c) => (c.hb ? c.hb * 1000 * BEAT_MISSES : null);

const broadcastAll = (data) => {
  if (!wss) return;
  const msg = JSON.stringify(data);
  wss.clients.forEach((ws) => {
    // authMode "closed": broadcasts can carry member data (download_update has title
    // names), so unauthenticated sockets don't get them. ws.authed is stamped at upgrade
    // time in attach().
    if (authmodeLib().get() === "closed" && !ws.authed && !ws.isAdmin) return;
    send(ws, msg, true);
  });
};

// "Something changed, ask again": a message that makes EVERY device refetch
// (library_updated). A scan, the probes finishing, a download landing and a rescan
// can each say it within the same second: 100 devices then make 600 requests and the
// server stands still for 4–8 s. So one message goes out once things have been quiet
// for QUIET_MS, at the latest MAX_MS after the first. It carries no data, so nothing
// is lost by the wait, and the clients spread their asking out on top.
const QUIET_MS = 1500;
const MAX_MS = 5000;
const soon = new Map(); // type -> { data, firstAt, timer, n }
// (the timers and the way out are replaceable: the tests drive them by hand)
const clock = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t), now: () => Date.now(), send: null };
const coalesced = { asked: 0, sent: 0 };
const broadcastSoon = (data) => {
  const type = data && data.type;
  if (!type) return;
  coalesced.asked++;
  const now = clock.now();
  let p = soon.get(type);
  if (!p) { p = { data, firstAt: now, timer: null, n: 0 }; soon.set(type, p); }
  p.data = data;
  p.n++;
  if (p.timer) clock.clearTimeout(p.timer);
  const wait = Math.max(0, Math.min(QUIET_MS, p.firstAt + MAX_MS - now));
  p.timer = clock.setTimeout(() => {
    soon.delete(type);
    coalesced.sent++;
    (clock.send || broadcastAll)(p.data);
  }, wait);
  if (p.timer && p.timer.unref) p.timer.unref();
};
// The one every caller means.
let toldOf = null; // the library that was last told of: its version, and that of the IMDb ids on it
const libraryNow = () => { try { return `${require("./media/scanner").index.version}|${require("./media/imdb").version()}`; } catch { return null; } };
const libraryUpdated = () => { toldOf = libraryNow(); broadcastSoon({ type: "library_updated" }); };
// After work nobody waits for (the background's rescans, the ten-minute one): said when the
// library is another one than was last told of, and only then.
const libraryMoved = () => { if (libraryNow() !== toldOf) libraryUpdated(); };

// One payload PER CLIENT (fn(client) → data, or null to skip that socket): download
// updates say "mine" to the requester and nothing about who asked to everyone else.
const broadcastEach = (fn) => {
  if (!wss) return;
  const closed = authmodeLib().get() === "closed";
  for (const c of clients.values()) {
    const ws = c.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) continue;
    if (closed && !ws.authed && !ws.isAdmin) continue;
    let data = null;
    try { data = fn(c, ws); } catch { data = null; }
    if (data) send(ws, JSON.stringify(data), true);
  }
};
// News that names a title of the library: in Children mode one hears only of what fits.
const broadcastAbout = (item, data) => broadcastEach((c, ws) => {
  const may = mayOf(c.profileId || ws.profileId);
  return may && !(item && may(item)) ? null : data;
});

// One client, by id (parties address members this way).
const sendTo = (clientId, data) => {
  const c = clients.get(clientId);
  if (!c || !c.ws || c.ws.readyState !== WebSocket.OPEN) return false;
  // (as in broadcastAll: the server may have been closed since this socket said who it is)
  if (authmodeLib().get() === "closed" && !c.ws.authed && !c.ws.isAdmin) return false;
  return send(c.ws, JSON.stringify(data));
};
const party = require("./lib/party");
// Everybody's list of parties, each their own (only the people asked in see one).
const mayOf = (profileId) => {
  const kid = profileId ? profilesLib().kidsOf(profileId) : null;
  return kid ? require("./routes/api")._internals.mayFor(kid) : null;
};
const tellParties = () => broadcastEach((c, ws) => {
  const id = c.profileId || ws.profileId || null;
  return { type: "party_list", parties: party.list(id, mayOf(id)) };
});
// Asked in: a word in their open apps, else on their phone (one that was off until the film
// is over is not told of it the next morning).
const PARTY_WORD_MS = 2 * 3600 * 1000;
const askIn = (client, to) => {
  const from = client.profileId || (client.ws && client.ws.profileId);
  if (!from || !Array.isArray(to) || !to.length) return {};
  const at = party.of(client);
  const title = at && require("./routes/household")._internals.titleFrom(at.item);
  const hh = require("./media/household").instance();
  const r = party.invite(client, to.filter((id) => hh.askState(from, id, title) === "ok"));
  if (r.error || !r.fresh.length) return r;
  const by = client.profile || "Someone";
  for (const id of r.fresh) {
    tellPerson(id, { type: "party_invite", party: r.party, by });
    try { require("./lib/push").nudge(id, { title: `${by} is watching ${r.party.title}`, body: "Watch it with them.", url: `/#/party/${r.party.code}`, tag: `party-${r.party.code}`, forMs: PARTY_WORD_MS }); } catch {}
  }
  tellParties();
  return r;
};

// ---------- "Your TVs": the devices channel (lib/devices.js) ----------
// Which profile a socket may act as, PROVEN: its sign-in session; else (a server
// that is not "closed") the profile it names, if that has no password, or with its
// unlock token. Never a locked profile, never one that owes a new password.
const devices = require("./lib/devices");
const proveProfile = (client, claimed, token) => {
  const ws = client && client.ws;
  if (!ws || ws.restricted) return null;
  const id = claimed || ws.profileId || null;
  if (!id) return null;
  let p = null;
  try { p = profilesLib().list().find((x) => x.id === id) || null; } catch {}
  if (!p || p.locked) return null;
  try { if (profilesLib().resetDue(id)) return null; } catch {}
  if (ws.profileId === id) return id;
  if (authmodeLib().get() === "closed") return null;
  try {
    if (!profilesLib().isProtected(id)) return id;
    if (token && profilesLib().tokenValid(id, token)) return id;
  } catch {}
  return null;
};
// A TV on its profile wall ("Play on TV" to a TV nobody is signed in to yet): never
// a must-reset socket; a signed-in one always; on a "closed" server nothing else
// (there the sign-in screen is the way in).
const proveWall = (client) => {
  const ws = client && client.ws;
  if (!ws || ws.restricted) return false;
  if (ws.authed) return true;
  try { return authmodeLib().get() !== "closed"; } catch { return false; }
};
devices.configure({
  send: (clientId, data) => sendTo(clientId, data),
  prove: proveProfile,
  proveWall,
  profile: (id) => {
    try {
      const p = profilesLib().list().find((x) => x.id === id);
      if (!p) return null;
      return { id: p.id, name: p.name, avatar: p.avatar || null, avatarImage: p.avatarImage || null, kids: !!profilesLib().kidsOf(p.id) };
    } catch { return null; }
  },
  household: () => { try { return settingsLib().data.remoteHousehold === true; } catch { return false; } }, // (asked for every remote and device)
  mode: () => wsMode(),
});

// ---------- "What do we watch tonight?" (lib/grouppick.js, routes/group.js) ----------
// A member's socket watches its session: it is told `group_update { code, rev }`
// when the session changed, and asks the route again (which decides who may see
// what). The watch is also the member's presence: a socket that closes makes them
// "away" after the grace.
const grouppick = require("./lib/grouppick");
const groupWatchers = new Map(); // code -> Set(clientId)
const groupUnwatch = (client) => {
  const w = client.groupWatch;
  if (!w) return;
  client.groupWatch = null;
  const set = groupWatchers.get(w.code);
  if (set) { set.delete(client.id); if (!set.size) groupWatchers.delete(w.code); }
  grouppick.watch(w.code, w.profileId, w.device, -1);
};
const groupWatch = (client, data) => {
  groupUnwatch(client);
  const code = grouppick._internals.tidyCode(data.code);
  const device = String(data.device || "").slice(0, 40);
  const pid = proveProfile(client, data.profileId ? String(data.profileId).slice(0, 24) : null, data.token ? String(data.token).slice(0, 200) : null);
  if (!pid || !grouppick.isMember(code, pid, device)) return false;
  client.groupWatch = { code, profileId: pid, device };
  if (!groupWatchers.has(code)) groupWatchers.set(code, new Set());
  groupWatchers.get(code).add(client.id);
  grouppick.watch(code, pid, device, +1);
  return true;
};
grouppick.configure({
  notify: (code, rev) => {
    const set = groupWatchers.get(code);
    if (!set) return;
    for (const id of set) sendTo(id, { type: "group_update", code, rev });
  },
});

const broadcastAdmins = (data) => {
  if (!wss) return;
  const msg = JSON.stringify(data);
  wss.clients.forEach((ws) => {
    if (ws.isAdmin) send(ws, msg, true);
  });
};

// Admin access requires the password from AURORA_ADMIN_PASSWORD in `.env` (or
// "adminPassword" in config.json). With none configured every admin surface stays
// locked: no default, no localhost bypass.
// The password is NEVER remembered server-side (no cookie). It rides on each
// request, an `X-Admin-Password` header or a `?pw=` query, and the panel keeps it in
// page memory only.
const validAdminPassword = (pw) => {
  if (!config.ADMIN_PASSWORD || typeof pw !== "string" || !pw) return false;
  // Hash both sides so the comparison is constant-time regardless of length.
  const a = crypto.createHash("sha256").update(pw).digest();
  const b = crypto.createHash("sha256").update(config.ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
};
// Guessing is slow: an address that offered GUESSES wrong ones within a quarter of an
// hour is told to wait, whatever it offers then (lib/authlimit.js).
const GUESSES = 20;
const guessKey = (ip) => [`admin:${ip}`, GUESSES];
const offered = (ip, pw) => {
  if (typeof pw !== "string" || !pw || authlimit.tooMany(...guessKey(ip))) return false;
  if (validAdminPassword(pw)) return true;
  if (config.ADMIN_PASSWORD) authlimit.recordFail(guessKey(ip)[0]);
  return false;
};
const isAdmin = (req) => {
  const pw = (req.query && req.query.pw) || (req.headers && req.headers["x-admin-password"]);
  if (!pw) return false;
  // (several routers ask about the same request: it counts once)
  if (!req.adminSaid || req.adminSaid.pw !== pw) req.adminSaid = { pw, ok: offered(netaddr.clientIp(req), pw) };
  return req.adminSaid.ok;
};
// Middleware for the admin's own routes.
const adminOnly = (req, res, next) => {
  if (module.exports.isAdmin(req)) return next();
  const key = req.adminSaid && guessKey(netaddr.clientIp(req));
  if (key && authlimit.tooMany(...key)) return authlimit.refuse(res, [key]);
  res.status(403).json({ error: "Admin access required" });
};

// Who is this socket? Read once, when it connects, from the session the upgrade
// request carries (a browser's cookie; the TV's X-Session). Lazy require: authz
// pulls profiles, and realtime loads very early at boot.
// A session of a profile that owes a new password (lib/resetgate.js) is a RESTRICTED
// credential here too: the socket is a stranger's, and what it says is dropped,
// until the password is saved and the device connects again. `ws.restricted` keeps
// the profile's id, so the socket is still found when that profile is signed out.
const stampSocket = (ws, req) => {
  ws.authed = false;
  ws.profileId = null;
  ws.restricted = null;
  ws.signIn = null;
  try {
    const rid = resetgateLib().restrictedProfile(req);
    if (rid) {
      ws.restricted = rid;
      return;
    }
    const sess = authzLib().sessionFor(req);
    ws.authed = !!sess;
    ws.viewer = viewerOf({ headers: req.headers, ip: req.socket && req.socket.remoteAddress });
    ws.profileId = sess ? sess.profile.id : null;
    ws.signIn = sess ? sess.sessionKey : null;
  } catch {}
};
// ...and only while that sign-in lasts. Once it is over (signed out in another tab, taken off the
// list of devices, run out, its person paused by the admin) nothing is said to the socket or taken
// from it, and it is closed: the device connects again as who it is now. (An admin's socket stands
// on the password it gave.)
const signInEnded = (ws) => {
  if (!ws.signIn || ws.isAdmin) return false;
  const row = sessionsLib()._internals.store.data[ws.signIn];
  if (row && row.expiresAt > Date.now() && !profilesLib().isLocked(ws.profileId)) return false;
  ws.authed = false;
  ws.profileId = ws.signIn = null;
  try { ws.close(1000, "signed out"); } catch {}
  return true;
};

// Every open socket that is this profile's: by what it said hello as (name or id),
// by the session it connected with, or by a must-reset session.
const clientsOfProfile = (p) => clientsWhere(p, (c, ws) =>
  (c.profile && (c.profile === p.name || c.profile === p.id)) ||
  c.profileId === p.id || ws.profileId === p.id || ws.restricted === p.id);
// …and those where this person is the one in front of it now: a browser that keeps A signed in
// while B picked their own face is B's.
const screensOf = (p) => clientsWhere(p, (c, ws) => ((c.profileId || ws.profileId) ? (c.profileId || ws.profileId) === p.id : c.profile && (c.profile === p.name || c.profile === p.id)));
const clientsWhere = (p, mine) => {
  const out = [];
  if (!p) return out;
  for (const c of clients.values()) {
    const ws = c.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) continue;
    if (mine(c, ws)) out.push(c);
  }
  return out;
};

// To every open app of one person.
const tellPerson = (profileId, data) => {
  const p = profilesLib().list().find((x) => x.id === profileId);
  for (const c of screensOf(p)) sendTo(c.id, data);
};
// Something this person did on one device changes what their Home and My List hold: their
// open devices read those again. Said once for a handful of changes, and not when the only one
// open is the one it was done on (`by`: lib/viewer.js; none: it came from none of them). One
// whose socket opens soon after is told too; a page opened after the change has read it already.
const HOME_MOVED_MS = 1000;
const HOME_MOVED_NEWS_MS = 15 * 1000;
const homeMoving = new Map(); // profile id -> who did it (null: several)
const homeMovedAt = new Map(); // profile id -> when something last changed
const homeNews = (c, profileId) => {
  const at = homeMovedAt.get(profileId) || 0;
  return Date.now() - at < HOME_MOVED_NEWS_MS && !(c.pageFrom > at);
};
const homeMoved = (profileId, by) => {
  homeMovedAt.set(profileId, Date.now());
  if (homeMoving.has(profileId)) {
    if (homeMoving.get(profileId) !== by) homeMoving.set(profileId, null);
    return;
  }
  homeMoving.set(profileId, by);
  setTimeout(() => {
    const who = homeMoving.get(profileId);
    homeMoving.delete(profileId);
    const open = screensOf(profilesLib().list().find((x) => x.id === profileId));
    if (open.length === 1 && who && open[0].ws.viewer === who) return;
    for (const c of open) if (homeNews(c, profileId)) sendTo(c.id, { type: "home_moved", profile: profileId });
  }, HOME_MOVED_MS).unref?.();
};
// Has this person Aurora in front of them right now?
const inFront = (profileId) => {
  const p = profilesLib().list().find((x) => x.id === profileId);
  return screensOf(p).some((c) => ["watching", "paused", "browsing"].includes(presenceOf(c)));
};

// A player on this client paused or stopped: the profile's watch journal is
// written now (lib/watchjournal.js), not at its 30 s cadence.
const stoppedOn = (client) => {
  const pid = client.profileId || (client.ws && client.ws.profileId) || null;
  if (!pid) return;
  try { profilesLib().noteStop(pid); } catch {}
};

const seenOn = (client, ws) => {
  const pid = client.profileId || (ws && ws.profileId) || null;
  if (pid) untouchedLib().seen(pid);
};

// Is what this socket says for nobody's ears, and why?
//   "owes"      a profile that owes a new password says nothing that counts (presence, activity,
//               watch parties), in every sign-in mode
//   "stranger"  authMode "closed": a stranger may still ASK to become admin, but its hello and
//               activity (presence, telemetry, watch history) are dropped
const unheard = (data, ws) => {
  if (data.type === "admin_subscribe") return null;
  if (ws.restricted) {
    let due = false;
    try { due = profilesLib().resetDue(ws.restricted); } catch {}
    if (due) return "owes";
  }
  return !ws.authed && !ws.isAdmin && authmodeLib().get() === "closed" ? "stranger" : null;
};

const handleMessage = (client, data, ws) => {
  const why = unheard(data, ws);
  if (why) {
    // (the heartbeat of the sign-in page is answered all the same: a page ends a line that does not
    // answer, so it connected again every 16 s. One that says it is somebody is not answered: it
    // connects again until it is let in, with the sign-in another tab may have got meanwhile.)
    if (data.type === "hello") client.claims = !!(data.profile || data.profileId);
    else if (data.type === "presence" && (why === "owes" || !(client.claims || client.profile || client.profileId))) send(ws, JSON.stringify({ type: "presence_ok" }));
    return;
  }
  // Somebody is connected (media/untouched.js: "has this person been on
  // Aurora since their last play?"). A screen on the profile wall is nobody.
  if (data.type === "presence" || data.type === "activity") seenOn(client, ws);
  switch (data.type) {
    case "hello": {
      const before = client.profile;
      client.profile = String(data.profile || "").slice(0, 24) || null;
      // (where everybody signs in, the sign-in says the name too: parties and invitations show it)
      if (client.profile && ws.profileId && authmodeLib().get() === "closed") client.profile = profilesLib().list().find((p) => p.id === ws.profileId)?.name || client.profile;
      // a heartbeat promise: "I say something at least every hb seconds"
      const hb = Number(data.hb);
      if (hb > 0) client.hb = Math.max(BEAT_MIN_SEC, Math.min(BEAT_MAX_SEC, Math.round(hb)));
      if (typeof data.visible === "boolean") client.visible = data.visible;
      // the same screen, now someone else (a TV that switched profile): the
      // viewing of the one before is over
      if (before && before !== client.profile && client.activity === "Watching") {
        telemetry.onStopWatching(client.id, "profile");
        client.activity = "Browsing";
        client.details = null;
        client.playState = null;
      }
      // the id too (the name is for presence; "is this download mine?" needs
      // the id). In closed mode the session is the truth, not the message; where faces
      // are picked freely it is the message (authz.askerId, the same for a request).
      client.profileId = (ws.profileId && authmodeLib().get() === "closed" ? ws.profileId : String(data.profileId || "").slice(0, 24) || ws.profileId) || null;
      // The TV and phone apps' sockets carry no browser user-agent, so the app says what
      // it is: a TV or a phone ("Mobile", the admin's word for one), which build, which
      // set or handset. Only the app's own shape is accepted, tidied.
      if (data.app === "tv" || data.app === "phone") {
        client.device = data.app === "tv"
          ? { device: "TV", browser: deviceWord(data.build, 24) || "Aurora TV", os: deviceWord(data.model, 40) || "Android TV" }
          : { device: "Mobile", browser: deviceWord(data.build, 24) || "Aurora phone", os: deviceWord(data.model, 40) || "Android phone" };
        client.app = data.app;
      } else if (data.app === "web") client.app = "web";
      seenOn(client, ws);
      broadcastAdmins({ type: "client_update", client: publicClient(client) });
      client.pageFrom = data.age >= 0 ? Date.now() - data.age : 0;
      if (homeNews(client, client.profileId)) sendTo(client.id, { type: "home_moved", profile: client.profileId });
      try {
        if (client.profileId && client.visible !== false && require("./media/household").instance().hasLoved(client.profileId)) send(ws, JSON.stringify({ type: "household_loved", profile: client.profileId }));
      } catch {}
      break;
    }

    // The heartbeat (every ~60 s), and at once when the page is hidden or shown, or the
    // app goes to the background or back. Any message counts as a beat (lastMsgAt is
    // stamped in the socket's message handler).
    case "presence": {
      const was = presenceOf(client);
      if (typeof data.visible === "boolean") client.visible = data.visible;
      client.lastSeen = new Date().toISOString();
      if (presenceOf(client) !== was) broadcastAdmins({ type: "client_update", client: publicClient(client) });
      // the answer: the client closes and reconnects a socket whose beat goes unanswered
      send(ws, JSON.stringify({ type: "presence_ok" }));
      break;
    }

    case "activity": {
      const wasWatching = client.activity === "Watching";
      const prevShown = `${client.activity}|${client.details}|${client.playState}`;
      client.activity = String(data.action || "Browsing").slice(0, 32);
      client.details = data.details ? String(data.details).slice(0, 120) : null;
      client.position = typeof data.position === "number" ? data.position : null;
      client.mediaDuration = typeof data.duration === "number" ? data.duration : null;
      // Diagnostics: what the DEVICE's own player believes, so an iPhone's real state can
      // be read off the admin API.
      client.streamDuration = typeof data.streamDuration === "number" ? data.streamDuration : null;
      client.streamReady = typeof data.streamReady === "number" ? data.streamReady : null;
      client.lastSeen = new Date().toISOString();
      client.posAt = Date.now();
      // Paused: the players go on reporting "Watching" every 5 s with the position
      // standing still. The progress journal is written at once, not at its 30 s cadence.
      if (client.activity === "Watching" && wasWatching && typeof client.position === "number" && typeof client.prevPosition === "number" &&
          Math.abs(client.position - client.prevPosition) < 0.5) stoppedOn(client);
      client.prevPosition = client.activity === "Watching" ? client.position : null;
      if (client.activity === "Watching" && client.details) {
        // Newer clients add what they PLAYED since their last report, their player's state
        // and speed (lib/watchtime.js reads older ones by position).
        const res = telemetry.onWatch(client, client.details, {
          position: client.position, duration: client.mediaDuration,
          played: data.played, state: data.state, rate: data.rate,
        });
        client.playState = res.state || (res.credit > 0 ? "playing" : client.playState || null);
        if (typeof data.visible === "boolean") client.visible = data.visible;
        if (res.started) broadcastAdmins({ type: "watch_history_update" });
      } else {
        client.playState = null;
        if (wasWatching) {
          telemetry.onStopWatching(client.id, "stopped");
          stoppedOn(client);
        }
      }
      client.rate = client.activity === "Watching" && data.rate > 0 && data.rate <= 4 ? data.rate : 1;
      // The admins hear of a change of what is shown (title, playing/paused) at once, and
      // of a jump in the film; other position reports only every ADMIN_EVERY_MS (their page
      // moves the time on by itself).
      const nowMs = Date.now();
      if (`${client.activity}|${client.details}|${client.playState}` !== prevShown || !client.adminToldAt || nowMs - client.adminToldAt >= ADMIN_EVERY_MS || jumped(client, nowMs)) {
        client.adminToldAt = nowMs;
        client.adminTold = { position: client.position, playing: client.playState === "playing", rate: client.rate };
        broadcastAdmins({ type: "client_update", client: publicClient(client) });
      }
      break;
    }

    // ---------- watch parties (lib/party.js) ----------
    // (a member is a person + a device: the session names the person even before the
    // socket's hello has)
    case "party_create": {
      if (!client.profileId && ws.profileId) client.profileId = ws.profileId;
      const r = party.create(client, data.item, sendTo, { device: data.device, to: data.to });
      send(ws, JSON.stringify(r.error ? { type: "party_error", message: r.error } : { type: "party_created", party: r.party }));
      if (!r.error && !(askIn(client, data.to).fresh || []).length) tellParties();
      break;
    }
    case "party_join": {
      if (!client.profileId && ws.profileId) client.profileId = ws.profileId;
      const may = mayOf(client.profileId);
      const r = may && !party.get(data.code, may) ? { error: "no party with that code" } : party.join(client, data.code, sendTo, { device: data.device, aside: !!(data.rejoin && data.aside) });
      // `rejoin`: the client's own reconnect, answered as such (its player
      // is not waiting on a create/join of its own)
      send(ws, JSON.stringify(r.error
        ? { type: "party_error", message: r.error, ...(data.rejoin ? { rejoin: true, code: String(data.code || "") } : {}) }
        : { type: "party_joined", party: r.party, ...(data.rejoin ? { rejoin: true } : {}) }));
      if (!r.error) tellParties();
      break;
    }
    case "party_ask": {
      const r = askIn(client, data.to);
      if (r.error) send(ws, JSON.stringify({ type: "party_error", message: r.error }));
      break;
    }
    case "party_leave":
      // `handover`: the host leaves the party running, the next member hosts
      if (party.leave(client, sendTo, { handover: !!data.handover })) tellParties();
      break;
    case "party_buffer": {
      // this member's film stalled / can go again: the party waits for it
      const r = party.setBuffering(client, data, sendTo);
      if (r.error) send(ws, JSON.stringify({ type: "party_error", message: r.error, lost: true }));
      break;
    }
    case "party_aside": // this member's film is out of sight (a phone put away)
      party.setAside(client, data, sendTo);
      break;
    case "party_react":
      party.react(client, data, sendTo);
      break;
    case "party_item": {
      const r = party.setItem(client, data.item, sendTo, mayOf);
      if (r.error) send(ws, JSON.stringify({ type: "party_error", message: r.error }));
      else tellParties();
      break;
    }
    case "party_state": {
      // a member whose socket is no longer in the party is told: its client re-joins (or
      // says the party is over)
      const r = party.setState(client, data, sendTo);
      if (r.error) send(ws, JSON.stringify({ type: "party_error", message: r.error, lost: true }));
      break;
    }
    case "party_ping":
      // clock sync: the client works out the server's clock from t0, now and
      // the round trip (lib/party.js keeps every position in server time)
      send(ws, JSON.stringify({ type: "party_pong", t0: Number(data.t0) || 0, now: Date.now() }));
      break;
    case "party_avatar":
      // presence knows the name; the party chips want the face too
      client.avatar = String(data.avatar || "").slice(0, 8) || null;
      client.avatarImage = typeof data.avatarImage === "string" && data.avatarImage.startsWith("/avatars/") ? data.avatarImage.slice(0, 200) : null;
      client.color = colourOf(client.profileId);
      break;

    // ---------- the devices channel (lib/devices.js has the protocol) ----------
    case "device_announce": {
      const r = devices.announce(client, data);
      // (`now`: the server's clock, so the TV can tell a command that reached it too late)
      send(ws, JSON.stringify(r.error ? { type: "device_error", error: r.error } : { type: "device_ok", ...r.device, now: Date.now() }));
      break;
    }
    case "device_state":
      devices.stateFrom(client, data.state);
      break;
    case "device_leave":
      devices.leaveTarget(client.id);
      break;
    case "remote_subscribe":
      devices.subscribe(client, data);
      break;
    case "remote_unsubscribe":
      devices.unsubscribe(client.id);
      break;
    case "remote_command":
      devices.command(client, data);
      break;
    case "remote_ack":
      devices.ack(client, data);
      break;

    case "group_watch":
      send(ws, JSON.stringify({ type: "group_watching", code: String(data.code || "").slice(0, 8), ok: groupWatch(client, data) }));
      break;
    case "group_unwatch":
      groupUnwatch(client);
      break;

    case "admin_subscribe":
      // The password rides in the subscribe message: browsers can't set WS headers. Page
      // memory only, never a cookie; no localhost bypass.
      if (offered(client.ip, data.pw)) {
        ws.isAdmin = true;
        send(ws, JSON.stringify({ type: "admin_ok" }));
      }
      break;
  }
};

// Clients that promised a heartbeat and went quiet are ended; the close handler then
// does what a clean close does. Returns how many.
const missedBeats = (nowMs = Date.now()) => {
  let n = 0;
  for (const c of clients.values()) {
    const limit = beatDeadlineMs(c);
    if (!limit || nowMs - (c.lastMsgAt || 0) <= limit) continue;
    c.goneWhy = "missed heartbeats";
    hygiene.missedBeats = (hygiene.missedBeats || 0) + 1;
    try { c.ws.terminate(); } catch {}
    n++;
  }
  return n;
};

// The page is going away (pagehide → navigator.sendBeacon, POST /api/presence/bye):
// its viewing ends now and its socket is closed, since a phone's close frame may
// never arrive. The client id is the socket's own, known only to that page. Returns
// whether one was found.
const bye = (clientId, why = "left") => {
  const c = clients.get(String(clientId || ""));
  if (!c) return false;
  c.goneWhy = why;
  if (c.activity === "Watching") stoppedOn(c);
  telemetry.onStopWatching(c.id, why);
  c.activity = "Browsing";
  c.playState = null;
  c.visible = false;
  try { c.ws.close(1001, "left"); } catch {}
  return true;
};

const attach = (server) => {
  wss = new WebSocket.Server({ server, maxPayload: maxMessageBytes() });

  // the heartbeat (see "staying healthy" above), and the app-level one
  // (see "presence" above): both on the same beat
  const beat = setInterval(() => { heartbeat(); missedBeats(); }, HEARTBEAT_MS);
  beat.unref?.();
  wss.on("close", () => clearInterval(beat));

  telemetry.start(() => {
    let watching = 0;
    for (const c of clients.values()) if (c.activity === "Watching") watching++;
    return { clients: clients.size, watching };
  });

  wss.on("connection", (ws, req) => {
    const ip = netaddr.clientIp(req);
    try { require("./lib/signals").hit("ws", ip); } catch {}
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });

    // sockets from one address
    {
      const mode = wsMode();
      ws._addr = ip;
      if (mode !== "off") {
        let mine = 0;
        wss.clients.forEach((o) => { if (o !== ws && o._addr === ip) mine++; });
        const cap = maxPerAddress() * (netaddr.isPrivate(ip) ? 4 : 1);
        if (mine >= cap) {
          hygiene.overAddressLimit++;
          if (Date.now() - saidAddressAt > 60 * 1000) {
            saidAddressAt = Date.now();
            console.warn(`[ws] ${mode === "enforce" ? "refused" : "would refuse (log mode)"} a socket: ${mine} already open from one ${netaddr.isPrivate(ip) ? "LAN " : ""}address (limit ${cap})`);
          }
          if (mode === "enforce") {
            hygiene.refusedAddressLimit++;
            try { ws.close(1013, "too many connections from this address"); } catch {}
            return;
          }
        }
      }
    }

    // Session check at upgrade time (stampSocket). broadcastAll consults it
    // in authMode "closed" — see the note there.
    stampSocket(ws, req);

    if (bans.data[ip]) {
      send(ws, JSON.stringify({ type: "banned", reason: bans.data[ip].reason || "" }));
      ws.close(1008, "Banned");
      return;
    }

    const client = {
      id: crypto.randomBytes(6).toString("hex"),
      ip,
      device: parseDevice(req.headers["user-agent"]),
      profile: null,
      activity: "Browsing",
      details: null,
      connectedAt: new Date().toISOString(),
      lastSeen: new Date().toISOString(),
      lastMsgAt: Date.now(),
      ws,
    };
    clients.set(client.id, client);
    stats.totalConnections++;
    stats.peakConcurrent = Math.max(stats.peakConcurrent, clients.size);

    // (`presence`: this server answers heartbeats — a client holds an
    // unanswered one against the socket only when it says so)
    send(ws, JSON.stringify({ type: "welcome", clientId: client.id, presence: 1 }));
    // (a client that knows the message raises its "pick a new password" screen)
    if (ws.restricted) send(ws, JSON.stringify({ type: "password_reset_required", profileId: ws.restricted }));
    broadcastAdmins({ type: "client_connected", client: publicClient(client) });

    // messages: MSG_RATE a second, MSG_BURST at once (see above)
    let tokens = MSG_BURST;
    let refilled = Date.now();
    let dropped = 0;
    let dropWindowAt = 0;
    ws.on("message", (raw) => {
      ws.isAlive = true;
      const now = Date.now();
      client.lastMsgAt = now; // (any message is a heartbeat)
      tokens = Math.min(MSG_BURST, tokens + ((now - refilled) / 1000) * MSG_RATE);
      refilled = now;
      if (tokens < 1) {
        hygiene.droppedMessages++;
        if (now - dropWindowAt > MSG_DROP_WINDOW_MS) { dropWindowAt = now; dropped = 0; }
        if (++dropped === MSG_DROP_CLOSE) {
          hygiene.closedChatty++;
          try { ws.close(1008, "too many messages"); } catch {}
        }
        return;
      }
      tokens -= 1;
      if (signInEnded(ws)) return;
      try {
        handleMessage(client, JSON.parse(raw), ws);
      } catch {}
    });

    ws.on("close", () => {
      if (client.activity === "Watching") stoppedOn(client);
      telemetry.onStopWatching(client.id, client.goneWhy || "closed");
      // a dropped socket does not leave its party: the member is away for a
      // grace period and takes its place again on reconnect (lib/party.js)
      if (party.drop(client, sendTo, tellParties)) tellParties();
      devices.dropClient(client.id); // a TV / a remote that went away
      groupUnwatch(client); // "What do we watch tonight?": the member is away after the grace
      clients.delete(client.id);
      broadcastAdmins({ type: "client_disconnected", clientId: client.id });
    });

    // (ws closes a socket whose message is over maxPayload with 1009 and says so here)
    ws.on("error", (e) => { if (e && /max payload/i.test(e.message || "")) hygiene.oversize++; });
  });
};

const clientCount = () => clients.size;
// For the admin's metrics: sockets, what the hygiene rules did, and how much
// is waiting to go out to the slowest socket.
const wsStatus = () => {
  let buffered = 0;
  let maxBuffered = 0;
  const perAddress = new Map();
  if (wss) wss.clients.forEach((ws) => { const b = ws.bufferedAmount || 0; buffered += b; if (b > maxBuffered) maxBuffered = b; });
  if (wss) wss.clients.forEach((ws) => perAddress.set(ws._addr, (perAddress.get(ws._addr) || 0) + 1));
  return {
    open: wss ? wss.clients.size : 0, clients: clients.size, buffered, maxBuffered,
    maxPerAddressSeen: Math.max(0, ...perAddress.values()),
    limits: { maxMessageBytes: maxMessageBytes(), maxPerAddress: maxPerAddress(), mode: wsMode(), heartbeatMs: HEARTBEAT_MS, sendSkipBytes: SEND_SKIP_BYTES, sendCloseBytes: SEND_CLOSE_BYTES, msgRate: MSG_RATE, msgBurst: MSG_BURST },
    ...hygiene,
  };
};

// The server is going away (lib/shutdown.js): say so to every socket, then close it
// with 1012 (service restart: "come back"). Clients reconnect after a random delay.
// Returns how many were told.
const closeAll = (data, code = 1012) => {
  if (!wss) return 0;
  const msg = data ? JSON.stringify(data) : null;
  let n = 0;
  wss.clients.forEach((ws) => {
    try {
      if (ws.readyState === WebSocket.OPEN) {
        if (msg) send(ws, msg);
        ws.close(code, "restarting");
        n++;
      }
    } catch {}
  });
  // a peer that never answers the close must not hold the exit
  setTimeout(() => { try { wss.clients.forEach((ws) => { try { ws.terminate(); } catch {} }); } catch {} }, 1500).unref?.();
  return n;
};

module.exports = {
  clientCount,
  wsStatus,
  closeAll,
  attach,
  broadcastAll,
  broadcastSoon,
  libraryUpdated,
  libraryMoved,
  broadcastEach,
  broadcastAbout,
  sendTo,
  broadcastAdmins,
  clients,
  clientsOfProfile,
  tellPerson,
  homeMoved,
  inFront,
  devices,
  mayOf,
  bye,
  presenceOf,
  _internals: { proveProfile, proveWall, stampSocket, handleMessage, soon, clock, coalesced, QUIET_MS, MAX_MS, send, hygiene, heartbeat, missedBeats, beatDeadlineMs, ADMIN_EVERY_MS },
  stats,
  bans,
  isLocal: netaddr.isLoopback,
  isAdmin,
  adminOnly,
  clientIp: netaddr.clientIp,
  parseDevice,
  publicClient,
};
