// The player, on a file the browser plays as it is (Test Film One: MP4,
// H.264 + AAC, English and Hebrew sidecar subtitles): transport, seeking,
// speed, subtitles, the settings menu, resume, leaving, Media Session.
// Episodes are in player-episodes.test.js; the repackaged (hls.js) path,
// audio switching and stall recovery are in player-hls.test.js.
const assert = require("node:assert/strict");
const { suite, player, quietFor, waitForScreen, FILM_SECONDS } = require("./helpers");
// an async check is asked from the test's side (support/poll.js says why)
const { pollPage } = require("./support/poll");

const ui = suite();
const near = (actual, expected, tolerance, what) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: at ${actual.toFixed(2)}s, expected ${expected}s ± ${tolerance}`);

ui.test("the MP4 plays as the file itself, and the clock runs", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  const marks = player.marks(page);
  await player.open(page, srv, lib.film1.id);

  const path = await marks.wait((m) => m.name === "path", 5000, "the path mark");
  assert.equal(path.path, "direct", "this file should need no repackaging");
  const s = await player.state(page);
  assert.ok(s.src.endsWith(`/stream/video/${lib.film1.id}`), `playing ${s.src}`);
  near(s.duration, FILM_SECONDS, 0.5, "duration");
  assert.equal(await page.textContent(".player-name"), "Test Film One");
  await marks.wait((m) => m.name === "first-frame", 5000, "the first-frame mark");
});

ui.test("a double click on Play is one film: one player, and Back leads to the page it was pressed on", async ({ page, srv, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  await page.evaluate(() => {
    window.madeVideos = [];
    const make = document.createElement.bind(document);
    document.createElement = (tag, ...rest) => { const n = make(tag, ...rest); if (tag === "video") window.madeVideos.push(n); return n; };
  });
  const box = await page.locator('[data-ui="detail.play"]').first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (const clickCount of [1, 2]) { await page.mouse.down({ clickCount }); await page.mouse.up({ clickCount }); }
  await player.playing(page);
  assert.equal(await page.evaluate(() => window.madeVideos.filter((v) => v.currentSrc || v.src).length), 1, "a film nobody sees plays along");
  await page.keyboard.press("Escape");
  await page.waitForFunction((id) => location.hash === `#/movie/${id}`, lib.film1.id);
});

ui.test("pause and play: the button, then Space", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);

  await player.press(page, "Play/Pause");
  await page.waitForFunction(() => document.querySelector(".player video").paused);
  const held = (await player.state(page)).t;
  await page.waitForTimeout(600);
  assert.equal((await player.state(page)).t, held, "the clock kept running while paused");

  await player.press(page, "Play/Pause");
  await player.playing(page);

  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelector(".player video").paused);
  await page.keyboard.press("Space");
  await player.playing(page);
});

// How far a press moves the film: from where it was when the press came to where the player put it.
// Read in the page, for the film plays on while a slow machine gets from one step here to the next.
const moves = async (page, act) => {
  await page.evaluate(() => {
    const v = document.querySelector(".player video");
    const at = (window.__move = { from: null, to: null });
    const press = () => { if (at.from == null) at.from = v.currentTime; };
    const land = () => { if (at.from != null) at.to = v.currentTime; };
    for (const e of ["click", "keydown"]) window.addEventListener(e, press, true);
    v.addEventListener("seeking", land);
    at.over = () => { for (const e of ["click", "keydown"]) window.removeEventListener(e, press, true); v.removeEventListener("seeking", land); return at.to - at.from; };
  });
  await act();
  await page.waitForFunction(() => window.__move.to != null && !document.querySelector(".player video").seeking);
  return page.evaluate(() => window.__move.over());
};

ui.test("the ±10 s buttons and the arrow keys move the film ten seconds", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id, { min: 1 });

  near(await moves(page, () => player.press(page, "Forward 10 seconds")), 10, 0.5, "Forward 10");
  await player.advancing(page);
  near(await moves(page, () => player.press(page, "Back 10 seconds")), -10, 0.5, "Back 10");
  await player.advancing(page);

  // pressed quickly: the sum of the presses, as the button says, and the words say how far.
  // (Quickly is less than 0.9 s apart: pressed in the page, whatever the machine is doing)
  await player.wake(page);
  let words = "";
  const four = async () => {
    words = await page.evaluate((button) => {
      for (let i = 0; i < 4; i++) document.querySelector(button).click();
      return document.querySelector(".player-skip").textContent;
    }, player.ctrl("Forward 10 seconds"));
  };
  near(await moves(page, four), 40, 0.5, "four quick presses");
  assert.equal(words, "+40 s");
  await player.advancing(page);

  // the keyboard: focus is not on a control, so left/right seek
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  // (left first: on a busy machine the film of a minute has played on, and less than ten seconds are left of it)
  near(await moves(page, () => page.keyboard.press("ArrowLeft")), -10, 0.5, "ArrowLeft");
  near(await moves(page, () => page.keyboard.press("ArrowRight")), 10, 0.5, "ArrowRight");
  await player.advancing(page);
});

ui.test("a click on the timeline lands there and the film keeps playing", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);

  await player.scrubTo(page, 0.5);
  await page.waitForFunction((want) => Math.abs(document.querySelector(".player video").currentTime - want) < 3, FILM_SECONDS / 2);
  near((await player.state(page)).t, FILM_SECONDS / 2, 2.5, "after a click at 50%");
  await player.advancing(page);
  near(await player.clock(page), FILM_SECONDS / 2, 4, "the printed clock");

  // and back, to a quarter
  await player.scrubTo(page, 0.25);
  await page.waitForFunction((want) => Math.abs(document.querySelector(".player video").currentTime - want) < 3, FILM_SECONDS / 4);
  await player.advancing(page);
  assert.equal((await player.state(page)).paused, false);
});

ui.test("the gear changes the speed and the quality, and marks the choice", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);

  const on = async (what) => (await player.menu(page, what)).filter((i) => i.active).map((i) => i.text);
  assert.deepEqual(await on("Speed"), ["Normal"]);
  await player.pick(page, "Speed", "1.5");
  await page.waitForFunction(() => document.querySelector(".player video").playbackRate === 1.5);
  assert.deepEqual(await on("Speed"), ["1.5"]);
  await player.pick(page, "Speed", "Normal");
  await page.waitForFunction(() => document.querySelector(".player video").playbackRate === 1);
  assert.equal((await on("Quality")).length, 1);
  await player.pick(page, "Quality", "Best");
  assert.deepEqual(await on("Quality"), ["Best"]);
  assert.equal(await page.evaluate(() => localStorage.getItem("aurora-data-mode")), "full", "Best is for every film on this device");
  await player.pick(page, "Quality", "Automatic");
  assert.deepEqual(await on("Quality"), ["Automatic"]);
  assert.equal(await page.evaluate(() => localStorage.getItem("aurora-data-mode")), "auto");
  await player.closePanel(page);
  assert.match(await page.evaluate(() => location.hash), /^#\/play\//, "Escape closed the panel, not the film");
  await player.advancing(page);
});

ui.test("the subtitles: a pick shows its lines, Off hides them, the pick is kept for the person", async ({ page, srv, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await player.open(page, srv, lib.film1.id);

  assert.deepEqual((await player.menu(page, "Subtitles")).map((i) => i.text), ["Off", "English", "Hebrew"], "one line for each language");
  await player.pick(page, "Subtitles", "Hebrew");
  await page.waitForFunction(() => {
    const he = [...document.querySelector(".player video").textTracks].find((t) => t.label === "Hebrew");
    return he && he.mode === "showing" && he.activeCues && he.activeCues.length && /^HE cue/.test(he.activeCues[0].text);
  });
  assert.deepEqual((await player.state(page)).showing, ["Hebrew"], "exactly one track may show");
  await pollPage(page, async (id) => ((await (await fetch("/api/profiles")).json()).find((p) => p.id === id).prefs || {}).subPick === "he", me.id);

  await player.pick(page, "Subtitles", "English");
  await page.waitForFunction(() => {
    const en = [...document.querySelector(".player video").textTracks].find((t) => t.label === "English");
    return en && en.mode === "showing" && en.activeCues && en.activeCues.length && /^EN cue/.test(en.activeCues[0].text);
  });
  assert.deepEqual((await player.state(page)).showing, ["English"]);
  await pollPage(page, async (id) => ((await (await fetch("/api/profiles")).json()).find((p) => p.id === id).prefs || {}).subPick === "en", me.id);

  await player.pick(page, "Subtitles", "Off");
  await page.waitForFunction(() => [...document.querySelector(".player video").textTracks].every((t) => t.mode !== "showing"));
  await pollPage(page, async (id) => ((await (await fetch("/api/profiles")).json()).find((p) => p.id === id).prefs || {}).subPick === "off", me.id);
  assert.deepEqual((await player.menu(page, "Subtitles")).filter((i) => i.active).map((i) => i.text), ["Off"]);
  await player.closePanel(page);
  await player.advancing(page);
});

ui.test("the subtitle choice follows the profile to the next title: Hebrew stays Hebrew, Off stays off", async ({ page, srv, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.ok("PUT", `/api/profiles/${me.id}`, { prefs: { subPick: "he" } }, await api.as(me));
  await signIn(me);
  await player.open(page, srv, lib.film1.id);
  await page.waitForFunction(() => [...document.querySelector(".player video").textTracks].some((t) => t.label === "Hebrew" && t.mode === "showing"));
  assert.deepEqual((await player.state(page)).showing, ["Hebrew"]);

  // leave, switch the remembered pick to "off" (as the menu would), come back
  await player.press(page, "Back");
  await page.waitForSelector(".player", { state: "detached" });
  await api.ok("PUT", `/api/profiles/${me.id}`, { prefs: { subPick: "off" } }, await api.as(me));
  await page.reload();
  await waitForScreen(page);
  await player.open(page, srv, lib.film1.id);
  await page.waitForTimeout(800); // the auto-pick runs at load: give it the chance to get it wrong
  assert.deepEqual((await player.state(page)).showing, []);
});

ui.test("started over, then loaded again in the middle: it goes on, it does not start over once more", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id, { query: "?restart=1" });
  await player.scrubTo(page, 0.5);
  await page.waitForFunction((want) => Math.abs(document.querySelector(".player video").currentTime - want) < 3, FILM_SECONDS / 2);
  await player.advancing(page, { by: 7 }); // (its place is saved every five seconds)
  await page.reload();
  await player.playing(page, { id: lib.film1.id });
  assert.ok((await player.state(page)).t > FILM_SECONDS / 2 - 6, "back at the start");
});

ui.test("resume: leave part-way, reopen, and it picks up there (not at 0, not later)", async ({ page, srv, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto("#/movies");
  await player.open(page, srv, lib.film1.id);
  await player.scrubTo(page, 0.5);
  await page.waitForFunction((want) => Math.abs(document.querySelector(".player video").currentTime - want) < 3, FILM_SECONDS / 2);
  await player.advancing(page, { by: 1 });
  const left = (await player.state(page)).t;

  await player.press(page, "Back");
  await page.waitForSelector(".player", { state: "detached" });
  // leaving saves; the title's card says how far in it is
  await pollPage(page, async (a) => {
    const [id, token] = a;
    const r = await fetch(`/api/profiles/${id}/state`, { headers: token ? { "X-Profile-Token": token } : {} });
    const p = (await r.json()).progress || {};
    return Object.values(p).some((x) => x.position > 10);
  }, [me.id, null]);
  const saved = (await api.state(me)).progress[lib.film1.id];
  near(saved.position, left, 2, "the saved position");

  await player.open(page, srv, lib.film1.id, { min: 5 });
  const back = (await player.state(page)).t;
  assert.ok(back > 10, `reopened at ${back.toFixed(1)}s: that is the start, not a resume`);
  assert.ok(back <= left + 1.5, `reopened at ${back.toFixed(1)}s, PAST where it was left (${left.toFixed(1)}s)`);
  assert.ok(back >= left - 10, `reopened at ${back.toFixed(1)}s, more than ten seconds before where it was left (${left.toFixed(1)}s)`);
  // and says so: four seconds before the saved second, on a file that plays
  // directly exactly as on one that is repackaged
  const at = Math.max(0, Math.floor(saved.position) - 4);
  assert.match(await page.textContent(".player .player-note"), new RegExp(`From 0:${String(at).padStart(2, "0")}(?!\\d)`));
});

ui.test("left more than a day ago: it picks up twenty seconds earlier, not four", async ({ page, srv, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 35, 60);
  await page.route(/\/api\/profiles\/[^/]+\/state/, async (r) => {
    const got = await (await r.fetch()).json();
    for (const row of Object.values(got.progress || {})) row.updatedAt = Date.now() - 26 * 3600 * 1000;
    await r.fulfill({ json: got });
  });
  await signIn(me);
  const said = page.waitForFunction(() => { const n = document.querySelector(".player .player-note"); return n && /^From /.test(n.textContent) && n.textContent; }, null, { polling: 100, timeout: 60000 }); // (it stands for four seconds)
  await player.open(page, srv, lib.film1.id, { min: 5 });
  assert.match(await (await said).jsonValue(), /From 0:15(?!\d)/);
});

ui.test("Start over from the note goes back to the top", async ({ page, srv, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 30, 60);
  await signIn(me);
  await player.open(page, srv, lib.film1.id, { min: 5 });
  await page.click('.player .player-note button:has-text("Start over")');
  await page.waitForFunction(() => document.querySelector(".player video").currentTime < 5);
  await player.advancing(page);
});

ui.test("leaving returns to the screen you came from: the Back button, and the Back key", async ({ page, srv, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  await player.open(page, srv, lib.film1.id);
  await player.press(page, "Back");
  await page.waitForFunction(() => location.hash === "#/movies");
  await page.waitForSelector(".player", { state: "detached" });
  await page.waitForSelector(".grid .card");

  await goto("#/shows");
  await player.open(page, srv, lib.film1.id);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => location.hash === "#/shows");
  await page.waitForSelector(".player", { state: "detached" });

  // the browser's own Back (a phone's swipe): an open panel first, then the film
  await player.open(page, srv, lib.film1.id);
  await player.menu(page, "Subtitles");
  await page.goBack();
  await page.waitForSelector(".player .player-panel", { state: "detached" });
  await player.advancing(page);
  await page.goBack();
  await page.waitForFunction(() => location.hash === "#/shows");
  await page.waitForSelector(".player", { state: "detached" });
});

ui.test("Media Session carries the title and a picture; AirPlay is not offered", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  const ms = await player.mediaSession(page);
  assert.ok(ms, "navigator.mediaSession.metadata is not set");
  assert.equal(ms.title, "Test Film One");
  assert.equal(ms.album, "Aurora");
  assert.ok(ms.artwork >= 1, "no artwork");
  assert.equal(await page.evaluate(() => navigator.mediaSession.playbackState), "playing");

  // AirPlay is Safari's
  await player.wake(page);
  assert.equal(await page.locator(player.ctrl("AirPlay")).isVisible(), false, "the AirPlay button is showing in Chrome");

  await player.press(page, "Play/Pause");
  await page.waitForFunction(() => navigator.mediaSession.playbackState === "paused");
});

ui.test("Mute and the M key silence and restore the sound", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  const muted = () => page.evaluate(() => { const v = document.querySelector(".player video"); return v.muted || v.volume === 0; });
  assert.equal(await muted(), false);
  await player.press(page, "Mute");
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v.muted || v.volume === 0; });
  await page.keyboard.press("m");
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return !v.muted && v.volume > 0; });
  await player.advancing(page);
});

ui.test("the end of a film: how was it, once for each title, and Back goes to where it was opened from", async ({ page, srv, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto("#/movies");
  await player.open(page, srv, lib.film1.id);
  await player.jump(page, FILM_SECONDS - 3);
  await page.waitForSelector(".player.ended .player-end");
  await page.click('.player-end button:has-text("It was good")');
  await page.waitForSelector('.player-end button:has-text("It was good")', { state: "detached" });
  await page.keyboard.press("Escape");
  await page.waitForSelector(".player", { state: "detached" });
  await page.waitForFunction(() => location.hash === "#/movies");
  const st = await api.state(me);
  assert.ok(st.progress[lib.film1.id].finished, "the film is not marked finished");
  assert.deepEqual(Object.values(st.ratings || {}).map((r) => (r && r.stars) || r), [4]);

  // asked once: the second time the end has no question
  await player.open(page, srv, lib.film1.id, { query: "?restart=1" });
  await player.jump(page, FILM_SECONDS - 2);
  await page.waitForFunction(() => document.querySelector(".player").classList.contains("ended") || !document.querySelector(".player"));
  await page.locator(".player-end h2").first().waitFor();
  assert.equal(await page.locator('.player-end button:has-text("Loved it")').count(), 0);
});

ui.test("nothing is reported for ten seconds after leaving the player", async ({ page, srv, goto, signIn, freshProfile, lib, problems }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  await player.open(page, srv, lib.film1.id);
  await player.pick(page, "Subtitles", "Hebrew");
  await player.scrubTo(page, 0.4);
  await player.advancing(page);
  await player.press(page, "Back");
  await page.waitForSelector(".player", { state: "detached" });
  await page.waitForSelector(".grid .card");
  // every timer, listener and request the player owned should be gone
  const requests = [];
  page.on("request", (r) => { if (/\/stream\/|\/api\/play-mark/.test(r.url())) requests.push(r.url()); });
  await quietFor(page, problems, 10000);
  assert.equal(await page.locator("video").count(), 0, "a <video> element outlived the player");
  assert.deepEqual(requests, [], "the player kept asking for media after it was closed");
});

// The watch history is read when the player opens, and the save loop writes
// over it. If it could not be read at all, saving would replace a real resume
// point with the few seconds just watched from 0:00.
ui.test("watch history that cannot be read: the film plays, nothing is saved, the real resume point survives", {
  allow: [/Failed to load resource.*503/],
}, async ({ page, srv, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 40, FILM_SECONDS);
  await signIn(me);
  // this tab never gets the history: every read of it fails
  let reads = 0;
  await page.route(`**/api/profiles/${me.id}/state`, (route) => { reads++; route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"down"}' }); });
  const saves = [];
  page.on("request", (req) => { if (req.method() === "POST" && /\/api\/profiles\/[^/]+\/progress$/.test(new URL(req.url()).pathname)) saves.push(req.postData()); });

  await goto("#/movies");
  const before = reads;
  await player.open(page, srv, lib.film1.id);
  assert.ok(reads - before >= 2, `the read is tried again before giving up (${reads - before} read(s) on opening)`);
  await page.waitForFunction(() => document.getElementById("toasts").innerText.includes("couldn't read where you were"));
  // nothing to resume from: it starts at the top
  assert.equal(await page.locator(".player .player-note", { hasText: "Start over" }).count(), 0);
  assert.ok((await player.state(page)).t < 15, "started near the beginning");

  // watch past a save tick, pause (which saves), and leave (which saves)
  await player.advancing(page, { by: 6 });
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelector(".player video").paused);
  await player.press(page, "Back");
  await page.waitForSelector(".player", { state: "detached" });
  await page.waitForTimeout(800);

  assert.deepEqual(saves, [], "progress was sent to the server");
  const kept = (await api.state(me)).progress[lib.film1.id];
  assert.equal(kept.position, 40, "the resume point on the server was overwritten");
});

ui.test("a failed read with the history already in hand still resumes and still saves", {
  allow: [/Failed to load resource.*503/],
}, async ({ page, srv, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 30, FILM_SECONDS);
  await signIn(me);
  await goto("#/movies"); // boot read the history
  await page.route(`**/api/profiles/${me.id}/state`, (route) => route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"down"}' }));
  await player.open(page, srv, lib.film1.id, { min: 5 });
  assert.ok((await player.state(page)).t > 20, "resumed from the history the tab already had");
  assert.equal(await page.locator("#toasts", { hasText: "couldn't read where you were" }).count(), 0);
  // (it resumed four seconds before 30: watch until well past it)
  await page.waitForFunction(() => document.querySelector(".player video").currentTime > 33, null, { timeout: 30000 });
  await player.press(page, "Back");
  await page.waitForSelector(".player", { state: "detached" });
  await page.unroute(`**/api/profiles/${me.id}/state`);
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 40; i++) {
      if ((await api.state(me)).progress[lib.film1.id].position > 32) return;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error("leaving the player did not save the new position");
  });
});

ui.run({ concurrency: 6 });
