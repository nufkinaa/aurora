// The progress bar's preview pictures and the Next episode card, end to end
// on a private instance: the server makes the pictures of its little library
// (media/scrubsprites.js, as it does at night), the player asks for them, and the picture of the second under the pointer — mouse hover, mouse
// drag, a finger's drag on a phone, the arrow keys — stands above the bar.
const path = require("path");
const assert = require("node:assert/strict");
const { suite, player, PHONE, EPISODE_SECONDS } = require("./helpers");

const ui = suite({
  server: { preload: [path.join(__dirname, "support", "scrub-now.js")] },
  setup: async (srv) => {
    for (const id of [srv.lib.film1.id, srv.lib.e1.id, srv.lib.e2.id]) {
      for (let i = 0; !(await srv.api.get(`/api/scrub/${id}`)).ready; i++) {
        assert.ok(i < 300, "no pictures for the library");
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  },
});

// the tip as the page shows it
const tip = (page) => page.evaluate(() => {
  const t = document.querySelector(".player .scrub-tip");
  const th = t && t.querySelector(".scrub-thumb");
  const cs = th && getComputedStyle(th);
  return t && {
    shown: !t.classList.contains("hidden"),
    thumb: t.classList.contains("has-thumb"),
    time: (t.querySelector(".scrub-tip-time") || {}).textContent || "",
    image: cs ? cs.backgroundImage : "",
    position: cs ? cs.backgroundPosition : "",
    width: th ? th.getBoundingClientRect().width : 0,
    height: th ? th.getBoundingClientRect().height : 0,
    box: t.getBoundingClientRect().toJSON(),
    bar: document.querySelector(".player .scrubber").getBoundingClientRect().toJSON(),
  };
});

ui.test("hovering the bar shows the picture of that second above the time; dragging moves it and seeks on release", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  await player.wake(page);
  const bar = await page.locator(".player .scrubber").boundingBox();
  const y = bar.y + bar.height / 2;
  // hover at half way: 30 s of the 60 s film = picture 3
  await page.mouse.move(bar.x + bar.width * 0.5, y);
  await page.waitForFunction(() => document.querySelector(".player .scrub-tip.has-thumb:not(.hidden)"));
  let t = await tip(page);
  assert.match(t.image, /\/img\/scrub\//);
  assert.equal(t.width, 192);
  assert.ok(t.height > 90 && t.height < 120, `height ${t.height}`);
  assert.match(t.time, /^0:(29|30|31)$/);
  assert.equal(t.position, "-576px 0px", "picture 3 of the first row");
  // it sits above the bar and inside it from end to end
  assert.ok(t.box.bottom <= t.bar.top + 4, "the picture covers the bar");
  // near the left end it does not leave the bar
  await page.mouse.move(bar.x + 2, y);
  t = await tip(page);
  assert.ok(t.box.left >= t.bar.left - 1, `left edge ${t.box.left} < ${t.bar.left}`);
  assert.equal(t.position, "0px 0px");

  // a drag: the picture follows, the film goes there when the button lifts
  await page.mouse.move(bar.x + bar.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width * 0.5, y, { steps: 4 });
  await page.mouse.move(bar.x + bar.width * 0.75, y, { steps: 4 });
  t = await tip(page);
  assert.equal(t.thumb, true);
  assert.equal(t.position, "-768px 0px", "picture 4 (45 s) while dragging at 75 %");
  await page.mouse.up();
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && v.currentTime > 40 && v.currentTime < 50; });
});

ui.test("on a phone a finger's drag shows the picture, and the film goes there on release", { viewport: PHONE }, async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  await player.wake(page);
  const bar = await page.locator(".player .scrubber").boundingBox();
  const y = Math.round(bar.y + bar.height / 2);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: Math.round(x), y, id: 1 }] });
  await touch("touchStart", bar.x + bar.width * 0.1);
  for (const f of [0.2, 0.3, 0.4, 0.5, 0.6]) { await touch("touchMove", bar.x + bar.width * f); await page.waitForTimeout(30); }
  await page.waitForFunction(() => document.querySelector(".player .scrub-tip.has-thumb:not(.hidden)"));
  const t = await tip(page);
  assert.equal(t.width, 144, "the phone's smaller picture");
  assert.equal(t.position, "-576px 0px", "picture 4 (36 s → 40 s) at 60 %: 4 × 144 px");
  assert.ok(t.box.left >= 0 && t.box.right <= PHONE.width, "the picture leaves the screen");
  await touch("touchEnd", 0);
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && v.currentTime > 32 && v.currentTime < 42; });
});

ui.test("the arrow keys: the picture where the skips are headed, gone a moment after", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  await player.wake(page);
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".player .scrub-tip.has-thumb:not(.hidden)"));
  const t = await tip(page);
  assert.match(t.image, /\/img\/scrub\//);
  await page.waitForFunction(() => !document.querySelector(".player .scrub-tip:not(.hidden)"), null, { timeout: 5000 });
});

// ---------- the Next episode card ----------
const UPNEXT_AT = EPISODE_SECONDS - 30;

ui.test("Next episode: its picture, a countdown of 15 s with a bar, Watch the credits stops it", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.e1.id);
  await player.jump(page, UPNEXT_AT + 1);
  const card = page.locator(".player .upnext");
  await card.waitFor({ timeout: 8000 });
  assert.equal(await card.locator(".next-words small").textContent(), "Next episode");
  assert.match(await card.locator(".next-words b").textContent(), /S1 E2/);
  assert.match(await card.locator(".card-count").textContent(), /^1[0-5]$/);
  // the next episode's own picture, loaded
  await page.waitForFunction(() => { const i = document.querySelector(".player .card-art img"); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 15000 });
  assert.match(await card.locator(".card-art img").getAttribute("src"), new RegExp(`/img/still/${lib.e2.id}`));
  // the bar is filling
  await page.waitForFunction(() => { const i = document.querySelector(".player .card-bar i"); return i && new DOMMatrix(getComputedStyle(i).transform).e > -i.offsetWidth * 0.95; });
  // Watch the credits: the card goes, nothing starts, the credits play on
  await card.locator("button", { hasText: "Watch the credits" }).click();
  await card.waitFor({ state: "detached" });
  await page.waitForTimeout(2500);
  assert.ok((await page.evaluate(() => location.hash)).includes(lib.e1.id));
  await player.advancing(page);
});

ui.test("Next episode with a scene after the credits: still the countdown, and the card says so", async ({ page, srv, signIn, freshProfile, lib }) => {
  // the server heard a scene after the credits of episode 1, which start at 20 s
  await page.route(`**/api/intro/auto/${lib.e1.id}`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ intro: null, recap: null, credits: { start: 20, scene: true }, source: "audio" }) }));
  await signIn(await freshProfile());
  await player.open(page, srv, lib.e1.id);
  await player.jump(page, 19);
  const card = page.locator(".player .upnext");
  await card.waitFor({ timeout: 8000 });
  const shownAt = (await player.state(page)).t;
  assert.ok(shownAt >= 19.5 && shownAt < 23, `the card came at ${shownAt.toFixed(1)} s, the credits start at 20 s`);
  assert.match(await card.locator(".next-words").textContent(), /There is a scene after the credits/);
  const count = Number(await card.locator(".card-count").textContent());
  await page.waitForFunction((c) => Number(document.querySelector(".player .upnext .card-count").textContent) < c, count);
  await player.tag(page);
  await player.playing(page, { id: lib.e2.id, fresh: true, timeout: 25000 });
});

ui.run({ concurrency: 2 });
