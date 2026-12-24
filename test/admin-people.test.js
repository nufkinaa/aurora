// What the admin does about a person or an address really happens to them: the real
// routes, with sockets as realtime keeps them.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const H = require("./support/home")({ adminPassword: "pw" });

const realtime = H.S("realtime");
const profiles = H.S("profiles");
let base;
before(async () => {
  base = await H.listen("routes/admin", "routes/admin-overview");
  profiles._internals.store.data.profiles.push({ id: "p-ann", name: "Ann" }, { id: "p-bob", name: "Bob" });
});
const post = async (url, body) => {
  const r = await fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json", "X-Admin-Password": "pw" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const screen = (id, { profileId = null, signedIn = null, ip = "203.0.113.5" } = {}) => {
  const got = [];
  const ws = { readyState: 1, profileId: signedIn, send: (m) => got.push(JSON.parse(m).type), close: () => got.push("closed") };
  realtime.clients.set(id, { id, ip, profileId, ws });
  return got;
};

test("a paused profile's open screens go; somebody else at a browser that keeps it signed in stays", async () => {
  const film = screen("c1", { profileId: "p-ann" });
  const tv = screen("c2", { signedIn: "p-ann" });
  const bob = screen("c3", { profileId: "p-bob", signedIn: "p-ann" });
  assert.equal((await post("/api/admin/profiles/p-ann/lock", { locked: true })).body.locked, true);
  assert.deepEqual([film, tv, bob], [["kicked", "closed"], ["kicked", "closed"], []]);
  await post("/api/admin/profiles/p-ann/lock", { locked: false });
  assert.equal(film.length, 2, "letting them back in closes nothing");
  realtime.clients.clear();
});

test("an IPv6 address is blocked however it was written", async () => {
  const them = screen("c4", { ip: "2a02:ed0:5::17" });
  assert.equal((await post("/api/admin/ban", { ip: "2A02:0ED0:0005:0:0:0:0:17", reason: "" })).status, 200);
  assert.deepEqual(Object.keys(realtime.bans.data), ["2a02:ed0:5::17"], "as their next request is looked up (server.js)");
  assert.deepEqual(them, ["banned", "closed"]);
  assert.equal((await post("/api/admin/ban", { ip: "203.0.113.9", reason: "" })).status, 200);
  assert.ok(realtime.bans.data["203.0.113.9"]);
  assert.equal((await post("/api/admin/ban", { ip: "::ffff:203.0.113.10", reason: "" })).status, 200);
  assert.ok(realtime.bans.data["203.0.113.10"], "as nginx writes an IPv4 address");
  realtime.clients.clear();
});

const get = async (url) => (await fetch(base + url, { headers: { "X-Admin-Password": "pw" } })).json();
test("who says they forgot the password: with what, and whether from a place that person has been before", async () => {
  const pwreset = H.S("lib/pwreset");
  const PC = "Chrome on Windows";
  profiles.recordAccess("p-bob", { ip: "203.0.113.20", device: { browser: "Chrome", os: "Windows" } });
  profiles.recordAccess("p-bob", { ip: "198.51.100.7", device: { browser: "Chrome", os: "Windows" }, failed: true });
  const asked = async (ip, device) => {
    const { row } = pwreset.request({ profileId: "p-bob", ip, device });
    const page = (await get("/api/admin/people?list=1")).resetRequests.find((r) => r.id === row.id);
    const home = (await get("/api/admin/home")).summary.waiting.resets.find((r) => r.id === row.id);
    assert.deepEqual([home.with, home.place], [page.with, page.place], "Home and People say the same");
    return [page.with, page.place];
  };
  assert.deepEqual(await asked("203.0.113.20", PC), [PC, "known"]);
  assert.deepEqual(await asked("198.51.100.7", PC), [PC, "new"], "somebody only guessed there");
  assert.deepEqual(await asked("192.168.1.30", "TV app"), ["TV app", "home"]);
  assert.deepEqual(await asked("127.0.0.1", PC), [PC, null], "this machine's own address may be a proxy's");
  assert.deepEqual(await asked("?", "Other on Other"), [null, null]);
  pwreset._internals.data().requests.length = 0;
});

test("the admin reads that in words", async () => {
  const fs = require("fs"), path = require("path");
  const text = fs.readFileSync(path.join(__dirname, "../public/admin/waits.js"), "utf8").replace(/^import .*$/gm, "");
  const own = "const h = (p, ...v) => p.reduce((o, x, i) => o + (v[i - 1] ?? '') + x), nm = (x) => x, row = (r) => r, btn = () => '', ago = () => '5 min ago';";
  const { resetRow } = await import(`data:text/javascript;base64,${Buffer.from(own + text).toString("base64")}`);
  const says = (r) => resetRow({ id: "1", name: "Bob", ...r }).note;
  assert.equal(says({ with: "Phone app", place: "new" }), "asked 5 min ago. Phone app, from a place that is new for them");
  assert.equal(says({ with: "Chrome on Windows", place: "known" }), "asked 5 min ago. Chrome on Windows, from a place they have used before");
  assert.equal(says({ with: "TV app", place: "home" }), "asked 5 min ago. TV app, on the home network");
  assert.equal(says({ with: null, place: null }), "asked 5 min ago. Aurora can't tell from where");
});

test("a forgotten password, asked for before the profile was paused: no code until they are let back in", async () => {
  const pwreset = H.S("lib/pwreset");
  const { ticket, row } = pwreset.request({ profileId: "p-bob" });
  const code = () => post(`/api/admin/reset-requests/${row.id}/approve`);
  await post("/api/admin/profiles/p-bob/lock", { locked: true });
  const paused = await code();
  assert.equal(paused.status, 400);
  assert.match(paused.body.error, /Unlock it first/);
  assert.deepEqual(pwreset.status(ticket), { status: "pending" }, "the screen that asked goes on waiting");
  await post("/api/admin/profiles/p-bob/lock", { locked: false });
  assert.equal(pwreset.redeemCode("p-bob", (await code()).body.code), "ok");
});
