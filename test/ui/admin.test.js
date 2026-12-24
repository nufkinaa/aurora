// The admin page (public/admin/), against a private server with a made-up
// password: getting in, what Home says, the buttons that answer or repair
// something, and every screen on a phone.
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");
const WebSocket = require("ws");
const { suite, openAdmin, signIn, player, assertNoHorizontalOverflow, PHONE } = require("./helpers");

const ui = suite();
const refused = /Failed to load resource.*403.*\/api\/admin\//;
const adminCalls = (page) => {
  const all = [];
  page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/admin/")) all.push(`${r.method()} ${u.pathname}`); });
  return all;
};
const until = async (fn, what, ms = 10000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 120));
  }
};
// Home's real answer, with something changed in it (`says.change`), or none at all (`says.down`)
const homeSays = async (page, change) => {
  const says = { change, down: false };
  await page.route("**/api/**", async (route) => {
    if (says.down) return route.abort();
    if (!route.request().url().endsWith("/api/admin/home")) return route.continue();
    const res = await route.fetch();
    const body = await res.json();
    says.change(body);
    return route.fulfill({ response: res, json: body });
  });
  return says;
};
const calm = (d) => { d.summary.needs = []; d.summary.minor = []; d.summary.waiting = { people: [], resets: [], downloads: [], update: null }; d.reports = []; d.now = []; d.counts.watching = 0; };

ui.test("getting in: nothing is asked before the password, a wrong one is refused, a reload asks again", { allow: [refused] }, async ({ page, srv }) => {
  const calls = adminCalls(page);
  await page.goto(`${srv.url}/admin`);
  await page.waitForSelector("input[type=password]");
  assert.deepEqual(calls, []);
  await page.fill("input[type=password]", "not-the-password");
  await page.press("input[type=password]", "Enter");
  await page.getByText("That is not the password.").waitFor();
  assert.equal(await page.inputValue("input[type=password]"), "");
  assert.equal(calls.length, 1, "one refused check, and nothing else");
  await page.fill("input[type=password]", "שדגכעי"); // (the keyboard was still on Hebrew)
  await page.press("input[type=password]", "Enter");
  await page.waitForFunction(() => document.querySelector(".said").textContent);
  assert.equal(await page.textContent(".said"), "That is not the password.");
  await page.fill("input[type=password]", srv.adminPassword);
  await page.press("input[type=password]", "Enter");
  await page.waitForSelector(".verdict");
  await page.reload();
  await page.waitForSelector("input[type=password]");
  const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  assert.ok(!kept.includes(srv.adminPassword), "the password is not kept anywhere");
});

ui.test("Home's verdict: all well, one thing wrong with its button, and a server that does not answer", { allow: [/Failed to load resource/], viewport: PHONE }, async ({ page, srv }) => {
  const says = await homeSays(page, calm);
  await openAdmin(page, srv);
  assert.equal(await page.textContent(".verdict h1"), "Everything works");
  says.change = (d) => { calm(d); d.summary.needs = [{ id: "disk", area: "disk", title: "A drive is almost full", why: "4 GB free.", fix: { label: "Make room", kind: "open", to: "library/room" } }]; };
  await page.click(".dock [data-place=people]");
  await page.waitForSelector("[data-at=people] .body:not(.early)");
  await page.click(".dock [data-place='']");
  await page.getByRole("heading", { name: "A drive is almost full" }).waitFor();
  await page.locator(".wrong .btn", { hasText: "Make room" }).click();
  await page.waitForFunction(() => location.hash === "#/library/room");
  await page.click(".dock [data-place='']");
  await page.waitForSelector(".verdict.bad");
  says.down = true;
  await page.getByRole("heading", { name: "Aurora is not answering" }).waitFor({ timeout: 30000 });
  says.down = false;
  await page.waitForFunction(() => !/not answering/.test(document.querySelector(".verdict h1").textContent), null, { timeout: 15000 });
});

ui.test("somebody asks to join while Home is open: Undo takes a No back, Let in lets them in", async ({ page, srv, api }) => {
  await openAdmin(page, srv);
  await api.requestProfile("Cleo");
  const row = page.locator(".row", { hasText: "Cleo wants to join" });
  await row.waitFor();
  const calls = adminCalls(page);
  await row.getByRole("button", { name: "Look" }).click();
  await page.locator("dialog [data-do=no]").click();
  await row.waitFor({ state: "detached" });
  await page.locator("#toast button", { hasText: "Undo" }).click();
  await row.waitFor();
  assert.ok(!calls.some((c) => /reject/.test(c)), "nothing was sent");
  await row.getByRole("button", { name: "Let in" }).click();
  await until(async () => (await api.profiles()).some((p) => p.name === "Cleo"), "Cleo is a profile");
  await row.waitFor({ state: "detached" });
});

ui.test("what somebody watches, to the second: the clock runs by itself, a pause shows at once", async ({ page, srv, lib, freshProfile }) => {
  const who = await freshProfile();
  await openAdmin(page, srv);
  const live = page.locator(".live", { hasText: lib.film1.title });
  const clock = () => live.locator(".clock b").textContent();
  const viewer = await page.context().newPage();
  await signIn(viewer, srv, who);
  await player.open(viewer, srv, lib.film1.id);
  await live.locator(".state", { hasText: "Playing" }).waitFor();
  assert.ok((await live.textContent()).includes(who.name));
  const first = await clock();
  assert.match(first, /^\d+:\d\d$/);
  await until(async () => (await clock()) !== first, "the clock moves");
  await page.click(".side a[href='#/activity']");
  await live.locator("[data-do=screen]").click();
  await page.locator("dialog", { hasText: `Watching ${lib.film1.title}` }).locator("[data-do=close]").click();
  await player.press(viewer, "Play/Pause");
  await live.locator(".state", { hasText: "Paused" }).waitFor();
  await viewer.close();
  await live.waitFor({ state: "detached" });
});

// A viewer as the server hears one: a socket that says what it plays
const watching = async (srv, name, details) => {
  const ws = new WebSocket(srv.url.replace("http", "ws"));
  await new Promise((ok, no) => { ws.once("open", ok); ws.once("error", no); });
  const say = (m) => ws.send(JSON.stringify(m));
  say({ type: "hello", profile: name, hb: 60 });
  return { at: (position, state = "playing") => say({ type: "activity", action: "Watching", details, position, duration: 6000, played: 0, state }), close: () => ws.close() };
};

ui.test("while people watch, a page follows them by itself: a jump in the film shows at once, and nothing is asked again for every word", { viewport: PHONE }, async ({ page, srv, freshProfile }) => {
  const who = await freshProfile();
  const viewer = await watching(srv, who.name, "The Long Film");
  try {
    viewer.at(600);
    await openAdmin(page, srv);
    const live = page.locator(".live", { hasText: "The Long Film" });
    await live.locator(".clock b", { hasText: /^0:10:/ }).waitFor();
    viewer.at(3600);
    await live.locator(".clock b", { hasText: /^1:00:/ }).waitFor({ timeout: 9000 });
    viewer.at(3601, "paused");
    await live.locator(".state", { hasText: "Paused" }).waitFor({ timeout: 9000 });
    for (const [to, path] of [["people", "/api/admin/people"], [`people/${who.id}`, "/api/admin/people/"]]) {
      await page.evaluate((h) => { location.hash = h; }, `#/${to}`);
      await page.waitForSelector(`[data-at="${to}"] .body:not(.early)`);
      await page.waitForTimeout(600);
      const calls = adminCalls(page);
      for (let i = 0; i < 12; i++) { viewer.at(i % 2 ? 100 : 5000); await page.waitForTimeout(400); }
      assert.deepEqual(calls.filter((c) => c.includes(path)), [], to);
    }
    // ...and on the person's own page all of it moves together: the line under the name too
    await page.locator(".who p", { hasText: "Watching The Long Film" }).waitFor();
    viewer.close();
    await page.locator(".who p", { hasText: "Last here" }).waitFor({ timeout: 9000 });
    assert.equal(await page.locator(".live").count(), 0);
  } finally { viewer.close(); }
});

ui.test("an iPad held upright: how far somebody is stays inside its own column", { viewport: { width: 1024, height: 1366 } }, async ({ page, srv, freshProfile }) => {
  const viewer = await watching(srv, (await freshProfile()).name, "The Upright Film");
  try {
    viewer.at(600);
    await openAdmin(page, srv);
    const clock = page.locator(".live", { hasText: "The Upright Film" }).locator(".clock");
    await clock.waitFor();
    assert.ok(await clock.evaluate((e) => e.lastElementChild.getBoundingClientRect().right <= e.closest(".live").getBoundingClientRect().right + 1));
  } finally { viewer.close(); }
});

ui.test("away and back again before the other screen came: the one you are on stays", { viewport: PHONE }, async ({ page, srv }) => {
  let come;
  const file = new Promise((ok) => { come = ok; });
  await page.route("**/admin/people.js", async (r) => { await file; await r.continue(); });
  await openAdmin(page, srv);
  await page.evaluate(() => { location.hash = "#/people"; setTimeout(() => { location.hash = "#/"; }, 60); });
  await page.waitForTimeout(700);
  try { assert.ok(await page.locator('.screen[data-at=""] .verdict').isVisible()); } finally { come(); }
});

// (Chrome has no iPhone keyboard: the part of the page that is seen says what WebKit's says while one is up)
ui.test("an iPhone's keyboard: a panel stands on it, buttons and all, and comes back down after", { viewport: PHONE }, async ({ page, srv, freshProfile }) => {
  const p = await freshProfile();
  await page.addInitScript(() => {
    const v = new EventTarget();
    Object.assign(v, { scale: 1, offsetTop: 0, height: innerHeight });
    Object.defineProperty(window, "visualViewport", { get: () => v });
    window.keyboard = (h) => { v.height = innerHeight - h; v.dispatchEvent(new Event("resize")); };
  });
  await openAdmin(page, srv, `people/${p.id}`);
  await page.click("[data-do=setpw]");
  await page.locator("dialog input").first().focus();
  await page.evaluate(() => keyboard(380));
  const foot = () => page.locator("dialog .ends .btn.white").evaluate((b) => innerHeight - b.getBoundingClientRect().bottom);
  await page.waitForTimeout(400);
  assert.ok(await foot() >= 380, `the button is ${await foot()} px from the bottom`);
  await page.evaluate(() => { document.activeElement.blur(); keyboard(24); }); // (iOS 26 leaves a little)
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--keys").trim() === "0px");
});

ui.test("on a phone what waits for an answer stands above who is watching; the name of Aurora's own password is there for the phone's list", { viewport: PHONE }, async ({ page, srv, api, freshProfile }) => {
  const viewer = await watching(srv, (await freshProfile()).name, "Some Film");
  try {
    viewer.at(60);
    await api.requestProfile("Hila");
    await page.goto(`${srv.url}/admin`);
    const form = await page.locator("form.gate").evaluate((f) => [...f.querySelectorAll("input")].map((i) => [i.type, i.autocomplete, i.value]));
    assert.deepEqual(form, [["text", "username", "Aurora admin"], ["password", "current-password", ""]]);
    await openAdmin(page, srv);
    const top = (words) => page.locator("section", { has: page.locator(`h2:text-is("${words}")`) }).evaluate((e) => e.getBoundingClientRect().top + scrollY);
    await page.locator(".live").first().waitFor();
    assert.ok(await top("Waiting for you") < await top("Watching now"));
  } finally { viewer.close(); }
});

ui.test("a forgotten password: the code Home gives lets the person choose a new one", async ({ page, srv, api }) => {
  const p = await api.createProfile("Dora");
  await api.post("/api/auth/claim", { profileId: p.id, username: "dora" }, await api.as(p));
  await openAdmin(page, srv);
  await api.post("/api/auth/reset/request", { identifier: "dora" });
  const row = page.locator(".row", { hasText: "Dora forgot the password" });
  await row.getByRole("button", { name: "Give a code" }).click();
  const code = (await page.locator("dialog .code").innerText()).trim();
  const r = await api.post("/api/auth/reset/code", { identifier: "dora", code });
  assert.ok(r.token);
});

ui.test("a person's page: a new password works at once, the old one no longer does", async ({ page, srv, api }) => {
  const p = await api.createProfile("Eli");
  await openAdmin(page, srv, `people/${p.id}`);
  await page.click("[data-do=setpw]");
  await page.fill("dialog input", "brand-new-1");
  await page.click("dialog [data-do=yes]");
  await page.waitForSelector("dialog", { state: "detached" });
  assert.equal((await api.call("POST", `/api/profiles/${p.id}/unlock`, { password: p.password })).status, 401);
  assert.ok(await api.token({ ...p, password: "brand-new-1" }));
});

ui.test("what cannot be undone asks first: restart, and deleting a profile", async ({ page, srv, api }) => {
  const p = await api.createProfile("Fay");
  await openAdmin(page, srv, "server");
  const posts = [];
  await page.route("**/api/admin/update/restart", (route) => { posts.push(1); route.fulfill({ status: 409, json: { error: "Not in a test" } }); });
  const restart = page.locator(".screen [data-do=restart]");
  if (await restart.isEnabled()) {
    await restart.click();
    await page.locator("dialog button", { hasText: "Cancel" }).click();
    await page.waitForSelector("dialog", { state: "detached" });
    assert.deepEqual(posts, []);
  }
  await page.click(".side [data-place=people]");
  await page.locator(".rows a", { hasText: "Fay" }).click();
  await page.click("[data-do=remove]");
  await page.click("dialog [data-do=yes]"); // (the word is not typed yet)
  assert.ok(await api.profile(p.id), "still there");
  await page.fill("dialog input", "delete");
  await page.click("dialog [data-do=yes]");
  await until(async () => !(await api.profile(p.id)), "Fay is gone");
  await page.waitForFunction(() => location.hash === "#/people");
});

ui.test("Make room, everything: a library with thousands of episodes nobody watched", async ({ page, srv }) => {
  const never = Array.from({ length: 2300 }, (_, i) => ({ key: `x:${String(i).padStart(12, "0")}`, name: `Old Show E${i}`, sizeBytes: 7e8, fileBytes: 7e8, why: "Never played" }));
  await page.route("**/api/admin/library/freeup?*", async (route) => {
    const response = await route.fetch();
    return route.fulfill({ response, json: { ...await response.json(), never } });
  });
  await openAdmin(page, srv, "library/room");
  await page.click("[data-do=want][data-id=all]");
  await page.click(".bar [data-do=delete]");
  await page.locator("dialog button", { hasText: "Delete" }).click();
  // (the server knows none of them: it says so of each, and does not turn the whole away)
  await page.locator("dialog", { hasText: /2,300\stitles stayed/ }).waitFor();
});

ui.test("an update, on a phone that is put away meanwhile: a lost connection is no restart, and one that is long over is seen", { viewport: PHONE, allow: [/Failed to load resource/] }, async ({ page, srv }) => {
  const run = { id: "r1", title: "Update and restart", status: "running", output: "$ npm install" };
  let polls = 0;
  let restarted = false;
  await page.route("**/api/admin/update-check*", (r) => r.fulfill({ json: { available: true } }));
  await page.route("**/api/admin/actions/update-all/run", (r) => r.fulfill({ json: { run } }));
  await page.route("**/api/admin/actions/runs/r1", (r) => (++polls === 2 ? r.abort() : r.fulfill(restarted ? { status: 404, json: { error: "No such run" } } : { json: run })));
  await page.route("**/api/admin/home", async (r) => {
    const response = await r.fetch();
    const d = await response.json();
    d.summary.uptimeSec = restarted ? 120 : 9000;
    return r.fulfill({ response, json: d });
  });
  await openAdmin(page, srv, "server");
  await page.click(".screen [data-do=update]");
  await page.locator("dialog button", { hasText: "Update" }).click();
  await until(() => polls > 3, "it goes on following the update");
  await page.locator("dialog", { hasText: "Working on it" }).waitFor();
  restarted = true;
  await page.locator("dialog", { hasText: "Aurora is back" }).waitFor();
});

ui.test("a problem report: read, marked as fixed, off the list", async ({ page, srv, api, freshProfile }) => {
  const who = await freshProfile();
  await api.post("/api/reports", { text: "The sound is late", context: {} }, await api.as(who));
  await openAdmin(page, srv, "reports");
  await page.locator(".rows a", { hasText: "The sound is late" }).click();
  await page.click("[data-do=fixed]");
  await until(async () => (await api.adminGet("/api/admin/reports")).reports.every((r) => r.status === "closed"), "closed");
  await page.waitForFunction(() => location.hash === "#/reports" && !/The sound is late/.test(document.querySelector(".screen").textContent));
  // removed: off the list at once, back with Undo, and gone for good without it
  await page.click("[data-do=which][data-id=closed]");
  const line = page.locator(".rows a", { hasText: "The sound is late" });
  for (const undo of [true, false]) {
    await line.click();
    await page.click("[data-do=remove]");
    await page.waitForFunction(() => location.hash === "#/reports");
    await line.waitFor({ state: "detached" });
    if (undo) { await page.click("#toast button"); await line.waitFor(); }
  }
  await until(async () => !(await api.adminGet("/api/admin/reports")).reports.length, "removed");
  assert.equal(await line.count(), 0);
});

ui.test("a search keeps its word when one comes back to the list, and finds pages by ordinary words", async ({ page, srv, freshProfile }) => {
  let who;
  for (let i = 0; i < 9; i++) who = await freshProfile();
  await openAdmin(page, srv, "people");
  const field = page.locator(".seek input");
  await field.fill(who.name.toLowerCase());
  await page.locator(".rows a", { hasText: who.name }).click();
  await page.waitForSelector("[data-at^='people/']");
  await page.goBack();
  await page.waitForSelector("[data-at=people] .rows");
  assert.equal(await field.inputValue(), who.name.toLowerCase());
  assert.equal(await page.locator(".screen .rows a").count(), 1);
  await page.keyboard.press("Escape");
  await page.locator(".side [data-do=search]").click();
  for (const [said, page1] of [["settings", "Signing in"], ["reset password", "Give somebody a new password"], ["internet", "Network"], ["history", "Watch time"], ["גיבוי", "Backups"], ["הורדות", "Downloads"]]) {
    await page.locator(".finder input").fill(said);
    await page.locator(".finder .hit", { hasText: page1 }).waitFor();
  }
});

ui.test("every screen on a phone, on the real server: it opens, says something and fits", { viewport: PHONE }, async ({ page, srv, lib, api, freshProfile }) => {
  const who = await freshProfile();
  await api.setProgress(who, lib.film1.id, 20, 60);
  const drive = (await api.adminGet("/api/admin/drives")).drives[0];
  const screens = ["", "reports", "people", "people/signin", "people/blocked", `people/${who.id}`, "library", `library/title/${lib.film1.id}`, `library/title/${lib.show.id}`, "library/downloads", "library/rules", "library/room", "library/drives", `library/drives/${encodeURIComponent(drive.id)}`, "library/add",
    "activity", "activity/time", "activity/play", "activity/used", "server", "server/checks", "server/repairs", "server/backups", "server/video", "server/network", "server/apps", "server/clipwave", "server/log"];
  await openAdmin(page, srv);
  for (const to of screens) {
    await page.evaluate((h) => { location.hash = h; }, `#/${to}`);
    await page.waitForFunction((at) => { const x = document.querySelector(".screen"); return x && x.dataset.at === at && x.querySelector(".body:not(.early), [data-k=error]"); }, decodeURIComponent(to));
    assert.equal(await page.locator("[data-k=error]").count(), 0, `${to || "home"} did not open`);
    assert.ok((await page.locator(".screen").innerText()).trim().length > 20, `${to} is blank`);
    await assertNoHorizontalOverflow(page, to || "home");
  }
  // every page of a place has its tile there, and every place its tab
  for (const [place, some] of [["server", "server/log"], ["library", "library/add"], ["people", "people/blocked"], ["activity", "activity/time"]]) {
    await page.click(`.dock [data-place="${place}"]`);
    await page.click(`.tiles a[href="#/${some}"]`);
    await page.waitForSelector(`.screen[data-at="${some}"]`);
  }
  // an address of the old page still leads somewhere
  await page.evaluate(() => { location.hash = "#profiles"; });
  await page.getByRole("heading", { name: "People" }).waitFor();
});

ui.test("deleting a film: it asks, and then the file and the title are gone", async ({ page, srv, api, lib }) => {
  const { fileName } = await api.adminGet(`/api/admin/titles/${lib.film2.id}`);
  const there = () => fs.readdirSync(srv.library.movies, { recursive: true }).some((f) => String(f).endsWith(fileName));
  assert.ok(there());
  await openAdmin(page, srv, `library/title/${lib.film2.id}`);
  await page.click("[data-do=remove]");
  await page.click("dialog [data-do=yes]");
  await until(async () => !there() && !(await api.library()).movies.some((m) => m.id === lib.film2.id), "the film is gone");
  await page.waitForFunction(() => location.hash === "#/library");
});

ui.test("adding a film: a file with its subtitles lands in the library, a link to a web page says so", { viewport: PHONE }, async ({ page, srv, lib }) => {
  const film = path.join(srv.library.movies, fs.readdirSync(srv.library.movies, { recursive: true }).map(String).find((f) => f.endsWith(".mp4") && f.includes(lib.film1.title)));
  const site = http.createServer((q, r) => { r.writeHead(200, { "Content-Type": "text/html" }); r.end("<html>Sign up to watch</html>"); });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  try {
    await openAdmin(page, srv, "library/add");
    await page.setInputFiles("[data-change=files]", [
      { name: "Beach.Day.2024.1080p.mp4", mimeType: "video/mp4", buffer: fs.readFileSync(film) },
      { name: "Beach.Day.2024.1080p.en.srt", mimeType: "text/plain", buffer: Buffer.from("1\n00:00:01,000 --> 00:00:03,000\nOn the beach\n") }]);
    assert.equal(await page.inputValue("[data-field=title]"), "Beach Day");
    await page.click("[data-do=lookup]");
    await page.click("[data-do=go]");
    const home = path.join(srv.library.movies, "Beach Day (2024)");
    await until(() => fs.existsSync(home) && fs.readdirSync(home).filter((f) => /\.(mp4|srt)$/.test(f)).length === 2, "the film and its subtitles are in the library");
    await page.click("[data-id=link]");
    await page.fill("[data-input=url]", `http://127.0.0.1:${site.address().port}/film`);
    await page.fill("[data-field=title]", "Not A Film");
    await page.click("[data-do=go]");
    await page.locator(".row", { hasText: "Not A Film" }).locator("[data-do=retry]").waitFor();
  } finally { site.close(); }
});

ui.test("the network page: measuring asks first while somebody watches, then says how many the line has room for", { viewport: PHONE }, async ({ page, srv }) => {
  const live = { now: { in: 1.24, out: 83.6 }, measuring: null, last: null, failed: null, room: null, busiest: null, watching: 2 };
  let measured = 0;
  await page.route("**/api/admin/net/now", (r) => r.fulfill({ json: live }));
  await page.route("**/api/admin/net/measure", (r) => { measured++; live.measuring = Date.now(); return r.fulfill({ json: { ok: true } }); });
  await openAdmin(page, srv, "server/network");
  const said = page.locator(".screen");
  await said.getByText("84 Mbit/s").waitFor();
  await page.click("[data-do=measure]");
  await page.locator("dialog").getByText("2 people are watching.").waitFor();
  assert.equal(measured, 0, "not before the yes");
  await page.click("dialog [data-do=yes]");
  await said.getByText("Measuring now.").waitFor();
  assert.equal(measured, 1);
  Object.assign(live, { measuring: null, last: { at: Date.now(), down: 412.4, up: 351.2, beside: { watching: 2, downloading: false } }, room: [{ id: "hd", mbps: 6.2, own: true, people: 45 }, { id: "uhd", mbps: 400, own: false, people: 0 }] });
  await said.getByText("about 45 people").waitFor();
  await said.getByText("Not one", { exact: true }).waitFor();
  await said.getByText("while 2 people were watching").waitFor();
  await assertNoHorizontalOverflow(page, "network");
});

ui.test("the admin's own answers are for the admin only", async ({ api, lib }) => {
  for (const u of ["/api/admin/home", "/api/admin/net/now", "/api/admin/activity", "/api/admin/titles", `/api/admin/titles/${lib.show.id}`]) assert.equal((await api.call("GET", u)).status, 403, u);
  assert.equal((await api.call("POST", "/api/admin/net/measure", {})).status, 403);
  assert.equal((await api.call("GET", "/api/admin/titles/nope", undefined, api.admin)).status, 404);
  const show = await api.adminGet(`/api/admin/titles/${lib.show.id}`);
  assert.equal(show.list[0].episodes.length, lib.show.seasons[0].episodes.length);
  // the newest first, and how many there are in all
  const all = await api.adminGet("/api/admin/titles");
  const first = await api.adminGet("/api/admin/titles?first=1");
  assert.equal(first.count, all.titles.length);
  assert.deepEqual(first.titles.map((t) => t.id), [[...all.titles].sort((a, b) => b.addedAt - a.addedAt)[0].id]);
});

ui.test("people as lines, and one person whole: the same facts, and a stranger's id is nobody", async ({ api }) => {
  const p = await api.createProfile("Gil");
  await api.post("/api/auth/claim", { profileId: p.id, username: "gil" }, await api.as(p));
  const [line, whole, one] = [
    (await api.adminGet("/api/admin/people?list=1")).people.find((x) => x.id === p.id),
    (await api.adminGet("/api/admin/people")).people.find((x) => x.id === p.id),
    await api.adminGet(`/api/admin/people/${p.id}`)];
  for (const k of ["name", "username", "hasPassword", "claimed", "locked", "lastSeen"]) { assert.deepEqual(line[k], whole[k], k); assert.deepEqual(one[k], whole[k], k); }
  assert.ok(line.username === "gil" && !("access" in line), "a line carries no addresses");
  assert.ok(Array.isArray(one.access) && Array.isArray(one.recent) && Array.isArray(one.now));
  assert.equal((await api.call("GET", "/api/admin/people/nobody", undefined, api.admin)).status, 404);
  assert.equal((await api.call("GET", `/api/admin/people/${p.id}`)).status, 403);
});

ui.run({ concurrency: 1 });
