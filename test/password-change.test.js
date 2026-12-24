// A changed password ends every other device of that person: the website, the TV, the phone, a
// profile with a username and one without, over HTTP and over the socket. The device it was
// changed on goes on. Stores are in memory, over real HTTP and WebSocket.
const { test, beforeEach, after, before } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const express = require("express");
const WebSocket = require("ws");
const until = require("./support/until");

const sessions = require("../src/lib/sessions");
const profiles = require("../src/profiles");
const settings = require("../src/lib/settings");
const realtime = require("../src/realtime");
const push = require("../src/lib/push");
sessions._internals.store.save = () => {};
profiles._internals.store.save = () => {};
settings.save = () => {};

const WEB = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140" };
const TV = { "User-Agent": "okhttp/4.12.0", "X-Aurora-App": "tv", "X-Forwarded-For": "192.168.1.20" };
const PHONE = { "User-Agent": "okhttp/4.12.0", "X-Aurora-App": "phone", "X-Forwarded-For": "192.168.1.21" };

let server;
let port;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use(require("../src/lib/resetgate").middleware);
  app.use(require("../src/routes/auth"));
  app.use(require("../src/routes/profiles"));
  server = http.createServer(app);
  realtime.attach(server);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
});
after(() => { try { realtime.closeAll(null); } catch {} server.closeAllConnections(); server.close(); });

beforeEach(async () => {
  require("../src/routes/auth")._internals.fails.clear();
  settings.data.authMode = "open";
  sessions._internals.store.data = {};
  const { salt, hash } = await profiles._internals.hashPassword("pw-1234");
  const who = (id, more = {}) => ({ id, name: id, avatar: "x", color: "#fff", passwordHash: hash, passwordSalt: salt, ...more });
  profiles._internals.store.data = { profiles: [who("ann", { username: "ann" }), who("bob")], state: {}, pending: [], access: {} };
});

// One device: it keeps the sign-in and the unlock it was given, and sends both with everything.
const device = (id, headers) => {
  const d = { session: null, token: null };
  d.headers = () => ({ ...headers, ...(d.session ? { "X-Session": d.session } : {}), ...(d.token ? { "X-Profile-Token": d.token } : {}) });
  d.ask = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { "Content-Type": "application/json", ...d.headers() }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json().catch(() => ({}))) };
  };
  d.take = (r) => { d.session = r.session || d.session; d.token = r.token || r.profileToken || d.token; return r; };
  d.enter = async (password = "pw-1234") => d.take(await d.ask("POST", `/api/profiles/${id}/unlock`, { password, ...(headers === WEB ? { keep: true } : {}) }));
  d.mine = () => d.ask("GET", `/api/profiles/${id}/child-mode`);
  d.socket = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: d.headers() });
    const heard = [];
    ws.on("message", (m) => heard.push(JSON.parse(String(m))));
    const line = { ws, heard, closed: false, said: (type) => heard.filter((m) => m.type === type).length };
    ws.on("close", () => { line.closed = true; });
    await until(() => line.said("welcome"), "welcome");
    line.id = heard[0].clientId;
    ws.send(JSON.stringify({ type: "hello", profile: id, profileId: id, app: headers["X-Aurora-App"] || "web" }));
    await until(() => (realtime.clients.get(line.id) || {}).profileId === id, "hello");
    return line;
  };
  return d;
};

const change = {
  "the password's own page": (d, id, clientId) => d.ask("POST", `/api/profiles/${id}/password`, { currentPassword: "pw-1234", newPassword: "pw-5678", clientId }),
  "the signed-in route": (d, id, clientId) => d.ask("POST", "/api/auth/password", { currentPassword: "pw-1234", newPassword: "pw-5678", clientId }),
};

for (const mode of ["open", "transition", "closed"]) for (const [name, id] of [["with a username", "ann"], ["without a username", "bob"]]) for (const [way, go] of Object.entries(change)) {
  if (mode === "closed" && id === "bob") continue; // (nobody gets in there without one)
  test(`${mode}, a profile ${name}, ${way}: the other devices are out, this one goes on`, async () => {
    const here = device(id, WEB);
    const others = { laptop: device(id, { ...WEB, "X-Forwarded-For": "192.168.1.30" }), tv: device(id, TV), phone: device(id, PHONE) };
    const enter = (d) => (mode === "closed" ? d.ask("POST", "/api/auth/login", { username: id, password: "pw-1234" }).then(d.take) : d.enter());
    settings.data.authMode = mode;
    await enter(here);
    for (const d of Object.values(others)) { await enter(d); assert.equal((await d.mine()).status, 200); }
    const page = await here.socket();
    const lines = {};
    for (const [n, d] of Object.entries(others)) lines[n] = await d.socket();

    const r = await go(here, id, page.id);
    assert.equal(r.status, 200);
    here.take(r);
    assert.equal((await here.mine()).status, 200, "this device goes on");
    assert.equal(page.said("profile_signed_out"), 0);

    for (const [n, d] of Object.entries(others)) {
      await until(() => lines[n].said("profile_signed_out") === 1, `${n} hears it at once`, 4000);
      const a = await d.mine();
      assert.equal(a.status, 401, `${n} is out`);
      assert.equal(a.signedOut, true, `${n} is told to sign in again, not taken for a visitor`);
      assert.equal((await d.ask("GET", "/api/me")).user, null, n);
      await until(() => lines[n].closed, `the line of ${n} is closed`, 4000);
    }
    assert.equal(page.closed, false);
    for (const l of [page, ...Object.values(lines)]) l.ws.close();
    // …and back in with the new one
    if (mode !== "closed") assert.ok((await others.tv.enter("pw-5678")).token);
  });
}

test("changed on a phone that holds an unlock alone: the phone itself is not put out", async () => {
  const phone = device("bob", PHONE);
  await phone.enter();
  const line = await phone.socket();
  const tv = device("bob", TV);
  await tv.enter();
  const r = await phone.ask("POST", "/api/profiles/bob/password", { currentPassword: "pw-1234", newPassword: "pw-5678" });
  phone.take(r);
  assert.equal((await tv.mine()).signedOut, true);
  assert.equal((await phone.mine()).status, 200);
  assert.equal(line.said("profile_signed_out"), 0);
  assert.equal(line.closed, false);
  line.ws.close();
});

test("notifications: a device that is out hears nothing more, whether it had a sign-in or only an unlock", async () => {
  const at = (n) => `https://fcm.googleapis.com/fcm/send/${n}`;
  const here = device("bob", WEB);
  const tablet = device("bob", { ...WEB, "X-Forwarded-For": "192.168.1.31" });
  await here.enter();
  await tablet.enter();
  tablet.session = null; // (this one chose not to be kept: an unlock is all it has)
  await here.ask("POST", "/api/profiles/bob/push", { endpoint: at("here") });
  await tablet.ask("POST", "/api/profiles/bob/push", { endpoint: at("tablet") });
  assert.equal(push.countFor("bob"), 2);
  await change["the password's own page"](here, "bob");
  assert.equal(push.countFor("bob"), 1);
  push.dropProfile("bob");
});

test("the password taken away: the profile stands open to everybody, so nobody is put out", async () => {
  const here = device("bob", WEB);
  const tv = device("bob", TV);
  await here.enter();
  await tv.enter();
  assert.equal((await here.ask("POST", "/api/profiles/bob/password", { currentPassword: "pw-1234", newPassword: "" })).status, 200);
  assert.equal((await tv.mine()).status, 200);
});

test("a forced new password: a second device let in with the old one meanwhile is told, too", async () => {
  const here = device("ann", WEB);
  const tv = device("ann", TV);
  profiles.setMustReset("ann", true);
  await here.enter();
  await tv.enter();
  const r = await here.ask("POST", "/api/profiles/ann/password", { currentPassword: "pw-1234", newPassword: "pw-5678" });
  assert.equal(r.passwordReset, "done");
  here.take(r);
  assert.equal((await here.mine()).status, 200);
  assert.equal((await tv.mine()).signedOut, true);
});
