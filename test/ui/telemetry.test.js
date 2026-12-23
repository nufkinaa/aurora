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
  await page.click('#tabs [data-ui="nav.movies"]');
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

ui.test("what went wrong while the server was being restarted is told when it is back", {
  allow: [/smuggled/, /Failed to load resource.*502/],
}, async ({ page, goto, signIn, freshProfile, api }) => {
  await signIn(await freshProfile());
  await goto("#/");
  // (a proxy answers for a server that is starting again; without a beacon the page hears its answer)
  let down = 0;
  await page.route("**/api/usage", (route) => (down++ ? route.continue() : route.fulfill({ status: 502, contentType: "text/html", body: "Bad Gateway" })));
  await page.evaluate(() => {
    navigator.sendBeacon = () => false;
    setTimeout(() => { throw new Error("smuggled while it was down"); }, 0);
  });
  await page.waitForTimeout(100);
  await sendNow(page);
  await until(() => down === 1, "the batch that did not get through");
  await page.waitForTimeout(200);
  await sendNow(page);
  assert.equal((await findError(api, /^smuggled while it was down/)).n, 1);
});

ui.run({ concurrency: 2 });
