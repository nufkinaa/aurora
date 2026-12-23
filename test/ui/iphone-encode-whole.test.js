// An iPhone that gets an ENCODE of a film (a lighter picture for its line, or
// a film it cannot decode) gets it as the whole film's playlist: every piece
// on the list from the start, made when it is asked for.
//
// It used to be a job from an offset, whose list has no end while the encoder
// runs. Apple's player takes such a list that stops growing for a dead stream,
// and the encoder sleeps whenever it is well ahead: on production that stream
// froze in 19 of 30 plays, a complete list in 6 of 165 (2026-12-22).
"use strict";
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const config = require("../../src/config");
const { suite, player } = require("./helpers");
const { pollPage } = require("./support/poll");

const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.1 Mobile/15E148 Safari/604.1";
const IPHONE = { width: 430, height: 745 };
const asIPhone = (page) => page.addInitScript((ua) => { Object.defineProperty(navigator, "userAgent", { get: () => ua }); }, UA);
const srcOf = (page) => page.evaluate(() => document.querySelector(".player video").getAttribute("src") || "");
// what the page (and Chrome's own HLS player) asked of the server
const asked = (page) => {
  const all = [];
  page.on("request", (r) => { const u = new URL(r.url()); if (/^\/stream\/transcode\//.test(u.pathname)) all.push(`${u.pathname}${u.search}`); });
  return { offset: () => all.filter((u) => /\/transcode\/[^/]+\/\d+\/index\.m3u8/.test(u)), whole: () => all.filter((u) => /\/jit\/index\.m3u8\?v=h264/.test(u)) };
};
// (540 lines high: there is a 480p of it. The suite's own films are 360.)
let film = null;
let old = null; // (one no browser decodes: MPEG-4 Part 2)
const ui = suite({
  setup: async (srv) => {
    const dir = path.join(srv.library.movies, "Encode Film (2019)");
    fs.mkdirSync(dir, { recursive: true });
    await new Promise((resolve, reject) => execFile(config.FFMPEG, [
      "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=960x540:rate=24:duration=60", "-f", "lavfi", "-i", "sine=frequency=330:duration=60",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "48", "-c:a", "ac3", "-ac", "6", "-b:a", "384k", path.join(dir, "Encode Film (2019).mkv"),
    ], { windowsHide: true }, (e) => (e ? reject(e) : resolve())));
    const dir2 = path.join(srv.library.movies, "Older Film (1999)");
    fs.mkdirSync(dir2, { recursive: true });
    await new Promise((resolve, reject) => execFile(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:duration=40", "-c:v", "mpeg4", "-g", "48", path.join(dir2, "Older Film (1999).mkv")],
      { windowsHide: true }, (e) => (e ? reject(e) : resolve())));
    await srv.api.rescan();
    for (const until = Date.now() + 60000; Date.now() < until && !(film && film.duration > 0 && old && old.duration > 0); await new Promise((r) => setTimeout(r, 500))) {
      const { movies } = await srv.api.library();
      film = movies.find((m) => m.title === "Encode Film") || null;
      old = movies.find((m) => m.title === "Older Film") || null;
    }
  },
});

// Where the offset job on the element begins. (Whether it then plays is not asked: Chrome's
// own HLS player gives an error on a list with one piece on it, which is how such a job
// starts, on a bare page too. Apple's plays it.)
const jobFrom = async (page) => Number(/\/transcode\/[^/]+\/(\d+)\//.exec(await srcOf(page))[1]);

ui.test("a lighter picture on an iPhone: the whole film's playlist, from the same spot, and no offset job", { viewport: IPHONE, timeout: 120000 }, async ({ page, srv, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await asIPhone(page);
  const saw = asked(page);
  const marks = player.marks(page);
  await player.open(page, srv, film.id, { min: 1 });
  await player.waitClock(page, 6, 40, 30000);
  const at = await player.clock(page);
  await player.pick(page, "Quality", "Less data");
  await pollPage(page, () => /\/jit\/index\.m3u8\?v=h264-480&seg=fmp4/.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 30000 });
  await player.advancing(page, { by: 1, timeout: 30000 });
  const now = await player.clock(page);
  assert.ok(now >= at - 1 && now <= at + 25, `the same spot: ${at}s before, ${now}s after`);
  assert.deepEqual(saw.offset(), [], "no job from an offset");
  const list = await (await fetch(`${srv.url}${saw.whole()[0]}`)).text();
  assert.match(list, /#EXT-X-PLAYLIST-TYPE:VOD/);
  assert.match(list, /#EXT-X-ENDLIST/, "a list with an end: nothing for the phone to wait on");
  assert.ok(marks.all.some((m) => m.name === "path" && m.path === "jit" && m.v === "h264-480"), JSON.stringify(marks.all.filter((m) => m.name === "path")));
  // and the whole film is there to seek in
  await player.closePanel(page);
  await player.scrubTo(page, 0.8);
  await player.advancing(page, { by: 1, timeout: 30000 }).catch(async (e) => { throw new Error(`the seek: ${e.message} ${JSON.stringify(await player.state(page))} ${JSON.stringify(marks.all.slice(-6))}`); });
  assert.ok((await player.clock(page)) > 40);
  assert.deepEqual(saw.offset(), [], "a seek is a seek, not a new job");
});

// (5.1 on an iPhone is off until a real one has played it: sound.js, aurora-surround)
ui.test("an iPhone set to play 5.1 keeps it on a lighter picture", { viewport: IPHONE, timeout: 120000 }, async ({ page, srv, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await asIPhone(page);
  await page.addInitScript(() => localStorage.setItem("aurora-surround", "1"));
  const saw = asked(page);
  await player.open(page, srv, film.id, { min: 1 });
  await player.waitClock(page, 3, 40, 30000);
  await player.pick(page, "Quality", "Less data");
  await pollPage(page, () => /\/jit\/index\.m3u8\?v=h264-480/.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 30000 });
  await player.advancing(page, { by: 1, timeout: 30000 });
  const list = new URL(saw.whole()[0], srv.url);
  const names = (await (await fetch(list)).text()).split("\n");
  const bytes = async (name) => Buffer.from(await (await fetch(new URL(name, list))).arrayBuffer());
  const file = path.join(srv.library.movies, "..", "piece.mp4");
  fs.writeFileSync(file, Buffer.concat([await bytes(/URI="([^"]+)"/.exec(names.join("\n"))[1]), await bytes(names.find((l) => /^seg/.test(l)))]));
  const channels = await new Promise((resolve, reject) => execFile(config.FFPROBE, ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels", "-of", "csv=p=0", file], (e, out) => (e ? reject(e) : resolve(parseInt(out, 10)))));
  assert.equal(channels, 6);
});

ui.test("a file with no such playlist: the offset job, as before", { viewport: IPHONE, timeout: 120000, allow: [/404/, /Failed to load resource/] }, async ({ page, srv, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await asIPhone(page);
  const saw = asked(page);
  await page.route(/\/jit\/index\.m3u8\?v=h264/, (r) => r.fulfill({ status: 404, body: "This file cannot be re-encoded on the full timeline" }));
  await player.open(page, srv, film.id, { min: 1 });
  await player.waitClock(page, 6, 40, 30000);
  const at = await player.clock(page);
  await player.pick(page, "Quality", "Less data");
  await pollPage(page, () => /\/transcode\/[^/]+\/\d+\/index\.m3u8\?v=h264-480/.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 30000 });
  assert.ok((await jobFrom(page)) >= at - 4, "from where the film was");
  assert.equal(saw.whole().length, 1, "asked for once, not again");
  assert.match(await srcOf(page), /v=h264-480/);
});

ui.test("the playlist is there but the pieces are refused: the offset job takes over where the film was", { viewport: IPHONE, timeout: 120000, allow: [/404/, /Failed to load resource/] }, async ({ page, srv, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await asIPhone(page);
  const saw = asked(page);
  await page.route(/\/jit\/(init\.mp4|seg\d+\.m4s)\?v=h264/, (r) => r.fulfill({ status: 404, body: "No such rendition of this file" }));
  await player.open(page, srv, film.id, { min: 1 });
  await player.waitClock(page, 6, 40, 30000);
  const at = await player.clock(page);
  await player.pick(page, "Quality", "Less data");
  await pollPage(page, () => /\/transcode\/[^/]+\/\d+\/index\.m3u8\?v=h264-480/.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 30000 });
  assert.ok((await jobFrom(page)) >= at - 4, "where the film was, not 0:00");
  assert.equal(saw.offset().filter((u) => /seek=1/.test(u)).length, 1, "one job, not a round of them");
});

// (each of the server's few encoders is somebody's film)
ui.test("a title's page merely opened on an iPhone starts no conversion; Play does", { viewport: IPHONE, timeout: 60000 }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await asIPhone(page);
  const saw = asked(page);
  await goto(`#/movie/${old.id}`);
  const play = page.locator('[data-ui="detail.play"]').first();
  await play.waitFor({ timeout: 20000 });
  await page.waitForTimeout(5000);
  assert.deepEqual([...saw.whole(), ...saw.offset()], []);
  await play.click();
  await pollPage(page, () => document.querySelector(".player video")?.currentTime > 0.5, null, { timeout: 30000 });
  assert.ok(saw.whole().length > 0);
});

ui.run({ concurrency: 1 });
