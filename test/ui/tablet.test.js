// An iPad and other tablets: a finger, and room. The places stand where the
// thumb is (a dock at the foot upright, a rail at the left on its side), every
// screen fits every size, nothing is smaller than a fingertip, the player
// answers a hand, and turning the tablet loses nothing. A mouse on a window of
// the same size keeps the computer's bar.
const assert = require("node:assert/strict");
const { suite, player } = require("./helpers");
const { atRest, shortTargets, say } = require("./support/finger");
const cal = require("./support/calendar-seed");

const ui = suite({ server: { seed: cal.seed() } });

// (an iPad says it is a Mac)
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15";
const FINGER = { hasTouch: true, isMobile: false, userAgent: IPAD };
const UPRIGHT = { width: 820, height: 1180 }, SIDE = { width: 1180, height: 820 };
const PLACES = ["nav.home", "nav.movies", "nav.shows", "nav.mylist", "nav.search", "nav.downloads", "nav.you"];

const turn = async (page, size) => {
  await page.setViewportSize(size);
  await page.waitForTimeout(500); // (a grid lays its sheets again a moment later)
};
const places = (page) => page.evaluate(() => [...document.querySelectorAll("#dock [data-place]")].filter((e) => e.getClientRects().length).map((e) => {
  const b = e.getBoundingClientRect();
  const words = document.createRange(); words.selectNodeContents(e.lastElementChild);
  const w = words.getBoundingClientRect();
  return { ui: e.dataset.ui, left: b.left, top: b.top, right: b.right, bottom: b.bottom, w: b.width, h: b.height, cut: w.left < b.left - 1 || w.right > b.right + 1 };
}));

ui.test("the places stand at the thumb at every size, and a mouse keeps the bar", { viewport: UPRIGHT, device: FINGER }, async ({ page, context, srv, signIn, freshProfile, goto }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto("#/");
  for (const [w, h, where] of [[744, 1133, "foot"], [820, 1180, "foot"], [834, 1210, "foot"], [768, 1024, "foot"], [800, 1280, "foot"], [694, 1000, "foot"], [639, 1000, "foot"],
    [1024, 1366, "left"], [1133, 744, "left"], [1180, 820, "left"], [1210, 834, "left"], [1366, 1024, "left"], [1024, 768, "left"], [1280, 800, "left"]]) {
    await turn(page, { width: w, height: h });
    const at = await places(page), size = `${w} × ${h}`;
    assert.deepEqual(at.map((p) => p.ui), PLACES, size);
    assert.deepEqual(at.filter((p) => p.cut || p.w < 44 || p.h < 44 || p.left < -0.5 || p.top < 0 || p.right > w + 0.5 || p.bottom > h + 0.5), [], `${size}: a place is cut off or too small`);
    if (where === "foot") assert.ok(at.every((p) => p.top > h - 90), `${size}: the dock is not at the foot`);
    else assert.ok(at.every((p) => p.right <= 100) && at.every((p, i) => !i || p.top >= at[i - 1].bottom), `${size}: the rail is not a column at the left`);
  }
  // a narrow split is a phone
  await turn(page, { width: 507, height: 1000 });
  assert.deepEqual((await places(page)).map((p) => p.ui), ["nav.home", "nav.search", "nav.mylist", "nav.downloads", "nav.you"]);
  // each leads there
  await turn(page, SIDE);
  for (const [place, hash] of [["movies", "#/movies"], ["shows", "#/shows"], ["list", "#/list"], ["search", "#/search"], ["downloads", "#/downloads"], ["you", "#/you"], ["home", "#/"]]) {
    await page.locator(`#dock [data-place="${place}"]:visible`).tap();
    await page.waitForFunction(([place, hash]) => (location.hash || "#/") === hash && [...document.querySelectorAll("#dock [aria-current]")].some((e) => e.dataset.place === place && e.getClientRects().length), [place, hash]);
  }
  // the same room under a mouse
  const mouse = await context.browser().newContext({ viewport: SIDE, serviceWorkers: "block" });
  try {
    const desk = await mouse.newPage();
    await desk.route((url) => url.origin !== srv.url && /^https?:$/.test(url.protocol), (route) => route.fulfill({ status: 404, body: "" }));
    await desk.goto(srv.url);
    await desk.waitForSelector("#bar", { state: "attached" });
    assert.deepEqual(await desk.evaluate(() => ({ dock: document.getElementById("dock").getClientRects().length, rail: getComputedStyle(document.documentElement).getPropertyValue("--rail") })), { dock: 0, rail: "" });
  } finally { await mouse.close(); }
});

for (const [held, size, others] of [["upright", UPRIGHT, [[744, 1133], [639, 1000], [694, 1000], [1024, 1366]]], ["on its side", SIDE, [[1366, 1024], [1024, 768], [1133, 744]]]]) ui.test(`${held}: no screen runs off its side, and every control is a fingertip`, { timeout: 240000, viewport: UPRIGHT, device: FINGER, allow: [/\/img\/frame\//, /\/img\/still\//] }, async ({ page, api, lib, signIn, freshProfile, goto }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 120, 600);
  await signIn(me);
  const wide = [], small = [];
  for (const [name, hash, sel] of [
    ["Home", "#/", ".hero .btn"], ["Movies", "#/movies", ".grid .card"], ["My List", "#/list", ".screen"], ["Search", "#/search", "#find-own"],
    ["a film", `#/movie/${lib.film1.id}`, ".title-page .btn"], ["a show", `#/show/${lib.show.id}`, ".episodes .ep"], ["Calendar", "#/calendar", ".screen"],
    ["Downloads", "#/downloads", ".screen"], ["You", "#/you", ".you-rest button"], ...["account", "watching", "subtitles", "downloads", "devices"].map((g) => [`Settings, ${g}`, `#/preferences/${g}`, ".set-main .line"]), ["What's new", "#/new", ".screen"], ["Choose together", "#/group", ".screen .lobby"],
  ]) {
    await page.setViewportSize(size);
    await goto(hash);
    await page.locator(sel).first().waitFor();
    await atRest(page);
    // (on its side: the pages that are laid out differently there)
    const short = size === UPRIGHT || /Home|Search|show|Calendar/.test(name) ? await shortTargets(page, 44) : [];
    if (short.length) small.push(`${name}:\n  ${say(short)}`);
    for (const [width, height] of [[size.width, size.height], ...others]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(80);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 1) wide.push(`${name} at ${width} × ${height}: ${over}`);
    }
  }
  assert.deepEqual(wide, [], "scrolls sideways");
  assert.deepEqual(small, [], `controls a finger can miss:\n${small.join("\n")}`);
});

ui.test("turned round: the place on the page, the open menu and what was typed are still there", { viewport: UPRIGHT, device: FINGER, allow: [/\/img\/frame\//, /\/img\/still\//] }, async ({ page, api, lib, signIn, freshProfile, goto }) => {
  const me = await freshProfile();
  await cal.fill(api, me, lib.show.id);
  await signIn(me);
  await goto(`#/show/${lib.show.id}`);
  const ep = page.locator(".episodes .ep").last();
  await ep.waitFor();
  await ep.evaluate((n) => scrollTo({ top: n.getBoundingClientRect().top + scrollY - innerHeight * 0.4, behavior: "instant" }));
  await page.waitForTimeout(400); // (the page has come to rest)
  const height = () => ep.evaluate((n) => n.getBoundingClientRect().top / innerHeight);
  if (await page.evaluate(() => scrollY > 60)) for (const size of [SIDE, UPRIGHT]) {
    await turn(page, size);
    const at = await height();
    assert.ok(at > -0.05 && at < 0.95, `the episode in the middle of the screen went to ${at.toFixed(2)} of it`);
  }
  // a menu stays open, on the screen, by its button
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await page.locator(".tools .tool").last().tap();
  await page.waitForSelector(".menu");
  for (const size of [SIDE, UPRIGHT]) {
    await turn(page, size);
    const m = await page.evaluate(() => {
      const b = document.querySelector(".menu")?.getBoundingClientRect(), t = [...document.querySelectorAll(".tools .tool")].at(-1).getBoundingClientRect();
      return b && { inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, apart: Math.max(b.top - t.bottom, t.top - b.bottom, 0), beside: b.left < t.right + 8 && b.right > t.left - 8 };
    });
    assert.ok(m && m.inside && m.beside && m.apart < 24, `${size.width} wide: ${JSON.stringify(m)}`);
  }
  await page.keyboard.press("Escape");
  await page.waitForSelector(".menu", { state: "detached" });
  // words in the field
  await page.locator('#dock [data-place="search"]').tap();
  await page.locator("#find-own").tap();
  await page.keyboard.type("test fi");
  await turn(page, SIDE);
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.activeElement.value]), ["find-own", "test fi"]);
  // a page that is built one way for a phone and another for a tablet, in a split view that is dragged from one to the other
  await goto("#/calendar");
  const letters = (n) => page.waitForFunction((n) => document.querySelector("#app .cal-week [role=columnheader]")?.textContent.trim().length === n, n);
  await letters(3);
  await turn(page, { width: 507, height: 1000 });
  await letters(1);
});

ui.test("the player answers a hand: one tap, two taps, a drag with its picture above the finger, and a turn while it plays", { viewport: SIDE, device: FINGER, allow: [/\/img\/frame\//] }, async ({ page, context, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  const quiet = () => page.evaluate(() => document.querySelector(".player").classList.contains("quiet"));
  const middle = async () => { const v = page.viewportSize(); await page.touchscreen.tap(v.width / 2, v.height * 0.42); };
  const show = async () => { if (await quiet()) await middle(); await page.waitForFunction(() => !document.querySelector(".player").classList.contains("quiet")); };
  // one tap hides, one tap shows; the film goes on
  await page.waitForFunction(() => document.querySelector(".player").classList.contains("quiet"), null, { timeout: 15000 });
  await middle();
  await page.waitForFunction(() => !document.querySelector(".player").classList.contains("quiet"));
  await page.waitForTimeout(400); // (sooner, it would be two taps: full screen)
  await middle();
  await page.waitForFunction(() => document.querySelector(".player").classList.contains("quiet"), null, { timeout: 2000 });
  assert.equal((await player.state(page)).paused, false, "a tap stopped the film");
  // two taps at the right skip forward
  const before = await player.clock(page);
  for (let i = 0; i < 2; i++) await page.touchscreen.tap(1000, 340);
  await player.waitClock(page, before + 9, before + 20);
  for (const size of [SIDE, UPRIGHT]) {
    await turn(page, size);
    await player.advancing(page);
    await show();
    const small = await page.evaluate(() => [...document.querySelectorAll(".player :is(button, [role=button], .scrubber)")].filter((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true })).map((e) => {
      const b = e.getBoundingClientRect();
      return { what: e.getAttribute("aria-label") || e.className, w: Math.round(b.width), h: Math.round(b.height), out: b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight };
    }).filter((b) => b.w < 44 || b.h < 44 || b.out));
    assert.deepEqual(small, [], `${size.width} wide: controls a finger can miss`);
  }
  // the time line under a finger
  await show();
  const line = await page.locator(".player .scrubber").boundingBox();
  const touch = await context.newCDPSession(page);
  const y = line.y + line.height / 2;
  const at = (type, x) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  await at("touchStart", line.x + line.width * 0.3);
  for (const part of [0.4, 0.5, 0.6]) await at("touchMove", line.x + line.width * part);
  await page.waitForFunction(() => !document.querySelector(".player .scrub-tip").classList.contains("hidden"));
  const tip = await page.locator(".player .scrub-tip").boundingBox();
  assert.ok(tip.y + tip.height <= y - 30, `the time stands ${Math.round(y - tip.y - tip.height)} px above the finger`);
  await at("touchEnd");
  const { duration } = await player.state(page);
  await player.waitClock(page, duration * 0.6 - 3, duration * 0.6 + 6);
});

ui.run({ concurrency: 2 });
