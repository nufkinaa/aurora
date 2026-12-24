// Children mode (2026-11-11, docs/children-mode.md): per ACCOUNT, one click on
// with an age (the passcode chosen the first time only), every device signed
// in to the account filtered by the same gate kids profiles had, and leaving
// only with the account's passcode — or "Forgot the passcode?" with the
// account's own password or Google sign-in, or the admin.
//
// The safety half: a child in children mode can't get out without the
// passcode by any route — other accounts' routes, cookies, headers, query
// parameters, sign-in and password changes, password reset, the old
// /api/kids/exit, the old kids switch, the plain profile update. And the
// migration keeps every former kids profile locked at its old age.
//
// Stores are in-memory fakes; the routers are the real ones, mounted in
// server.js's order; Google is a stub on lib/googleauth.js's exports.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const express = require("express");

const config = require("../src/config");
config.ADMIN_PASSWORD = "test-admin-password";
config.ADMIN_NAME = "Elia";
const ADMIN = { "X-Admin-Password": config.ADMIN_PASSWORD };

const sessions = require("../src/lib/sessions");
const profiles = require("../src/profiles");
const settings = require("../src/lib/settings");
const pwreset = require("../src/lib/pwreset");
const authlog = require("../src/lib/authlog");
const notify = require("../src/lib/notify");
sessions._internals.store.save = () => {};
sessions._internals.store.data = {};
profiles._internals.store.save = () => {};
profiles._internals.store.data = { profiles: [], state: {}, pending: [], access: {} };
pwreset._internals.store.save = () => {};
authlog._internals.store.save = () => {};
settings.save = () => {};
notify.send = () => {};

const realtime = require("../src/realtime");
const resetgate = require("../src/lib/resetgate");
const googleauth = require("../src/lib/googleauth");
const scanner = require("../src/media/scanner");
const childmode = require("../src/lib/childmode");
const authRouter = require("../src/routes/auth");
const apiRouter = require("../src/routes/api");
const profilesRouter = require("../src/routes/profiles");
const householdRouter = require("../src/routes/household");
const adminRouter = require("../src/routes/admin");
const discoverRouter = require("../src/routes/discover");
const reportsRouter = require("../src/routes/reports");
const { fails } = authRouter._internals;

// ---------- a stub Google: the device flow, one account at a time ----------
const G = { device: null, tokens: new Map() };
googleauth.ids = () => ({ tv: "tv-client", tvSecret: null, web: "web-client", webSecret: "s" });
googleauth.mockActive = () => false;
googleauth.tokenInfo = async (t) => G.tokens.get(t) || { error: "invalid_token" };
googleauth.deviceStart = async () => ({ device_code: "dc-1", user_code: "ABCD-EFGH", verification_url: "https://example.test/device", expires_in: 900, interval: 0 });
googleauth.devicePoll = async () => {
  if (!G.device) return { error: "authorization_pending" };
  const t = "idt-" + crypto.randomBytes(6).toString("hex");
  G.tokens.set(t, { ...G.device, aud: "tv-client" });
  G.device = null;
  return { id_token: t };
};

// ---------- a tiny library: one for everyone, one 12+, one 18+, one unrated ----------
const LIB = [
  { id: "m-all", title: "Cartoon", certificate: "ALL" },
  { id: "m-12", title: "Adventure", certificate: "12+" },
  { id: "m-18", title: "Horror", certificate: "18+" },
  { id: "m-nr", title: "Nobody rated it" },
];
const ids = (body) => (body && body.movies ? body.movies.map((m) => m.id) : null);

const addProfile = async (id, { username = null, password = null, googleSub = null, kids = null } = {}) => {
  const p = { id, name: id, avatar: "A", color: "#fff" };
  if (username) { p.username = username; p.claimedAt = Date.now(); }
  if (googleSub) p.googleSub = googleSub;
  if (kids) p.kids = kids;
  if (password) {
    const { salt, hash } = await profiles._internals.hashPassword(password);
    p.passwordHash = hash;
    p.passwordSalt = salt;
  }
  profiles._internals.store.data.profiles.push(p);
  return p;
};
const raw = (id) => profiles._internals.store.data.profiles.find((p) => p.id === id);

const boot = async () => {
  const app = express();
  app.use(express.json());
  app.use(resetgate.middleware);
  app.use(authRouter);
  app.use(apiRouter);
  app.use(profilesRouter);
  app.use(householdRouter);
  app.use(adminRouter);
  app.use(discoverRouter);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  // the browser's cookie jar, when a test asks for one
  const call = (method, url, body, headers = {}, jar = null) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const cookie = jar ? Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") : "";
    const req = http.request({
      host: "127.0.0.1", port, method, path: url,
      headers: { ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    }, (res) => {
      let text = "";
      res.setEncoding("utf-8");
      res.on("data", (c) => { text += c; });
      res.on("end", () => {
        let json = null;
        try { json = JSON.parse(text); } catch {}
        if (jar) {
          for (const sc of [].concat(res.headers["set-cookie"] || [])) {
            const [kv, ...attrs] = sc.split(";");
            const [k, ...v] = kv.split("=");
            if (attrs.some((a) => /max-age=0/i.test(a.trim()))) delete jar[k.trim()];
            else jar[k.trim()] = v.join("=");
          }
        }
        resolve({ status: res.statusCode, body: json, kids: res.headers["x-aurora-kids"] || null, headers: res.headers });
      });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
  return { call, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
};
// sockets: a fake client per device, collecting what the server says to it
const sockets = [];
const socketOf = (profileId) => {
  const got = [];
  const id = "c-" + crypto.randomBytes(4).toString("hex");
  realtime.clients.set(id, { id, profileId, ws: { readyState: 1, bufferedAmount: 0, authed: true, send: (m) => got.push(JSON.parse(m)) } });
  sockets.push(id);
  return got;
};
const reset = (mode) => {
  fails.clear();
  for (const id of sockets.splice(0)) realtime.clients.delete(id);
  childmode._internals.resetTokens.clear();
  sessions._internals.store.data = {};
  profiles._internals.store.data = { profiles: [], state: {}, pending: [], access: {} };
  pwreset._internals.store.data = { tokens: {}, codes: {}, requests: [] };
  authlog._internals.store.data = { events: [] };
  settings.data.authMode = mode;
  scanner.index.movies = LIB.map((m) => ({ ...m }));
  scanner.index.shows = [];
};
const withServer = (mode, fn) => async () => {
  reset(mode);
  const srv = await boot();
  try { await fn(srv); } finally { await srv.close(); reset("open"); }
};
const signIn = (id) => ({ "X-Session": sessions.create(id, { kind: "phone", via: "password" }) });

// The account "mum" (password), and a grown-up "dad" next to her.
const family = async () => {
  await addProfile("mum", { username: "mum", password: "mum-pass", googleSub: "g-mum" });
  await addProfile("dad", { username: "dad", password: "dad-pass" });
};

// What lands on the server is said on every screen: for a child, only what fits.
test("a download is announced to a child only when the title fits", () => {
  const { updateFor } = require("../src/media/downloads")._internals;
  const was = realtime.mayOf;
  realtime.mayOf = (id) => (id === "mum" ? (it) => it.imdbId === "tt0000001" : null);
  try {
    const job = (imdbId) => ({ id: "j", imdbId, type: "movie", title: "One", status: "done", profile: "mum" });
    assert.equal(updateFor(job("tt0000002"), { profileId: "mum" }), null, "over the age: not a word");
    assert.equal(updateFor(job("tt0000001"), { profileId: "mum" }).job.mine, true);
    assert.equal(updateFor(job("tt0000002"), { profileId: null }, { profileId: "mum" }), null, "known by its session alone");
    assert.equal(updateFor(job("tt0000002"), { profileId: "dad" }).job.title, "One");
  } finally { realtime.mayOf = was; }
});

// ---------- turning on: one click, the passcode the first time only ----------

test("turning on: the first time asks for a passcode; after that it is ONE click (age + Turn on)", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  const view = await srv.call("GET", "/api/profiles/mum/child-mode", null, S);
  assert.deepEqual([view.status, view.body.on, view.body.passcodeSet, view.body.ages], [200, false, false, [0, 7, 12, 16]]);
  assert.deepEqual(view.body.forgot, { password: true, google: true });

  const noCode = await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7 }, S);
  assert.deepEqual([noCode.status, noCode.body.passcodeNeeded], [400, true], "first time: choose a passcode");
  for (const bad of ["12", "1234567", "12a4", 1234]) {
    assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: bad }, S)).status, 400, String(bad));
  }
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 9, newPasscode: "2468" }, S)).status, 400, "only the ages on offer");
  const on = await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
  assert.equal(on.status, 200);
  assert.deepEqual([on.body.childMode.on, on.body.childMode.maxAge, on.body.childMode.passcodeSet], [true, 7, true]);
  assert.deepEqual(on.body.profile.kids, { maxAge: 7 }, "older apps see their kids profile");
  assert.equal(on.body.profile.childMode.maxAge, 7);
  assert.ok(!JSON.stringify(on.body).includes(raw("mum").childPass.hash), "the passcode's hash never leaves the server");

  // off with the passcode, then on again: no passcode asked, no newPasscode needed
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode/off", { passcode: "2468" }, S)).status, 200);
  assert.equal(profiles.kidsOf("mum"), null);
  assert.equal(raw("mum").childPass.hash.length > 0, true, "the passcode is remembered on the account");
  const again = await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 12 }, S);
  assert.deepEqual([again.status, again.body.childMode.maxAge], [200, 12], "one click the second time");
}));

test("while on: lowering the age is free; raising it takes the passcode", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 12, newPasscode: "2468" }, S);
  const since = raw("mum").childMode.since;
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7 }, S)).status, 200, "lower: free");
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 0 }, S)).status, 200, "lower again: free");
  const up = await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 16 }, S);
  assert.deepEqual([up.status, up.body.passcodeRequired], [401, true]);
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 16, passcode: "1111" }, S)).status, 401);
  assert.deepEqual(profiles.kidsOf("mum"), { maxAge: 0 }, "nothing changed");
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 16, passcode: "2468" }, S)).status, 200);
  assert.deepEqual(profiles.kidsOf("mum"), { maxAge: 16 });
  assert.equal(raw("mum").childMode.since, since, "the same stretch of children mode");
}));

// A store that keeps answers (the apps' OkHttp, a browser) goes on with the header it has when a 304 brings none.
test("a grown-up's answer says that it is not filtered, a 304 of it too", withServer("open", async (srv) => {
  await family();
  await addProfile("noa", { kids: { maxAge: 7 } });
  const child = await srv.call("GET", "/api/profiles", null, { "X-Profile": "noa" });
  const same = { "If-None-Match": child.headers.etag };
  const grown = await srv.call("GET", "/api/profiles", null, { "X-Profile": "dad", ...same });
  assert.deepEqual([child.status, child.headers["x-aurora-kids"]], [200, "7"]);
  assert.deepEqual([grown.status, grown.headers["x-aurora-kids"]], [304, ""], "the same bytes for both");
  const back = await srv.call("GET", "/api/profiles", null, { "X-Profile": "noa", ...same });
  assert.deepEqual([back.status, back.headers["x-aurora-kids"]], [304, "7"]);
}));

// ---------- the whole account, on every device — and only that account ----------

test("on: every device of the account is filtered (session, token, header, query, cookie) and told by socket; other accounts untouched", withServer("open", async (srv) => {
  await family();
  const phone = socketOf("mum");
  const tv = socketOf("mum");
  const dads = socketOf("dad");
  const jar = {};
  const token = (await srv.call("POST", "/api/profiles/mum/unlock", { password: "mum-pass" })).body.token;
  const on = await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 12, newPasscode: "2468" }, { "X-Profile-Token": token }, jar);
  assert.equal(on.status, 200);
  assert.ok(jar.aurora_kid, "the browser that turned it on is locked to the account");
  assert.deepEqual(phone.at(-1), { type: "child_mode", profileId: "mum", childMode: { maxAge: 12 } });
  assert.deepEqual(tv.at(-1), { type: "child_mode", profileId: "mum", childMode: { maxAge: 12 } });
  assert.equal(dads.length, 0, "another account hears nothing");

  const allowed = ["m-all", "m-12"];
  for (const [how, url, headers, cookies] of [
    ["the device lock", "/api/library", {}, jar],
    ["the X-Profile header (TV, phone app)", "/api/library", { "X-Profile": "mum" }, null],
    ["the unlock token", "/api/library", { "X-Profile-Token": token }, null],
    ["?profile=", "/api/library?profile=mum", {}, null],
  ]) {
    const r = await srv.call("GET", url, null, headers, cookies ? { ...cookies } : null);
    assert.deepEqual([r.status, ids(r.body), r.kids], [200, allowed, "12"], how);
  }
  const dad = await srv.call("GET", "/api/library", null, { "X-Profile": "dad" });
  assert.deepEqual([ids(dad.body), dad.kids], [LIB.map((m) => m.id), null], "dad's account is not filtered");

  // the AI picks, a title over the age, the recommender
  assert.deepEqual((await srv.call("GET", "/api/ai/status", null, { "X-Profile": "mum" })).body, { enabled: false });
  assert.equal((await srv.call("GET", "/api/item/m-18", null, { "X-Profile": "mum" })).status, 403);
  assert.equal((await srv.call("GET", "/api/item/m-nr", null, { "X-Profile": "mum" })).status, 403, "unrated is hidden");
  assert.equal((await srv.call("POST", "/api/ai/recommend", {}, { "X-Profile": "mum" })).status, 403);

  // off: every device told, the lists whole again
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode/off", { passcode: "2468" }, { "X-Profile-Token": token }, jar)).status, 200);
  assert.deepEqual(phone.at(-1), { type: "child_mode", profileId: "mum", childMode: null });
  assert.equal(jar.aurora_kid, undefined, "the lock cookie is taken off this browser");
  assert.deepEqual(ids((await srv.call("GET", "/api/library", null, { "X-Profile": "mum" })).body), LIB.map((m) => m.id));
}));

test("a parent's account in children mode keeps the parent's own to itself: what they watched, searched for, and recommended", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  const seen = (finished) => ({ position: 50, duration: 100, finished, updatedAt: 1000 });
  profiles._internals.store.data.state.mum = { progress: { "m-18": seen(true), "m-all": seen(false) }, searches: [{ q: "horror", at: 1 }] };
  const loved = require("../src/media/household").instance();
  const was = loved.takeLoved;
  let taken = 0;
  loved.takeLoved = () => { taken++; return [{ key: "k", title: "Horror", who: ["dad"], line: "dad loved Horror" }]; };
  try {
    const all = async () => {
      const [h, s, l] = [await srv.call("GET", "/api/profiles/mum/watch-history", null, S), await srv.call("GET", "/api/profiles/mum/searches", null, S), await srv.call("GET", "/api/profiles/mum/household/loved", null, S)];
      return [h.body.items.map((i) => i.title).sort(), s.body.items, l.body.items.length];
    };
    assert.deepEqual(await all(), [["Cartoon", "Horror"], ["horror"], 1]);
    // (the page "You": the newest few, and how much there is in all)
    const mine = async (n) => (await srv.call("GET", `/api/profiles/mum/watch-history?n=${n}`, null, S)).body;
    const one = await mine(1);
    assert.deepEqual([one.items.length, one.movies, one.shows, one.loved, one.loves, one.sec], [1, 2, 0, 0, [], 0]);
    for (const odd of ["0", "-3", "x"]) assert.deepEqual(Object.keys(await mine(odd)), ["items"], `n=${odd}`);
    await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
    assert.deepEqual((await srv.call("GET", "/api/profiles/mum/searches", null, S)).body.items, []);
    assert.deepEqual((await srv.call("POST", "/api/profiles/mum/searches", { q: "peppa" }, S)).body.items, []);
    assert.deepEqual((await srv.call("GET", "/api/profiles/mum/household/loved", null, S)).body.items, []);
    assert.equal(taken, 1, "the news waits for the parent");
    const h = await srv.call("GET", "/api/profiles/mum/watch-history", null, S);
    assert.equal(h.body.items.some((i) => i.title === "Horror"), false);
    // (You says nothing of the parent's: no counts; and what suits the child, though older, is not cut away by what does not)
    const discover = require("../src/media/discover");
    const kept = [discover.certificateCached, discover.certificateAge];
    [discover.certificateCached, discover.certificateAge] = [(id) => ({ tt7100001: "6+", tt7100002: "18+" })[id] || null, (id) => ({ tt7100001: 6, tt7100002: 18 })[id] ?? null];
    try {
      const st = profiles._internals.store.data.state.mum;
      st.titles = { ...st.titles, tt7100001: { ...seen(true), updatedAt: 10 }, tt7100002: { ...seen(true), updatedAt: 9000 } };
      st.streamItems = { a: { imdbId: "tt7100001", title: "Ducklings" }, b: { imdbId: "tt7100002", title: "Gore" } };
      st.titles.tt7100001.itemId = "a"; st.titles.tt7100002.itemId = "b";
      const b = await mine(1);
      assert.deepEqual([Object.keys(b), b.items.map((i) => i.title)], [["items"], ["Ducklings"]]);
    } finally { [discover.certificateCached, discover.certificateAge] = kept; }
    assert.equal((await srv.call("DELETE", "/api/profiles/mum/searches", null, S)).status, 403);
    assert.deepEqual(profiles.searchesOf("mum"), ["horror"], "a child's search is not kept with the parent's, and does not clean it");
    const party = require("../src/lib/party");
    const at = (id) => party.create({ id: `c-${id}`, profile: "Dad", profileId: "dad" }, LIB.find((m) => m.id === id), () => {}, { device: id }).party.code;
    const codes = [at("m-18"), at("m-all")];
    const list = await srv.call("GET", "/api/party", null, S);
    assert.deepEqual(list.body.parties.map((p) => p.code), [codes[1]], "a party for a film above the age is not named");
    assert.deepEqual([(await srv.call("GET", `/api/party/${codes[0]}`, null, S)).status, (await srv.call("GET", `/api/party/${codes[1]}`, null, S)).status], [404, 200]);
    party._internals.parties.clear();
  } finally { loved.takeLoved = was; }
}));

test("what the parent reported, and is fixed since, waits for the parent; what the child reported is said to the child", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  const fixed = (text) => Object.assign(reportsRouter.add({ text, profileId: "mum", quiet: true }), { status: "closed", told: false });
  fixed("The end of Horror is cut off").at -= 1000;
  const news = async () => (await srv.call("POST", "/api/profiles/mum/reports/told", {}, S)).body.reports.map((x) => x.text);
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
  assert.deepEqual(await news(), [], "not said to the child");
  fixed("Cartoon has no sound");
  assert.deepEqual(await news(), ["Cartoon has no sound"], "its own is");
  await srv.call("POST", "/api/profiles/mum/child-mode/off", { passcode: "2468" }, S);
  assert.deepEqual(await news(), ["The end of Horror is cut off"]);
  assert.deepEqual(await news(), [], "once");
}));

test("a notification still on its way when Children mode goes on is not read out to the child", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  const push = require("../src/lib/push");
  const { store, keyOf } = push._internals;
  const was = store.data;
  store.data = { vapid: null, subs: [], pending: {} };
  try {
    const waiting = async (who) => (await srv.call("GET", `/api/push/pending?k=${keyOf(`https://fcm.googleapis.com/fcm/send/${who}`)}`, null, S)).body.messages.map((m) => m.title);
    for (const who of ["mum", "dad"]) {
      push.subscribe(who, `https://fcm.googleapis.com/fcm/send/${who}`);
      store.data.pending[keyOf(`https://fcm.googleapis.com/fcm/send/${who}`)] = [{ title: "Horror", body: "Downloaded and ready to watch.", at: Date.now() - 1000 }];
    }
    await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
    assert.deepEqual(await waiting("mum"), []);
    assert.deepEqual(await waiting("dad"), ["Horror"]);
  } finally { store.data = was; }
}));

test("More like this: a child's row is what fits of all that is known, not what is left of the first fourteen", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  const similar = require("../src/media/similar");
  const real = similar.similar;
  similar.similar = async () => ({ source: "vibe", items: Array.from({ length: 17 }, (_, i) => ({ type: "movie", imdbId: `tt770${String(i).padStart(4, "0")}`, title: `Film ${i}`, certificate: i < 14 ? "18+" : "ALL" })) });
  try {
    const row = async () => (await srv.call("GET", "/api/discover/similar/movie/tt7700099?profile=mum", null, S)).body.items.map((i) => i.title);
    assert.equal((await row()).length, 14);
    await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
    assert.deepEqual(await row(), ["Film 14", "Film 15", "Film 16"]);
  } finally { similar.similar = real; }
}));

test("Home asks for the age of a title it has to leave out for having none", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  const discover = require("../src/media/discover");
  const real = { trendingCached: discover.trendingCached, trending: discover.trending, warmCertificate: discover.warmCertificate };
  const asked = new Set();
  discover.trending = async () => null;
  discover.trendingCached = () => ({ movies: [{ type: "movie", imdbId: "tt7800001", title: "Brand new", poster: "p" }], shows: [{ type: "show", imdbId: "tt7800002", title: "New show", poster: "p" }] });
  discover.warmCertificate = (type, id) => { if (type) asked.add(`${type} ${id}`); }; // (without a type it asks for nothing it has not met before)
  try {
    await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
    const home = await srv.call("GET", "/api/home?profile=mum", null, S);
    assert.equal(home.status, 200);
    assert.equal(JSON.stringify(home.body).includes("Brand new"), false);
    assert.deepEqual([...asked].sort(), ["movie tt7800001", "series tt7800002"]);
  } finally { Object.assign(discover, real); }
}));

test("the year in Children mode counts what was begun and finished without the parent's films", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  const telemetry = require("../src/telemetry");
  const discover = require("../src/media/discover");
  const real = { wrappedFor: telemetry.wrappedFor, certificateAge: discover.certificateAge };
  telemetry.wrappedFor = () => ({ totalSec: 9000, topTitles: [] });
  discover.certificateAge = (id) => (id === "tt7800005" ? 18 : null);
  const seen = (finished) => ({ position: 50, duration: 100, finished, updatedAt: Date.UTC(telemetry.wrapYear(), 5) });
  profiles._internals.store.data.state.mum = {
    progress: { "m-18": seen(true), "torrent|x|0": seen(true), "m-12": seen(false), "m-all": seen(true) },
    streamItems: { "torrent|x|0": { title: "Horror 2", type: "movie", imdbId: "tt7800005" } },
  };
  try {
    const counts = async () => { const { started, finished } = (await srv.call("GET", "/api/profiles/mum/wrapped", null, S)).body; return [started, finished]; };
    assert.deepEqual(await counts(), [1, 3]);
    await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
    assert.deepEqual(await counts(), [0, 1]);
  } finally { telemetry.wrappedFor = real.wrappedFor; discover.certificateAge = real.certificateAge; }
}));

test("sharing a film nobody knows the age of with a child asks for its age", withServer("closed", async (srv) => {
  await family();
  const discover = require("../src/media/discover");
  const real = { certificateAge: discover.certificateAge, warmCertificate: discover.warmCertificate };
  let age = null;
  discover.certificateAge = (id) => (id === "tt7800003" ? age : null);
  discover.warmCertificate = (type, id) => { if (type === "movie" && id === "tt7800003") age = 6; };
  try {
    await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, signIn("mum"));
    const mum = async () => (await srv.call("GET", "/api/profiles/dad/recommend/people?key=tt7800003&type=movie", null, signIn("dad"))).body.people.find((p) => p.id === "mum");
    assert.equal((await mum()).line, "No age rating yet");
    assert.equal((await mum()).state, "ok", "and it is there for the next look");
  } finally { Object.assign(discover, real); }
}));

test("an address in capitals, or with a slash at its end, is filtered like any other", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
  for (const url of ["/API/library", "/api/library/", "/Api/Library/"]) {
    assert.deepEqual(ids((await srv.call("GET", url, null, S)).body), ["m-all"], url);
  }
  for (const url of ["/API/item/m-18", "/api/item/m-18/", "/Stream/video/m-18", "/stream/Video/m-18/", "/Offline/file/m-18"]) {
    assert.equal((await srv.call("GET", url, null, S)).status, 403, url);
  }
  assert.equal((await srv.call("GET", "/API/item/m-all", null, S)).status, 200, "what fits still opens");
  assert.equal((await srv.call("POST", "/api/profiles/mum/signout-everywhere/", {}, S)).status, 403);
  // the sign-in wall of a closed server asks the same question of an address
  for (const url of ["/api/library", "/API/library", "/Stream/video/m-18", "/Img/m-18", "/Offline/file/m-18"]) assert.ok(resetgate.GATED(url), url);
}));

test("closed sign-in: a dead cookie beside a live X-Session does not lift the age limit (a TV that was paired again)", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
  const asked = await srv.call("GET", "/api/library", null, { ...S, Cookie: `aurora_session=${"d".repeat(64)}` });
  assert.deepEqual([ids(asked.body), asked.kids], [["m-all"], "7"]);
}));

test("closed sign-in: the session is the person — every device signed in to the account is filtered, whatever else it says", withServer("closed", async (srv) => {
  await family();
  const S1 = signIn("mum");
  const S2 = signIn("mum");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 0, newPasscode: "2468" }, S1);
  for (const [how, url, headers] of [
    ["another device of the account", "/api/library", S2],
    ["…naming dad in a header", "/api/library", { ...S2, "X-Profile": "dad" }],
    ["…naming dad in the query", "/api/library?profile=dad", S2],
  ]) {
    const r = await srv.call("GET", url, null, headers);
    assert.deepEqual([ids(r.body), r.kids], [["m-all"], "0"], how);
  }
  assert.deepEqual(ids((await srv.call("GET", "/api/library", null, signIn("dad"))).body), LIB.map((m) => m.id), "dad, signed in, is not");
}));

// An app says who is asking in X-Session. Android 7 and 8 also keep, for 90 days, the cookie of a sign-in with a password.
test("closed sign-in: somebody else signed in on this TV by the QR code: the cookie of the first one does not speak for them", withServer("closed", async (srv) => {
  await family();
  const jar = {};
  await srv.call("POST", "/api/auth/login", { username: "mum", password: "mum-pass" }, {}, jar);
  assert.ok(jar.aurora_session, "kept by the app's HTTP stack");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, signIn("mum"));
  const dad = { ...signIn("dad"), Cookie: `aurora_session=${jar.aurora_session}` };
  assert.equal((await srv.call("GET", "/api/me", null, dad)).body.user.profileId, "dad");
  assert.equal((await srv.call("GET", "/api/profiles/dad/state", null, dad)).status, 200, "not refused, and not signed out for it");
  assert.equal((await srv.call("POST", "/api/auth/profile-token", {}, dad)).body.profileId, "dad");
  const lib = await srv.call("GET", "/api/library", null, dad);
  assert.deepEqual([ids(lib.body), lib.kids], [LIB.map((m) => m.id), null], "nor is mum's age limit dad's");
  // nor is mum's sign-in made longer by dad's evenings
  const [row] = Object.values(sessions._internals.store.data).filter((s) => s.profileId === "mum" && s.via === "password");
  row.createdAt -= 40 * 24 * 3600e3;
  assert.equal((await srv.call("GET", "/api/me", null, dad)).headers["set-cookie"], undefined);
  assert.match(String((await srv.call("GET", "/api/me", null, { Cookie: dad.Cookie })).headers["set-cookie"]), /Max-Age=7776000/);
  // the browser's cookie alone still speaks
  assert.equal((await srv.call("GET", "/api/me", null, { Cookie: dad.Cookie })).body.user.profileId, "mum");
}));

// ---------- no way out without the passcode ----------

test("leaving: a wrong passcode is refused and rate-limited (per device and per account)", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode/off", {}, S)).body.passcodeRequired, true, "no passcode typed: asked, not counted");
  for (let i = 0; i < 5; i++) assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode/off", { passcode: "000" + i }, S)).status, 401);
  const limited = await srv.call("POST", "/api/profiles/mum/child-mode/off", { passcode: "2468" }, S);
  assert.equal(limited.status, 429, "even the right passcode waits once the tries are spent");
  assert.deepEqual(profiles.kidsOf("mum"), { maxAge: 7 });
  // the per-account window holds across devices/addresses too
  const keys = childmode.keysFor("10.9.9.9", "mum");
  for (let i = 0; i < 30; i++) require("../src/lib/authlimit").recordFail(keys[1][0]);
  const r = await childmode.attempt("10.9.9.9", "mum", "2468", profiles.verifyChildPass);
  assert.equal(r.status, 429, "30 wrong tries a day on the account, from anywhere, and it waits");
}));

test("guesses sent all at once are counted like guesses sent one by one", async () => {
  fails.clear();
  let checked = 0;
  const wrong = async () => { checked++; await new Promise((r) => setTimeout(r, 5)); return false; };
  const all = await Promise.all(Array.from({ length: 60 }, (_, i) => childmode.attempt("10.9.9.8", "mum", String(1000 + i), wrong)));
  assert.equal(checked, 5, "five a device in a quarter of an hour, not sixty");
  assert.equal(all.filter((r) => r.status === 429).length, 55);
  // the right one costs no try, however often
  for (let i = 0; i < 12; i++) assert.deepEqual(await childmode.attempt("10.9.9.7", "mum2", "2468", async () => true), { ok: true });
  fails.clear();
});

test("…and so are guesses at the household PIN", withServer("open", async (srv) => {
  await profiles.setKidsPin("4321");
  await addProfile("noa", { kids: { maxAge: 0 } });
  await addProfile("gran"); // no password: the PIN opens it while there is a child in the house
  const guess = (pin) => srv.call("POST", "/api/profiles/gran/unlock", { pin });
  const all = await Promise.all(Array.from({ length: 40 }, (_, i) => guess(String(1000 + i))));
  assert.deepEqual([401, 429].map((s) => all.filter((r) => r.status === s).length), [10, 30]);
  fails.clear();
  for (let i = 0; i < 12; i++) assert.equal((await guess("4321")).status, 200, "the right one, however often");
}));

test("from one child's account to a less strict one takes the passcode, also in a browser that is only signed in", withServer("open", async (srv) => {
  await family();
  const S = signIn("mum");
  const jar = {};
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S); // (from another device: this browser has no lock)
  await addProfile("teen");
  profiles.setChildMode("teen", 16);
  const no = await srv.call("POST", "/api/kids/enter", { profile: "teen" }, S, jar);
  assert.deepEqual([no.status, no.body.pinRequired, jar.aurora_kid], [401, true, undefined]);
  assert.equal((await srv.call("POST", "/api/kids/enter", { profile: "teen", pin: "2468" }, S, jar)).status, 200);
  assert.ok(jar.aurora_kid.startsWith("teen."));
  assert.equal((await srv.call("POST", "/api/kids/enter", { profile: "mum" }, S, {})).status, 200, "into its own: nothing asked");
}));

test("no way out without the passcode: old exit, old kids switch, plain update, sign-in changes, reset, other accounts", withServer("open", async (srv) => {
  await family();
  await addProfile("kidpw", { username: "kidpw", password: "kid-pass" });
  const jar = {};
  // mum's tablet, in children mode
  const tok = (await srv.call("POST", "/api/profiles/mum/unlock", { password: "mum-pass" }, {}, jar)).body.token;
  const T = { "X-Profile-Token": tok };
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, T, jar)).status, 200);
  const still = async (why) => {
    assert.deepEqual(profiles.kidsOf("mum"), { maxAge: 7 }, why);
    const r = await srv.call("GET", "/api/library", null, T, { ...jar });
    assert.deepEqual(ids(r.body), ["m-all"], why + " (still filtered)");
  };

  // the old route the released apps use to leave a kids profile
  for (const body of [{}, { pin: "" }, { pin: "0000" }, { profile: "mum" }, { profile: "mum", pin: "1357" }]) {
    const r = await srv.call("POST", "/api/kids/exit", body, T, { ...jar });
    assert.ok([401, 403].includes(r.status), "kids/exit " + JSON.stringify(body) + " → " + r.status);
  }
  await still("old exit without the passcode");
  // the plain update, the stored fields by name
  await srv.call("PUT", "/api/profiles/mum", { name: "Mum", kids: null, childMode: null, childPass: null }, T, { ...jar });
  await still("the plain profile update");
  assert.equal(raw("mum").name, "Mum", "(the update itself went through)");
  // the account's sign-in and the account itself
  for (const [m, url, body] of [
    ["POST", "/api/profiles/mum/password", { password: "new-pass-1", currentPassword: "mum-pass" }],
    ["POST", "/api/profiles/mum/email", { email: "x@example.test" }],
    ["POST", "/api/profiles/mum/signout-everywhere", {}],
    ["DELETE", "/api/profiles/mum", null],
  ]) assert.equal((await srv.call(m, url, body, T, { ...jar })).status, 403, url);
  await still("sign-in changes");
  // another account's routes from the locked browser: refused, even its unlock with the right password
  assert.equal((await srv.call("POST", "/api/profiles/dad/unlock", { password: "dad-pass" }, {}, { ...jar })).status, 403);
  assert.equal((await srv.call("GET", "/api/profiles/dad/state", null, { "X-Profile": "dad" }, { ...jar })).status, 403);
  assert.equal((await srv.call("POST", "/api/profiles/dad/child-mode/off", { passcode: "2468" }, {}, { ...jar })).status, 403);
  // naming a grown-up in a header or the query does not lift the browser's lock
  assert.deepEqual(ids((await srv.call("GET", "/api/library?profile=dad", null, { "X-Profile": "dad" }, { ...jar })).body), ["m-all"]);
  // a forged lock cookie for another account only restricts the forger
  assert.deepEqual(ids((await srv.call("GET", "/api/library", null, {}, { aurora_kid: "dad.1" })).body), LIB.map((m) => m.id), "dad is not limited: a cookie naming him means nothing");
  // a "left it" mark from before children mode frees nothing
  const before = encodeURIComponent(`mum.${raw("mum").childMode.since - 1000}`);
  assert.deepEqual(ids((await srv.call("GET", "/api/library", null, T, { aurora_kid_out: before })).body), ["m-all"]);
  // hopping to a less strict account in children mode takes the passcode
  await srv.call("POST", "/api/profiles/kidpw/child-mode", { maxAge: 16, newPasscode: "9999" }, { "X-Profile-Token": (await srv.call("POST", "/api/profiles/kidpw/unlock", { password: "kid-pass" })).body.token });
  assert.equal((await srv.call("POST", "/api/kids/enter", { profile: "kidpw" }, {}, { ...jar })).status, 401);
  // the forgot path with a wrong password, and Google for the wrong account
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode/forgot", { password: "nope" }, T, { ...jar })).status, 401);
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode/forgot", { googleToken: childmode.issueResetToken("dad") }, T, { ...jar })).status, 401);
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode/forgot", {}, T, { ...jar })).status, 401);
  // the admin's routes without the admin password
  assert.ok([401, 403].includes((await srv.call("POST", "/api/admin/profiles/mum/child-mode", { on: false }, T, { ...jar })).status));
  await still("everything above");
}));

test("closed sign-in: no password change, no Google link, no signing others out, no reset of the account in children mode", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
  const pw = await srv.call("POST", "/api/auth/password", { newPassword: "fresh-pass-1", currentPassword: "mum-pass" }, S);
  assert.deepEqual([pw.status, pw.body.childMode], [403, true]);
  assert.equal(await profiles.checkPassword("mum", "mum-pass"), true, "the password is unchanged");
  const other = sessions.create("mum", { kind: "tv", via: "password" });
  const key = sessions.listFor("mum").find((r) => r.key !== sessions.listFor("mum").find((x) => x.current)?.key)?.key || sessions.listFor("mum")[0].key;
  assert.equal((await srv.call("DELETE", "/api/auth/sessions/" + key, null, S)).status, 403);
  assert.ok(sessions.get(other), "nobody signed out");
  assert.equal((await srv.call("POST", "/api/auth/google/link", { pollId: "x" }, S)).status, 403);
  // a self-service reset of the account in children mode gives no token (the answer can't tell)
  await srv.call("POST", "/api/auth/reset/request", { identifier: "mum" });
  assert.equal(Object.keys(pwreset._internals.store.data.tokens || {}).length, 0);
  // Google "reset" intent: refused for a limited account
  G.device = { sub: "g-mum", email: "mum@example.test", name: "Mum" };
  const start = await srv.call("POST", "/api/auth/google/start", { intent: "reset" });
  let poll;
  for (let i = 0; i < 3 && (!poll || (poll.status === 200 && poll.body.pending)); i++) poll = await srv.call("POST", "/api/auth/google/poll", { pollId: start.body.pollId });
  assert.equal(poll.status, 401, "reset by Google refused in children mode");
  assert.deepEqual(profiles.kidsOf("mum"), { maxAge: 7 });
}));

// ---------- the ways out ----------

test("forgot the passcode: the account's own password clears it and turns children mode off (next on asks for a new one)", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  const sock = socketOf("mum");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
  const r = await srv.call("POST", "/api/profiles/mum/child-mode/forgot", { password: "mum-pass" }, S);
  assert.deepEqual([r.status, r.body.childMode.on, r.body.childMode.passcodeSet], [200, false, false]);
  assert.deepEqual(sock.at(-1).childMode, null, "every device told");
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7 }, S)).body.passcodeNeeded, true);
  assert.ok(authlog._internals.store.data.events.some((e) => e.type === "child-passcode-reset" && e.via === "password"));
  assert.ok(!JSON.stringify(authlog._internals.store.data.events).includes("mum-pass"), "no secret in the log");
}));

test("forgot the passcode: a Google sign-in of THIS account (intent childmode) clears it — never another account's", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, S);
  G.device = { sub: "g-mum", email: "mum@example.test", name: "Mum" };
  const start = await srv.call("POST", "/api/auth/google/start", { intent: "childmode" }, S);
  assert.equal(start.status, 200);
  let poll;
  for (let i = 0; i < 3 && !(poll && poll.body && poll.body.childReset); i++) poll = await srv.call("POST", "/api/auth/google/poll", { pollId: start.body.pollId }, S);
  assert.equal(poll.body.childReset.profileId, "mum", "a childmode attempt is never a link, never a sign-in");
  assert.equal(poll.body.session, undefined);
  const tok = poll.body.childReset.token;
  const r = await srv.call("POST", "/api/profiles/mum/child-mode/forgot", { googleToken: tok }, S);
  assert.deepEqual([r.status, r.body.childMode.on], [200, false]);
  // single use
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "1357" }, S);
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode/forgot", { googleToken: tok }, S)).status, 401);
}));

test("the admin page: People shows children mode per account; Turn off and Clear passcode, admin only", withServer("closed", async (srv) => {
  await family();
  const S = signIn("mum");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 12, newPasscode: "2468" }, S);
  const people = (await srv.call("GET", "/api/admin/people", null, ADMIN)).body.people;
  const mum = people.find((p) => p.id === "mum");
  assert.deepEqual([mum.childMode.on, mum.childMode.maxAge, mum.childMode.passcodeSet], [true, 12, true]);
  assert.deepEqual(people.find((p) => p.id === "dad").childMode.on, false);
  assert.equal((await srv.call("POST", "/api/admin/profiles/mum/child-mode", { on: false }, ADMIN)).status, 200);
  assert.equal(profiles.kidsOf("mum"), null);
  assert.equal(profiles.childPassSet("mum"), true, "Turn off keeps the passcode");
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 12 }, S);
  assert.equal((await srv.call("POST", "/api/admin/profiles/mum/child-mode", { clearPasscode: true }, ADMIN)).status, 200);
  assert.deepEqual([profiles.kidsOf("mum"), profiles.childPassSet("mum")], [null, false], "Clear passcode turns it off with it");
  assert.equal((await srv.call("POST", "/api/admin/profiles/dad/child-mode", { maxAge: 7 }, ADMIN)).status, 400, "the admin can't turn it on for an account with no passcode");
}));

// ---------- the apps released before children mode ----------

test("older apps: the account reads as a kids profile; their PIN screen takes the account's passcode and lifts only that device's lock", withServer("open", async (srv) => {
  await family();
  const T = { "X-Profile-Token": (await srv.call("POST", "/api/profiles/mum/unlock", { password: "mum-pass" })).body.token };
  assert.equal((await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, T)).status, 200);
  assert.equal(await profiles.verifyChildPass("mum", "2468"), true);
  const wall = (await srv.call("GET", "/api/profiles")).body.find((p) => p.id === "mum");
  assert.deepEqual(wall.kids, { maxAge: 7 }, "the wall badge");
  assert.equal((await srv.call("GET", "/api/kids/status?profile=mum")).body.pinSet, true, "\"a PIN is set\" for that account");
  // the old TV: enters (a lock it keeps itself), leaves with the passcode
  assert.equal((await srv.call("POST", "/api/kids/enter", { profile: "mum" })).status, 200);
  assert.equal((await srv.call("POST", "/api/kids/exit", { profile: "mum", pin: "1111" })).status, 401);
  assert.equal((await srv.call("POST", "/api/kids/exit", { profile: "mum", pin: "2468" })).status, 200);
  assert.deepEqual(profiles.kidsOf("mum"), { maxAge: 7 }, "children mode stays on for the account");
  assert.deepEqual(ids((await srv.call("GET", "/api/library", null, { "X-Profile": "mum" })).body), ["m-all"], "and the account stays filtered");
}));

test("an account in children mode with no passcode (an old kids profile in a house without a PIN) is left only by the admin", withServer("open", async (srv) => {
  await addProfile("noa", { kids: { maxAge: 7 } });
  assert.deepEqual([profiles.kidsOf("noa"), profiles.childPassSet("noa")], [{ maxAge: 7 }, false]);
  assert.deepEqual((await srv.call("POST", "/api/kids/exit", { profile: "noa" })).body.noPasscode, true, "the old route no longer lets it go for free");
  assert.equal((await srv.call("POST", "/api/profiles/noa/child-mode/off", { passcode: "0000" })).status, 403);
  assert.equal((await srv.call("POST", "/api/profiles/noa/child-mode/forgot", { password: "x" })).status, 400, "no password to prove anything with");
  assert.deepEqual(profiles.kidsOf("noa"), { maxAge: 7 });
  assert.equal((await srv.call("POST", "/api/admin/profiles/noa/child-mode", { on: false }, ADMIN)).status, 200);
  assert.equal(profiles.kidsOf("noa"), null);
}));

test("a lock from an EARLIER stretch of children mode never pulls a device back in; an old kids profile's locks stand", withServer("open", async (srv) => {
  await family();
  const token = (await srv.call("POST", "/api/profiles/mum/unlock", { password: "mum-pass" })).body.token;
  const T = { "X-Profile-Token": token };
  // the living-room browser was on mum's account during children mode last week…
  const jar = {};
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7, newPasscode: "2468" }, T, jar);
  const stale = { ...jar };
  assert.ok(stale.aurora_kid);
  // …mum left it from her phone (this browser kept its cookie: it missed the word), and the browser is dad's now
  await srv.call("POST", "/api/profiles/mum/child-mode/off", { passcode: "2468" }, T);
  await new Promise((r) => setTimeout(r, 5));
  // mum turns it on again today, from her phone
  await srv.call("POST", "/api/profiles/mum/child-mode", { maxAge: 7 }, T);
  const dad = await srv.call("GET", "/api/library", null, { "X-Profile": "dad" }, { ...stale });
  assert.deepEqual([ids(dad.body), dad.kids], [LIB.map((m) => m.id), null], "dad's browser is not pulled into mum's children mode");
  const dadTok = (await srv.call("POST", "/api/profiles/dad/unlock", { password: "dad-pass" }, {}, { ...stale })).body.token;
  assert.equal((await srv.call("GET", "/api/profiles/dad/state", null, { "X-Profile-Token": dadTok }, { ...stale })).status, 200, "dad's own routes open");
  // a browser signed in as mum opens on her account again: that void lock does not stand in the way of a new one
  const own = { ...stale };
  assert.equal((await srv.call("POST", "/api/kids/enter", { profile: "mum" }, signIn("mum"), own)).status, 200);
  assert.equal((await srv.call("POST", "/api/profiles/dad/unlock", { password: "dad-pass" }, {}, own)).status, 403, "locked to her account");
  // the void lock is cleared with no passcode (the app does this when told "off")
  const clear = { ...stale };
  assert.equal((await srv.call("POST", "/api/kids/exit", {}, {}, clear)).status, 200);
  assert.equal(clear.aurora_kid, undefined);

  // a profile still carrying the old kids field: its devices' locks stand
  await profiles.setKidsPin("4321");
  await addProfile("noa", { kids: { maxAge: 0 } });
  const oldLock = { aurora_kid: encodeURIComponent("noa.1000") };
  const kid = await srv.call("GET", "/api/library", null, { "X-Profile": "dad" }, oldLock);
  assert.deepEqual([ids(kid.body), kid.kids], [["m-all"], "0"], "the child's tablet stays locked");
  profiles.setChildMode("noa", 0);
  assert.deepEqual(ids((await srv.call("GET", "/api/library", null, {}, oldLock)).body), ["m-all"], "…and after an age change");
}));

// ---------- the copies on a device (the website's half, public/js/offline.js) ----------
test("in Children mode a device shows of its copies what fits, and nothing it knows no age of", async () => {
  const { maySee } = await import("../public/js/offline.js");
  const child = { id: "mum", kids: true, maxAge: 7 };
  const copy = (o) => ({ id: "x", profileId: "mum", ...o });
  assert.equal(maySee(copy({ age: 6 }), child), true);
  assert.equal(maySee(copy({ age: 0 }), { ...child, maxAge: 0 }), true, "from no age on");
  assert.equal(maySee(copy({ age: 16 }), child), false);
  assert.equal(maySee(copy({ age: null }), child), false, "saved before anybody said");
  assert.equal(maySee(copy({ age: 6, profileId: "dad" }), child), false, "somebody else's");
  assert.equal(maySee(copy({ kids: true }), child), true, "saved in Children mode: it had passed then");
  assert.equal(maySee(copy({ age: 18 }), { id: "dad", kids: false }), true);
  assert.equal(maySee(copy({ age: 18 }), null), true);
});
