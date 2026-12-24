// The door, tried the ways people and strangers do try it:
//   - many wrong passwords at once, a name written another way, an IPv6 line's many addresses;
//   - Google: whose sign-in it becomes, on which device, and one that Google's own hiccup
//     must not lose;
//   - a device signed out from the list, or by the admin's new password, is out;
//   - a browser that comes every day stays signed in after its cookie's ninety days.
// Stores are in memory; Google is a stub on lib/googleauth.js's exports (as in auth-round.test.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const crypto = require("crypto");
const express = require("express");
const scrypt = crypto.scrypt;
let held = null; // (a password check that is held in the middle: held(go on))
let slow = null; // (every password check takes its time: slow(go on))
crypto.scrypt = (...a) => { const hold = held || slow; held = null; return hold ? hold(() => scrypt(...a)) : scrypt(...a); };

const config = require("../src/config");
config.ADMIN_PASSWORD = "test-admin-password";
const ADMIN = { "X-Admin-Password": config.ADMIN_PASSWORD };

const sessions = require("../src/lib/sessions");
const profiles = require("../src/profiles");
const settings = require("../src/lib/settings");
const pwreset = require("../src/lib/pwreset");
const authlog = require("../src/lib/authlog");
const saves = []; // what sessions.js asked of its store
sessions._internals.store.save = (opts) => { saves.push(opts || {}); };
for (const s of [profiles, pwreset, authlog]) s._internals.store.save = () => {};
settings.save = () => {};

const limit = require("../src/lib/authlimit");
const realtime = require("../src/realtime");
const resetgate = require("../src/lib/resetgate");
const google = require("../src/lib/googleauth");
const authRouter = require("../src/routes/auth");
const profilesRouter = require("../src/routes/profiles");
const devicepair = require("../src/lib/devicepair");
const { gPolls, gStates, handoffs } = authRouter._internals;

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const WEB = { "User-Agent": CHROME };
const PHONE = { "X-Aurora-App": "phone", "User-Agent": "okhttp/4.12.0" };
const TV = { "X-Aurora-App": "tv", "User-Agent": "okhttp/4.12.0" };
const from = (ip) => ({ "X-Forwarded-For": ip }); // (believed: this machine is a trusted proxy)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- a stub Google ----------
const G = {};
const googlesOwn = { ...google };
google.ids = () => ({ tv: "tv-client", web: "web-client", webSecret: "s" });
google.mockActive = () => false;
google.authUrl = ({ state }) => `https://accounts.example.test/auth?state=${state}`;
google.exchangeCode = async (code) => ({ id_token: `web:${code}` });
google.deviceStart = async () => ({ device_code: "dc", user_code: "ABCD-EFGH", verification_url: "https://example.test/device", expires_in: 900, interval: 0 });
google.devicePoll = async () => {
  if (G.spent) return { error: "invalid_grant" };
  if (!G.yes) return { error: "authorization_pending" };
  G.spent = true; // (a device code is good for one token)
  return { id_token: `tv:${G.yes}` };
};
google.tokenInfo = async (t) => {
  if (G.hiccups > 0) { G.hiccups--; throw new Error("fetch failed"); }
  const [client, sub] = t.split(":");
  return { aud: `${client}-client`, sub };
};

const addProfile = async (id, { password = null, ...more } = {}) => {
  const p = { id, name: id, avatar: "A", color: "#fff", ...more };
  if (password) {
    const { salt, hash } = await profiles._internals.hashPassword(password);
    Object.assign(p, { passwordHash: hash, passwordSalt: salt });
  }
  profiles._internals.store.data.profiles.push(p);
  return p;
};
const reset = () => {
  limit.fails.clear();
  for (const m of [gPolls, gStates, handoffs, realtime.clients]) m.clear();
  sessions._internals.store.data = {};
  profiles._internals.store.data = { profiles: [], state: {}, pending: [], access: {} };
  pwreset._internals.store.data = { tokens: {}, codes: {}, requests: [] };
  authlog._internals.store.data = { events: [] };
  saves.length = 0;
  Object.assign(G, { yes: null, spent: false, hiccups: 0 });
};

// a private server with the real routers. `fn(call)`
const withServer = async (mode, fn) => {
  reset();
  settings.data.authMode = mode;
  const app = express();
  app.use(express.json());
  app.use(resetgate.middleware);
  app.use(authRouter);
  app.use(profilesRouter);
  app.get("/api/library", (req, res) => res.json({ served: true }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const call = async (method, url, body, headers = {}, opts = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method, redirect: "manual", ...opts,
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, body: json, text, location: res.headers.get("location"), cookies: res.headers.getSetCookie() };
  };
  try { await fn(call); } finally {
    await new Promise((r) => { server.closeAllConnections(); server.close(r); });
    reset();
    settings.data.authMode = "open";
  }
};
const cookieOf = (r) => r.cookies.map((c) => c.split(";")[0]).join("; ");
const count = (rs, status) => rs.filter((r) => r.status === status).length;

// Screens of a profile that are open: { name: how often it was told that it is signed out }
const listen = (profileId, apps) => {
  const heard = {};
  realtime.clients.clear();
  for (const [id, app] of Object.entries(apps)) {
    heard[id] = 0;
    realtime.clients.set(id, { id, app, profileId, ws: { readyState: 1, profileId, send: (m) => { if (JSON.parse(m).type === "profile_signed_out") heard[id]++; }, close() {} } });
  }
  return heard;
};

// ---------- guessing ----------

test("forty wrong passwords sent at once are ten guesses, not forty: sign-in, the wall's unlock, a password change", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    // (the test's scrypt is instant; the real one takes 78 ms)
    const real = { login: profiles.login, unlock: profiles.unlock, setPassword: profiles.setPassword };
    for (const k of Object.keys(real)) profiles[k] = async (...a) => { await sleep(150); return real[k](...a); };
    try {
      const all = (fn) => Promise.all(Array.from({ length: 40 }, (_, i) => fn(`guess-${i}`)));
      const logins = await all((password) => call("POST", "/api/auth/login", { username: "dan", password }));
      assert.deepEqual([count(logins, 401), count(logins, 429)], [10, 30], "sign-in");

      limit.fails.clear();
      const unlocks = await all((password) => call("POST", "/api/profiles/p-dan/unlock", { password }));
      assert.deepEqual([count(unlocks, 401), count(unlocks, 429)], [10, 30], "unlock");

      limit.fails.clear();
      const S = { "X-Session": sessions.create("p-dan", { kind: "tv" }) };
      const changes = await all((currentPassword) => call("POST", "/api/auth/password", { currentPassword, newPassword: "his-now" }, S));
      assert.deepEqual([count(changes, 401), count(changes, 429)], [10, 30], "password change");
    } finally { Object.assign(profiles, real); }
  });
});

test("a flood of sign-ins from everywhere is checked a few at a time: the rest of the server keeps its threads", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    let out = 0;
    let most = 0;
    slow = (go) => { most = Math.max(most, ++out); setTimeout(() => { out--; go(); }, 15); };
    try {
      const said = await Promise.all(Array.from({ length: 60 }, (_, i) => call("POST", "/api/auth/login", { username: `nobody${i}`, password: "x" }, from(`203.0.113.${i + 1}`))));
      assert.equal(count(said, 401), 60);
      assert.ok(most <= 4, `${most} at once`);
      assert.equal((await call("POST", "/api/auth/login", { username: "dan", password: "dans-pass" }, from("198.51.100.7"))).status, 200);
      // more than can wait: told to try again, and the next one after that is served
      const many = await Promise.all(Array.from({ length: 260 }, (_, i) => call("POST", "/api/auth/login", { username: `nobody${i}`, password: "x" }, from(`203.0.114.${i % 250}`))));
      assert.ok(count(many, 503) > 0 && count(many, 401) >= 200, `${count(many, 401)} answered, ${count(many, 503)} sent away`);
      assert.equal((await call("POST", "/api/auth/login", { username: "dan", password: "dans-pass" }, from("198.51.100.7"))).status, 200);
    } finally { slow = null; }
  });
});

test("a right password costs no try, and nor does a check that failed by itself", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    for (let i = 0; i < 15; i++) assert.equal((await call("POST", "/api/auth/login", { username: "dan", password: "dans-pass" })).status, 200);
    const real = profiles.login;
    profiles.login = async () => { throw new Error("scrypt: out of memory"); };
    try { for (let i = 0; i < 15; i++) assert.equal((await call("POST", "/api/auth/login", { username: "dan", password: "x" })).status, 500); } finally { profiles.login = real; }
    assert.equal((await call("POST", "/api/auth/login", { username: "dan", password: "dans-pass" })).status, 200);
  });
});

test("one person is one count, however the name is written", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-dan", { username: "dan", email: "dan@example.test", password: "dans-pass" });
    const names = ["dan", "Dan", "dan!", "d a n", "(dan)", "d,an", "dan@example.test", "DAN@example.test", "@dan", "da/n", "dan?", "*dan"];
    const said = [];
    // (each from an address of its own, or the address would be stopped)
    for (const [i, username] of names.entries()) said.push((await call("POST", "/api/auth/login", { username, password: `guess-${i}` }, from(`203.0.113.${i + 1}`))).status);
    assert.deepEqual(said, [...Array(10).fill(401), 429, 429]);
  });
});

test("a stranger's wrong tries at a person do not keep her out where she has got in before", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    const home = "2001:db8:5:6:1::7"; // (his line at home, IPv6: another address of it every day)
    const login = (password, ip) => call("POST", "/api/auth/login", { username: "dan", password }, from(ip)).then((r) => r.status);
    assert.equal(await login("dans-pass", home), 200);
    for (let i = 0; i < 12; i++) await login(`guess-${i}`, `203.0.113.${i + 1}`);
    assert.equal(await login("dans-pass", "203.0.113.99"), 429, "from anywhere else the person's own count holds");
    assert.equal(await login("dans-pass", "2001:db8:5:6:2::9"), 200, "at home he gets in");
    // guessing from there is as slow as from any address
    const said = [];
    for (let i = 0; i < 12; i++) said.push(await login(`guess-${i}`, home));
    assert.deepEqual(said, [...Array(10).fill(401), 429, 429]);
    // a try that was wrong makes no address his
    assert.equal(await login("dans-pass", "203.0.113.1"), 429);
  });
});

test("the same on the wall, for a password change and for a forgotten password", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    const home = "198.51.100.7";
    const unlock = (password, ip) => call("POST", "/api/profiles/p-dan/unlock", { password }, from(ip));
    const { session } = (await unlock("dans-pass", home)).body;
    for (let i = 0; i < 12; i++) await unlock(`guess-${i}`, `203.0.113.${i + 1}`);
    assert.equal((await unlock("dans-pass", "203.0.113.99")).status, 429);
    assert.equal((await unlock("dans-pass", home)).status, 200, "the wall");
    const change = { currentPassword: "dans-pass", newPassword: "dans-pass-2" };
    assert.equal((await call("POST", "/api/auth/password", change, { ...from(home), "X-Session": session })).status, 200, "a password change");

    const code = (ip, c) => call("POST", "/api/auth/reset/code", { identifier: "dan", code: c }, from(ip)).then((r) => r.status);
    for (let i = 0; i < 6; i++) await code(`203.0.113.${i + 1}`, "AAAA-AAAA");
    const given = pwreset.issueCode("p-dan").code;
    assert.equal(await code("203.0.113.99", given), 429);
    assert.equal((await call("POST", "/api/auth/reset/request", { identifier: "dan" }, from(home))).status, 200, "asking for a new password");
    assert.equal(await code(home, given), 200, "the code the admin gave him");
  });
});

test("how the wait comes does not tell a name that exists from one that does not", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-dan", { username: "dan", email: "dan@example.test", password: "dans-pass" });
    const tries = async (names) => {
      const said = [];
      for (const [i, username] of names.entries()) said.push((await call("POST", "/api/auth/login", { username, password: "x" }, from(`203.0.113.${i + 1}`))).status);
      limit.fails.clear();
      return said;
    };
    const ways = (n) => [...Array(10).fill(n), `${n}!`, n.toUpperCase(), ` ${n[0]} ${n.slice(1)}`];
    assert.deepEqual(await tries(ways("dan")), await tries(ways("zed")));
    assert.deepEqual(await tries(ways("dan@example.test").slice(0, 12)), await tries(ways("zed@example.test").slice(0, 12)));
  });
});

test("a field that is no word at all is refused, and nothing is thrown that nobody catches", async () => {
  await withServer("closed", async (call) => {
    const wild = [];
    const heard = (e) => wild.push(String(e && e.message));
    process.on("unhandledRejection", heard);
    try {
      const odd = { toString: 1, valueOf: 1 };
      const quick = { signal: AbortSignal.timeout(5000) };
      for (const [route, body] of [["login", { username: odd, password: "x" }], ["signup", { username: odd, password: "abcdefgh1" }], ["device/poll", { code: odd }], ["reset/complete", { token: [odd], newPassword: "abcdefgh1" }], ["reset/request", { identifier: odd }]]) {
        assert.equal((await call("POST", `/api/auth/${route}`, body, {}, quick)).status, 400, route);
      }
      assert.equal((await call("GET", "/api/auth/google/web-callback?state[toString]=1&code=x", null, {}, quick)).status, 400);
      await sleep(20);
      assert.deepEqual(wild, []);
    } finally { process.off("unhandledRejection", heard); }
  });
});

test("an IPv6 line is one address, not 2^64; the home network's devices stay apart", async () => {
  await withServer("closed", async (call) => {
    const guess = async (ip, i) => (await call("POST", "/api/auth/login", { username: `nobody${i}`, password: "x" }, from(ip))).status;
    const said = [];
    for (let i = 0; i < 12; i++) said.push(await guess(`2001:db8:5:6:${i + 1}::${i + 7}`, i));
    assert.deepEqual(said, [...Array(10).fill(401), 429, 429]);
    assert.equal(await guess("2001:db8:5:7::1", 50), 401, "the neighbour's line");
    for (let i = 0; i < 12; i++) await guess("fd00::1", 100 + i);
    assert.equal(await guess("fd00::1", 200), 429);
    assert.equal(await guess("fd00::2", 201), 401, "another device at home");
  });
});

// ---------- Google ----------

test("Google's way back never prints what the address says into the page", async () => {
  await withServer("open", async (call) => {
    const r = await call("GET", `/api/auth/google/web-callback?state=${encodeURIComponent("</script><script>alert(document.domain)</script>")}`);
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.text, /alert\(/);
    assert.equal(r.text.match(/<\/?script/g).length, 2, "one script, the page's own");
    assert.match(r.text, /has ended/);
  });
});

test("the phone app's Google sign-in is the phone's, not the browser window's that Google was opened in", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-ana", { username: "ana", password: "ana-pass", googleSub: "g-ana" });
    google.mockActive = () => true;
    try {
      const verifier = crypto.randomBytes(32).toString("base64url");
      const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      // (the tab is Chrome; the app itself trades the code)
      const start = await call("GET", `/api/auth/google/app-start?challenge=${challenge}`, null, WEB);
      const back = await call("GET", `/api/auth/google/web-callback?code=g-ana&state=${new URL(start.location).searchParams.get("state")}`, null, WEB);
      assert.equal(sessions.listFor("p-ana").length, 0, "nobody has collected it yet: no sign-in lies about");
      const app = (await call("POST", "/api/auth/google/app-finish", { code: back.location.split("code=")[1], verifier }, PHONE)).body;
      assert.equal(sessions.listFor("p-ana")[0].kind, "phone");
      assert.equal((await call("GET", "/api/me", null, { ...PHONE, "X-Session": app.session })).body.user?.id, "p-ana");
    } finally { google.mockActive = () => false; }
  });
});

test("the TV's Google code: the poll that finds the yes brings it, and a hiccup at Google does not lose it", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-ana", { username: "ana", password: "ana-pass", googleSub: "g-ana" });
    const { pollId } = (await call("POST", "/api/auth/google/start", {}, TV)).body;
    // (each when Google may be asked again: five seconds later)
    const poll = async () => { gPolls.get(pollId).lastPoll = 0; return (await call("POST", "/api/auth/google/poll", { pollId }, TV)).body; };
    assert.deepEqual(await poll(), { pending: true });
    Object.assign(G, { yes: "g-ana", hiccups: 1 });
    assert.deepEqual(await poll(), { pending: true }, "Google said yes, but its token could not be checked just now");
    const r = await poll();
    assert.equal(r.user?.id, "p-ana", JSON.stringify(r));
    assert.equal(sessions.get(r.session).profileId, "p-ana");
  });
});

test("a TV that hung up while Google was asked gets its sign-in at the next poll", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-ana", { username: "ana", googleSub: "g-ana", password: "ana-pass" });
    const { pollId } = (await call("POST", "/api/auth/google/start", {}, TV)).body;
    G.yes = "g-ana";
    const real = google.tokenInfo;
    const gone = new AbortController();
    google.tokenInfo = async (t) => { gone.abort(); await sleep(200); return real(t); };
    try {
      await assert.rejects(call("POST", "/api/auth/google/poll", { pollId }, TV, { signal: gone.signal }));
      await sleep(400);
    } finally { google.tokenInfo = real; }
    const r = await call("POST", "/api/auth/google/poll", { pollId }, TV);
    assert.equal(r.body.user?.id, "p-ana", JSON.stringify(r.body));
  });
});

test("one address cannot use up everybody's Google sign-ins on the website", async () => {
  await withServer("closed", async (call) => {
    google.mockActive = () => true;
    try {
      const said = [];
      for (let i = 0; i < 40; i++) said.push(await call("GET", "/api/auth/google/web-start", null, WEB));
      assert.deepEqual([count(said, 302), count(said, 429)], [30, 10]);
    } finally { google.mockActive = () => false; }
  });
});

test("asking for a profile with Google's code, in a browser that keeps somebody else signed in, is not taken for 'Connect Google'", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-ana", { username: "ana", password: "ana-pass" });
    const ana = await call("POST", "/api/auth/login", { username: "ana", password: "ana-pass" }, WEB);
    const browser = { ...WEB, Cookie: cookieOf(ana) };
    const go = async (body) => {
      Object.assign(G, { yes: "g-new", spent: false });
      const { pollId } = (await call("POST", "/api/auth/google/start", body, browser)).body;
      return (await call("POST", "/api/auth/google/poll", { pollId }, browser)).body;
    };
    assert.deepEqual(await go({ intent: "signup" }), { ok: true, signup: { email: null, name: null } });
    assert.deepEqual(await go({}), { ok: true, linkable: true }, "the website's 'Connect Google'");
    assert.deepEqual(await go({ intent: "signin" }), { ok: true, linkable: true }, "the phone's");
  });
});

test("Google in trouble while the TV waits for its code is no refusal", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-ana", { username: "ana", password: "ana-pass", googleSub: "g-ana" });
    const upstream = require("../src/lib/upstream");
    const [stub, real] = [google.devicePoll, upstream.fetch];
    const says = [[500, { error: "internal_failure" }], [428, { error: "authorization_pending" }], [200, { id_token: "tv:g-ana" }]];
    google.devicePoll = googlesOwn.devicePoll;
    upstream.fetch = async () => { const [status, body] = says.shift(); return new Response(JSON.stringify(body), { status }); };
    try {
      const { pollId } = (await call("POST", "/api/auth/google/start", {}, TV)).body;
      const poll = async () => { gPolls.get(pollId).lastPoll = 0; return (await call("POST", "/api/auth/google/poll", { pollId }, TV)).body; };
      assert.deepEqual(await poll(), { pending: true }, "Google's own fault");
      assert.deepEqual(await poll(), { pending: true });
      assert.equal((await poll()).user?.id, "p-ana");
    } finally { google.devicePoll = stub; upstream.fetch = real; }
  });
});

test("'Connect Google' in a tab whose sign-in has ended says so, and signs nobody in", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-ana", { username: "ana", password: "ana-pass", googleSub: "g-ana" });
    google.mockActive = () => true;
    try {
      for (const code of ["g-new", "g-ana"]) {
        const start = await call("GET", "/api/auth/google/web-start?intent=link", null, WEB);
        const back = await call("GET", `/api/auth/google/web-callback?code=${code}&state=${new URL(start.location).searchParams.get("state")}`, null, WEB);
        const r = await call("POST", "/api/auth/google/web-finish", { state: /var s="([^"]*)"/.exec(back.text)[1] }, WEB);
        assert.deepEqual([r.status, r.body.error, r.cookies.length], [401, "Sign in first.", 0]);
      }
      assert.equal(sessions.listFor("p-ana").length, 0);
    } finally { google.mockActive = () => false; }
  });
});

// ---------- signed out means out ----------

test("a TV signed out from the list of devices is out, on a server where faces are picked freely too", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    const phone = (await call("POST", "/api/auth/login", { username: "dan", password: "dans-pass" }, PHONE)).body;
    const tv = (await call("POST", "/api/auth/login", { username: "dan", password: "dans-pass" }, TV)).body;
    const again = (await call("POST", "/api/auth/profile-token", {}, { ...TV, "X-Session": tv.session })).body;
    const asTv = (token) => ({ ...TV, "X-Session": tv.session, "X-Profile-Token": token });
    const asPhone = { ...PHONE, "X-Session": phone.session, "X-Profile-Token": phone.profileToken };
    for (const t of [tv.profileToken, again.token]) assert.equal((await call("GET", "/api/profiles/p-dan/state", null, asTv(t))).status, 200);
    const heard = [];
    realtime.clients.set("tv", { id: "tv", app: "tv", profile: "p-dan", profileId: "p-dan", ws: { readyState: 1, profileId: "p-dan", authed: true, send: (m) => heard.push(JSON.parse(m).type), close() {} } });

    const row = (await call("GET", "/api/auth/sessions", null, asPhone)).body.sessions.find((s) => !s.current);
    assert.equal((await call("DELETE", `/api/auth/sessions/${row.key}`, null, asPhone)).status, 200);

    assert.deepEqual(heard, ["profile_signed_out"], "its screen is told, not left standing");
    for (const t of [tv.profileToken, again.token]) {
      assert.equal((await call("GET", "/api/profiles/p-dan/state", null, asTv(t))).status, 401);
      const lib = await call("GET", "/api/library", null, asTv(t));
      assert.deepEqual([lib.status, lib.body.signedOut], [401, true]);
    }
    assert.equal((await call("GET", "/api/profiles/p-dan/state", null, asPhone)).status, 200, "the phone that did it goes on");
  });
});

test("the admin's new password puts every device out, also where faces are picked freely", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    const tv = (await call("POST", "/api/auth/login", { username: "dan", password: "dans-pass" }, TV)).body;
    assert.equal((await call("POST", "/api/admin/signin/p-dan/password", { newPassword: "new-pass" }, ADMIN)).status, 200);
    for (const h of [{ "X-Session": tv.session }, { "X-Profile-Token": tv.profileToken }]) {
      const r = await call("GET", "/api/library", null, { ...TV, ...h });
      assert.deepEqual([r.status, r.body.signedOut], [401, true]);
    }
    assert.equal((await call("POST", "/api/auth/login", { username: "dan", password: "new-pass" }, TV)).status, 200);
  });
});

test("'Sign out everywhere else' reaches a TV that was asleep, on a server where faces are picked freely too", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    await addProfile("p-mia", { password: "mias-pass" }); // (no sign-in of her own: an app holds an unlock token, no more)
    for (const id of ["p-dan", "p-mia"]) {
      const open = async (app) => { const r = (await call("POST", `/api/profiles/${id}/unlock`, { password: `${id.slice(2)}s-pass` }, app)).body; return { ...app, "X-Profile-Token": r.token, ...(r.session ? { "X-Session": r.session } : {}) }; };
      const [phone, tv] = [await open(PHONE), await open(TV)];
      const r = await call("POST", `/api/profiles/${id}/signout-everywhere`, {}, phone);
      assert.equal(r.status, 200);
      const lib = await call("GET", "/api/library", null, tv);
      assert.deepEqual([lib.status, lib.body.signedOut], [401, true], `${id}: its next question tells the TV`);
      // the phone goes on, and what it asked a moment ago with the token before is no sign-out
      assert.equal((await call("GET", "/api/library", null, phone)).status, 200);
      assert.equal((await call("GET", `/api/profiles/${id}/state`, null, { ...phone, "X-Profile-Token": r.body.token })).status, 200);
    }
  });
});

test("a new password without the old one ('I forgot it', a reset): every other device is out, and hears it", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    const login = async (app, more) => (await call("POST", "/api/auth/login", { username: "dan", password: "dans-pass", ...more }, app)).body;
    const ways = {
      forgot: async () => { const me = await login(PHONE); return () => call("POST", "/api/auth/password", { newPassword: "dans-pass", signOutOthers: true }, { ...PHONE, "X-Session": me.session, "X-Profile-Token": me.profileToken }); },
      reset: async () => () => call("POST", "/api/auth/reset/complete", { token: pwreset.issueToken("p-dan", "google"), newPassword: "dans-pass" }, PHONE),
    };
    for (const [way, begin] of Object.entries(ways)) {
      const tv = await login(TV);
      // a tab that is not to keep him: all it has is its unlock
      const tab = (await call("POST", "/api/profiles/p-dan/unlock", { password: "dans-pass", keep: false }, WEB)).body;
      const change = await begin();
      const heard = listen("p-dan", { tv: "tv", tab: "web" });
      assert.equal((await change()).status, 200, way);
      assert.deepEqual(heard, { tv: 1, tab: 1 }, `${way}: told`);
      for (const h of [{ ...TV, "X-Session": tv.session, "X-Profile-Token": tv.profileToken }, { ...WEB, "X-Profile-Token": tab.token }]) {
        const lib = await call("GET", "/api/library", null, h);
        assert.deepEqual([lib.status, lib.body.signedOut], [401, true], way);
      }
    }
  });
});

test("a changed password: the other browsers and the TV hear that they ask for it now, whichever device changed it", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    const change = { currentPassword: "dans-pass", newPassword: "dans-pass" };
    for (const [app, path] of [[PHONE, "/api/profiles/p-dan/password"], [WEB, "/api/profiles/p-dan/password"], [WEB, "/api/auth/password"]]) {
      const me = (await call("POST", "/api/auth/login", { username: "dan", password: "dans-pass" }, app)).body;
      const heard = listen("p-dan", { laptop: "web", tv: "tv" });
      assert.equal((await call("POST", path, change, { ...app, "X-Session": me.session })).status, 200);
      assert.deepEqual(heard, { laptop: 1, tv: 1 }, `${app["X-Aurora-App"] || "browser"} ${path}`);
    }
    // a tab that holds an unlock and no more would put itself out, unless it says which it is
    const token = (await call("POST", "/api/profiles/p-dan/unlock", { password: "dans-pass", keep: false }, WEB)).body.token;
    const heard = listen("p-dan", { laptop: "web" });
    const next = (await call("POST", "/api/profiles/p-dan/password", change, { ...WEB, "X-Profile-Token": token })).body.token;
    assert.deepEqual(heard, { laptop: 0 });
    await call("POST", "/api/profiles/p-dan/password", { ...change, clientId: "me" }, { ...WEB, "X-Profile-Token": next });
    assert.deepEqual(heard, { laptop: 1 });
  });
});

test("the old password, sent while a new one is being saved, opens nothing after it", async () => {
  await withServer("open", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    const ways = [
      () => call("POST", "/api/auth/login", { username: "dan", password: "dans-pass" }, TV),
      () => call("POST", "/api/profiles/p-dan/unlock", { password: "dans-pass" }, TV),
    ];
    for (const way of ways) {
      await profiles.adminSetPassword("p-dan", "dans-pass");
      // (the check has begun and has the old password's hash in hand when the new one is there)
      const looking = new Promise((r) => { held = r; });
      const late = way();
      const goOn = await looking;
      assert.equal((await call("POST", "/api/admin/signin/p-dan/password", { newPassword: "dans-next" }, ADMIN)).status, 200);
      goOn();
      assert.equal((await late).status, 401);
      assert.equal(sessions.listFor("p-dan").length, 0);
    }
  });
});

test("signing in on a browser that is signed in leaves one device in the list, not two", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass", googleSub: "g-dan" });
    const login = { username: "dan", password: "dans-pass" };
    const first = await call("POST", "/api/auth/login", login, WEB);
    const second = await call("POST", "/api/auth/login", login, { ...WEB, Cookie: cookieOf(first) });
    assert.deepEqual(sessions.listFor("p-dan").map((s) => s.key), [sessions._internals.hash(second.body.session)]);
    // a TV's own cookie is no sign of what it holds (its sign-in is the X-Session)
    const tv = await call("POST", "/api/auth/login", login, TV);
    await call("POST", "/api/auth/login", login, { ...TV, Cookie: cookieOf(tv) });
    assert.equal(sessions.listFor("p-dan").length, 3);
  });
});

// ---------- staying in ----------

test("the browser of somebody who comes every day is given its cookie again, before the ninety days are over", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    const signin = (keep) => call("POST", "/api/auth/login", { username: "dan", password: "dans-pass", keep }, WEB);
    const older = (r, days) => { sessions._internals.store.data[sessions._internals.hash(r.body.session)].createdAt -= days * 24 * 3600 * 1000; };
    const me = async (headers) => { const r = await call("GET", "/api/me", null, { ...WEB, ...headers }); assert.equal(r.body.user?.id, "p-dan"); return r.cookies; };

    const kept = await signin(true);
    const Cookie = cookieOf(kept);
    assert.deepEqual(await me({ Cookie }), [], "fresh: nothing to do");
    older(kept, 8);
    const again = await me({ Cookie });
    assert.equal(again.length, 1);
    assert.ok(again[0].startsWith(`${Cookie};`), "the same sign-in");
    assert.match(again[0], /; Max-Age=7776000/);
    assert.match(again[0], /; HttpOnly/);
    assert.deepEqual(await me({ Cookie }), [], "not at every question");

    const visit = await signin(false);
    older(visit, 0.1);
    assert.deepEqual(await me({ Cookie: cookieOf(visit) }), [], "'not on this device' stays so");
    older(kept, 90);
    assert.deepEqual(await me({ "X-Session": kept.body.session }), [], "an app keeps no cookie");
  });
});

test("a device's 'still here' may wait for its write; a sign-in and a sign-out do not", () => {
  reset();
  const sid = sessions.create("p-dan");
  assert.deepEqual(saves.splice(0), [{}]);
  sessions._internals.store.data[sessions._internals.hash(sid)].lastSeenAt -= 10 * 60 * 1000;
  sessions.get(sid);
  assert.deepEqual(saves.splice(0), [{ within: 5 * 60 * 1000 }]);
  sessions.revoke(sid);
  assert.deepEqual(saves.splice(0), [{}]);
});

// ---------- pairing ----------

test("a TV that is asking when the phone says yes has its answer from that question; one that hung up spends nothing", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass" });
    const phone = (await call("POST", "/api/auth/login", { username: "dan", password: "dans-pass" }, PHONE)).body;
    const pair = (await call("POST", "/api/auth/device/start", {}, TV)).body;
    const ask = (opts) => call("POST", "/api/auth/device/poll", { code: pair.code, secret: pair.secret }, TV, opts);
    assert.deepEqual((await ask()).body, { pending: true });
    assert.equal((await call("POST", "/api/auth/device/poll", { code: pair.code, secret: "no" }, TV)).status, 410);

    // (the phone says yes the moment the server holds a question, however slow this machine is)
    const waiting = devicepair._internals.pairs.get(pair.code).waiting;
    const held = async (n) => { while (waiting.length < n) await sleep(5); };
    const gone = new AbortController();
    const first = ask({ signal: gone.signal });
    await held(1);
    gone.abort();
    await assert.rejects(first);
    const second = ask();
    await held(2);
    assert.equal(devicepair.approve(pair.code, sessions.get(phone.session).profileId).ok, true);
    const got = await second;
    assert.equal(got.body.user?.id, "p-dan", JSON.stringify(got.body));
    assert.equal(sessions.listFor("p-dan").length, 2, "the phone and the TV: nobody was signed in for the one that hung up");
  });
});

// ---------- the rest ----------

test("a profile that is gone asks the admin for nothing", async () => {
  await withServer("closed", async (call) => {
    for (const id of ["p-dan", "p-ana"]) await addProfile(id, { username: id.slice(2), password: "some-pass" });
    for (const identifier of ["dan", "ana"]) assert.equal((await call("POST", "/api/auth/reset/request", { identifier })).status, 200);
    assert.equal(pwreset.pendingForAdmin().length, 2);
    profiles._internals.store.data.profiles = profiles._internals.store.data.profiles.filter((p) => p.id !== "p-dan");
    assert.deepEqual(pwreset.pendingForAdmin().map((r) => r.profileId), ["p-ana"]);
  });
});

test("the admin asked for a new password: a reset does not take the old one again, and is not spent on it", async () => {
  await withServer("closed", async (call) => {
    await addProfile("p-dan", { username: "dan", password: "dans-pass", mustReset: true });
    const token = pwreset.issueToken("p-dan", "admin");
    const save = (newPassword) => call("POST", "/api/auth/reset/complete", { token, newPassword }, PHONE);
    const same = await save("dans-pass");
    assert.deepEqual([same.status, same.body.code, same.body.field], [400, "same", "newPassword"]);
    assert.equal((await save("dans-next")).status, 200);
    assert.equal((await save("dans-more")).status, 410, "once");
    // (nobody asked for a new one: the old one is his to keep)
    const again = pwreset.issueToken("p-dan", "admin");
    assert.equal((await call("POST", "/api/auth/reset/complete", { token: again, newPassword: "dans-next" }, PHONE)).status, 200);
  });
});

test("an email from 'אורורה' has a header that every mail server takes", () => {
  const { message } = require("../src/lib/mailer")._internals;
  const fromOf = (from) => /^From: (.*)$/m.exec(message({ from, to: "dan@example.test", subject: "x", text: "y" }))[1].trim();
  assert.equal(fromOf("אורורה <no-reply@example.test>"), `=?UTF-8?B?${Buffer.from("אורורה").toString("base64")}?= <no-reply@example.test>`);
  assert.equal(fromOf('"אורורה בבית" <no-reply@example.test>'), `=?UTF-8?B?${Buffer.from("אורורה בבית").toString("base64")}?= <no-reply@example.test>`);
  for (const plain of ["Aurora <no-reply@example.test>", "no-reply@example.test"]) assert.equal(fromOf(plain), plain);
});

test("asking for a profile: what is wrong is said without naming whoever runs the server", async () => {
  const was = config.ADMIN_NAME;
  config.ADMIN_NAME = "Zelda";
  const full = () => { profiles._internals.store.data.pending = Array.from({ length: 40 }, (_, i) => ({ id: `r${i}`, name: `r${i}` })); };
  const wall = (more) => ["POST", "/api/profiles", { name: "Newcomer", realName: "New Comer", password: "a-long-pass", ...more }];
  const door = (more) => ["POST", "/api/auth/signup", { name: "Newcomer", username: "newcomer", password: "a-long-pass", ...more }];
  try {
    for (const mode of ["open", "transition", "closed"]) {
      for (const [what, ask, crowd] of [["no real name", wall({ realName: "" })], ["no name", wall({ name: "" })], ["a full list", wall(), true], ["no name", door({ name: "" })], ["a full list", door(), true]]) {
        await withServer(mode, async (call) => {
          if (crowd) full();
          const r = await call(...ask);
          assert.ok([400, 401].includes(r.status), `${mode} ${ask[1]} ${what}: ${r.status}`);
          assert.ok(r.body.error, "it says what is wrong");
          assert.doesNotMatch(r.text, /Zelda/, `${mode} ${ask[1]} ${what}`);
        });
      }
    }
  } finally { config.ADMIN_NAME = was; }
});
