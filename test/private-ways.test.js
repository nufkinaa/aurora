// What one person can do or hear that is not theirs, asked of the real routes, the real queue and
// real sockets (private folder, fake download engine, no network: test/support/home.js).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const WebSocket = require("ws");
const home = require("./support/home");
const makeEngine = require("./support/fake-engine");

let H, S, D, base, server, engine, downloads, profiles, sessions, settings, realtime;
let T = Date.now();
const until = async (fn, what) => {
  for (const end = Date.now() + 15000; ; await new Promise((r) => setTimeout(r, 15))) {
    if (fn()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
};
const post = async (url, body, headers = {}) => {
  const r = await fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const get = async (url, headers = {}) => {
  const r = await fetch(base + url, { headers });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const jobOf = (id) => downloads.rawJobs().find((j) => j.id === id);
let n = 0;
const film = (over = {}) => {
  const infoHash = crypto.createHash("sha1").update(`film ${++n}`).digest("hex");
  engine.define(infoHash);
  return { infoHash, fileIdx: 0, type: "movie", imdbId: `tt77${String(n).padStart(5, "0")}`, title: `Private Film ${n}`, year: 2020, quality: "1080p", sizeBytes: 200000, ...over };
};

before(async () => {
  H = home();
  S = H.S;
  downloads = S("media/downloads");
  profiles = S("profiles");
  sessions = S("lib/sessions");
  settings = S("lib/settings");
  realtime = S("realtime");
  const { salt, hash } = await profiles._internals.hashPassword("pw-1234");
  const who = (id, more = {}) => ({ id, name: id, avatar: "x", color: "#fff", ...more });
  profiles._internals.store.data = {
    profiles: [who("dana", { username: "dana", passwordHash: hash, passwordSalt: salt }), who("roni", { username: "roni", passwordHash: hash, passwordSalt: salt }), who("avi", { username: "avi" }), who("noa", { kids: { maxAge: 7 } })],
    state: {}, pending: [], access: {},
  };
  D = downloads._internals;
  engine = makeEngine({ staging: H.staging, fileProgress: S("media/aria2").fileProgress, speed: 1000, people: 3, length: 200000, keepBytes: true });
  D.setEngine(engine);
  D.seams.auto = false;
  D.seams.probe = async () => null;
  D.seams.clock = () => T;
  D.seams.load = () => ({ watching: 0, streams: 0 });
  D.seams.findSources = async () => { throw new Error("no second sources in this test"); };
  const app = require("express")();
  app.use(require("express").json());
  for (const r of ["routes/auth", "routes/api", "routes/profiles", "routes/downloads", "routes/replace", "routes/reports"]) app.use(S(r));
  server = http.createServer(app);
  realtime.attach(server);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); server.closeAllConnections(); });

// ---------- the poster sent along with a download ----------

const landed = async (fields) => {
  const { body } = await post("/api/downloads", fields);
  assert.ok(body.job, JSON.stringify(body));
  await until(() => D.active.has(body.job.id), "the download");
  engine.finish(fields.infoHash);
  T += 1000;
  await D.poll();
  await until(() => ["done", "error"].includes(jobOf(body.job.id).status), "the copy into the library");
  assert.equal(jobOf(body.job.id).status, "done", jobOf(body.job.id).error);
  return path.join(path.dirname(jobOf(body.job.id).destPath), "cover.jpg");
};

test("a download's poster is no way to have the server ask an address of the house and show the answer", async () => {
  let asked = 0;
  const router = http.createServer((req, res) => { asked++; res.end("the router's own page"); });
  await new Promise((r) => router.listen(0, "127.0.0.1", r));
  const cover = await landed(film({ poster: `http://127.0.0.1:${router.address().port}/status` }));
  router.close();
  assert.equal(asked, 0, "nobody asked it");
  assert.equal(fs.existsSync(cover), false, "and nothing of it lies in the library");
});

test("the catalogue's poster is the title's cover, as it was", async () => {
  const poster = "https://image.tmdb.org/t/p/w342/private-ways.jpg";
  const was = global.fetch;
  global.fetch = (url, ...rest) => (String(url) === poster ? Promise.resolve(new Response("a picture")) : was(url, ...rest));
  const cover = await landed(film({ poster }));
  global.fetch = was;
  assert.equal(fs.readFileSync(cover, "utf8"), "a picture");
});

// ---------- a socket and the sign-in it was opened with ----------

// an open tab: { said: what it heard, ask, over: resolves when the server closed it }
const tab = async (sid, id) => {
  const ws = new WebSocket(base.replace("http", "ws"), { headers: sid ? { Cookie: `aurora_session=${sid}` } : {} });
  const said = [];
  ws.on("message", (m) => said.push(JSON.parse(m)));
  const over = new Promise((r) => { ws.once("close", r); setTimeout(r, 4000, "still open").unref(); });
  await until(() => said.some((m) => m.type === "welcome"), "the socket");
  ws.send(JSON.stringify({ type: "hello", profile: id, profileId: id }));
  ws.send(JSON.stringify({ type: "presence" }));
  await until(() => said.some((m) => m.type === "presence_ok"), "its hello");
  return { said, over, ask: (m) => ws.send(JSON.stringify(m)), close: () => ws.close() };
};
const heard = (t, type) => t.said.filter((m) => m.type === type).length;

test("signed out in one tab, the other tabs of that browser hear and do nothing more in that person's name", async () => {
  settings.data.authMode = "closed";
  const browser = sessions.create("dana", { kind: "web" });
  const one = await tab(browser, "dana");
  const phone = await tab(sessions.create("dana", { kind: "phone" }), "dana");
  assert.equal((await post("/api/auth/logout", {}, { Cookie: `aurora_session=${browser}` })).status, 200);

  realtime.tellPerson("dana", { type: "party_invite", by: "avi" });
  realtime.broadcastAll({ type: "download_update", job: { title: "Private Film" } });
  assert.equal(await one.over, 1000, "its socket is closed: it connects again as nobody");
  assert.equal(heard(one, "party_invite"), 0);
  assert.equal(heard(one, "download_update"), 0);
  await until(() => heard(phone, "download_update") === 1, "the phone, which is still signed in");
  assert.equal(heard(phone, "party_invite"), 1);
  phone.close();
});

test("a sign-in taken off the list of devices, or run out, ends what its socket may ask, and its silence too", async () => {
  settings.data.authMode = "closed";
  const [tv, old] = [sessions.create("dana", { kind: "tv" }), sessions.create("dana", { kind: "web" })];
  const [asks, silent] = [await tab(tv, "dana"), await tab(old, "dana")];
  sessions.revoke(tv);
  sessions._internals.store.data[sessions._internals.hash(old)].expiresAt = Date.now() - 1;
  asks.ask({ type: "party_create", item: { id: "x", title: "Private Film" } });
  assert.equal(await asks.over, 1000);
  assert.equal(heard(asks, "party_created"), 0);
  realtime._internals.heartbeat();
  assert.equal(await silent.over, 1000);
});

test("a film whose subtitles are being written is not named on a child's screen", async () => {
  settings.data.authMode = "open";
  const api = S("routes/api")._internals;
  const was = api.mayFor;
  api.mayFor = (kid) => kid && ((item) => item.age <= kid.maxAge); // (the ratings themselves: test/kids.test.js)
  const [child, grown] = [await tab(null, "noa"), await tab(null, "avi")];
  for (const [age, name] of [[18, "Grown Film"], [7, "Family Film"]]) realtime.broadcastAbout({ age }, { type: "subtitle_ocr", status: "started", name });
  realtime.broadcastAbout(null, { type: "subtitle_ocr", status: "started", name: "Gone Film" });
  await until(() => heard(grown, "subtitle_ocr") === 3, "a grown-up's screen");
  assert.deepEqual(child.said.filter((m) => m.type === "subtitle_ocr").map((m) => m.name), ["Family Film"]);
  api.mayFor = was;
  child.close();
  grown.close();
});

// ---------- a download in somebody else's name ----------

test("on a server where faces are picked freely, a download of somebody with a password is theirs to stop", async () => {
  settings.data.authMode = "open";
  const { body: { job } } = await post("/api/downloads", film({ profile: "dana" }));
  await until(() => D.active.has(job.id), "the download");
  const stop = (profile, headers) => post(`/api/downloads/${job.id}/cancel`, { profile }, headers);
  for (const what of ["cancel", "seen", "dismiss"]) assert.equal((await post(`/api/downloads/${job.id}/${what}`, { profile: "dana" })).status, 403, `${what}, by somebody who only knows the name`);
  assert.equal((await stop("avi")).status, 403);
  assert.equal((await post("/api/replace/x/cancel", { profile: "dana" })).body.code, "profile");
  assert.equal(jobOf(job.id).status, "downloading");
  assert.equal((await stop("dana", { "X-Profile-Token": profiles.issueToken("dana") })).status, 200, "the apps send the token with every request");

  const { body: { job: next } } = await post("/api/downloads", film({ profile: "avi" }));
  assert.equal((await post(`/api/downloads/${next.id}/cancel`, { profile: "avi" })).status, 200, "nobody with a password: as it was");
});

// ---------- what a sign-out and a new password end ----------

test("signed out, the unlock this device had opens nothing any more, in another tab or in a kept copy", async () => {
  settings.data.authMode = "open";
  const mine = { "X-Profile-Token": profiles.issueToken("dana") };
  assert.equal((await get("/api/profiles/dana/watch-history", mine)).status, 200);
  // (the phone app lets go of somebody else's sign-in with the unlock of its own person beside it)
  await post("/api/auth/logout", {}, { ...mine, "X-Session": sessions.create("roni", { kind: "phone" }) });
  assert.equal((await get("/api/profiles/dana/watch-history", mine)).status, 200);
  await post("/api/auth/logout", {}, mine);
  assert.equal((await get("/api/profiles/dana/watch-history", mine)).status, 401);
});

test("a new password from Settings ends every other way to a new one: the link that was sent, the code, what the admin was asked", async () => {
  settings.data.authMode = "closed";
  const pwreset = S("lib/pwreset");
  const me = { Cookie: `aurora_session=${sessions.create("roni", { kind: "web" })}` };
  const token = pwreset.issueToken("roni", "email", pwreset.TTL.tokenLong);
  const { code } = pwreset.issueCode("roni");
  const { row } = pwreset.request({ profileId: "roni", note: "somebody else" });
  assert.equal((await post("/api/profiles/roni/password", { currentPassword: "pw-1234", newPassword: "pw-5678" }, me)).status, 200);
  assert.equal((await post("/api/auth/reset/complete", { token, newPassword: "theirs-1" })).status, 410);
  assert.equal(pwreset.redeemCode("roni", code), "none");
  assert.equal(pwreset.decide(row.id, true), null, "and the admin has nothing left to approve");
  assert.equal((await profiles.login("roni", "pw-5678")).ok, true);
});

// ---------- in somebody else's name ----------

test("what somebody has finished is told to nobody else by the titles under an empty search box", async () => {
  settings.data.authMode = "closed";
  fs.mkdirSync(path.join(H.movies, "Harbour Lights (2020)"), { recursive: true });
  fs.writeFileSync(path.join(H.movies, "Harbour Lights (2020)", "Harbour Lights (2020).mp4"), "x");
  const scanner = S("media/scanner");
  scanner.scan();
  profiles.setProgress("dana", scanner.index.movies.find((m) => m.title === "Harbour Lights").id, 5990, 6000);
  const popular = async (who, headers) => (await get(`/api/popular?profile=${who}`, headers)).body.items.map((i) => i.title);
  const as = (id) => ({ Cookie: `aurora_session=${sessions.create(id, { kind: "web" })}` });
  assert.equal((await popular("dana", as("dana"))).includes("Harbour Lights"), false, "she has seen it");
  for (const who of ["dana", "&profile[]=dana"]) assert.equal((await popular(who, as("avi"))).includes("Harbour Lights"), true, "avi, who asks in her name, learns nothing of it");
});

test("where everybody signs in, a socket is called by its own person's name, whatever it says", async () => {
  settings.data.authMode = "closed";
  const avi = await tab(sessions.create("avi", { kind: "web" }), "dana");
  avi.ask({ type: "party_create", item: { id: "x", title: "Private Film" } });
  await until(() => heard(avi, "party_created") === 1, "the party");
  assert.deepEqual(avi.said.find((m) => m.type === "party_created").party.members.map((m) => m.name), ["avi"]);
  avi.close();
});

test("where everybody signs in, a report is of the one who sent it", async () => {
  settings.data.authMode = "closed";
  await post("/api/reports", { text: "it stutters", profile: "dana" }, { Cookie: `aurora_session=${sessions.create("avi", { kind: "web" })}` });
  assert.deepEqual(S("routes/reports").open().filter((r) => r.text === "it stutters").map((r) => [r.by, r.profile]), [["avi", "avi"]]);
});

// ---------- a door that was closed ----------

test("the server closed to people without a sign-in: a tab that was open hears nothing more of anybody", async () => {
  settings.data.authMode = "open";
  const stranger = await tab(null, "avi");
  realtime.tellPerson("avi", { type: "party_invite", by: "dana" });
  await until(() => heard(stranger, "party_invite") === 1, "an invitation, while faces are picked freely");
  settings.data.authMode = "closed";
  realtime.tellPerson("avi", { type: "party_invite", by: "dana" });
  settings.data.authMode = "open";
  realtime.tellPerson("avi", { type: "home_moved" });
  await until(() => heard(stranger, "home_moved") === 1, "what came after");
  assert.equal(heard(stranger, "party_invite"), 1);
  stranger.close();
});

test("somebody the admin has paused is out of the parties and hears no more invitations, on the device that is open too", async () => {
  settings.data.authMode = "closed";
  const avi = await tab(sessions.create("avi", { kind: "web" }), "avi");
  profiles.setLocked("avi", true);
  avi.ask({ type: "party_create", item: { id: "x", title: "Private Film" } });
  const over = await avi.over;
  profiles.setLocked("avi", false);
  assert.equal(over, 1000);
  assert.equal(heard(avi, "party_created"), 0);
});
