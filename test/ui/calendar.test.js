// The calendar (public/js/screens/calendar.js): a month with a picture on the
// days that bring something, and beside it the chosen day and what comes after,
// with Play for what is here. The dates come from seeded caches
// (support/calendar-seed.js), relative to today; the rules behind them are in
// test/calendar.test.js.
const assert = require("node:assert/strict");
const { suite, PHONE, assertNoHorizontalOverflow, certificatesSeed } = require("./helpers");
const cal = require("./support/calendar-seed");

const ui = suite({ server: { seed: { ...cal.seed(), "cache/certificates.json": certificatesSeed({ film1: 0, film2: 18, show: 7 }) } } });

const filled = async (api, lib) => {
  const p = await api.createProfile(`Cal${Math.random().toString(36).slice(2, 7)}`, { open: true });
  await cal.fill(api, p, lib.show.id);
  return p;
};
const keyIn = (n) => cal.day(n).slice(0, 10);
const chosen = (page) => page.evaluate(() => document.querySelector(".cal-day.sel").dataset.day);
// the day n days from now, in whichever month it falls
const pick = async (page, key) => {
  const cell = page.locator(`.cal-day[data-day="${key}"]:not(:disabled)`);
  if (!(await cell.count())) await page.click(key < (await chosen(page)) ? '[aria-label="Previous month"]' : '[aria-label="Next month"]');
  if ((await chosen(page)) !== key) await cell.click();
  await page.waitForFunction((k) => document.querySelector(".cal-day.sel").dataset.day === k && document.querySelector(".cal-side section").dataset.day === k, key);
};
const lines = (page) => page.locator(".cal-side section:first-child .card-name").allTextContents();

ui.test("today is marked, a day shows what it brings, what is here plays, and Back returns to that day", async ({ page, goto, signIn, api, lib }) => {
  await signIn(await filled(api, lib));
  await goto("#/calendar");
  await page.waitForSelector(".cal-day.today");
  assert.equal(await page.evaluate(() => document.querySelector(".cal-day.today").dataset.day), cal.todayKey());
  assert.match(await page.textContent(".cal-side"), /Night Harbour/, "what comes next is there without a press");

  await pick(page, keyIn(9));
  assert.deepEqual(await lines(page), ["Quiet Fields"]);
  await pick(page, keyIn(-2));
  assert.deepEqual(await lines(page), ["Test Show"]);
  await page.click('.cal-side section:first-child [data-ui="calendar.open"]');
  await page.waitForFunction((id) => location.hash === `#/show/${id}`, lib.show.id);
  await page.goBack();
  await page.waitForSelector(".cal-day.sel");
  assert.equal(await chosen(page), keyIn(-2));
  await page.click('[data-ui="calendar.today"]');
  assert.equal(await chosen(page), cal.todayKey());
  await pick(page, keyIn(-2));
  await page.click('.cal-side section:first-child [data-ui="calendar.play"]');
  await page.waitForFunction((id) => location.hash.startsWith(`#/play/${id}`), lib.e1.id);
});

ui.test("the keyboard: arrows go by day and week, PageDown by month, Enter into the day", async ({ page, goto, signIn, api, lib }) => {
  await signIn(await filled(api, lib));
  await goto("#/calendar");
  await page.waitForSelector(".cal-day.sel");
  await page.focus(".cal-day.sel");
  const from = Date.parse(await chosen(page));
  const after = async (key) => { await page.keyboard.press(key); return Math.round((Date.parse(await chosen(page)) - from) / 864e5); };
  // (towards the middle of the month, so no edge is met)
  const back = new Date(from).getUTCDate() > 15;
  assert.equal(await after(back ? "ArrowUp" : "ArrowDown"), back ? -7 : 7);
  assert.equal(await after(back ? "ArrowDown" : "ArrowUp"), 0);
  const month = await page.textContent("#cal-month");
  await page.keyboard.press("PageDown");
  await page.waitForFunction((m) => document.getElementById("cal-month").textContent !== m, month);
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains("sel")), true, "the focus went along");
  await pick(page, keyIn(1));
  await page.focus(".cal-day.sel");
  await page.keyboard.press("Enter");
  assert.match(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), /^Night Harbour/);
});

ui.test("phone: it fits; no answer has a way to try again", { viewport: PHONE, allow: [/calendar/, /500/] }, async ({ page, goto, signIn, api, lib }) => {
  await signIn(await filled(api, lib));
  await goto("#/calendar");
  await page.waitForSelector(".cal-side .cal-line");
  await assertNoHorizontalOverflow(page, "the calendar");
  let fail = true;
  await page.route(/\/api\/profiles\/[^/]+\/calendar(\?|$)/, (route) => (fail ? route.fulfill({ status: 500, json: { error: "x" } }) : route.continue()));
  await page.reload(); // (an answer in hand is good for a minute: a page opened anew has none)
  await page.waitForSelector('[data-ui="calendar.retry"]');
  fail = false;
  await page.click('[data-ui="calendar.retry"]');
  await page.waitForSelector(".cal-side .cal-line");
});

ui.test("another day: the calendar opens on it, and a page left open over the night is drawn anew", async ({ page, goto, signIn, api, lib }) => {
  await signIn(await filled(api, lib));
  let ahead = 0;
  await page.route(/\/api\/profiles\/[^/]+\/calendar(\?|$)/, async (route) => { // (what the server says `ahead` days from now)
    const res = await route.fetch();
    const cal = await res.json();
    const today = keyIn(ahead);
    return route.fulfill({ response: res, json: { ...cal, today, upcoming: cal.upcoming.filter((d) => d.day >= today) } });
  });
  const sleep = async (nights) => { ahead += nights; await page.clock.setFixedTime(Date.now() + ahead * 864e5); };
  const wake = () => page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
  const go = (hash) => page.evaluate((h) => { location.hash = h; }, hash);
  const todayIs = (key) => page.waitForFunction((k) => (document.querySelector(".cal-day.today") || { dataset: {} }).dataset.day === k, key, { timeout: 8000 });

  await goto("#/calendar");
  await page.waitForSelector(".cal-day.sel");
  await pick(page, keyIn(9));
  await go("#/list");
  await page.waitForSelector(".soon");
  assert.match(await page.textContent(".soon"), /Night Harbour/, "out tomorrow");
  await sleep(2);
  await wake();
  await page.waitForFunction(() => { const s = document.querySelector(".soon"); return s && !/Night Harbour/.test(s.textContent); }, null, { timeout: 8000 });

  await go("#/calendar");
  await todayIs(keyIn(2));
  assert.equal(await chosen(page), keyIn(3), "what comes next, not the day that was chosen the day before");
  await sleep(1);
  await wake();
  await todayIs(keyIn(3));
  assert.equal(await chosen(page), keyIn(3));
});

ui.test("nobody's titles yet: it says how to fill it", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/calendar");
  await page.waitForSelector(".empty");
  assert.match(await page.textContent(".empty"), /My List/);
});

ui.test("the smallest iPhone: no month's name lies under Today", { viewport: { width: 320, height: 568 } }, async ({ page, goto, signIn, api, lib }) => {
  await signIn(await filled(api, lib));
  await goto("#/calendar");
  await page.waitForSelector(".cal-nav button");
  const gap = await page.evaluate(() => {
    const h = document.getElementById("cal-month"), today = document.querySelector('[data-ui="calendar.today"]');
    today.hidden = false; // (it is there on every month but this one)
    h.firstChild.textContent = "September"; // (the longest)
    const r = document.createRange();
    r.selectNodeContents(h.firstChild);
    return Math.round(today.getBoundingClientRect().left - r.getBoundingClientRect().right);
  });
  assert.ok(gap >= 2, `${gap} px between September and Today`);
});

ui.run({ concurrency: 3 });
