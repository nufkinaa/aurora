// What stands where in the player on a phone and a tablet: a finger meets the button it aims at,
// words stay on their line, a face without a photograph has its letters, and nothing reaches out of
// the picture.
"use strict";
const assert = require("node:assert/strict");
const { suite, player, goto } = require("./helpers");
const { cueBoxes } = require("./support/cue-boxes");

const ui = suite();
const FINGER = { hasTouch: true, isMobile: true };
// (Chrome has no camera strip: an iPhone's own)
const edges = (page, [t, b, sides]) => page.evaluate(([t, b, sides]) => {
  const s = document.getElementById("edges") || document.head.appendChild(Object.assign(document.createElement("style"), { id: "edges" }));
  s.textContent = `:root, .player { --safe-t: ${t}px !important; --safe-b: ${b}px !important; --safe-l: ${sides}px !important; --safe-r: ${sides}px !important; }`;
}, [t, b, sides]);
// The controls stay (a wheel over the player is a sign of life): a slow machine is not what is looked at here.
const staysAwake = (page) => page.evaluate(() => {
  const wake = () => { const o = document.querySelector(".player"); if (o) o.dispatchEvent(new Event("wheel")); };
  wake();
  setInterval(wake, 400);
});
const stop = async (page) => {
  await page.evaluate(() => document.querySelector(".player video").pause());
  await page.waitForFunction(() => document.querySelector(".player").classList.contains("paused"));
};

// Everything that can be pressed or read there, two and two: what lies over what. (What is under a
// panel must not even shine through it.)
const over = (page) => page.evaluate(() => {
  const all = [...document.querySelectorAll(".player button, .player :is(.scrubber, .player-title, .player-note, .player-card, .player-panel)")]
    .filter((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.offsetWidth)
    .map((e) => ({ e, name: e.getAttribute("aria-label") || e.textContent.slice(0, 30) || e.className, b: e.getBoundingClientRect() }));
  return all.flatMap((x, i) => all.slice(i + 1).filter((y) => !x.e.contains(y.e) && !y.e.contains(x.e)
    && Math.min(x.b.right, y.b.right) - Math.max(x.b.left, y.b.left) > 1 && Math.min(x.b.bottom, y.b.bottom) - Math.max(x.b.top, y.b.top) > 1).map((y) => `${x.name} + ${y.name}`));
});
// What is wider than the place it has: a word cut off at an edge.
const cut = (page) => page.evaluate(() => [...document.querySelectorAll(".player :is(.player-card, .player-note, .player-controls, .btn)")]
  .filter((e) => e.offsetWidth && e.scrollWidth > e.clientWidth + 1).map((e) => `${e.textContent.slice(0, 40)}: ${e.scrollWidth} in ${e.clientWidth}`));
// [width, height, the strips of an iPhone at the top, the bottom and the sides]
const SCREENS = [[568, 320, 0, 0, 0], [812, 335, 0, 21, 44], [852, 393, 0, 21, 59], [320, 568, 0, 0, 0], [375, 667, 0, 0, 0], [393, 852, 59, 34, 0], [820, 1180, 24, 20, 0], [1180, 820, 24, 20, 0]];
const LONG = "The Extraordinarily Long Journey of Benjamin Weissenfeld and His Brothers";

for (const [what, story] of [["film1", "a film"], ["e1", "an episode with the next one's card"]]) ui.test(`nothing in the player lies over another thing, so a finger on Back 10 seconds does not start the film over: ${story}`, { viewport: { width: 568, height: 320 }, device: FINGER, timeout: 60000 }, async ({ page, srv, lib, api, signIn, freshProfile }) => {
  const card = what === "e1";
  const me = await freshProfile();
  // (at 16 seconds this episode has the next one's card up: then there is the least room)
  await api.setProgress(me, lib[what].id, 20, card ? 45 : 60);
  // (the news is there for four seconds and the next episode begins in fifteen: here until every screen was looked at)
  await page.addInitScript(() => {
    const { setTimeout: soon, setInterval: often } = window;
    window.setTimeout = (f, ms, ...a) => soon(f, ms === 4000 ? 60000 : ms, ...a);
    window.setInterval = (f, ms, ...a) => often(f, ms === 1000 ? 60000 : ms, ...a);
  });
  await signIn(me);
  await goto(page, srv, `#/play/${lib[what].id}`, { selector: "#app .player video" });
  await page.waitForSelector(".player-note:has-text('Start over')", { timeout: 30000 });
  if (card) await page.waitForSelector(".player-card", { timeout: 20000 });
  await staysAwake(page);
  await stop(page);
  // (in the middle of a line of the subtitles)
  await page.waitForFunction(() => [...document.querySelector(".player video").textTracks].some((t) => t.mode === "showing" && t.cues && t.cues.length), null, { timeout: 20000 });
  await page.evaluate(() => {
    const v = document.querySelector(".player video");
    const lines = [...v.textTracks].filter((t) => t.mode === "showing").flatMap((t) => [...t.cues]);
    const line = lines.reduce((a, b) => (Math.abs(b.startTime - v.currentTime) < Math.abs(a.startTime - v.currentTime) ? b : a));
    v.currentTime = (line.startTime + line.endTime) / 2;
  });
  const look = async (kind, subtitles = false) => {
    for (const [width, height, ...strips] of SCREENS) {
      await page.setViewportSize({ width, height });
      await edges(page, strips);
      await page.evaluate(() => dispatchEvent(new Event("resize"))); // (the strips came after the turn)
      // (at rest: news and cards slide in, the keys rise)
      await page.waitForFunction(() => !document.querySelector(".player").matches(".quiet, .waiting") && ![...document.querySelectorAll(".player :not(.card-bar *)")].some((e) => e.checkVisibility() && e.getAnimations().some((x) => x.playState === "running" && x.effect.getTiming().iterations !== Infinity)));
      await page.evaluate(() => new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); }));
      assert.deepEqual(await over(page), [], `${width}x${height}, ${kind}`);
      assert.deepEqual(await cut(page), [], `${width}x${height}, ${kind}: a word is cut off`);
      // (the subtitles on a phone held upright: between the keys and the card)
      if (!card || width > height || !subtitles) continue;
      const room = await page.evaluate(() => [Math.max(...[...document.querySelectorAll(".player-keys button")].map((e) => e.getBoundingClientRect().bottom)), document.querySelector(".player-card").getBoundingClientRect().top]);
      const words = await cueBoxes(page);
      assert.ok(words.length && words.every((w) => w.top >= room[0] - 1 && w.bottom <= room[1] + 1), `${width}x${height}, ${kind}: the subtitles stand at ${JSON.stringify(words)}, there is room at ${JSON.stringify(room)}`);
    }
  };
  await look("with the news", true);
  await page.evaluate((t) => { document.querySelector(".player-name").textContent = t; }, LONG);
  await look("with the news and a long title");
  if (card) {
    await page.evaluate((t) => { document.querySelector(".player-card b").textContent = t; }, LONG);
    await look("with the news and a long title on the card");
  }
  await page.locator(".player .player-who").tap();
  await page.waitForSelector(".player-panel");
  await look("with Who is this?");
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.querySelector(".player-note").replaceChildren());
  await page.waitForFunction(() => !document.querySelector(".player-panel"));
  await look("without the news", true);
});

ui.test("“Who is this?” stands on one line beside an episode's buttons, on the narrowest phone too", { viewport: { width: 320, height: 568 }, device: FINGER }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.e1.id);
  await staysAwake(page);
  await stop(page);
  await page.waitForSelector(".player .next-btn:not(.hidden)");
  for (const [width, height, said] of [[320, 568, "Who?"], [360, 740, "Who is this?"], [375, 667, "Who is this?"], [393, 852, "Who is this?"], [568, 320, "Who is this?"], [852, 393, "Who is this?"]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const row = await page.evaluate(() => {
      const who = document.querySelector(".player-who");
      const words = document.createRange();
      words.selectNodeContents(who);
      const tools = [...document.querySelectorAll(".player-tools button:not(.hidden)")].map((b) => b.getBoundingClientRect());
      return {
        said: who.innerText, lines: new Set([...words.getClientRects()].filter((r) => r.width).map((r) => Math.round(r.top))).size,
        left: words.getBoundingClientRect().left, end: words.getBoundingClientRect().right, high: who.offsetHeight,
        tools: tools.length, first: tools[0].left, last: tools.at(-1).right, narrow: Math.min(...tools.map((r) => r.width)),
      };
    });
    const at = `${width}x${height}: ${JSON.stringify(row)}`;
    assert.equal(row.tools, 5, at);
    assert.equal(row.lines, 1, at);
    assert.equal(row.said, said, at);
    assert.ok(row.left >= 0 && row.end <= row.first && row.last <= width && row.narrow >= 44 && row.high >= 44, at);
    // (read out loud it is the whole question everywhere)
    assert.equal(await page.getByRole("button", { name: "Who is this?", exact: true }).count(), 1, at);
  }
});

ui.test("“Who is this?”: somebody without a photograph has the letters of the name, as on the title's page", { viewport: { width: 375, height: 667 }, device: FINGER, allow: [/\/img\//] }, async ({ page, srv, lib, signIn, freshProfile }) => {
  const cast = [{ name: "Mara Lindqvist", role: "The Captain", photo: null }, { name: "Cher", photo: null }, { name: "נועה ברקוביץ", photo: null }, { name: "Tom Reyes", photo: "https://image.tmdb.org/t/p/w185/gone.jpg" }];
  await page.route(/\/api\/imdb-for\?/, (r) => r.fulfill({ json: { imdbId: "tt7000001" } }));
  await page.route(/\/api\/xray\?/, (r) => r.fulfill({ json: { title: "x", cast, crew: [] } }));
  await page.route(/\/img\/(ext|poster|meta)/, (r) => r.fulfill({ status: 404, body: "" }));
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  await staysAwake(page);
  await stop(page);
  await page.locator(".player .player-who").tap();
  await page.waitForFunction(() => document.querySelectorAll(".who-list li").length === 4 && !document.querySelector(".who-list img"));
  assert.deepEqual(await page.locator(".who-face").allTextContents(), ["ML", "C", "נב", "TR"]);
});

ui.test("nothing in the player reaches out of it: whatever is brought into view, the picture stays where it is", { viewport: { width: 820, height: 1180 }, device: FINGER }, async ({ page, srv, lib, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  await staysAwake(page);
  await page.evaluate(() => { document.querySelector(".player video").currentTime = 45; });
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return !v.seeking && v.currentTime >= 45; });
  await stop(page);
  for (const [width, height] of [[820, 1180], [1180, 820], [393, 852], [320, 568], [852, 393]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const now = await page.evaluate(() => {
      const box = document.querySelector(".player");
      const back = () => box.querySelector(".player-top button").getBoundingClientRect().left;
      const was = back();
      const v = box.querySelector("video");
      const line = box.querySelector(".scrubber").getBoundingClientRect();
      const dot = box.querySelector(".track-dot").getBoundingClientRect().right;
      for (const e of box.querySelectorAll("*")) e.scrollIntoView({ inline: "end", block: "end" });
      return { left: box.scrollLeft, top: box.scrollTop, back: back() - was, dot: dot - line.left - (line.width * v.currentTime) / v.duration };
    });
    assert.deepEqual([now.left, now.top, now.back], [0, 0, 0], `${width}x${height}: slid to the side, down, and Back with it`);
    assert.ok(Math.abs(now.dot) < 2, `${width}x${height}: the dot stands ${now.dot} px from where the film is`);
  }
});

ui.run();
