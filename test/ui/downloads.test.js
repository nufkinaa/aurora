// Downloads: what is on this device, what is still getting ready, and what went wrong, in plain
// words. Nothing on it may read as "it is on my phone" when it is not (elia, 2026-12-23: "Not
// downloaded", over a poster under "Ready to watch").
//
// The private instance cannot fetch anything (no network), so the queue's answer is stubbed in
// the browser: these are the fields publicJob() sends. The queue itself is tested in test/.
const assert = require("node:assert/strict");
const { suite, PHONE, assertNoHorizontalOverflow } = require("./helpers");

const ui = suite();
const now = () => new Date().toISOString();
const job = (id, title, over = {}) => ({
  id: id.repeat(12), infoHash: id.repeat(40), fileIdx: 0, imdbId: "tt9100001", title, label: title, type: "movie", season: null, episode: null, quality: "1080p", sizeBytes: 4e9,
  poster: null, provider: null, status: "downloading", phase: "downloading", copyProgress: null, progress: 0.12, downloadSpeed: 2100000, peers: 4, error: null, at: now(), approvedAt: now(),
  doneAt: null, holdReason: null, autoApproved: true, seenAt: null, smart: false, resolvedAt: null, libraryId: null, race: null, raceNote: null, mine: true, ...over,
});
const queue = (page, jobs) => page.route((url) => url.pathname === "/api/downloads", (r) => r.fulfill({ json: jobs() }));
const row = (page, id) => page.locator(`.dl-row[data-key="s:${id.repeat(12)}"]`);

ui.test("each one on its way says when it is ready, in words anyone knows; nothing is wider than a phone", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  await queue(page, () => [
    job("a", "Quick Film", { etaSec: 125, race: { state: "racing", why: "projected to take 6.8 h more", attempts: [] } }),
    job("b", "Long Film", { etaSec: 3 * 3600, progress: 0.5 }),
    job("c", "Searching Film", { progress: 0, phase: "starting", peers: 0, note: "No one is sharing this copy right now — still looking" }),
    job("d", "Held Film", { heldBack: { since: now(), for: "Show · S1 E3" }, note: "Paused for a moment — an episode someone is watching goes first" }),
    job("e", "No Copy Film", { status: "approved", phase: null, progress: 0, retryAt: now(), note: "No one is sharing any copy of this right now (3 copies tried)" }),
    job("f", "Aurora's Own Idea", { smart: true }),
    job("g", "Somebody Else's Film", { mine: false, by: "Dor" }),
  ]);
  await signIn(await freshProfile());
  await goto("#/downloads");
  await row(page, "e").waitFor();
  const words = (id) => row(page, id).locator("small").innerText();
  assert.equal(await words("a"), "Ready in about 2 minutes");
  assert.equal(await words("b"), "Ready in about 3 hours");
  assert.equal(await words("c"), "Looking for a good copy");
  assert.equal(await words("d"), "Waiting a moment for something being watched");
  assert.equal(await words("e"), "No copy yet. Aurora keeps looking.");
  assert.equal(await row(page, "b").locator('[role="progressbar"]').getAttribute("aria-valuenow"), "50");
  assert.equal(await page.locator(".dl-row").count(), 5, "what Aurora fetches by itself and what others asked for are not yours to follow");
  assert.doesNotMatch(await page.innerText("#app"), /MB\/s|source|sharing|peers|%|1080p/);
  await assertNoHorizontalOverflow(page, "Downloads");
});

ui.test("Stop getting it asks first, and tells the server", async ({ page, goto, signIn, freshProfile }) => {
  let jobs = [job("a", "Quick Film", { etaSec: 125 })];
  const asked = [];
  await queue(page, () => jobs);
  await page.route(/\/api\/downloads\/a+\/cancel/, (r) => { asked.push(r.request().postDataJSON()); jobs = []; return r.fulfill({ json: { ok: true, removed: true } }); });
  const me = await freshProfile();
  await signIn(me);
  await goto("#/downloads");
  await row(page, "a").locator('[data-ui="downloads.more"]').click();
  await page.click('[data-ui="downloads.cancel"]');
  await page.waitForSelector(".modal");
  assert.equal(asked.length, 0);
  await page.click(".modal .btn.danger, .modal .btn-primary");
  await row(page, "a").waitFor({ state: "detached" });
  assert.deepEqual(asked.map((b) => b.profile), [me.id]);
});

ui.test("one that failed is one line with Try again; an old one is forgotten; the x takes it off for good", async ({ page, goto, signIn, freshProfile }) => {
  let jobs = [
    job("a", "Lost Film", { status: "error", error: "aria2: errorCode=3 resource not found", resolvedAt: now() }),
    job("b", "Old Film", { status: "error", error: "x", at: "2026-01-01T00:00:00Z", resolvedAt: "2026-01-01T00:00:00Z" }),
  ];
  const gone = [];
  await queue(page, () => jobs);
  await page.route(/\/api\/downloads\/a+\/dismiss/, (r) => { gone.push(r.request().url()); jobs = []; return r.fulfill({ json: { ok: true } }); });
  await signIn(await freshProfile());
  await goto("#/downloads");
  await page.waitForSelector(".dl-failed .line");
  assert.deepEqual(await page.locator(".dl-failed .line-words").allInnerTexts(), ["Couldn't find Lost Film"]);
  assert.equal(await page.locator('[data-ui="downloads.retry"]').innerText(), "Try again");
  assert.doesNotMatch(await page.innerText("#app"), /aria2|error/i);
  await page.click('.dl-failed [data-ui="downloads.remove"]');
  await page.waitForSelector(".dl-failed .line", { state: "detached" });
  assert.equal(gone.length, 1);
  await page.waitForSelector(".empty");
});

// The live messages are the only way a tab hears about a download. While the socket is down they
// are lost, so when it comes back the list is asked for again.
ui.test("a download that landed while the connection was down is caught up by itself: its line says so and plays, and only while you are here", async ({ page, goto, signIn, freshProfile, lib }) => {
  await page.addInitScript(() => {
    const Real = window.WebSocket;
    window.__sockets = [];
    window.WebSocket = class extends Real { constructor(...a) { super(...a); window.__sockets.push(this); } };
  });
  let jobs = [job("e", "Test Film One", { progress: 0.4 }), job("f", "Removed Film", { status: "pending", phase: null, progress: 0 })];
  await queue(page, () => jobs);
  await page.route(/\/api\/downloads\/e+\/seen/, (r) => r.fulfill({ json: { ok: true } }));
  await signIn(await freshProfile());
  await goto("#/downloads");
  await row(page, "f").waitFor();
  await page.waitForFunction(() => window.__sockets.some((s) => s.readyState === 1));
  jobs = [job("e", "Test Film One", { status: "done", phase: null, progress: 1, doneAt: now(), libraryId: lib.film1.id })];
  await page.evaluate(() => window.__sockets.filter((s) => s.readyState === 1).forEach((s) => s.close()));
  const play = row(page, "e").locator('[data-ui="downloads.play"]');
  await play.waitFor({ timeout: 20000 });
  assert.equal(await page.locator(".dl-row").count(), 1);
  assert.equal(await row(page, "e").locator("small").innerText(), "Ready, plays with internet");
  await play.click();
  await page.waitForFunction((id) => location.hash.startsWith(`#/play/${id}`), lib.film1.id);
  await goto("#/downloads");
  await page.waitForSelector(".empty");
  assert.equal(await page.locator(".dl-row").count(), 0, "Home has it from now on");
});

ui.test("what Aurora has and this device has not is not here: not as a poster, not as a word", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile }) => {
  const three = [1, 2, 3].map((e) => job(String(e), "The Promised Land", { type: "show", season: 1, episode: e, label: `The Promised Land · S1 E${e}`, status: "done", phase: null, progress: 1, doneAt: now(), libraryId: `abc${e}` }));
  let jobs = three;
  await queue(page, () => jobs);
  await signIn(await freshProfile());
  await goto("#/downloads");
  await page.waitForSelector(".empty");
  assert.match(await page.innerText(".empty"), /Nothing on this device yet/);
  assert.doesNotMatch(await page.innerText("#app"), /Promised|[Rr]eady/);
  // with something on its way: what is on this device is still said for itself
  jobs = [...three, job("a", "Quick Film", { etaSec: 125 })];
  await goto("#/");
  await page.waitForTimeout(5200); // (the list is not asked for twice in a moment)
  await goto("#/downloads");
  await row(page, "a").waitFor({ timeout: 20000 });
  assert.deepEqual(await page.locator(".dl:not([hidden]) h2").allInnerTexts(), ["Getting ready", "On this device"]);
  assert.match(await page.innerText("#app"), /On this device\s*Nothing yet\. What you download plays here/);
  assert.doesNotMatch(await page.innerText("#app"), /Promised/);
  await row(page, "a").locator('[data-ui="downloads.open"]').click();
  await page.waitForFunction(() => location.hash.startsWith("#/discover/movie/tt9100001"));
});

ui.test("the connection goes while the page is open: what needs it goes from the page, and is back with it", { viewport: PHONE, allow: [/ERR_INTERNET_DISCONNECTED|Failed to load resource|WebSocket/] }, async ({ page, context, goto, signIn, freshProfile }) => {
  await queue(page, () => [job("a", "Quick Film", { etaSec: 125 })]);
  await signIn(await freshProfile());
  await goto("#/downloads");
  await row(page, "a").waitFor();
  await context.setOffline(true);
  await row(page, "a").waitFor({ state: "detached" });
  assert.match(await page.innerText("#app"), /No connection\./);
  assert.doesNotMatch(await page.innerText("#app"), /still plays/, "nothing is on this device: nothing is promised");
  await context.setOffline(false);
  await row(page, "a").waitFor({ timeout: 20000 });
});

ui.test("a first read that fails is said, never shown as an empty page, and read again by itself", { allow: [/status of 503 .*\/api\/downloads/] }, async ({ page, goto, signIn, freshProfile }) => {
  let failing = true;
  await page.route((url) => url.pathname === "/api/downloads", (r) => (failing ? r.fulfill({ status: 503, json: { error: "restarting" } }) : r.fulfill({ json: [job("9", "Back Again Film")] })));
  await signIn(await freshProfile());
  await goto("#/downloads");
  await page.waitForFunction(() => /Can't reach Aurora/.test(document.querySelector(".empty")?.innerText || ""));
  failing = false;
  await row(page, "9").waitFor({ timeout: 25000 });
  assert.equal(await page.locator(".empty").isVisible(), false);
});

ui.run({ concurrency: 1 });
