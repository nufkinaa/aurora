// An iPhone's own stream: how it starts part-way, and what happens when it
// stops. In real Chrome given an iPhone's user agent and screen: Chrome plays
// HLS natively, so the player takes the iPhone's path — no hls.js, the jit
// stream in fMP4 on the element's own src.
//   · A resume says in the address and the playlist where it begins: the
//     element used to load the film's top first (7.6 s on elia's iPhone).
//   · A stream that errors, stops coming, or whose server is away for ten
//     seconds (a restart) is the same stream again at the same spot — it used
//     to go to the full encode, from 0:00.
"use strict";
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const media = require("../support/media");
const { suite, player } = require("./helpers");
const { pollPage } = require("./support/poll");

const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.1 Mobile/15E148 Safari/604.1";
const IPHONE = { width: 430, height: 745 };
const asIPhone = (page) => page.addInitScript((ua) => { Object.defineProperty(navigator, "userAgent", { get: () => ua }); }, UA);
const srcOf = (page) => page.evaluate(() => document.querySelector(".player video").getAttribute("src") || "");

// Two films whose index is wrong where only the finer cut looks (media/jit.js cutOf).
const crooked = ["Crooked One", "Crooked Two"];
const ui = suite({
  setup: async (srv) => {
    for (const name of crooked) {
      const dir = path.join(srv.library.movies, `${name} (2020)`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${name} (2020).mkv`), media.crooked());
    }
    await srv.api.rescan();
    for (const until = Date.now() + 60000; Date.now() < until; await new Promise((r) => setTimeout(r, 500))) {
      const { movies } = await srv.api.library();
      if (crooked.every((name) => movies.some((m) => m.title === name && m.duration > 0))) break;
    }
  },
});

ui.test("an iPhone resuming the jit copy: the address and the playlist say where it begins, it lands there and plays; the start-up line has the server's side", {
  viewport: IPHONE,
}, async ({ page, srv, lib, signIn, freshProfile }) => {
  const p = await freshProfile();
  await signIn(p);
  const film = lib.film2;
  await srv.api.setProgress(p, film.id, 30, film.duration || 60);
  await asIPhone(page);
  const playlists = [];
  page.on("response", async (res) => {
    if (/\/jit\/index\.m3u8/.test(res.url())) { try { playlists.push({ url: res.url(), text: await res.text() }); } catch {} }
  });
  const marks = player.marks(page);
  await player.open(page, srv, film.id, { min: 20 });
  // the element's address: the plain jit playlist plus where it begins (30 − 4 s)
  const src = await srcOf(page);
  const m = /^\/stream\/transcode\/[^/]+\/jit\/index\.m3u8\?seg=fmp4&start=(\d+)&until=(\d+)$/.exec(src);
  assert.ok(m, `the element's address: ${src}`);
  assert.equal(Number(m[1]), 26);
  assert.ok(Math.abs(Number(m[2]) - (Date.now() / 1000 + 300)) < 60, `until ${m[2]}`);
  assert.equal(await page.evaluate(() => !!window.Hls), false, "hls.js never loaded");
  // the playlist the element got says it in HLS's words
  const native = playlists.find((x) => x.url.includes("start=26"));
  assert.ok(native, `the native player's playlist: ${playlists.map((x) => x.url).join(" ")}`);
  assert.match(native.text, /^#EXT-X-START:TIME-OFFSET=26\.000,PRECISE=YES$/m);
  // …and nothing else about it changed: the same segments as the plain one
  const strip = (t) => t.replace(/#EXT-X-START:[^\n]*\n/, "");
  const plain = playlists.find((x) => !x.url.includes("start="));
  if (plain) assert.equal(strip(native.text), strip(plain.text));
  // it plays from the resume point (not from the top)
  const at = await player.clock(page);
  assert.ok(at >= 25 && at < 45, `playing at ${at}`);
  await player.advancing(page, { by: 1 });
  // the start-up mark, and the server's side added to it (lib/starttrace.js)
  await marks.wait((x) => x.name === "start-up", 15000, "the start-up mark");
  let line = null;
  for (let i = 0; i < 40 && !line; i++) {
    line = srv.log().find((l) => l.includes(`[play] ${film.id.slice(0, 12)}`) && / start-up /.test(l) && / srv=/.test(l)) || null;
    if (!line) await page.waitForTimeout(150);
  }
  assert.ok(line, `the start-up log line with the server's side:\n${srv.log().filter((l) => /\[play\]/.test(l)).slice(-6).join("\n")}`);
  assert.match(line, /srv=pl:\d+,init:\d+,seg\d+:\d+@\d+,(made|ready),n:\d+,slow:\d+/);
});

ui.test("an iPhone's stream that errors after playing a while is the same stream again at that spot — not the full encode (a far server, a dropped connection)", {
  viewport: IPHONE,
}, async ({ page, srv, lib, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await asIPhone(page);
  const marks = player.marks(page);
  await player.open(page, srv, lib.film2.id, { min: 1 });
  const plain = await srcOf(page);
  assert.match(plain, /\/jit\/index\.m3u8\?seg=fmp4$/);
  // half a minute of the copy, played here: this device decodes it
  await player.waitClock(page, 33, 58, 60000);
  const at = await player.clock(page);
  await page.evaluate(() => document.querySelector(".player video").dispatchEvent(new Event("error")));
  await marks.wait((m) => m.name === "media-error" && m.did === "again", 5000, "the same stream again");
  await player.advancing(page, { by: 1, timeout: 20000 });
  assert.equal(await srcOf(page), plain, "the same stream (no &v=h264, no offset job)");
  const now = await player.clock(page);
  assert.ok(now >= at - 2, `the same spot: ${at}s before, ${now}s after`);
  assert.equal(await page.locator(".player-error").count(), 0);
  assert.equal(marks.all.filter((m) => m.name === "media-error" && m.did === "h264").length, 0);
});

ui.test("an iPhone's stream that stops coming (segments asked for and never answered): a nudge, then at 20 s a seek where it stands — and it plays on when the answers come", {
  viewport: IPHONE,
}, async ({ page, srv, lib, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await asIPhone(page);
  const marks = player.marks(page);
  // the first segments come; from the fourth on, the requests are taken and held
  const held = [];
  await page.route(/\/jit\/seg000(0[3-9]|[1-9]\d)\.m4s/, (route) => { held.push(route); });
  await player.open(page, srv, lib.film2.id, { min: 1 });
  const plain = await srcOf(page);
  await marks.wait((m) => m.name === "stall" && m.stage === "nudge", 60000, "the nudge");
  const kick = await marks.wait((m) => m.name === "stall" && m.stage === "kick", 30000, "the kick");
  assert.equal(kick.did, "seek", "no AirPlay link here: a seek where it stands");
  // the phone kept the film's own picture: a short buffer on Safari's own
  // player is no reason to step down onto a live encode (the line is fast)
  assert.equal(marks.named("step-down").length, 0, JSON.stringify(marks.all));
  assert.equal(await srcOf(page), plain, "the same stream, not re-pointed yet");
  assert.ok(held.length >= 1, "the segments were asked for");
  // the answers come
  await page.unroute(/\/jit\/seg000(0[3-9]|[1-9]\d)\.m4s/);
  for (const r of held.splice(0)) r.continue().catch(() => {});
  await player.advancing(page, { by: 1, timeout: 30000 });
  assert.equal(await srcOf(page), plain);
  assert.equal(await page.locator(".player .player-error").count(), 0);
  assert.equal(await page.locator(".player-error").count(), 0);
});

ui.test("the server away for ten seconds under an iPhone: the same stream at the same spot afterwards — not the full encode from 0:00", {
  viewport: IPHONE,
  allow: [/Failed to load resource/, /net::ERR_FAILED/],
  timeout: 150000,
}, async ({ page, srv, lib, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await asIPhone(page);
  const marks = player.marks(page);
  const encodes = [];
  page.on("request", (req) => { if (/[?&]v=h264/.test(req.url())) encodes.push(req.url()); });
  await player.open(page, srv, lib.film2.id, { min: 1 });
  const plain = await srcOf(page);
  assert.match(plain, /\/jit\/index\.m3u8\?seg=fmp4$/);
  // half a minute of the copy, played here: this device decodes it
  await player.waitClock(page, 33, 50, 60000);
  const at = await player.clock(page);
  // the server goes away: every stream request fails…
  const outage = /\/stream\//;
  await page.route(outage, (route) => route.abort("connectionrefused"));
  // …and the phone's player says so (Safari's way: the element's error)
  await page.evaluate(() => document.querySelector(".player video").dispatchEvent(new Event("error")));
  await page.waitForTimeout(10000);
  await page.unroute(outage);
  // back: the film plays on, the same stream, where it was
  await player.advancing(page, { by: 1, timeout: 60000 });
  const now = await player.clock(page);
  assert.ok(now >= at - 3, `the same spot: ${at}s before the outage, ${now}s after`);
  assert.equal(await srcOf(page), plain, "the same stream (no offset job, no encode)");
  assert.deepEqual(encodes, [], "nothing asked of the full encode");
  assert.equal(marks.all.filter((m) => m.name === "media-error" && m.did === "h264").length, 0, JSON.stringify(marks.all));
  assert.equal(await page.locator(".player-error").count(), 0);
});

// The same on a computer, with a film played as the file itself. Before: the first error of
// the outage was taken for a device refusing the file, and the switch to a converted stream
// failed too, because there was no server to make one; the film stood at 0:00 for good.
ui.test("the server away for ten seconds under a film played as its file: the file goes on at the same spot", {
  allow: [/Failed to load resource/, /net::ERR_FAILED/, /net::ERR_CONNECTION_REFUSED/],
  timeout: 150000,
}, async ({ page, srv, lib, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  const converted = [];
  page.on("request", (req) => { if (/\/stream\/transcode\//.test(req.url())) converted.push(req.url()); });
  await player.open(page, srv, lib.film1.id, { min: 1 });
  const plain = await srcOf(page);
  assert.match(plain, /\/stream\/video\//);
  await player.waitClock(page, 13, 30, 60000);
  const at = await player.clock(page);
  converted.length = 0;
  const outage = /\/stream\//;
  await page.route(outage, (route) => route.abort("connectionrefused"));
  const saved = [];
  page.on("request", (req) => { if (/\/progress$/.test(req.url()) && req.method() !== "GET") saved.push(JSON.parse(req.postData() || "{}").position); });
  await page.evaluate(() => document.querySelector(".player video").dispatchEvent(new Event("error")));
  await page.waitForTimeout(10000);
  await page.unroute(outage);
  await player.advancing(page, { by: 1, timeout: 60000 });
  const now = await player.clock(page);
  assert.ok(now >= at - 3, `the same spot: ${at}s before the outage, ${now}s after`);
  await page.waitForTimeout(6000);
  assert.ok(saved.length && saved.every((s) => s >= at - 3), `the saved place never fell back: ${JSON.stringify(saved)}`);
  assert.equal(await srcOf(page), plain, "the same file");
  assert.deepEqual(converted, [], "nothing converted");
});

// (an iPhone's player keeps its list of pieces to itself: the page reads it for this)
ui.test("a finger held on an iPhone's line: the server is told which piece, also after the list was refused once", {
  viewport: IPHONE, allow: [/Failed to load resource/],
}, async ({ page, srv, lib, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await asIPhone(page);
  // (nothing past 20 s arrives, so what the finger points at is not there yet)
  await page.route(/\/jit\/seg\d+\.m4s/, async (route) => { if (Number(/seg(\d+)/.exec(route.request().url())[1]) < 6 || /warm=/.test(route.request().url())) await route.continue(); });
  await player.open(page, srv, lib.film2.id, { min: 1 });
  let lists = 0;
  const told = [];
  page.on("request", (r) => { if (/[?&]warm=/.test(r.url())) told.push(r.url()); });
  await page.route(/\/jit\/index\.m3u8/, (route) => (lists++ ? route.continue() : route.fulfill({ status: 503, body: "busy" })));
  await player.wake(page);
  const line = await page.locator(".player .scrubber").boundingBox();
  const hold = async (part) => { await page.mouse.move(line.x + line.width * part, line.y + line.height / 2); await page.waitForTimeout(1200); };
  await hold(0.8);
  assert.deepEqual([lists, told.length], [1, 0]);
  await hold(0.9);
  assert.deepEqual([lists, told.length], [2, 1]);
});

// The finer cut was withdrawn at such places, for the person watching as well: the film went to
// the slow way round in the middle of a scene. And each of them was a scene played twice, with
// the subtitles that much early from there on. The next start gets the ordinary cut.
for (const [name, on, viewport] of [["Crooked One", "an iPhone", IPHONE], ["Crooked Two", "a computer", undefined]]) {
  ui.test(`a film whose index is wrong at places, on ${on}: whoever is in it plays on, the same stream to its end`, { viewport, timeout: 120000 }, async ({ page, srv, signIn, freshProfile }) => {
    await signIn(await freshProfile());
    if (viewport) await asIPhone(page);
    const film = (await srv.api.library()).movies.find((m) => m.title === name);
    const marks = player.marks(page);
    const lists = [];
    const refused = [];
    page.on("response", (r) => {
      if (/\/jit\/seg/.test(r.url()) && r.status() >= 400) refused.push(r.url());
      if (/\.m3u8/.test(r.url())) lists.push(r.url());
    });
    await player.open(page, srv, film.id, { min: 1 });
    // (45 s ahead of the picture: past the sixth such place, at 33 s)
    await pollPage(page, () => { const v = document.querySelector(".player video"); const b = v.buffered; return b.length && b.end(b.length - 1) > 42; }, null, { timeout: 40000 });
    await player.scrubTo(page, 0.8);
    await player.waitClock(page, 74, 89, 30000);
    const long = await page.evaluate(() => document.querySelector(".player video").duration);
    assert.ok(Math.abs(long - 90) < 1, `the film is 90 s long, here ${long}`);
    assert.deepEqual(refused, []);
    assert.equal(marks.named("path").length, 1, `one way in, kept: ${JSON.stringify(marks.named("path"))}`);
    assert.ok(!lists.some((u) => /\/transcode\/[^/]+\/\d+\//.test(u)), "no job from an offset");
    assert.equal(await page.locator(".player-error").count(), 0);
    const next = await (await fetch(`${srv.url}/stream/transcode/${film.id}/jit/index.m3u8`)).text();
    assert.doesNotMatch(next, /cut=[kg]/, "the next start has the ordinary cut");
  });
}

ui.run({ concurrency: 4 });
