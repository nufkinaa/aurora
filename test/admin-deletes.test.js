// What the admin page says about a deletion is true: through the real routes, on a
// private server with real files (test/support/home.js).
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const until = require("./support/until");
const H = require("./support/home")({ adminPassword: "pw" });

const scanner = H.S("media/scanner");
const busyfiles = H.S("lib/busyfiles");
const libroots = H.S("lib/libroots");
const copies = H.S("media/copies");
let base;
before(async () => { base = await H.listen("routes/admin"); });

const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json", "X-Admin-Password": "pw" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const file = (...parts) => {
  const p = path.join(...parts);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, "x".repeat(2000));
  return p;
};

test("one copy of two: not while it is being moved, and waited for while a program has it open", async () => {
  file(H.movies, "Speed (1994)", "Speed 1080p.mkv");
  const second = file(H.movies, "Speed (1994)", "Speed 720p.mkv");
  scanner.scan();
  const { ref } = copies.view().find((g) => g.title === "Speed").copies.find((c) => /720p/.test(c.fileName));
  const off = busyfiles.register((p) => (path.resolve(p) === path.resolve(second) ? "being moved" : null));
  const refused = await call("POST", "/api/admin/library/copies/delete", { ref });
  off();
  assert.equal(refused.status, 503);
  assert.match(refused.body.error, /being moved/);
  assert.ok(fs.existsSync(second));
  if (process.platform === "win32") { // (elsewhere an open file can be deleted)
    spawn("cmd", ["/d", "/s", "/c", `"ping -n 3 127.0.0.1 > "${second}""`], { windowsVerbatimArguments: true, windowsHide: true, stdio: "ignore" });
    await until(() => fs.statSync(second).size !== 2000);
  }
  assert.equal((await call("POST", "/api/admin/library/copies/delete", { ref })).status, 200);
  assert.equal(fs.existsSync(second), false);
});
