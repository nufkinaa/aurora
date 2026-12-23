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

test("a title whose drive is away is not said to be deleted", async () => {
  const film = file(H.movies, "Heat (1995)", "Heat.mkv");
  const episode = file(H.shows, "Dark", "Season 01", "Dark S01E01.mkv");
  scanner.scan();
  const { id } = scanner.index.movies.find((m) => m.title === "Heat");
  const show = scanner.index.shows.find((s) => s.title === "Dark").id;
  const drives = [H.movies, H.shows];
  for (const d of drives) fs.renameSync(d, `${d}-away`);
  libroots._reset();
  const answers = [];
  for (const what of [`movie/${id}`, `file/${id}`, `show/${show}`]) answers.push(await call("DELETE", `/api/admin/library/${what}`));
  for (const d of drives) fs.renameSync(`${d}-away`, d);
  libroots._reset();
  for (const r of answers) { assert.equal(r.status, 503); assert.match(r.body.error, /drive/); }
  assert.equal((await call("DELETE", `/api/admin/library/movie/${id}`)).status, 200, "and once it is back, it is");
  assert.equal(fs.existsSync(film), false);
  assert.ok(fs.existsSync(episode));
});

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
