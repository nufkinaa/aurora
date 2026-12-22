// "Keep me signed in on this device" (src/lib/authz.js wallSession): what a
// password typed on the website leaves behind on that device, and what ends it.
// Stores are in memory, over real HTTP.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const express = require("express");

const sessions = require("../src/lib/sessions");
const profiles = require("../src/profiles");
const settings = require("../src/lib/settings");
sessions._internals.store.save = () => {};
profiles._internals.store.save = () => {};
settings.save = () => {};

const BROWSER = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140" };
const TV = { "User-Agent": "okhttp/4.9", "X-Aurora-App": "tv" };
const DAY = 24 * 3600 * 1000;

beforeEach(async () => {
  require("../src/routes/auth")._internals.fails.clear();
  settings.data.authMode = "transition";
  sessions._internals.store.data = {};
  const { salt, hash } = await profiles._internals.hashPassword("pw-1234");
  const who = (id, more = {}) => ({ id, name: id, avatar: "x", color: "#fff", passwordHash: hash, passwordSalt: salt, ...more });
  profiles._internals.store.data = { profiles: [who("ann", { username: "ann" }), who("bob"), who("kid", { kids: { maxAge: 7 } })], state: {}, pending: [], access: {} };
});

const run = async (fn) => {
  const app = express();
  app.use(express.json());
  app.use(require("../src/routes/auth"));
  app.use(require("../src/routes/profiles"));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  // a browser: it keeps the cookie it was given (and says how it was given)
  const browser = (headers = BROWSER) => {
    const b = { cookie: null, set: null };
    b.ask = async (method, url, body, more = {}) => {
      const res = await fetch(base + url, {
        method, body: body ? JSON.stringify(body) : undefined,
        headers: { "Content-Type": "application/json", ...headers, ...(b.cookie ? { Cookie: b.cookie } : {}), ...more },
      });
      const set = res.headers.get("set-cookie");
      if (set) { b.set = set; b.cookie = /Max-Age=0/.test(set) ? null : set.split(";")[0]; }
      return { status: res.status, ...(await res.json().catch(() => ({}))) };
    };
    b.unlock = (id, body = {}) => b.ask("POST", `/api/profiles/${id}/unlock`, { password: "pw-1234", ...body });
    b.me = async () => (await b.ask("GET", "/api/me")).user;
    return b;
  };
  try { await fn(browser); } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
};
const rowOf = (id) => Object.values(sessions._internals.store.data).find((r) => r.profileId === id);

test("kept: the next visit is signed in, with or without a username, for 90 days", () => run(async (browser) => {
  for (const id of ["ann", "bob"]) {
    const b = browser();
    const r = await b.unlock(id, { keep: true });
    assert.equal(r.user.profileId, id);
    assert.match(b.set, /Max-Age=7776000/);
    assert.equal((await b.me()).profileId, id);
    assert.ok(rowOf(id).expiresAt - Date.now() > 89 * DAY);
    const back = await b.ask("POST", "/api/auth/profile-token");
    assert.ok(back.token, "and opens its profile with no password");
  }
}));

test("not kept: nothing stays on the device, and whoever was kept there before goes too", () => run(async (browser) => {
  const b = browser();
  const first = await b.unlock("ann", { keep: false });
  assert.ok(first.token, "this tab is in");
  assert.equal(b.cookie, null);
  assert.equal(await b.me(), null);
  await b.unlock("ann", { keep: true });
  await b.unlock("bob", { keep: false });
  assert.equal(await b.me(), null, "a browser is one person's at a time: nothing bob does is ann's");
  assert.equal(rowOf("ann"), undefined);
}));

test("not said (the apps, an old page): as before", () => run(async (browser) => {
  const b = browser();
  assert.ok((await b.unlock("ann")).session);
  assert.match(b.set, /Max-Age=7776000/);
  assert.equal((await browser().unlock("bob")).session, undefined, "no username: no sign-in");
}));

test("a profile in Children mode with no username is not kept", () => run(async (browser) => {
  const b = browser();
  assert.equal((await b.unlock("kid", { keep: true })).session, undefined);
  assert.equal(b.cookie, null);
}));

test("a closed server: not kept means this visit only", () => run(async (browser) => {
  settings.data.authMode = "closed";
  const b = browser();
  const r = await b.ask("POST", "/api/auth/login", { username: "ann", password: "pw-1234", keep: false });
  assert.equal(r.status, 200);
  assert.doesNotMatch(b.set, /Max-Age/, "the cookie goes with the browser");
  assert.ok(rowOf("ann").expiresAt - Date.now() <= DAY / 2);
  assert.equal((await b.ask("GET", "/api/auth/sessions")).sessions[0].visit, true);
  // a later unlock that says nothing does not make it longer
  await b.unlock("ann");
  assert.doesNotMatch(b.set, /Max-Age/);
  assert.equal(rowOf("ann").visit, true);
}));

test("a device kept before the profile had a username does not get into a closed server", () => run(async (browser) => {
  const b = browser();
  await b.unlock("bob", { keep: true });
  settings.data.authMode = "closed";
  assert.equal(await b.me(), null);
}));

test("another face picked on a browser that keeps somebody signed in: what is asked, and what is told, is the picked one's", () => run(async (browser) => {
  const { askerId } = require("../src/lib/authz");
  const b = browser();
  await b.unlock("ann", { keep: true });
  const req = { headers: { cookie: b.cookie } };
  assert.deepEqual([askerId(req, "bob"), askerId(req, "ann"), askerId(req, null), askerId(req, "../x"), askerId({ headers: {} }, "bob")], ["bob", "ann", "ann", "ann", "bob"]);
  settings.data.authMode = "closed";
  assert.equal(askerId(req, "bob"), "ann", "on a closed server the session is the person");
  settings.data.authMode = "transition";
  // the same for its socket
  const rt = require("../src/realtime");
  const told = [];
  const client = (id, profileId, session) => { const ws = { readyState: 1, bufferedAmount: 0, profileId: session, authed: !!session, send: (m) => told.push([id, JSON.parse(m).type]) }; const c = { id, ip: "127.0.0.1", ws }; rt.clients.set(id, c); rt._internals.handleMessage(c, { type: "hello", profile: profileId, profileId }, ws); return c; };
  const one = client("c1", "bob", "ann");
  client("c2", "ann", "ann");
  assert.equal(one.profileId, "bob");
  told.length = 0;
  rt.tellPerson("ann", { type: "for-ann" });
  rt.tellPerson("bob", { type: "for-bob" });
  assert.deepEqual(told, [["c2", "for-ann"], ["c1", "for-bob"]]);
  assert.equal(rt.clientsOfProfile({ id: "ann", name: "ann" }).length, 2, "signing ann out reaches both");
  rt.clients.delete("c1"); rt.clients.delete("c2");
}));

test("changing the password ends it on every other browser; this one and the TV stay", () => run(async (browser) => {
  const [here, laptop, tv] = [browser(), browser(), browser(TV)];
  const mine = await here.unlock("ann", { keep: true });
  await laptop.unlock("ann", { keep: true });
  await tv.unlock("ann");
  const r = await here.ask("POST", "/api/profiles/ann/password", { currentPassword: "pw-1234", newPassword: "pw-5678" }, { "X-Profile-Token": mine.token });
  assert.equal(r.status, 200);
  assert.ok(profiles.tokenValid("ann", r.token), "this device goes on with a fresh unlock");
  assert.equal((await here.me()).profileId, "ann");
  assert.equal(await laptop.me(), null);
  assert.equal((await tv.me()).profileId, "ann");
  // the signed-in route does the same
  await laptop.ask("POST", "/api/auth/login", { username: "ann", password: "pw-5678", keep: true });
  assert.equal((await here.ask("POST", "/api/auth/password", { currentPassword: "pw-5678", newPassword: "pw-9999" })).status, 200);
  assert.equal(await laptop.me(), null);
  assert.equal((await tv.me()).profileId, "ann");
}));

test("signing out, and ending it from the list of devices", () => run(async (browser) => {
  const [here, laptop] = [browser(), browser()];
  await here.unlock("ann", { keep: true });
  await laptop.unlock("ann", { keep: true });
  const other = (await here.ask("GET", "/api/auth/sessions")).sessions.find((s) => !s.current);
  await here.ask("DELETE", `/api/auth/sessions/${other.key}`);
  assert.equal(await laptop.me(), null);
  await here.ask("POST", "/api/auth/logout");
  assert.equal(rowOf("ann"), undefined);
}));
