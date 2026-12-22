// Admin → Downloads → On disk: the storage drives card (lib/drives,
// docs/storage-drives.md). One calm card per drive: local or network, a bar
// of what is Aurora's / everything else / free (GB and %), the speed score,
// and the button that matters — "Use this drive too", "Stop using for new
// downloads", "Test again". The headline counts the drives in use together.
//
// The first tests hand the page a made-up answer (GET /api/admin/drives) and
// catch the presses, at desktop and phone width. The last two go through the
// private instance for real: a temp folder made into a drive of its own
// (AURORA_DRIVES_EXTRA), "Use this drive too" on it, and then that drive
// stopping answering (AURORA_DRIVES_FAKE_HANG with a switch file) — the
// viewer's 503 with the sentence, other titles still playing, the summary's
// Needs you, and everything back by itself.
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("node:assert/strict");
const { suite, openDetails, DESKTOP, PHONE } = require("./helpers");

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-drives-ui-"));
const EXTRA = path.join(SCRATCH, "extra-drive"); // a local folder: "Use this drive too" for real
const NET = path.join(SCRATCH, "net-drive"); // a "network" folder that can stop answering
const ROOMY = path.join(SCRATCH, "roomy-drive"); // a local folder that says it has room (this machine's disk may not)
const SWITCH = path.join(SCRATCH, "hang-now");
fs.mkdirSync(EXTRA, { recursive: true });
fs.mkdirSync(NET, { recursive: true });
fs.mkdirSync(ROOMY, { recursive: true });

const ui = suite({
  server: {
    env: {
      AURORA_DRIVES_EXTRA: JSON.stringify([{ path: EXTRA, label: "Extra drive" }, { path: NET, network: true, label: "Net drive" }, { path: ROOMY, label: "Roomy drive", space: { total: 2e12, free: 1.5e12 } }]),
      AURORA_DRIVES_FAKE_HANG: NET,
      AURORA_DRIVES_FAKE_HANG_SWITCH: SWITCH,
    },
  },
});
process.on("exit", () => { try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch {} });

const SHOTS = process.env.DRV_SHOTS || path.join(os.tmpdir(), "aurora-agents", "storage-drives", "shots");
const shot = async (page, name, el = null) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await (el ? page.locator(el) : page).screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const GIB = 1024 ** 3;
const TIB = 1024 ** 4;
const enter = async (page, srv) => {
  await page.goto(`${srv.url}/admin`);
  await page.fill('.gate input[aria-label="Admin password"]', srv.adminPassword);
  await page.click(".gate button");
  await page.waitForSelector(".gate", { state: "detached" });
};
const toastSays = (page, re) => page.waitForFunction((src) => [...document.querySelectorAll("#toasts .toast")].some((t) => new RegExp(src).test(t.textContent)), re.source);

// nufurora.com the day the storage volume came: the NVMe in use, the NFS volume new
const NVME = {
  id: "/", name: "System disk", mount: "/", source: "/dev/vda3", fstype: "ext4", network: false, readOnly: false, hardMount: false, options: [],
  total: 500 * GIB, free: 100 * GIB, used: 400 * GIB, answering: true, downSince: null, inUse: true, holds: ["movies", "shows", "data", "staging"],
  newDownloads: true, aurora: { bytes: 300 * GIB, files: 1800, partial: false, at: Date.now() - 3600e3 },
  score: { value: 92, word: "Fast", streams: 180, measured: { readMBps: 2300, writeMBps: 1500, iops: 21000, latencyMs: 0.08, readMethod: "direct (O_DIRECT, page cache bypassed)", randomMethod: "cache dropped first" }, at: Date.now() - 7200e3 },
  scoreError: null, testing: null, titles: 412, reserve: 50 * GIB,
};
const NFS = {
  id: "/mnt/storagespace", name: "storagespace", mount: "/mnt/storagespace", source: "46.38.248.210:/voln1117606a1", fstype: "nfs", network: true, readOnly: false, hardMount: true, options: ["rw", "vers=3", "hard"],
  total: 1 * TIB, free: 0.99 * TIB, used: 0.01 * TIB, answering: true, downSince: null, inUse: false, holds: [],
  newDownloads: false, aurora: null, score: null, scoreError: null, testing: null, titles: 0, reserve: null,
};
const answer = (drives) => ({ drives, reservePct: 10, reserveMaxBytes: 50e9 });
const stubDisk = (page) => page.route((u) => u.pathname === "/api/admin/disk", (route) => route.fulfill({ json: { disks: [{ root: "/opt/aurora/media/Movies", free: 100 * GIB, total: 500 * GIB }], minFreePct: 0, forecast: null } }));
// the page asks for the list as often as it likes; the answer moves on only after a press
let step = 0;
const stubDrives = async (page, answers) => {
  step = 0;
  await page.route((u) => u.pathname === "/api/admin/drives", (route) => route.fulfill({ json: answers[Math.min(step, answers.length - 1)] }));
};
const openDisk = async (page) => {
  await page.click('.tab[data-tab="downloads"]');
  await openDetails(page, "d-disk");
  await page.waitForSelector("#drives-card .drv");
};
const card = (page, id) => page.locator(`#drives-card .drv[data-drive="${id}"]`);

for (const [name, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) ui.test(`Stop using this drive: moves the titles first, removes an empty one, and warns for one that does not answer; the fast-drive switch and Moved recently (${name})`, { viewport, permissions: ["clipboard-read", "clipboard-write"] }, async ({ page, srv }) => {
  await stubDisk(page);
  const withTitles = { ...NFS, inUse: true, newDownloads: true, holds: ["movies", "shows"], titles: 37, aurora: { bytes: 300 * GIB, files: 40, partial: false, at: Date.now() } };
  const moving = { ...withTitles, newDownloads: false, evacuating: { since: Date.now(), left: 36, moved: 1, why: null } };
  const empty = { ...withTitles, titles: 0, aurora: { bytes: 0, files: 0, partial: false, at: Date.now() } };
  const gone = { ...withTitles, answering: false, gone: true, downSince: Date.now() - 600e3, total: null, free: null, used: null, fstype: "gone" };
  const notInUse = { ...NFS };
  const moves = {
    keepFast: true,
    current: { title: "Old Film", kind: "movie", from: "/opt/aurora/media/Movies", to: "/mnt/storagespace/Aurora/Movies", reason: "cold", bytes: 20 * GIB, copied: 5 * GIB, phase: "copying", paused: null, startedAt: Date.now() },
    recent: [{ title: "Older Film", kind: "movie", from: "/opt/aurora/media/Movies", to: "/mnt/storagespace/Aurora/Movies", bytes: 8 * GIB, reason: "cold", result: "moved", at: Date.now() - 3600e3 }],
  };
  const with_ = (list, extra = {}) => ({ ...answer(list), keepFast: true, moves, ...extra });
  await stubDrives(page, [with_([NVME, withTitles]), with_([NVME, moving]), with_([NVME, empty]), with_([NVME, gone]), with_([NVME, notInUse])]);
  const posts = [];
  await page.route((u) => /^\/api\/admin\/drives\/(stop-using|keep-fast)$/.test(u.pathname), (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    const what = new URL(route.request().url()).pathname.split("/").pop();
    posts.push([what, body]);
    if (what === "keep-fast") return route.fulfill({ json: { ok: true, keepFast: body.on } });
    step++;
    return route.fulfill({ json: body.how === "move" ? { ok: true, moving: true, titles: 37 } : { ok: true, removed: true } });
  });
  await enter(page, srv);
  await openDisk(page);
  const c = () => card(page, "/mnt/storagespace");

  // the switch and the move under way
  const box = page.locator("#drives-moves");
  await box.waitFor();
  assert.equal(await box.locator("#drv-keepfast").isChecked(), true);
  assert.match(await box.innerText(), /Keep the fast drive for new and 4K titles/);
  assert.match(await box.innerText(), /Moving: “Old Film” \(20\.0 GB\) from \/opt\/aurora\/media\/Movies to \/mnt\/storagespace\/Aurora\/Movies — 25%\./);
  await box.locator("summary").click();
  assert.match(await box.innerText(), /Moved recently \(1\)[\s\S]*Older Film — moved to \/mnt\/storagespace\/Aurora\/Movies · 8\.0 GB/);
  await box.locator("#drv-keepfast").uncheck();
  await toastSays(page, /New downloads go where there is most room/);
  assert.deepEqual(posts.shift(), ["keep-fast", { on: false }]);
  await shot(page, `drives-moves-${name}`, "#drives-moves");

  // 37 titles there: "Move them to the other drives first"
  await c().locator('[data-drv-act="remove"]').click();
  const dlg = page.locator("dialog.ask");
  await dlg.waitFor();
  assert.match(await dlg.innerText(), /Move 37 titles off \/mnt\/storagespace first\?[\s\S]*one at a time — never while one is playing/);
  await shot(page, `drives-stop-move-${name}`, "dialog.ask");
  await dlg.locator(".ask-yes").click();
  await toastSays(page, /Moving 37 titles off \/mnt\/storagespace — it is removed when empty/);
  assert.deepEqual(posts.shift(), ["stop-using", { id: "/mnt/storagespace", how: "move" }]);
  await page.waitForFunction(() => /Moving off/.test(document.querySelector('#drives-card .drv[data-drive="/mnt/storagespace"]').innerText));
  assert.match(await c().innerText(), /Moving its titles to the other drives — 36 left, 1 moved\./);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(sw <= 1, `the page scrolls sideways by ${sw}px`);
  await shot(page, `drives-moving-off-${name}`, "#drives-card");
  // "Stop moving — keep using it"
  await c().locator('[data-drv-act="cancel-move"]').click();
  await toastSays(page, /Stopped moving titles off/);
  assert.deepEqual(posts.shift(), ["stop-using", { id: "/mnt/storagespace", how: "cancel" }]);

  // empty: one question, removed
  await page.waitForFunction(() => !/Moving off/.test(document.querySelector('#drives-card .drv[data-drive="/mnt/storagespace"]').innerText));
  await c().locator('[data-drv-act="remove"]').click();
  await dlg.waitFor();
  assert.match(await dlg.innerText(), /Stop using \/mnt\/storagespace\?[\s\S]*Aurora keeps no titles there[\s\S]*Nothing on the drive is deleted\./);
  await dlg.locator(".ask-yes").click();
  await toastSays(page, /Aurora no longer uses \/mnt\/storagespace/);
  assert.deepEqual(posts.shift(), ["stop-using", { id: "/mnt/storagespace", how: "remove" }]);

  // (the next answer:) a cancelled share, not mounted any more — the warning that its titles leave the library
  await page.waitForFunction(() => /Not mounted/.test(document.querySelector('#drives-card .drv[data-drive="/mnt/storagespace"]').innerText));
  await c().locator('[data-drv-act="remove"]').click();
  await dlg.waitFor();
  assert.match(await dlg.innerText(), /Stop using \/mnt\/storagespace anyway\?[\s\S]*is not mounted any more[\s\S]*Its 37 titles will disappear from the library/);
  await shot(page, `drives-stop-gone-${name}`, "dialog.ask");
  await dlg.locator(".ask-yes").click();
  await page.waitForFunction(() => /Not in use/.test(document.querySelector('#drives-card .drv[data-drive="/mnt/storagespace"]').innerText));
  assert.deepEqual(posts.shift(), ["stop-using", { id: "/mnt/storagespace", how: "force" }]);
  await page.waitForFunction(() => /Not in use/.test(document.querySelector('#drives-card .drv[data-drive="/mnt/storagespace"]').innerText));

  // Copy for Claude: the switch and the moves
  await page.click('details.more[data-more="d-disk"] [data-copy-for="d-disk"]');
  let text = "";
  for (const end = Date.now() + 15000; Date.now() < end; await page.waitForTimeout(100)) {
    text = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
    if (/Moved recently/.test(text)) break;
  }
  assert.match(text, /Keep the fast drive for new and 4K titles: on/);
  assert.match(text, /Moving now: Old Film \(20\.0 GB\) from \/opt\/aurora\/media\/Movies to \/mnt\/storagespace\/Aurora\/Movies, copying/);
  assert.match(text, /Moved recently:\n\| title \| from \| to \| size \| result \| when \|\n[\s\S]*\| Older Film \| \/opt\/aurora\/media\/Movies \| \/mnt\/storagespace\/Aurora\/Movies \| 8\.0 GB \| moved \|/);
});

// ---- for real, on the private instance ----
ui.test("for real: Use this drive too makes the folders, updates config.json, and the card says In use", { timeout: 90000 }, async ({ page, srv }) => {
  await enter(page, srv);
  await openDisk(page);
  const id = path.resolve(EXTRA);
  const c = card(page, id.replace(/\\/g, "\\\\"));
  await c.waitFor();
  assert.match(await c.innerText(), /Extra drive[\s\S]*Not in use/);
  await c.locator('[data-drv-act="use"]').click();
  await page.locator("dialog.ask .ask-yes").click();
  await toastSays(page, /Now using/);
  for (const f of ["Movies", "Shows"]) assert.ok(fs.statSync(path.join(EXTRA, "Aurora", f)).isDirectory(), `${f} made`);
  const cfg = JSON.parse(fs.readFileSync(path.join(srv.root, "config.json"), "utf8"));
  assert.ok(cfg.libraries.movies.includes(path.join(EXTRA, "Aurora", "Movies")));
  assert.ok(cfg.libraries.shows.includes(path.join(EXTRA, "Aurora", "Shows")));
  assert.equal(cfg.adminName, "Test Admin", "the rest of config.json is kept");
  assert.ok(fs.readdirSync(srv.root).some((f) => f.startsWith("config.json.before-drive-")), "a copy of the old config.json is kept");
  assert.equal(fs.readdirSync(path.join(EXTRA, "Aurora")).filter((f) => f.startsWith(".aurora-")).length, 0, "the write check cleaned up");
  await page.waitForFunction((d) => /In use/.test(document.querySelector(`#drives-card .drv[data-drive="${CSS.escape(d)}"]`).innerText), id);
  assert.match(await c.innerText(), /New downloads can go here\./);
  // two drives in use now: the headline counts them together
  await page.waitForFunction(() => /free on \d drives/.test(document.getElementById("disk-headline").textContent));
  // the second press is refused: it is in use already
  const again = await srv.api.call("POST", "/api/admin/drives/use", { id }, srv.api.admin);
  assert.equal(again.status, 409);
  // Stop using for new downloads, for real
  await c.locator('[data-drv-act="stop"]').click();
  await toastSays(page, /No new downloads to/);
  const list = await srv.api.adminGet("/api/admin/drives");
  assert.equal(list.drives.find((d) => d.id === id).newDownloads, false);
  await shot(page, "drives-real", "#drives-card");
});

ui.test("for real: Stop using this drive — its film moves to the other drive (same id, still plays), then the drive is removed", { timeout: 120000 }, async ({ page, srv }) => {
  const id = path.resolve(EXTRA);
  // (the test before set it to "no new downloads"; it is in use)
  const before = (await srv.api.adminGet("/api/admin/drives")).drives.find((d) => d.id === id);
  assert.equal(before.inUse, true);
  // a drive with room to take it (the test machine's own disk may be too full for its reserve)
  assert.equal((await srv.api.adminPost("/api/admin/drives/use", { id: path.resolve(ROOMY) })).ok, true);
  const src = path.join(srv.library.movies, "Test Film One (2020)");
  const onExtra = path.join(EXTRA, "Aurora", "Movies", "Moving Film (2018)");
  fs.mkdirSync(onExtra, { recursive: true });
  fs.copyFileSync(path.join(src, "Test Film One (2020).mp4"), path.join(onExtra, "Moving Film (2018).mp4"));
  await srv.api.rescan();
  let filmId = null;
  for (let i = 0; i < 40 && !filmId; i++) {
    const m = (await srv.api.library()).movies.find((x) => x.title === "Moving Film");
    filmId = m && m.id;
    if (!filmId) await new Promise((r) => setTimeout(r, 500));
  }
  assert.ok(filmId, "the film on the extra drive is in the library");
  // with a title there, a plain remove is refused
  const plain = await srv.api.call("POST", "/api/admin/drives/stop-using", { id, how: "remove" }, srv.api.admin);
  assert.equal(plain.status, 409);
  assert.equal(plain.body.needsMove, true);
  // through the page: Stop using this drive → Move them to the other drives first
  await enter(page, srv);
  await openDisk(page);
  const c = card(page, id.replace(/\\/g, "\\\\"));
  await c.locator('[data-drv-act="remove"]').click();
  await page.locator("dialog.ask .ask-yes").click();
  await toastSays(page, /Moving 1 title off/);
  // the mover: copied, checked, put in place, the original deleted — then the drive is removed
  let drv = null;
  for (const end = Date.now() + 90000; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) {
    drv = (await srv.api.adminGet("/api/admin/drives")).drives.find((d) => d.id === id);
    if (!drv.inUse) break;
  }
  assert.equal(drv.inUse, false, srv.log().filter((l) => /drives/.test(l)).slice(-15).join("\n"));
  const landed = path.join(ROOMY, "Aurora", "Movies", "Moving Film (2018)", "Moving Film (2018).mp4");
  assert.ok(fs.existsSync(landed), "the film is on the other drive");
  assert.equal(fs.existsSync(onExtra), false, "and no longer on the one that was removed");
  assert.deepEqual(fs.readdirSync(path.join(ROOMY, "Aurora", "Movies")).filter((n) => n.startsWith(".aurora-moving-")), [], "no temp folder left");
  const cfg = JSON.parse(fs.readFileSync(path.join(srv.root, "config.json"), "utf8"));
  assert.ok(!cfg.libraries.movies.some((d) => d.startsWith(EXTRA)), "its folders left config.json");
  // the same film, the same id, and it plays
  let m = null;
  for (let i = 0; i < 40; i++) {
    m = (await srv.api.library()).movies.find((x) => x.title === "Moving Film");
    if (m) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.equal(m && m.id, filmId, "it keeps its id");
  const r = await fetch(`${srv.url}/stream/video/${filmId}`, { headers: { Range: "bytes=0-1023" } });
  assert.equal(r.status, 206);
  await r.arrayBuffer();
  const log = srv.log().join("\n");
  assert.match(log, /\[drives\] moved "Moving Film" \(\d+ MB\) from .*extra-drive.* to /);
  assert.match(log, /\[drives\] stopped using .*extra-drive.* after moving 1 title to the other drives/);
  // the page: Not in use, and Moved recently says so
  await enter(page, srv);
  await openDisk(page);
  await page.waitForFunction((d) => /Not in use/.test(document.querySelector(`#drives-card .drv[data-drive="${CSS.escape(d)}"]`).innerText), id);
  await page.locator("#drives-moves summary").click();
  assert.match(await page.locator("#drives-moves").innerText(), /Moving Film — moved to/);
  await shot(page, "drives-real-moved", "#drives-card");
});

ui.test("for real: a network drive stops answering — viewers told at once, other titles play, Needs you, then back by itself", { timeout: 150000 }, async ({ srv }) => {
  // the "network" drive in use, with a film on it
  const use = await srv.api.adminPost("/api/admin/drives/use", { id: path.resolve(NET) });
  assert.equal(use.ok, true);
  const src = path.join(srv.library.movies, "Test Film One (2020)");
  const dst = path.join(NET, "Aurora", "Movies", "Net Film (2019)");
  fs.mkdirSync(dst, { recursive: true });
  fs.copyFileSync(path.join(src, "Test Film One (2020).mp4"), path.join(dst, "Net Film (2019).mp4"));
  await srv.api.rescan();
  let netFilm = null;
  for (let i = 0; i < 40 && !netFilm; i++) {
    netFilm = (await srv.api.library()).movies.find((m) => m.title === "Net Film");
    if (!netFilm) await new Promise((r) => setTimeout(r, 500));
  }
  assert.ok(netFilm, "the film on the network drive is in the library");
  const other = srv.lib.film1;
  const first = await srv.api.call("GET", `/api/item/${netFilm.id}`);
  assert.equal(first.status, 200);
  assert.equal(first.body.unavailable, undefined);

  // it stops answering
  fs.writeFileSync(SWITCH, "1");
  const t0 = Date.now();
  let item = null;
  while (Date.now() - t0 < 45000) {
    item = (await srv.api.call("GET", `/api/item/${netFilm.id}`)).body;
    if (item.unavailable) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  assert.deepEqual(item.unavailable, { code: "drive-down", message: "This title is on a storage drive that isn't answering right now. The admin has been told — try again a little later." });
  // playing it: refused at once, with the sentence
  const t1 = Date.now();
  const r = await fetch(`${srv.url}/stream/video/${netFilm.id}`, { headers: { Range: "bytes=0-1023" } });
  assert.ok(Date.now() - t1 < 1500, `answered in ${Date.now() - t1} ms`);
  assert.equal(r.status, 503);
  assert.equal(r.headers.get("x-aurora-error"), "drive-down");
  assert.deepEqual(await r.json(), { error: item.unavailable.message, code: "drive-down" });
  // another title, on the local disk, plays as ever
  const ok = await fetch(`${srv.url}/stream/video/${other.id}`, { headers: { Range: "bytes=0-1023" } });
  assert.equal(ok.status, 206);
  await ok.arrayBuffer();
  // the admin: Needs you, with the reason
  const sum = await srv.api.adminGet("/api/admin/summary");
  assert.equal(sum.state, "needs-you");
  const need = sum.needs.find((n) => n.id.startsWith("drive-down:"));
  assert.ok(need, JSON.stringify(sum.needs));
  assert.match(need.why, /^Storage drive .*net-drive isn't answering since \d\d:\d\d — 1 title can't play\. New downloads go to the other drives until it answers again\.$/);
  const drv = (await srv.api.adminGet("/api/admin/drives")).drives.find((d) => d.id === path.resolve(NET));
  assert.equal(drv.answering, false);

  // a minute on: ONE alert (the instance has no ntfy: it goes to the log and the alert list)
  const alertLines = () => srv.log().filter((l) => /\[health\] ALERT critical drive:/.test(l));
  const t2 = Date.now();
  while (Date.now() - t2 < 80000 && alertLines().length === 0) await new Promise((res) => setTimeout(res, 1000));
  assert.equal(alertLines().length, 1, srv.log().filter((l) => /drives|health/.test(l)).slice(-20).join("\n"));
  assert.match(alertLines()[0], /isn't answering since \d\d:\d\d — 1 title can't play\. 1 person tried to watch\./);

  // it answers again: back by itself, said once
  fs.rmSync(SWITCH);
  const t3 = Date.now();
  let back = null;
  while (Date.now() - t3 < 45000) {
    back = (await srv.api.call("GET", `/api/item/${netFilm.id}`)).body;
    if (!back.unavailable) break;
    await new Promise((res) => setTimeout(res, 1000));
  }
  assert.equal(back.unavailable, undefined);
  const played = await fetch(`${srv.url}/stream/video/${netFilm.id}`, { headers: { Range: "bytes=0-1023" } });
  assert.equal(played.status, 206);
  await played.arrayBuffer();
  await new Promise((res) => setTimeout(res, 1500));
  assert.equal(srv.log().filter((l) => /\[health\] RECOVERED drive:/.test(l)).length, 1);
  assert.equal(alertLines().length, 1, "no second alert");
  const sum2 = await srv.api.adminGet("/api/admin/summary");
  assert.ok(!sum2.needs.some((n) => n.id.startsWith("drive-down:")));
});
ui.run({ concurrency: 1 });
