// Web Push: "your download is ready" without the tab being open.
//
// No dependency and no payload encryption: the push itself is EMPTY, a tickle signed
// with this server's VAPID key, and the service worker asks the server what to say
// (/api/push/pending) when it wakes. The message waits in data/push.json under the
// sha256 of the subscription's endpoint, which only that browser and this server
// know.
//
// Subscriptions belong to a profile, and to the sign-in they were made with: signed out
// from elsewhere (a lost phone, Kick, a new password), a device is told nothing more. A push
// service that answers 404/410 drops the subscription.
"use strict";
const path = require("path");
const crypto = require("crypto");
const config = require("../config");
const { JsonStore } = require("./jsonstore");

// A browser that was called reads everything that waits for it. So one called and not here
// yet is not called again (a season landing is a message per episode), and of the calls a
// phone was off for, the push service keeps the last one (TOPIC): every call that finds
// nothing left to say shows "Something new is ready", since a browser must show something.
const ON_ITS_WAY_MS = 60 * 1000;
const TOPIC = "aurora";
const called = new Map(); // subscription's key -> when it was called, until it comes to read
// A push service that could not be reached (the house's line was down as the film landed), or
// that said "not now", is asked again; without that the message waited for the next one.
const AGAIN_MS = [60 * 1000, 5 * 60 * 1000, 30 * 60 * 1000];

const store = new JsonStore(path.join(config.DATA_DIR, "push.json"), { vapid: null, subs: [], pending: {} });
const b64u = (buf) => Buffer.from(buf).toString("base64url");
const MAX_PENDING = 5;
const PENDING_TTL_MS = 3 * 24 * 3600 * 1000;

const vapid = () => {
  if (!store.data.vapid) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = privateKey.export({ format: "jwk" });
    const pub = publicKey.export({ format: "jwk" });
    // the browser wants the raw uncompressed point: 0x04 | X | Y
    const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]);
    store.data.vapid = { publicKey: b64u(raw), jwk };
    store.save();
  }
  return store.data.vapid;
};

const keyOf = (endpoint) => crypto.createHash("sha256").update(String(endpoint)).digest("hex");

// The JWT's `sub` (who to contact about this sender). Apple's push service refuses a
// token whose subject it does not like, a placeholder address included. So, in
// order: "pushContact" in config.json ("mailto:you@…"); the site's own https origin,
// remembered from the subscribing request; the placeholder.
const subjectFor = (origin) => {
  const c = String(config.PUSH_CONTACT || "").trim();
  if (/^(mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/\S+)$/.test(c)) return c;
  if (typeof origin === "string" && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) return origin;
  return "mailto:admin@aurora.invalid";
};
const jwtFor = (endpoint, origin) => {
  const v = vapid();
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subjectFor(origin) }));
  const key = crypto.createPrivateKey({ key: v.jwk, format: "jwk" });
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${b64u(sig)}`;
};

// A subscription's endpoint is a URL this server will POST to, handed in by whoever
// is signed in, so it may only be one of the browsers' real push services, never
// "any https host". By browser:
//   Chrome, Edge on Android, Brave, Opera, Vivaldi, Samsung Internet (FCM)
//                         fcm.googleapis.com
//   Firefox               updates.push.services.mozilla.com   (*.push.services.mozilla.com)
//   Edge on Windows (WNS) <region>.notify.windows.com         (*.notify.windows.com)
//   Safari, iOS/iPadOS    web.push.apple.com                  (*.push.apple.com)
// A name matches exactly or as a whole-label suffix ("evilpush.apple.com" and
// "push.apple.com.evil.net" do not). Others go in config.json: "pushHosts":
// ["push.example.com", "*.push.example.net"].
const PUSH_HOSTS = ["fcm.googleapis.com", "*.push.services.mozilla.com", "*.notify.windows.com", "*.push.apple.com"];
const IPV4ISH = /^[0-9.]+$|^0x[0-9a-f]+$/i;
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

// One rule, "host" or "*.suffix" -> does this hostname pass it?
const hostMatches = (host, rule) => {
  const r = String(rule || "").trim().toLowerCase();
  if (r.startsWith("*.")) {
    const suffix = r.slice(2);
    return HOSTNAME.test(suffix) && host.endsWith(`.${suffix}`);
  }
  return HOSTNAME.test(r) && host === r;
};

// https, a real hostname (no IP literal, no trailing dot), the default port,
// no user:password@, and a host on the list.
const okEndpoint = (endpoint, extraHosts = config.PUSH_HOSTS) => {
  try {
    if (typeof endpoint !== "string" || endpoint.length >= 1200) return false;
    const u = new URL(endpoint);
    if (u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    if (u.port && u.port !== "443") return false; // (URL already drops an explicit :443)
    const host = u.hostname.toLowerCase();
    if (host.startsWith("[") || IPV4ISH.test(host) || !HOSTNAME.test(host)) return false;
    const rules = [...PUSH_HOSTS, ...(Array.isArray(extraHosts) ? extraHosts : [])];
    return rules.some((rule) => hostMatches(host, rule));
  } catch {
    return false;
  }
};

// Subscriptions kept from before the rule (or from a host since taken off the
// list) are dropped, with whatever was waiting for them. Returns how many.
const pruneBadSubs = (data = store.data, extraHosts = config.PUSH_HOSTS) => {
  const subs = Array.isArray(data.subs) ? data.subs : [];
  const good = subs.filter((s) => s && okEndpoint(s.endpoint, extraHosts));
  const dropped = subs.length - good.length;
  if (!dropped) return 0;
  const keys = new Set(good.map((s) => s.key));
  for (const s of subs) if (s && !keys.has(s.key) && data.pending) delete data.pending[s.key];
  data.subs = good;
  return dropped;
};
{
  const dropped = pruneBadSubs();
  if (dropped) {
    console.warn(`[push] dropped ${dropped} subscription(s) whose endpoint is not a known push service`);
    store.save();
  }
}

// `session`: the stored key of the sign-in this browser asked with, null without one.
const subscribe = (profileId, endpoint, ua, origin, session = null) => {
  if (!profileId || !okEndpoint(endpoint)) return { error: "bad subscription" };
  const key = keyOf(endpoint);
  // One browser, one profile: the same endpoint filed again moves to whoever files it
  // now. What was still waiting for the previous owner goes too: it must not be read
  // out to the next person.
  const was = (store.data.subs || []).find((s) => s.key === key);
  if (was && was.profileId !== profileId && store.data.pending) delete store.data.pending[key];
  store.data.subs = (store.data.subs || []).filter((s) => s.key !== key);
  store.data.subs.push({ key, endpoint, profileId, session, ua: String(ua || "").slice(0, 160), origin: /^https:\/\//.test(String(origin || "")) ? String(origin).slice(0, 200) : null, at: Date.now() });
  store.save();
  return { ok: true };
};

const unsubscribe = (endpoint) => {
  const key = keyOf(endpoint);
  const before = (store.data.subs || []).length;
  store.data.subs = (store.data.subs || []).filter((s) => s.key !== key);
  if (store.data.pending) delete store.data.pending[key];
  if (store.data.subs.length !== before) store.save();
  return { ok: true };
};

const dropProfile = (profileId) => {
  for (const s of (store.data.subs || []).filter((x) => x.profileId === profileId)) unsubscribe(s.endpoint);
};

// Every unlock of this profile has ended (profiles.revokeTokensFor), and with them what was asked
// for with nothing but an unlock. A browser that is still in asks again as it enters the profile.
const unlocksEnded = (profileId) => {
  for (const s of (store.data.subs || []).filter((x) => x.profileId === profileId && !x.session)) unsubscribe(s.endpoint);
};

// This browser's sign-in was replaced where it stands (a username taken in Settings).
const signedInAgain = (oldSid, sid) => {
  const { hash } = require("./sessions")._internals;
  const mine = (store.data.subs || []).filter((s) => s.session === hash(oldSid));
  for (const s of mine) s.session = sid ? hash(sid) : null;
  if (mine.length) store.save();
};

const subsOf = (profileId) => {
  const signedIn = new Set(require("./sessions").listFor(profileId).map((r) => r.key));
  const mine = (store.data.subs || []).filter((s) => s.profileId === profileId);
  for (const s of mine) if (s.session && !signedIn.has(s.session)) unsubscribe(s.endpoint);
  return mine.filter((s) => !s.session || signedIn.has(s.session));
};
const countFor = (profileId) => subsOf(profileId).length;

// What the service worker reads when the tickle lands — and clears.
const takePending = (key) => {
  called.delete(key);
  const p = store.data.pending || {};
  // (Children mode went on meanwhile: what was said before it was said to the parent)
  const sub = (store.data.subs || []).find((s) => s.key === key);
  const since = sub ? require("../profiles").childSince(sub.profileId) : 0;
  const list = (p[key] || []).filter((m) => Date.now() - m.at < PENDING_TTL_MS && m.at >= since);
  if (p[key]) {
    delete p[key];
    store.save();
  }
  return list.filter((m) => !m.until || Date.now() < m.until);
};

// How long the push service keeps the call for a phone that is off, in seconds: a day, or
// less when all that waits is over before that (a party).
const DAY_S = 24 * 3600;
const keptFor = (key) => Math.max(0, ...((store.data.pending || {})[key] || []).map((m) => (m.until ? Math.min(DAY_S, Math.ceil((m.until - Date.now()) / 1000)) : DAY_S)));

const tickle = async (sub, again = 0) => {
  if (Date.now() - (called.get(sub.key) || 0) < ON_ITS_WAY_MS) return;
  called.set(sub.key, Date.now());
  let came = false;
  let later = false;
  const count = (how) => { try { require("./signals").hit("push", how); } catch {} };
  // (a message that is late is one warning, not one for each try: at three the healer says "failing to send")
  const warn = (...said) => (later && again ? console.log : console.warn)(...said);
  try {
    if (!okEndpoint(sub.endpoint)) return void unsubscribe(sub.endpoint); // never POST anywhere else
    const r = await require("./upstream").fetch(sub.endpoint, { // timeout, a fair share per push service, its breaker
      method: "POST",
      redirect: "manual", // a push service has no business sending us elsewhere
      headers: {
        TTL: String(keptFor(sub.key)),
        Urgency: "normal",
        Topic: TOPIC,
        "Content-Length": "0",
        Authorization: `vapid t=${jwtFor(sub.endpoint, sub.origin)}, k=${vapid().publicKey}`,
      },
      timeoutMs: 10000,
    });
    came = r.ok;
    later = r.status === 429 || r.status >= 500;
    // one tally per outcome, for the healer ("subscriptions failing in bulk"); the same message counts once
    if (!later || !again) count(r.status === 404 || r.status === 410 ? "gone" : r.ok ? "ok" : `fail:${r.status}`);
    if (r.status === 404 || r.status === 410) unsubscribe(sub.endpoint);
    else if (!r.ok) {
      // the push service's own reason (Apple answers {"reason":"BadJwtToken"} and the like) is the whole diagnosis
      const why = await r.text().catch(() => "");
      warn(`[push] ${new URL(sub.endpoint).host} answered ${r.status} ${why.slice(0, 160)}`);
    } else console.log(`[push] sent to ${new URL(sub.endpoint).host} (${r.status})`);
  } catch (e) {
    later = true;
    if (!again) count("fail:network");
    warn("[push] send failed:", e && e.message);
  } finally {
    if (!came) called.delete(sub.key);
  }
  if (later && again < AGAIN_MS.length) setTimeout(() => {
    // (read, signed out or switched off meanwhile: nothing to call for)
    if (keptFor(sub.key) && subsOf(sub.profileId).some((s) => s.key === sub.key)) tickle(sub, again + 1);
  }, AGAIN_MS[again]).unref();
};

// { title, body, url, tag } waits for each of these browsers, and each is called to read it.
// `forMs`: after that it is no longer true, and is not said.
const tell = (subs, msg) => {
  if (!subs.length) return 0;
  store.data.pending = store.data.pending || {};
  const m = {
    title: String(msg.title || "Aurora").slice(0, 80),
    body: String(msg.body || "").slice(0, 200),
    url: String(msg.url || "/").slice(0, 200),
    tag: String(msg.tag || "aurora").slice(0, 60),
    at: Date.now(),
    ...(msg.forMs ? { until: Date.now() + msg.forMs } : {}),
  };
  for (const s of subs) {
    const q = store.data.pending[s.key] || (store.data.pending[s.key] = []);
    q.push(m);
    while (q.length > MAX_PENDING) q.shift();
  }
  store.save();
  for (const s of subs) tickle(s); // fire-and-forget
  return subs.length;
};
// To every device this profile switched on; to none while the admin has the profile locked
// (its sign-ins stay, for when it is let in again).
const hearing = (profileId) => (require("../profiles").isLocked(profileId) ? [] : subsOf(profileId));
const send = (profileId, msg) => tell(hearing(profileId), msg);

// A word from somebody (a film they recommend, a party they ask them into): only when the
// person has Aurora nowhere in front of them, and at most `aDay` of one kind in a day.
const nudged = new Map(); // profile|kind -> { day, n }
const nudge = (profileId, msg, { kind = "word", aDay = 6 } = {}) => {
  if (require("../realtime").inFront(profileId)) return 0;
  const day = new Date().toDateString();
  const key = `${profileId}|${kind}`;
  const was = nudged.get(key);
  const n = was && was.day === day ? was.n : 0;
  if (n >= aDay) return 0;
  const sent = send(profileId, msg);
  if (sent) nudged.set(key, { day, n: n + 1 });
  return sent;
};

// The same, to ONE browser of this profile: the subscription whose key (sha256 of
// its endpoint) is `key`. A device's own news ("ready to save on this device",
// media/offlinewish.js) is not every device's.
const sendToKey = (profileId, key, msg) => tell(hearing(profileId).filter((s) => s.key === key), msg);

module.exports = {
  keyOf,
  sendToKey,
  publicKey: () => vapid().publicKey,
  subscribe,
  signedInAgain,
  unlocksEnded,
  unsubscribe,
  dropProfile,
  countFor,
  takePending,
  send,
  nudge,
  _internals: { AGAIN_MS, keyOf, jwtFor, store, okEndpoint, hostMatches, pruneBadSubs, PUSH_HOSTS },
};
