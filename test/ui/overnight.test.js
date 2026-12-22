// Overnight (src/media/overnight.js) in the real browser, on a private
// instance:
//   - Admin → Downloads → Overnight: the one calm line, readable with the
//     section closed; Details behind it; the switch, the hours, the disk
//     budget and the downloads ahead saved (and a wrong value refused);
//     Copy for Claude — at desktop and phone width.
//   - The real thing: this Chrome is seen with a person, the person is in the
//     middle of "Test Film Two" (MKV, two AC-3 tracks: Chrome repackages it
//     live), Run now prepares a copy for this browser, and the next start
//     plays that copy as a file — no live repackaging, no encoder.
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("node:assert/strict");
const { suite, goto, signIn } = require("./helpers");

// The instance's overnight clock reads noon at boot (support/overnight-clock.js),
// outside the default 02:00–07:00 quiet hours whatever the wall clock says.
// Left on the wall clock, a run between 02:00 and 07:00 had the instance make
// tonight's plan by itself, and the page never said "No plan yet".
const ui = suite({
  server: {
    config: { overnight: { quietStartMs: 500, resumeQuietMs: 500, tickMs: 300, planEveryMs: 2000 } },
    preload: [path.join(__dirname, "support", "overnight-clock.js")],
    env: { UI_OVERNIGHT_CLOCK: "12:00" },
  },
});

const SHOTS = process.env.ON_SHOTS || path.join(os.tmpdir(), "aurora-agents", "overnight-prep", "shots");
const shot = async (page, name, el = null) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await (el ? page.locator(el) : page).screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

ui.test("the real thing: Run now prepares a copy for this Chrome, and the next start plays it as a file — no live repackaging", async ({ page, srv, api, lib, freshProfile }) => {
  const film = lib.film2; // MKV, H.264 + two AC-3 tracks: Chrome repackages it live
  const viewer = await freshProfile();
  await signIn(page, srv, viewer);
  const streams = [];
  page.on("request", (r) => { const u = r.url(); if (/\/stream\//.test(u)) streams.push(u.replace(srv.url, "")); });
  // the title read carries this browser's report and the profile: the device is seen with the person
  await goto(page, srv, "#/");
  const until = async (fn, what, ms = 60000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 300)); } };
  // (the page's report goes out once per load; a title read after it carries
  // ?caps= and the profile — the film's page, opened again until it is seen)
  await until(async () => {
    await goto(page, srv, `#/movie/${film.id}`);
    await page.waitForTimeout(800);
    await goto(page, srv, "#/");
    const st = await api.adminGet("/api/admin/overnight");
    return (st.devices || []).some((d) => d.person === viewer.name && d.devices.some((x) => /^web/.test(x)));
  }, "this Chrome seen with the person");
  // part-way through it: the top of their Continue watching
  await api.setProgress(viewer, film.id, 20, 60);
  const r = await api.adminPost("/api/admin/overnight/run");
  assert.equal(r.ok, true);
  const st = await until(async () => {
    const s = await api.adminGet("/api/admin/overnight");
    return s.prepared.some((p) => p.id === film.id) && !s.making ? s : null;
  }, "the copy prepared (the lowest priority there is: on a loaded machine it waits for idle cores)", 300000);
  const prep = st.prepared.find((p) => p.id === film.id);
  assert.equal(prep.kind, "copy", "the picture copied, the sound made AAC: Chrome decodes H.264");
  assert.equal(prep.reason, "continue");
  assert.deepEqual(prep.people, [viewer.name]);
  assert.match(st.line, /^Overnight: 1 film prepared/);
  // the title read for this browser now names it
  const before = streams.length;
  const logFrom = srv.log().length;
  await goto(page, srv, `#/play/${film.id}`, { selector: ".player" });
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return !!v && v.currentTime > 0.5 && !v.paused; }, null, { timeout: 30000 });
  const src = await page.evaluate(() => document.querySelector(".player video").currentSrc);
  assert.match(src, /\/stream\/prepared\/[^?]+\?k=copy$/, src);
  const asked = streams.slice(before);
  assert.ok(!asked.some((u) => /\/stream\/(transcode|hls)\//.test(u)), `no live conversion was asked for: ${asked.join(", ")}`);
  const enc = await api.adminGet("/api/admin/encoding");
  assert.equal((enc.cpu && enc.cpu.viewers || []).length, 0, "no viewer encoder is running");
  await until(() => srv.log().slice(logFrom).some((l) => l.includes(`[play] ${film.id.slice(0, 12)}`) && /decision why=prepared overnight \(copy\)/.test(l)), "the decide step in the server's start-up marks", 10000);
  // the prepared file seeks natively, as a file
  await page.evaluate(() => { const v = document.querySelector(".player video"); v.currentTime = 40; });
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v.currentTime >= 40 && !v.seeking; }, null, { timeout: 15000 });
  await shot(page, "player-prepared");
  // the admin's line says it was played
  await until(async () => (await api.adminGet("/api/admin/overnight")).prepared.find((p) => p.id === film.id).usedAt, "the copy marked as played", 10000);
});

ui.run({ concurrency: 1 });
