// The site's telemetry, end to end against the private server
// (docs/analytics.md): what a page captures, that it reaches the server
// reduced and counted, that a profile with usage stats off sends nothing and
// is refused by the server anyway — and the admin's App health page, drawn
// from stubbed data.
const assert = require("node:assert/strict");
const { suite, openDetails } = require("./helpers");

const ui = suite();

// The page is "going away": usage.js sends what it holds at once (by beacon).
const sendNow = (page) => page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
const telemetry = (api, q = "") => api.adminGet(`/api/admin/telemetry${q}`);
const until = async (fn, what, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};
const findError = (api, re) => until(async () => {
  const t = await telemetry(api);
  return [...t.errors.top, ...t.errors.ignored].find((r) => re.test(r.message));
}, `an error report matching ${re}`);

ui.test("a thrown error and failed pictures each become ONE counted report — with nothing personal in it", {
  allow: [/smuggled/, /Failed to load resource.*\/img\//],
}, async ({ page, goto, signIn, freshProfile, api }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await page.evaluate(() => {
    // an uncaught error whose message carries things that must not leave the page
    setTimeout(() => { throw new Error("smuggled 4711 while opening \"Test Film One\" (tt9000001) at http://10.9.8.7:4000/x?token=abc123def456"); }, 0);
    // seven pictures the server does not have: one line, not seven
    for (let i = 0; i < 7; i++) {
      const im = new Image();
      im.src = `/img/${(0xaaaaaaaaa000 + i).toString(16)}?w=311`;
      im.style.cssText = "position:absolute;width:1px;height:1px;opacity:0";
      document.body.append(im);
    }
  });
  await page.waitForFunction(() => [...document.querySelectorAll('img[src*="w=311"]')].every((im) => im.complete));
  await page.waitForTimeout(100);
  await sendNow(page);

  const img = await findError(api, /^image \/img\/:id\?w=311/);
  assert.equal(img.message, "image /img/:id?w=311 → 404");
  assert.equal(img.n, 7, "seven failed pictures, one report");
  assert.equal(img.devices, 1);
  assert.equal(img.app, "web");
  assert.equal(img.kind, "img");
  assert.deepEqual(img.ctx.status, { 404: 7 });
  assert.deepEqual(img.screens, { "/": 7 });
  assert.deepEqual(img.auth, { open: 7 }, "the sign-in mode the page saw rides with the report");

  const js = await findError(api, /^smuggled/);
  assert.equal(js.message, "smuggled N while opening '…' (<id>) at <url>");
  assert.equal(js.kind, "js");
  assert.equal(js.n, 1);
  assert.match(Object.keys(js.models)[0], /^(chrome|edge) \d+$/, "the browser's family and major version, nothing finer");
  const everything = JSON.stringify(await telemetry(api));
  for (const needle of ["Test Film One", "tt9000001", "10.9.8.7", "abc123def456", "4711"]) assert.ok(!everything.includes(needle), `"${needle}" reached the server`);
});

ui.test("usage stats off: the page sends nothing, and the server would refuse it anyway", {
  allow: [/smuggled/, /Failed to load resource.*\/img\//],
}, async ({ page, goto, signIn, freshProfile, api, srv }) => {
  const me = await freshProfile();
  await api.ok("PUT", `/api/profiles/${me.id}`, { prefs: { usageStats: false } }, await api.as(me));
  assert.equal((await api.profile(me.id)).prefs.usageStats, false);
  const sent = [];
  page.on("request", (r) => { if (new URL(r.url()).pathname === "/api/usage") sent.push(r.method()); });
  await signIn(me);
  await goto("#/");
  await page.evaluate(() => {
    setTimeout(() => { throw new Error("smuggled opt-out marker"); }, 0);
    const im = new Image();
    im.src = "/img/cccccccccccc?w=313";
    document.body.append(im);
    console.warn("[optout-test] a warning");
  });
  await page.click('#nav [data-ui="nav.movies"]');
  await page.waitForSelector(".card");
  await page.waitForTimeout(300);
  await sendNow(page);
  await page.waitForTimeout(700);
  assert.deepEqual(sent, [], "a profile with usage stats off sent a batch");

  // …and a client that ignored the switch gets nowhere: the server reads the profile itself
  const post = (profile) => fetch(`${srv.url}/api/usage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile, sid: "abcd1234", device: "desktop", look: "glass", iid: "tabdddddddddddd1", app: "web", v: "9.9.9", events: [{ n: "feat", t: Date.now(), p: { f: "optout_marker" } }], tel: { e: [{ k: "js", m: "optout marker from a rogue client" }], t: [["nav_paint", 123, "/wrapped"]], u: [["/wrapped", "nav.saved", "mouse", 5, 1]] } }),
  });
  const refused = await post(me.id);
  assert.equal(refused.status, 204);
  assert.equal(refused.headers.get("x-usage"), "off", "the answer says so, and the clients stop on it");
  const unknown = await post("no-such-profile");
  assert.equal(unknown.headers.get("x-usage"), "off", "a profile the server does not know cannot have agreed");
  await new Promise((r) => setTimeout(r, 300));
  const t = await telemetry(api);
  const all = JSON.stringify(t) + JSON.stringify(await api.adminGet("/api/admin/usage"));
  for (const needle of ["optout", "opt-out marker", "w=313", "9.9.9"]) assert.ok(!all.includes(needle), `"${needle}" was counted for a profile that said no`);
  assert.ok(!t.timings.rows.some((r) => r.dim === "/wrapped"));
});

// ------------------------------------------------------------ the admin page
const NOW = Date.now();
const days = (n) => Array.from({ length: 14 }, (_, i) => ({ day: new Date(NOW - (13 - i) * 86400000).toISOString().slice(0, 10), n: i === 13 ? n : 0, devices: i === 13 ? 3 : 0 }));
const errRow = (o) => ({
  fp: "aaaaaaaaaa", app: "tv", kind: "img", level: "error", message: "image /img/:id?w=256 → 401", where: "", n: 111, n24: 111, devices: 3, devices24: 3,
  first: NOW - 40 * 60000, last: NOW - 60000, firstVersion: "5.1.31", isNew: true, newInLatest: true, spike: { cur: 111, base: null, factor: null },
  versions: { "5.1.31": 111 }, models: { "Acme Box 2": 80, "Other TV": 31 }, screens: { "tv:home": 111 }, auth: { closed: 111 }, net: { ok: 111 }, os: { "android 30": 111 }, flags: {}, ctx: { status: { 401: 111 } },
  days: days(111), state: "open", note: "", ...o,
});
const STUB = () => ({
  errors: {
    total: 3, latest: { tv: "5.1.31", web: "1.6.86" },
    fresh: [errRow({})],
    spiking: [errRow({ fp: "bbbbbbbbbb", app: "web", kind: "http", level: "warn", message: "GET /api/home → 503", isNew: false, newInLatest: false, first: NOW - 9 * 86400000, firstVersion: "1.6.80", spike: { cur: 60, base: 2, factor: 30 }, n: 400, n24: 70, devices: 5, models: { "chrome 141": 400 }, screens: { "/": 400 }, auth: { open: 400 }, ctx: { status: { 503: 400 } } })],
    top: [errRow({}), errRow({ fp: "bbbbbbbbbb", app: "web", kind: "http", level: "warn", message: "GET /api/home → 503", isNew: false, newInLatest: false, n: 400, devices: 5 })],
    ignored: [errRow({ fp: "cccccccccc", app: "web", kind: "js", message: "ResizeObserver loop completed with undelivered notifications.", state: "ignored", note: "the browser's own layout notice; nothing breaks", isNew: false, newInLatest: false })],
    filters: { apps: ["tv", "web"], versions: ["5.1.31", "1.6.86", "1.6.80"], models: ["Acme Box 2", "Other TV", "chrome 141"], levels: ["error", "warn"] },
  },
  timings: {
    histograms: 4,
    rows: [
      { metric: "play_first_frame", label: "Play pressed → first frame", app: "tv", dim: "direct", version: "5.1.31", n: 40, p50: 3000, p90: 6200, p99: 9000, mean: 3400, prevVersion: "5.1.30", prev: { n: 55, p50: 2000, p90: 4000, p99: 6000 }, changeP50: 50, changeP90: 55, byDevice: { tv: { n: 40, p50: 3000, p90: 6200, p99: 9000 } }, byNet: {}, versions: [] },
      { metric: "app_start_home", label: "App start → Home usable", app: "web", dim: "-", version: "1.6.86", n: 120, p50: 800, p90: 1900, p99: 4200, mean: 1000, prevVersion: "1.6.80", prev: { n: 90, p50: 1000, p90: 2000, p99: 4000 }, changeP50: -20, changeP90: -5, byDevice: {}, byNet: {}, versions: [] },
      { metric: "srv_home", label: "Server: /api/home", app: "server", dim: "-", version: "1.6.86", n: 900, p50: 42, p90: 120, p99: 400, mean: 60, prevVersion: null, prev: null, changeP50: null, changeP90: null, byDevice: {}, byNet: {}, versions: [] },
    ],
  },
  controls: {
    vocabulary: 162,
    web: { app: "web", days: 30, sessions: 50, presses: 300, used: [{ id: "card.open", n: 200, s: 45, share: 90, by: { "/": 150, "/movies": 50 }, in: { touch: 120, mouse: 80 }, feature: "card" }, { id: "detail.play", n: 100, s: 30, share: 60, by: { "/movie/:id": 100 }, in: { touch: 100 }, feature: "detail" }], never: ["player.pip", "saved.remove"], screens: { "/": [{ id: "card.open", n: 150 }], "/movies": [{ id: "card.open", n: 50 }], "/movie/:id": [{ id: "detail.play", n: 100 }] }, features: [] },
    tv: { app: "tv", days: 30, sessions: 20, presses: 500, used: [{ id: "player.seek.fwd", n: 400, s: 18, share: 90, by: { "tv:player": 400 }, in: { remote: 400 }, feature: "player.seek" }, { id: "card.open", n: 100, s: 20, share: 100, by: { "tv:home": 100 }, in: { remote: 100 }, feature: "card" }], never: ["update.later"], screens: { "tv:player": [{ id: "player.seek.fwd", n: 400 }], "tv:home": [{ id: "card.open", n: 100 }] }, features: [] },
    compare: [{ id: "card.open", web: 200, webShare: 90, tv: 100, tvShare: 100 }],
  },
  alertRules: { alert: true, newDevices: 2, newCount: 20, windowMin: 30, spikeFactor: 5, spikeMin: 20, cooldownMin: 30, maxPerDay: 6 },
  text: "Errors and warnings from devices — 3 kinds known\n\nTimings\n\nMost used — web",
});

const openAppHealth = async (page, srv, { posts = [] } = {}) => {
  await page.route("**/api/admin/telemetry*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(STUB()) }));
  await page.route("**/api/admin/telemetry/**", (route) => {
    posts.push({ url: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, alertRules: STUB().alertRules }) });
  });
  await page.goto(`${srv.url}/admin`);
  await page.fill('.gate input[aria-label="Admin password"]', srv.adminPassword);
  await page.click(".gate button");
  await page.waitForSelector(".gate", { state: "detached" });
  await page.click('.tab[data-tab="analytics"]');
  await page.click('#subtabs [data-sub="telemetry"]');
  // (each section is a Details, closed until it is opened)
  for (const key of ["tel-errors-sec", "tel-timings-sec", "tel-starts-sec", "tel-used-sec"]) await openDetails(page, key);
  await page.waitForSelector("#tel-errors tr");
};

ui.test("admin › App health › Errors: what is new, what is spiking, what is ignored — and silencing one", async ({ page, srv }) => {
  const posts = [];
  await openAppHealth(page, srv, { posts });
  assert.equal(await page.textContent("#page-sub"), "What goes wrong on people's devices, how long things take, and which controls get used.");
  // New is the first view
  assert.equal(await page.textContent("#tel-n-fresh"), "1");
  assert.equal(await page.textContent("#tel-n-spiking"), "1");
  let row = page.locator("#tel-errors tr").first();
  const text = async () => (await row.innerText()).replace(/\s+/g, " ");
  assert.match(await text(), /error TV image \/img\/:id\?w=256 → 401 new in 5\.1\.31/);
  assert.match(await text(), /versions: 5\.1\.31 111 · on: Acme Box 2 80, Other TV 31 · screens: tv:home 111 · sign-in: closed 111 · connection: ok 111 · status: 401 111/);
  assert.match(await text(), /111 111 today 3 40 min ago in 5\.1\.31/);
  assert.equal(await row.locator(".tel-spark i").count(), 14, "fourteen days, one bar each");
  // Spiking
  await page.click('#tel-views [data-view="spiking"]');
  row = page.locator("#tel-errors tr").first();
  assert.match(await text(), /warning Website GET \/api\/home → 503/);
  assert.match(await text(), /this hour 60, usually 2/);
  // Ignored: with why, and a way back
  await page.click('#tel-views [data-view="ignored"]');
  row = page.locator("#tel-errors tr").first();
  assert.match(await text(), /ResizeObserver loop/);
  assert.match(await text(), /the browser's own layout notice/);
  assert.equal((await row.locator("button").allTextContents()).join("|"), "Stop ignoring");
  // Top by devices: mark one known, ignore another
  await page.click('#tel-views [data-view="top"]');
  assert.equal(await page.locator("#tel-errors tr").count(), 2);
  await page.locator('#tel-errors tr[data-fp="aaaaaaaaaa"] button[data-tel-state="known"]').click();
  await page.waitForFunction(() => /Marked as known/.test(document.body.innerText));
  await page.locator('#tel-errors tr[data-fp="bbbbbbbbbb"] button[data-tel-state="ignored"]').click();
  await page.waitForFunction(() => /Ignored — still counted, never alerted/.test(document.body.innerText));
  assert.deepEqual(posts, [
    { url: "/api/admin/telemetry/errors/aaaaaaaaaa/state", body: { state: "known" } },
    { url: "/api/admin/telemetry/errors/bbbbbbbbbb/state", body: { state: "ignored" } },
  ]);
  // the filters come from what was seen, and narrow the question the page asks
  assert.deepEqual(await page.locator("#tel-f-version option").allTextContents(), ["Every version", "5.1.31", "1.6.86", "1.6.80"]);
  const asked = page.waitForRequest((r) => /\/api\/admin\/telemetry\?/.test(r.url()));
  await page.selectOption("#tel-f-app", "tv");
  assert.match((await asked).url(), /\?app=tv$/);
});

ui.run({ concurrency: 2 });
