// The admin's password: a wrong one is refused, and an address that keeps guessing has
// to wait, whatever it offers then. Another address is not touched.
const test = require("node:test");
const assert = require("node:assert/strict");

const H = require("./support/home")({ adminPassword: "right-one" });
const limit = H.S("lib/authlimit");

test("twenty wrong passwords from one address: it waits, others do not", async () => {
  const base = await H.listen("routes/admin-overview", "routes/admin", "routes/usage");
  const ask = (pw) => fetch(`${base}/api/admin/usage`, { headers: pw ? { "X-Admin-Password": pw } : {} });
  assert.equal((await ask()).status, 403);
  assert.equal(limit.fails.size, 0, "no password is not a guess");
  for (let i = 0; i < 20; i++) assert.equal((await ask(`wrong-${i}`)).status, i < 19 ? 403 : 429);
  const [key] = limit.fails.keys();
  assert.match(key, /^admin:/);
  assert.equal(limit.fails.get(key).length, 20, "a request three routers ask about counts once");
  const r = await ask("right-one");
  assert.equal(r.status, 429, "the right one has to wait too, or the guesser would know it");
  assert.match((await r.json()).error, /Wait 1\d minutes/);
  limit.fails.set("admin:203.0.113.7", limit.fails.get(key));
  limit.fails.delete(key);
  assert.equal((await ask("right-one")).status, 200);
});

test("the download rules: what one page does not send, it does not undo", async () => {
  const base = await H.listen("routes/admin");
  const send = (body) => fetch(`${base}/api/admin/aria2-limits`, { method: "POST", headers: { "Content-Type": "application/json", "X-Admin-Password": "right-one" }, body: JSON.stringify(body) }).then((r) => r.json());
  assert.deepEqual((await send({ download: "5M" })).saved, { download: "5M", upload: "0" });
  assert.deepEqual((await send({ upload: "500K" })).saved, { download: "5M", upload: "500K" });
  assert.deepEqual((await send({ maxActive: 3 })).saved, { download: "5M", upload: "500K" });
});
