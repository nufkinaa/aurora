// What stands where in the player on a phone and a tablet: a finger meets the button it aims at,
// words stay on their line, a face without a photograph has its letters, and nothing reaches out of
// the picture.
"use strict";
const assert = require("node:assert/strict");
const { suite, player, goto } = require("./helpers");

const ui = suite();
const FINGER = { hasTouch: true, isMobile: true };
// (Chrome has no camera strip: an iPhone's own, on its side)
const edges = (page, b, sides) => page.evaluate(([b, sides]) => {
  const s = document.getElementById("edges") || document.head.appendChild(Object.assign(document.createElement("style"), { id: "edges" }));
  s.textContent = `:root, .player { --safe-b: ${b}px !important; --safe-l: ${sides}px !important; --safe-r: ${sides}px !important; }`;
}, [b, sides]);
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

// Which of the big keys has the news over a part of it.
const covered = (page) => page.evaluate(() => [...document.querySelectorAll(".player-keys button")].flatMap((key) => {
  const b = key.getBoundingClientRect();
  let over = 0;
  for (let x = 0; x < 7; x++) for (let y = 0; y < 7; y++) {
    const at = document.elementFromPoint(b.left + 1 + ((b.width - 2) * x) / 6, b.top + 1 + ((b.height - 2) * y) / 6);
    if (at && at.closest(".player-note")) over++;
  }
  return over ? [`${key.getAttribute("aria-label")}: ${over} of 49 places`] : [];
}));

// [the film or the episode, width, height, the strip at the bottom, the strips at the sides]. At 16
// seconds the episode has the next one's card up: then there is the least room, held upright too.
for (const [what, width, height, b, sides] of [
  ["film1", 568, 320, 0, 0], ["film1", 812, 335, 21, 44], ["film1", 852, 393, 21, 59],
  ["e1", 568, 320, 0, 0], ["e1", 812, 335, 21, 44], ["e1", 320, 568, 0, 0], ["e1", 375, 667, 0, 0],
]) ui.test(`news never lies over the big keys, so a finger on Back 10 seconds does not start the film over: ${what === "e1" ? "an episode with the next one's card" : "a film"}, ${width}x${height}`, { viewport: { width, height }, device: FINGER }, async ({ page, srv, lib, api, signIn, freshProfile }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib[what].id, 20, what === "e1" ? 45 : 60);
  await signIn(me);
  await goto(page, srv, "#/movies");
  await edges(page, b, sides);
  await goto(page, srv, `#/play/${lib[what].id}`, { selector: "#app .player video" });
  await page.waitForSelector(".player-note:has-text('Start over')", { timeout: 30000 });
  if (what === "e1") await page.waitForSelector(".player-card", { timeout: 20000 });
  await staysAwake(page);
  // (at rest: the news slides in from a little below)
  await page.waitForFunction(() => !document.querySelector(".player").matches(".quiet, .waiting") && !document.querySelector(".player-note").getAnimations().length);
  const over = await covered(page);
  assert.match(await page.textContent(".player-note"), /Start over/, "the news was gone before it was looked at");
  assert.deepEqual(over, []);
  const note = await page.locator(".player-note").boundingBox();
  assert.ok(note.x >= sides && note.x + note.width <= width - sides, JSON.stringify(note));
  // (nor over the title, a long one too)
  const title = await page.evaluate(() => {
    document.querySelector(".player-name").textContent = "The Extraordinarily Long Journey of Benjamin Weissenfeld and His Brothers";
    return document.querySelector(".player-title").getBoundingClientRect().bottom;
  });
  assert.ok(title <= note.y, `the title ends at ${title}, the news begins at ${note.y}`);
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
