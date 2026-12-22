// The site's telemetry, end to end against the private server
// (docs/analytics.md): what a page captures, that it reaches the server
// reduced and counted, that a profile with usage stats off sends nothing and
// is refused by the server anyway, and that only the admin reads and marks it.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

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

ui.test("console.warn and a refused request are reported by what the code wrote, never by what it was handed", {
  allow: [/Failed to load resource.*\/api\/item\//],
}, async ({ page, goto, signIn, freshProfile, api }) => {
  await signIn(await freshProfile());
  await goto("#/");
  await page.evaluate(async () => {
    console.warn("[telemetry-test] stalled on", "Test Film Two", { title: "Test Film Two" });
    console.warn("[telemetry-test] stalled on", "Test Film One", { title: "Test Film One" });
    await fetch("/api/item/bbbbbbbbbbbb?profile=somebody&q=secret+words").catch(() => {});
  });
  await sendNow(page);
  const warn = await findError(api, /telemetry-test/);
  assert.equal(warn.message, "[telemetry-test] stalled on <string> <object>");
  assert.equal(warn.level, "warn");
  assert.equal(warn.n, 2, "the same warning about two different titles is one kind");
  const http = await findError(api, /^GET \/api\/item\/:id/);
  assert.equal(http.message, "GET /api/item/:id?profile&q → 404");
  assert.equal(http.level, "warn");
  const everything = JSON.stringify(await telemetry(api));
  for (const needle of ["Test Film", "somebody", "secret", "bbbbbbbbbbbb"]) assert.ok(!everything.includes(needle), `"${needle}" reached the server`);
});

// (a send again is a "pagehide" again: the page says goodbye to presence once
// more, and the server, which has already let it go, answers that with a 404)
ui.test("a tagged control is counted, and screens are timed", { allow: [/Failed to load resource.*\/api\/presence\/bye/] }, async ({ page, goto, signIn, freshProfile, api }) => {
  await signIn(await freshProfile());
  await goto("#/");
  const before = await telemetry(api);
  const count = (t, id) => (t.controls.web.used.find((u) => u.id === id) || { n: 0 }).n;
  await page.click('#nav [data-ui="nav.movies"]');
  await page.waitForFunction(() => location.hash === "#/movies");
  await page.click('#nav [data-ui="nav.home"]');
  await page.waitForFunction(() => location.hash === "#/" || location.hash === "");
  await page.click('#nav [data-ui="nav.movies"]');
  await page.waitForFunction(() => location.hash === "#/movies");
  await page.waitForSelector(".card");
  await sendNow(page);
  let sentAt = Date.now();
  const after = await until(async () => {
    const t = await telemetry(api);
    // (the screen timings can land a batch after the counts: wait for both —
    // on a slow machine the first answer had the counts and not yet nav_paint)
    const timed = t.timings.rows.some((r) => r.app === "web" && r.metric === "nav_paint" && r.dim === "/movies");
    if (!timed && Date.now() - sentAt > 1500) { sentAt = Date.now(); await sendNow(page); } // (measured after the last send: send again)
    return count(t, "nav.movies") >= count(before, "nav.movies") + 2 && timed ? t : null;
  }, "the control counts and the Movies screen's paint time");
  assert.equal(count(after, "nav.movies") - count(before, "nav.movies"), 2);
  assert.equal(count(after, "nav.home") - count(before, "nav.home"), 1);
  const movies = after.controls.web.used.find((u) => u.id === "nav.movies");
  assert.ok(movies.in.mouse >= 2, "how it was pressed");
  assert.ok(after.controls.web.sessions >= 1);
  assert.ok(after.controls.web.never.includes("player.skipintro"), "what nobody pressed is listed too");
  const metrics = after.timings.rows.filter((r) => r.app === "web").map((r) => `${r.metric}|${r.dim}`);
  assert.ok(metrics.includes("nav_paint|/movies"), `nav_paint for /movies in ${metrics.join(", ")}`);
  assert.ok(metrics.includes("app_start_home|-"), "app start → Home usable");
  // the server timed its own answers along the way
  assert.ok(after.timings.rows.some((r) => r.app === "server" && r.metric === "srv_home"));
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

ui.test("admin: the real endpoints — marking a kind known, the rules, and that only the admin may", async ({ api, srv }) => {
  // (no page: the private instance's own API, with its own made-up admin password)
  const noAdmin = await api.call("GET", "/api/admin/telemetry");
  assert.equal(noAdmin.status, 403);
  assert.equal((await api.call("POST", "/api/admin/telemetry/errors/aaaaaaaaaa/state", { state: "ignored" })).status, 403);
  assert.equal((await api.call("POST", "/api/admin/telemetry/alert-rules", { alert: false })).status, 403);
  const me = await api.createProfile(`Tel${Date.now().toString(36).slice(-5)}`, { open: true });
  const res = await fetch(`${srv.url}/api/usage`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile: me.id, sid: "abcd1234", device: "tv", look: "tv", iid: "boxeeeeeeeeeeee1", app: "tv", v: "5.1.31", model: "Acme Box 2", os: "android 30", auth: "open", events: [], tel: { s: 1, e: [{ k: "media", m: "player error error_code_io_bad_http_status", c: { code: 2004, status: 401 } }] } }),
  });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("x-usage"), null);
  const row = await findError(api, /error_code_io_bad_http_status/);
  assert.equal(row.message, "player error error_code_io_bad_http_status");
  assert.deepEqual(row.ctx, { code: { 2004: 1 }, status: { 401: 1 } });
  assert.equal(row.state, "open");
  assert.deepEqual(await api.adminPost(`/api/admin/telemetry/errors/${row.fp}/state`, { state: "known", note: "the test one" }), { ok: true, state: "known" });
  assert.equal((await findError(api, /error_code_io_bad_http_status/)).state, "known");
  assert.equal((await api.call("POST", `/api/admin/telemetry/errors/${row.fp}/state`, { state: "nonsense" }, api.admin)).status, 400);
  const rules = await api.adminPost("/api/admin/telemetry/alert-rules", { newDevices: 4, junk: 1, alert: true });
  assert.equal(rules.alertRules.newDevices, 4);
  assert.equal((await telemetry(api)).alertRules.newDevices, 4);
  await api.adminPost("/api/admin/telemetry/alert-rules", { newDevices: 2 });
  // the Copy text of the old Analytics card now ends with the new sections
  const usage = await api.adminGet("/api/admin/usage");
  assert.match(usage.text, /Errors and warnings from devices/);
  assert.match(usage.text, /Timings \(metric/);
  assert.match(usage.text, /Most used — web/);
});

ui.run({ concurrency: 2 });
