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

test("a report that two of the admin's screens close is told to the person once", async () => {
  const base = await H.listen("routes/reports");
  const reports = H.S("routes/reports");
  const { id } = reports.add({ text: "it froze", quiet: true, profileId: "p-ann" });
  const set = (status) => fetch(`${base}/api/admin/reports/${id}/status`, { method: "POST", headers: { "Content-Type": "application/json", "X-Admin-Password": "right-one" }, body: JSON.stringify({ status }) }).then((r) => r.json());
  const told = () => reports.tell("p-ann").length;
  assert.equal((await set("closed")).report.status, "closed");
  assert.equal(told(), 1);
  await set("closed"); // (the other screen, open since before)
  assert.equal(told(), 0);
  // opened again and closed again is news again
  await set("open");
  assert.equal(told(), 0);
  await set("closed");
  assert.equal(told(), 1);
});

test("reports from one address: the admin's phone rings a few times, not all night, and other people's stay in the list", async () => {
  const base = await H.listen("routes/reports");
  const rang = [];
  H.S("lib/notify").send = (title, text) => rang.push(text);
  const say = (text, ip) => fetch(`${base}/api/reports`, { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": ip }, body: JSON.stringify({ text }) }).then((r) => r.status);
  assert.equal(await say("no sound", "203.0.113.8"), 200);
  const said = [];
  for (let i = 0; i < 40; i++) said.push(await say(`x${i}`, "203.0.113.9"));
  assert.deepEqual([said.filter((s) => s === 200).length, said.filter((s) => s === 429).length], [20, 20]);
  assert.equal(rang.length, 21);
  assert.equal(await say("still no sound", "203.0.113.8"), 200);
});

test("the download rules: what one page does not send, it does not undo", async () => {
  const base = await H.listen("routes/admin");
  const send = (body) => fetch(`${base}/api/admin/aria2-limits`, { method: "POST", headers: { "Content-Type": "application/json", "X-Admin-Password": "right-one" }, body: JSON.stringify(body) }).then((r) => r.json());
  assert.deepEqual((await send({ download: "5M" })).saved, { download: "5M", upload: "0" });
  assert.deepEqual((await send({ upload: "500K" })).saved, { download: "5M", upload: "500K" });
  assert.deepEqual((await send({ maxActive: 3 })).saved, { download: "5M", upload: "500K" });
});
