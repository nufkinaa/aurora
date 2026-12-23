// What the admin does about a person or an address really happens to them: the real
// routes, with sockets as realtime keeps them.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const H = require("./support/home")({ adminPassword: "pw" });

const realtime = H.S("realtime");
const profiles = H.S("profiles");
let base;
before(async () => {
  base = await H.listen("routes/admin");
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
