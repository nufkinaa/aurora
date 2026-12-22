// The player across episodes (Test Show S01E01–E03, 45 s each): the Next
// episode button, Up next and its countdown, "Still watching?", what carries
// from one episode to the next, and where leaving an episode lands.
//
// Up next appears when 30 s are left (the window is max(30 s, 5% of the
// runtime), capped at 90 s), i.e. 15 s into these episodes, and counts down
// 15 s before it starts the next one.
const assert = require("node:assert/strict");
const { suite, player, EPISODE_SECONDS } = require("./helpers");
// an async check is asked from the test's side (support/poll.js says why)
const { pollPage } = require("./support/poll");

const ui = suite();
const UPNEXT_AT = EPISODE_SECONDS - 30;
const next = player.ctrl("Next episode");

ui.test("the Next episode button is there on episode 1, and pressing it plays episode 2", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.e1.id);
  assert.match(await page.textContent(".player-sub"), /^S1 E1/);

  // it learns what is next a moment after the start
  await page.waitForSelector(`${next}:not(.hidden)`, { state: "attached" });
  assert.match(await page.getAttribute(next, "title"), /S1 E2/);

  await player.tag(page);
  await player.press(page, "Next episode");
  await player.playing(page, { id: lib.e2.id, fresh: true });
  assert.match(await page.textContent(".player-sub"), /^S1 E2/);
  assert.ok((await player.state(page)).t < 8, "episode 2 did not start at its beginning");
  // a press is not "started by itself": no night is being counted
  assert.equal(await page.evaluate(() => sessionStorage.getItem("aurora-auto-run")), null);
});

ui.test("the last episode has no Next episode button", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.e3.id);
  await page.waitForTimeout(2500); // the lookup runs 1.5 s after the start
  assert.ok(await page.locator(next).evaluate((b) => b.classList.contains("hidden")));
});

ui.test("Up next appears near the end of episode 1, counts down, and starts episode 2 by itself", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.e1.id);
  assert.equal(await page.locator(".player .upnext").count(), 0, "Up next is up at the very start");

  // two seconds before its moment: not yet
  await player.jump(page, UPNEXT_AT - 2);
  await page.waitForFunction((t) => document.querySelector(".player video").currentTime >= t, UPNEXT_AT - 2);
  assert.equal(await page.locator(".player .upnext").count(), 0, "Up next came early");

  const card = page.locator(".player .upnext");
  await card.waitFor({ timeout: 8000 });
  const shownAt = (await player.state(page)).t;
  assert.ok(shownAt >= UPNEXT_AT - 0.5 && shownAt <= UPNEXT_AT + 3, `Up next appeared at ${shownAt.toFixed(1)}s, expected about ${UPNEXT_AT}s`);
  assert.equal(await card.locator(".card-words small").textContent(), "Next episode");
  assert.match(await card.locator(".card-words b").textContent(), /S1 E2/);
  const count = Number(await card.locator(".card-count").textContent());
  assert.ok(count >= 12 && count <= 15, `the countdown reads ${count}`);
  // ...and it is counting
  await page.waitForFunction((c) => Number(document.querySelector(".player .upnext .card-count").textContent) < c, count);

  await player.tag(page);
  await player.playing(page, { id: lib.e2.id, fresh: true, timeout: 25000 });
  assert.match(await page.textContent(".player-sub"), /^S1 E2/);
  assert.ok((await player.state(page)).t < 8, "episode 2 did not start at its beginning");
  // the lock screen follows to the new episode
  const ms = await player.mediaSession(page);
  assert.ok(ms, "Media Session metadata was wiped by the episode change");
  assert.equal(ms.title, "S1 E2");
  assert.equal(ms.artist, "Test Show");
});

ui.test("Media Session names the episode, and still does after going to the next one", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.e1.id);
  assert.deepEqual(await player.mediaSession(page), { title: "S1 E1", artist: "Test Show", album: "Aurora", artwork: 1 });
  await page.waitForSelector(`${next}:not(.hidden)`, { state: "attached" });
  await player.tag(page);
  await player.press(page, "Next episode");
  await player.playing(page, { id: lib.e2.id, fresh: true });
  // the old player's teardown must not blank what the new one wrote
  await page.waitForTimeout(1500);
  assert.deepEqual(await player.mediaSession(page), { title: "S1 E2", artist: "Test Show", album: "Aurora", artwork: 1 });
  assert.equal(await page.evaluate(() => navigator.mediaSession.playbackState), "playing");
});

ui.test("Play on the card starts the next episode at once; Watch the credits keeps this one", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.e1.id);
  await player.jump(page, UPNEXT_AT + 1);
  const card = page.locator(".player .upnext");
  await card.waitFor({ timeout: 8000 });

  await card.locator("button", { hasText: "Watch the credits" }).click();
  await card.waitFor({ state: "detached" });
  await page.waitForTimeout(1500);
  assert.equal(await card.count(), 0, "Up next came back after being dismissed");
  assert.ok((await page.evaluate(() => location.hash)).includes(lib.e1.id));
  await player.advancing(page);

  // a fresh visit: the card again, and this time Play
  await player.press(page, "Back");
  await page.waitForSelector(".player", { state: "detached" });
  await player.open(page, srv, lib.e1.id, { query: "?restart=1" });
  await player.jump(page, UPNEXT_AT + 1);
  await card.waitFor({ timeout: 8000 });
  await player.tag(page);
  await card.locator(".btn-primary").click();
  await player.playing(page, { id: lib.e2.id, fresh: true });
  assert.equal(await page.evaluate(() => sessionStorage.getItem("aurora-auto-run")), null, "a press of Play was counted as an automatic start");
});

ui.test("with autoplay off, Up next offers the episode but does not count down or start it", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await page.addInitScript(() => {
    try {
      const all = JSON.parse(localStorage.getItem("aurora-player") || "{}");
      all.autoplayNext = false;
      localStorage.setItem("aurora-player", JSON.stringify(all));
    } catch {}
  });
  await player.open(page, srv, lib.e1.id);
  await player.jump(page, UPNEXT_AT + 1);
  const card = page.locator(".player .upnext");
  await card.waitFor({ timeout: 8000 });
  assert.equal(await card.locator(".card-count").count(), 0, "a countdown is showing with autoplay off");
  await page.waitForTimeout(2500);
  assert.equal(await card.locator(".card-count").count(), 0);
  assert.ok((await page.evaluate(() => location.hash)).includes(lib.e1.id));
});

ui.test("Still watching? after two and a half hours without a touch: nothing starts by itself", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  // what a player hands to the episode it starts by itself: the time of the last touch
  const touched = (minutes, id) => page.addInitScript(({ minutes, id }) => {
    try { if (!sessionStorage.getItem("ui-run")) { sessionStorage.setItem("ui-run", "1"); sessionStorage.setItem("aurora-auto-run", JSON.stringify({ touch: Date.now() - minutes * 60000, to: id })); } } catch {}
  }, { minutes, id });
  await touched(151, lib.e2.id);
  // straight to the address, the way an automatic start arrives: a key or a click would count
  await page.goto(`${srv.url}/#/play/${lib.e2.id}`);
  await player.playing(page, { id: lib.e2.id });
  await player.jump(page, UPNEXT_AT + 1);

  const card = page.locator(".player .upnext");
  await card.waitFor({ timeout: 8000 });
  assert.equal(await card.locator(".card-words b").textContent(), "Still watching?");
  assert.equal(await card.locator(".card-count").count(), 0, "it counts down on Still watching?");
  await page.waitForTimeout(4000);
  assert.ok((await page.evaluate(() => location.hash)).includes(lib.e2.id));

  await player.tag(page);
  await card.locator("button", { hasText: "Keep watching" }).click();
  await player.playing(page, { id: lib.e3.id, fresh: true });
});

ui.test("less than that, or another episode's run: the countdown is there", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await page.addInitScript((id) => {
    try { sessionStorage.setItem("aurora-auto-run", JSON.stringify({ touch: Date.now() - 9 * 3600000, to: id })); } catch {}
  }, lib.e3.id); // names episode 3; episode 1 is what gets opened
  await page.goto(`${srv.url}/#/play/${lib.e1.id}`);
  await player.playing(page, { id: lib.e1.id });
  await player.jump(page, UPNEXT_AT + 1);
  const card = page.locator(".player .upnext");
  await card.waitFor({ timeout: 8000 });
  assert.match(await card.locator(".card-count").textContent(), /^\d+$/);
});

ui.test("the episodes of the season, inside the player: it opens at this one, and a press goes to another", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.e2.id);
  const eps = await player.menu(page, "Episodes");
  assert.equal(eps.length, 3);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-current")), "true", "it does not open at the episode that plays");
  await player.tag(page);
  await page.locator(".player .ep-line").nth(2).click();
  await player.playing(page, { id: lib.e3.id, fresh: true });
  assert.match(await page.textContent(".player-sub"), /^S1 E3/);
});

ui.test("the subtitle picked on one episode is on for the next", async ({ page, srv, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await player.open(page, srv, lib.e1.id);
  await player.pick(page, "Subtitles", "Hebrew");
  await page.waitForFunction(() => [...document.querySelector(".player video").textTracks].some((t) => t.label === "Hebrew" && t.mode === "showing"));
  await pollPage(page, async (id) => ((await (await fetch("/api/profiles")).json()).find((p) => p.id === id).prefs || {}).subPick === "he", me.id);
  assert.equal((await api.profile(me.id)).prefs.subPick, "he");

  await page.waitForSelector(`${next}:not(.hidden)`, { state: "attached" });
  await player.tag(page);
  await player.press(page, "Next episode");
  await player.playing(page, { id: lib.e2.id, fresh: true });
  await page.waitForFunction(() => {
    const he = [...document.querySelector(".player video").textTracks].find((t) => t.label === "Hebrew");
    return he && he.mode === "showing" && he.activeCues && he.activeCues.length && /^HE e2 cue/.test(he.activeCues[0].text);
  });
  assert.deepEqual((await player.state(page)).showing, ["Hebrew"]);
});

ui.test("an episode resumes where it was left", async ({ page, srv, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.e2.id, 14, EPISODE_SECONDS);
  await signIn(me);
  await player.open(page, srv, lib.e2.id, { min: 5 });
  const t = (await player.state(page)).t;
  assert.ok(t >= 9 && t <= 16.5, `episode 2 resumed at ${t.toFixed(1)}s, expected just before 14s`);
  // four seconds early (saved at 14), whichever way the file plays
  assert.match(await page.textContent(".player .player-note"), /From 0:10(?!\d)/);
});

ui.test("leaving an episode: back to where it was opened from, however many went by, and never into the player again", async ({ page, srv, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto("#/movies");
  await goto("#/shows");
  await player.open(page, srv, lib.e1.id);
  await page.waitForSelector(`${next}:not(.hidden)`, { state: "attached" });
  await player.tag(page);
  await player.press(page, "Next episode");
  await player.playing(page, { id: lib.e2.id, fresh: true });
  await player.jump(page, 12);
  await player.advancing(page);
  await player.press(page, "Back");
  await page.waitForFunction(() => location.hash === "#/shows");
  await page.waitForSelector(".player", { state: "detached" });
  const p = (await api.state(me)).progress[lib.e2.id];
  assert.ok(p && p.position >= 11 && p.position <= 16, JSON.stringify(p));
  // the browser's own Back from there: the page before, not the film
  await page.goBack();
  await page.waitForFunction(() => location.hash === "#/movies");
  assert.equal(await page.locator(".player").count(), 0);
});

ui.test("opened from nowhere (a link, a new tab), Back goes to the show's own page", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await page.goto(`${srv.url}/#/play/${lib.e1.id}`);
  await player.playing(page, { id: lib.e1.id });
  await page.keyboard.press("Escape");
  await page.waitForFunction((id) => location.hash === `#/show/${id}`, lib.show.id);
  await page.waitForSelector(".player", { state: "detached" });
});

ui.run({ concurrency: 6 });
