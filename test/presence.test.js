// Who is connected, made trustworthy (src/realtime.js
// "presence"): heartbeats that stop end a client; the page saying goodbye ends
// it at once; a hidden page is "away"; a server restart forgets everyone and
// the clients announce themselves again.
const test = require("node:test");
const assert = require("node:assert/strict");

const realtime = require("../src/realtime");
const telemetry = require("../src/telemetry");
const js = require("../src/lib/jsonstore");

const { handleMessage, missedBeats, beatDeadlineMs } = realtime._internals;
test.after(() => { for (const id of [...realtime.clients.keys()]) if (id.startsWith("pr-")) realtime.clients.delete(id); telemetry.sessions.data.length = 0; js.flushAll(); });

let n = 0;
const add = (extra = {}) => {
  const ws = { authed: true, profileId: null, readyState: 1, sent: [], send(m) { this.sent.push(m); }, closed: null, terminated: false,
    close(code) { this.closed = code; }, terminate() { this.terminated = true; } };
  const c = { id: `pr-${++n}`, ip: "10.2.2.2", device: { device: "Desktop" }, profile: null, activity: "Browsing", connectedAt: new Date().toISOString(), lastSeen: new Date().toISOString(), lastMsgAt: Date.now(), ws, ...extra };
  realtime.clients.set(c.id, c);
  return c;
};
const say = (c, msg, at = Date.now()) => { c.lastMsgAt = at; handleMessage(c, msg, c.ws); };

test("a client that promised a heartbeat and went quiet is ended after 2.5 beats; one that keeps beating is not", () => {
  const now = Date.now();
  const quiet = add();
  const beating = add();
  say(quiet, { type: "hello", profile: "Ann", hb: 60 }, now);
  say(beating, { type: "hello", profile: "Bob", hb: 60 }, now);
  assert.equal(beatDeadlineMs(quiet), 150000);
  assert.equal(missedBeats(now + 140000), 0, "inside the window: nobody");
  say(beating, { type: "presence", visible: true }, now + 120000);
  assert.equal(missedBeats(now + 151000), 1);
  assert.equal(quiet.ws.terminated, true, "the quiet one is ended (its close handler does the rest)");
  assert.equal(quiet.goneWhy, "missed heartbeats");
  assert.equal(beating.ws.terminated, false);
});

test("a TV put away has no timers to beat with, but it hears: it is asked before it is given up, also with a film left on (which is watched no more); one that is off goes as before", () => {
  const t = Date.now();
  const tv = (id, more) => {
    const c = add();
    say(c, { type: "hello", profile: "Ann", hb: 60, app: "tv" }, t);
    say(c, { type: "device_announce", wall: true, kind: "tv", deviceId: `tv-${id}-0000`, name: id }, t);
    if (more) say(c, more, t);
    say(c, { type: "presence", visible: false }, t);
    c.ws.sent.length = 0;
    return c;
  };
  const asked = (c) => c.ws.sent.map((m) => JSON.parse(m)).filter((m) => m.type === "remote_watch").map((m) => m.on);
  const saver = tv("saver");
  const off = tv("off");
  const film = tv("film", { type: "activity", action: "Watching", details: "Held film", position: 10, duration: 100, played: 0, state: "playing" });
  missedBeats(t + 50000);
  assert.deepEqual(asked(saver), [], "it is not late yet");
  missedBeats(t + 80000);
  assert.deepEqual([saver, off, film].map(asked), [[true, false], [true, false], [true, false]]);
  assert.deepEqual([film.activity, film.details, realtime.presenceOf(film)], ["Browsing", null, "away"]);
  for (const c of [saver, film]) say(c, { type: "device_state", state: { screen: "home", appState: "background" } }, t + 80000); // (what every TV app answers that with)
  missedBeats(t + 151000);
  assert.deepEqual([saver, off, film].map((c) => c.ws.terminated), [false, true, false]);
});

test("a browser tab out of sight on a paused film speaks once a minute or slower: its viewing is not ended for that", () => {
  const t = Date.now();
  const tab = add();
  say(tab, { type: "hello", profile: "Ann", hb: 60, app: "web" }, t);
  say(tab, { type: "device_announce", wall: true, kind: "tv", deviceId: "web-tab-0000", name: "PC" }, t);
  say(tab, { type: "presence", visible: false }, t);
  say(tab, { type: "activity", action: "Watching", details: "Held film", position: 10, duration: 100, played: 0, state: "paused" }, t);
  missedBeats(t + 61000);
  assert.deepEqual([tab.activity, tab.details, tab.ws.terminated], ["Watching", "Held film", false]);
});

test("an old client (no heartbeat promised) is held to the socket ping only, never ended for silence", () => {
  const old = add();
  say(old, { type: "hello", profile: "Ann" }, Date.now() - 3600 * 1000);
  assert.equal(beatDeadlineMs(old), null);
  missedBeats(Date.now());
  assert.equal(old.ws.terminated, false);
});

test("a heartbeat promise is held between 30 s and 5 min", () => {
  const a = add(); const b = add();
  say(a, { type: "hello", profile: "A", hb: 1 });
  say(b, { type: "hello", profile: "B", hb: 99999 });
  assert.equal(a.hb, 30);
  assert.equal(b.hb, 300);
});

test("what a screen is doing: watching, paused, browsing, away, profile wall", () => {
  const c = add();
  assert.equal(realtime.presenceOf(c), "wall", "no profile yet: the profile wall");
  say(c, { type: "hello", profile: "Ann", hb: 60, app: "tv", build: "Aurora TV 5.8.4" });
  assert.equal(realtime.presenceOf(c), "browsing");
  assert.equal(c.app, "tv");
  say(c, { type: "presence", visible: false });
  assert.equal(realtime.presenceOf(c), "away");
  say(c, { type: "presence", visible: true });
  say(c, { type: "activity", action: "Watching", details: "A film", position: 10, duration: 100, played: 0, state: "playing" });
  assert.equal(realtime.presenceOf(c), "watching");
  say(c, { type: "activity", action: "Watching", details: "A film", position: 10, duration: 100, played: 0, state: "paused" });
  assert.equal(realtime.presenceOf(c), "paused");
  const pub = realtime.publicClient(c);
  assert.equal(pub.presence, "paused");
  assert.equal(pub.playState, "paused");
  assert.equal(pub.hb, 60);
  say(c, { type: "activity", action: "Browsing" });
  assert.equal(realtime.presenceOf(c), "browsing");
});

test("the page says goodbye (sendBeacon → bye): its viewing ends and its socket closes now", () => {
  const c = add();
  say(c, { type: "hello", profile: "Ann", hb: 60 });
  say(c, { type: "activity", action: "Watching", details: "Bye film", position: 0, duration: 100, played: 0, state: "playing" });
  const s = telemetry.liveSessionOf(c.id);
  assert.ok(s && s.live);
  assert.equal(realtime.bye(c.id), true);
  assert.equal(s.live, false);
  assert.equal(s.endReason, "left");
  assert.equal(c.ws.closed, 1001);
  assert.equal(realtime.bye("nobody-here"), false);
});

test("the admins hear of a change of what is shown at once, and of the 5-second position reports at most every 20 s", () => {
  const c = add();
  say(c, { type: "hello", profile: "Ann", hb: 60 });
  // (broadcastAdmins stamps adminToldAt on the client each time it is told)
  say(c, { type: "activity", action: "Watching", details: "Tick film", position: 0, duration: 100, played: 0, state: "playing" });
  const first = c.adminToldAt;
  assert.ok(first);
  c.adminToldAt = first - 1000; // a second ago
  say(c, { type: "activity", action: "Watching", details: "Tick film", position: 5, duration: 100, played: 5, state: "playing" });
  assert.equal(c.adminToldAt, first - 1000, "same title, same state, a second later: not told again");
  say(c, { type: "activity", action: "Watching", details: "Tick film", position: 5, duration: 100, played: 0, state: "paused" });
  assert.ok(c.adminToldAt >= first, "paused: told at once");
  c.adminToldAt = Date.now() - realtime._internals.ADMIN_EVERY_MS - 1;
  const stale = c.adminToldAt;
  say(c, { type: "activity", action: "Watching", details: "Tick film", position: 5, duration: 100, played: 0, state: "paused" });
  assert.ok(c.adminToldAt > stale, "and every 20 s regardless");
  // a jump in the film is told at once: the admin's page would show the old minute for 20 s
  const told = c.adminToldAt;
  c.adminToldAt = told - 5000;
  say(c, { type: "activity", action: "Watching", details: "Tick film", position: 60, duration: 100, played: 0, state: "paused" });
  assert.ok(c.adminToldAt >= told, "a jump: told at once");
});

test("a server restart: nobody is remembered; a live session is closed where it last played; the clients' re-announce opens a new one", () => {
  // the restart itself is in test/telemetry-boot.test.js (closed at lastPlayAt);
  // here: the reconnecting client's hello + its remembered activity (the TV
  // sends both on every open, realtime.ts hello()) starts a fresh, honest session
  const c = add();
  say(c, { type: "hello", profile: "Ann", hb: 60, app: "tv" });
  say(c, { type: "activity", action: "Watching", details: "After restart", position: 1200, duration: 2400, played: 0, state: "playing" });
  const s = telemetry.liveSessionOf(c.id);
  assert.equal(s.watchedSec, 0, "nothing is assumed about the time the server was away");
  assert.equal(s.position, 1200);
});

test("a film that stands paused in a tab out of sight stays 'paused': the browser lets it speak once a minute", () => {
  const c = add();
  const at = Date.now();
  say(c, { type: "hello", profile: "Ann", hb: 60 }, at);
  say(c, { type: "activity", action: "Watching", details: "Paused film", position: 60, duration: 600, played: 0, state: "paused" }, at);
  for (const sec of [10, 46, 61]) assert.equal(realtime.presenceOf(c, at + sec * 1000), "paused", `${sec} s after its last word`);
  assert.equal(realtime.presenceOf(c, at + 121000), "quiet");
});

test("a player that said Watching and then went silent for 45 s is 'quiet': not counted as watching", () => {
  const c = add();
  const t = Date.now();
  say(c, { type: "hello", profile: "Ann", hb: 60 }, t);
  say(c, { type: "activity", action: "Watching", details: "Quiet film", position: 0, duration: 100, played: 0, state: "playing" }, t);
  assert.equal(realtime.presenceOf(c, t + 10000), "watching");
  assert.equal(realtime.presenceOf(c, t + 46000), "quiet");
});

test("at the door of a server that requires sign-in the line holds: the heartbeat of a stranger is answered, and nothing else it says counts", () => {
  const authmode = require("../src/lib/authmode");
  const real = authmode.get;
  const answered = (c) => c.ws.sent.filter((m) => JSON.parse(m).type === "presence_ok").length;
  const stranger = add();
  stranger.ws.authed = false;
  const known = add();
  known.ws.authed = false;
  say(known, { type: "hello", profile: "Ann", hb: 60 });
  authmode.get = () => "closed";
  try {
    say(stranger, { type: "hello", profile: null, profileId: null, hb: 60, app: "web" });
    say(stranger, { type: "presence", visible: false });
    assert.equal(answered(stranger), 1, "(else the page ends its socket after 15 s, and the next one, for as long as the sign-in screen is up)");
    assert.deepEqual([stranger.profile, stranger.hb, stranger.visible], [null, undefined, undefined]);
    // a second tab of somebody who signed out and in again in the first: its line came back in
    // between, as a stranger's. It is let go, and the next one is signed in
    const tab = add();
    tab.ws.authed = false;
    say(tab, { type: "hello", profile: "Ann", profileId: "pa", hb: 60, app: "web" });
    say(tab, { type: "presence", visible: true });
    assert.equal(answered(tab), 0, "(answered, it stayed a stranger's until the page was loaded again: no downloads, no remote, no party)");
    assert.equal(tab.profile, null);
    // the wall was closed under an open page: it comes back with the sign-in it has by now
    say(known, { type: "presence", visible: true });
    assert.equal(answered(known), 0);
  } finally {
    authmode.get = real;
  }
});

test("…and so is that of a device whose profile owes a new password", () => {
  const profiles = require("../src/profiles");
  const real = profiles.resetDue;
  const c = add();
  Object.assign(c.ws, { authed: false, restricted: "p-owes" });
  profiles.resetDue = (id) => id === "p-owes";
  try {
    say(c, { type: "hello", profile: "Ann", hb: 60 });
    say(c, { type: "presence", visible: true });
    assert.deepEqual(c.ws.sent.map((m) => JSON.parse(m).type), ["presence_ok"]);
    assert.equal(c.profile, null);
  } finally {
    profiles.resetDue = real;
  }
});

test("what a browser is called: Chrome and Firefox on an iPhone, and a tablet is a tablet", () => {
  const { parseDevice } = require("../src/realtime");
  const said = (ua) => { const d = parseDevice(ua); return `${d.browser}, ${d.os}, ${d.device}`; };
  const iPhone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  assert.equal(said(`${iPhone} Version/17.5 Mobile/15E148 Safari/604.1`), "Safari, iOS, Mobile");
  assert.equal(said(`${iPhone} CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1`), "Chrome, iOS, Mobile");
  assert.equal(said(`${iPhone} FxiOS/127.0 Mobile/15E148 Safari/605.1.15`), "Firefox, iOS, Mobile");
  assert.equal(said(`${iPhone} Version/17.0 EdgiOS/125.0.2535.60 Mobile/15E148 Safari/604.1`), "Edge, iOS, Mobile");
  assert.equal(said("Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1.2 Mobile/15E148 Safari/604.1"), "Safari, iOS, Tablet");
  const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0";
  assert.equal(said(`Mozilla/5.0 (Linux; Android 10; K) ${chrome} Safari/537.36`), "Chrome, Android, Tablet");
  assert.equal(said(`Mozilla/5.0 (Linux; Android 10; K) ${chrome} Mobile Safari/537.36`), "Chrome, Android, Mobile");
  assert.equal(said("Mozilla/5.0 (Android 14; Tablet; rv:127.0) Gecko/127.0 Firefox/127.0"), "Firefox, Android, Tablet");
  assert.equal(said(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36`), "Chrome, Windows, Desktop");
  assert.equal(said("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15"), "Safari, macOS, Desktop");
  assert.equal(said(`Mozilla/5.0 (Web0S; Linux/SmartTV) ${chrome} Safari/537.36 WebAppManager`), "Chrome, TV, TV");
  assert.equal(said("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"), "Chrome, Other, Desktop");
  assert.equal(said("okhttp/4.12.0"), "Other, Other, Other", "a TV that asks to be signed in is not called a computer");
});
