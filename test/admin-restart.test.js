// The admin page's Restart button, through the real route (test/support/home.js).
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const until = require("./support/until");
const H = require("./support/home")({ adminPassword: "pw" });

const actions = H.S("lib/adminactions");
const supervisor = H.S("lib/supervisor");
const restarts = [];
supervisor.requestRestart = (why) => restarts.push(why);
let base;
before(async () => { base = await H.listen("routes/admin"); });
const post = async (url) => {
  const r = await fetch(base + url, { method: "POST", headers: { "X-Admin-Password": "pw" } });
  return { status: r.status, body: await r.json() };
};
const over = (id) => until(() => { const r = actions.getRun(id); return r.status !== "running" && r; });

// (the update's panel says "You can close this; it carries on", and the page behind it has a Restart button)
test("no restart while the new version's packages are being installed", async () => {
  process.env.AURORA_SUPERVISED = "1";
  const install = actions._internals.byId.get("npm-install");
  let end;
  Object.assign(install, { kind: "task", exclusive: true, run: () => new Promise((r) => { end = r; }) });
  const { run } = actions.start("npm-install");
  const button = await post("/api/admin/update/restart");
  const { body } = await post("/api/admin/actions/restart/run");
  const action = await over(body.run.id);
  end();
  await over(run.id);
  await new Promise((r) => setTimeout(r, 700)); // (a restart waits until its answer is out)
  assert.deepEqual(restarts, []);
  assert.equal(button.status, 409);
  assert.match(button.body.error, /Install dependencies.* is still running/);
  assert.equal(action.status, "failed");
  assert.match(action.output, /is still running/);
  assert.equal((await post("/api/admin/update/restart")).status, 200);
  await until(() => restarts.length === 1);
});
