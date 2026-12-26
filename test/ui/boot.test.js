// Boot's first questions are asked from the page itself, before any code has
// arrived (public/index.html "Boot's first questions", public/js/api.js
// takeEarly): who am I, the profiles, the remembered profile's history, Home.
// What that must not do, whatever the server's sign-in mode and whoever the
// visitor is: show the wrong screen for a moment, raise a toast, report an
// "error" for a refusal it had coming, ask a question twice — or act for the
// visitor (a must-reset profile's sign-in ends when its device "asks for the
// wall's list": an early question is not that — src/lib/resetgate.js).
//
// The sign-in mode is one switch for the whole private server: one at a time.
const assert = require("node:assert/strict");
const { suite, waitForScreen, PHONE } = require("./helpers");
const { face, answer, title, inside } = require("./support/door");
const { opener, until } = require("./support/offline-page");

const PIN = "2468";
const ui = suite({
  setup: async (srv) => {
    const claimed = async (name) => {
      const p = await srv.api.createProfile(name);
      const username = name.toLowerCase();
      await srv.api.post("/api/auth/claim", { profileId: p.id, username }, await srv.api.as(p));
      return { ...p, username };
    };
    srv.profiles.regular = await claimed("Regular");
    srv.profiles.lapsed = await claimed("Lapsed");
    srv.profiles.owing = await claimed("Owing");
    srv.profiles.grown = await srv.api.createProfile("Grown", { open: true });
    srv.profiles.small = await srv.api.createProfile("Small", { open: true });
    const kids = await srv.api.call("GET", "/api/kids/status");
    srv.kidsAvailable = kids.status === 200 && Array.isArray(kids.body.ages);
    if (srv.kidsAvailable) {
      await srv.api.adminPost("/api/admin/kids-pin", { pin: PIN });
      await srv.api.childMode(srv.profiles.small, 7, PIN);
    }
  },
});

const setMode = (api, mode) => api.adminPost("/api/admin/auth-mode", { mode });
// a closed server refuses the shell's own first requests (version, downloads,
// AI status) until somebody signs in: the browser prints a line for each
const WALL_401 = /Failed to load resource.*401/;
const loginCard = '.door input.in:not([name="newPassword"])'; // the closed server's question: who, or their password
const wall = '.door input[name="newPassword"]';
const signInWith = async (page, username, password) => {
  await answer(page, "username", username);
  await answer(page, "password", password);
};

// Everything a load asked the server's API, and everything that ever showed:
// which of the app's big surfaces were in the page at any moment, and every
// toast. Call before the first goto(); `mark()` starts a new load's record.
const QUESTIONS = { me: /\/api\/me$/, info: /\/api\/server-info$/, profiles: /\/api\/profiles$/, state: /\/api\/profiles\/[^/]+\/state$/, home: /\/api\/home\?/ };
const record = async (page) => {
  const log = { asked: [], refused: [] };
  page.on("request", (req) => {
    const path = req.url().replace(/^https?:\/\/[^/]+/, "");
    if (!path.startsWith("/api/") || req.method() !== "GET") return;
    const early = req.headers()["x-early"] === "1";
    // (a page's early questions are the first it asks: what stands before them came from the page before,
    // which was told "your profile was saved" in its last moments)
    if (early && !log.asked.some((a) => a.early)) log.asked.length = 0;
    log.asked.push({ path, early, token: !!req.headers()["x-profile-token"] });
  });
  page.on("response", (res) => {
    if (res.status() === 401) log.refused.push(res.url().replace(/^https?:\/\/[^/]+/, ""));
  });
  await page.addInitScript(() => {
    const seen = (window.__seen = { surfaces: [], toasts: [] });
    const WATCH = { login: '.door input.in:not([name="newPassword"])', faces: ".door button.door-face", reset: '.door input[name="newPassword"]', screen: "#app .screen", error: "#app .empty" };
    const look = () => {
      for (const [name, sel] of Object.entries(WATCH)) if (!seen.surfaces.includes(name) && document.querySelector(sel)) seen.surfaces.push(name);
      const t = document.getElementById("toasts");
      if (t) for (const el of t.children) { const s = el.textContent.trim(); if (s && !seen.toasts.includes(s)) seen.toasts.push(s); }
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
  });
  const of = (name) => log.asked.filter((a) => QUESTIONS[name].test(a.path));
  return {
    log,
    mark: () => { log.asked.length = 0; log.refused.length = 0; },
    of,
    early: (name) => of(name).filter((a) => a.early).length,
    late: (name) => of(name).filter((a) => !a.early).length,
    seen: () => page.evaluate(() => window.__seen),
  };
};
// what the error reports hold about the boot questions (telemetry.js counts a
// refused request by its shape)
const reportedAboutBoot = (page) => page.evaluate(async () => {
  const tel = await import("/js/telemetry.js");
  // every kind of fault this page has counted, sent or not: "kind|message|where|status"
  return [...tel._state.book.seen].filter((s) => /\/api\/(me|server-info|profiles|home)/.test(s));
});

ui.test("sign-in required, a signed-in visitor comes back: straight to Home, every boot question asked once — from the page, with the cookie alone — and none refused; the next day too", {
  allow: [WALL_401],
}, async ({ page, goto, api, profiles }) => {
  const p = profiles.regular;
  await setMode(api, "closed");
  try {
    const r = await record(page);
    await goto("#/", { wait: false });
    await signInWith(page, p.username, p.password);
    await waitForScreen(page);
    assert.equal(await page.evaluate(() => localStorage.getItem("aurora-authmode")), "closed");
    assert.equal(await page.evaluate(() => localStorage.getItem("aurora-early")), "session");

    for (const day of ["the same tab", "the next day"]) {
      // (opened again: the tab, and the unlock it held, are gone — the sign-in is not)
      if (day === "the next day") await page.evaluate(() => sessionStorage.clear());
      await page.waitForLoadState("networkidle"); // (what the page before still asks is not this load's)
      r.mark();
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForScreen(page);
      await page.waitForSelector("#app .screen :is(h1, h2, .card)");
      await inside(page, "Regular");
      for (const q of ["me", "info", "profiles", "state", "home"]) assert.equal(r.early(q), 1, `${day}: ${q} is asked from the page`);
      // boot took each of those answers instead of asking again
      for (const q of ["me", "profiles", "state", "home"]) assert.equal(r.late(q), 0, `${day}: ${q} asked a second time`);
      for (const q of ["state", "home"]) assert.equal(r.of(q)[0].token, false, `${day}: ${q} needs nothing but the cookie`);
      assert.deepEqual(r.log.refused, [], `${day}: nothing was refused`);
      const seen = await r.seen();
      assert.deepEqual(seen.surfaces, ["screen"], `${day}: no sign-in screen, no profile wall on the way in`);
      assert.deepEqual(seen.toasts, []);
      assert.deepEqual(await reportedAboutBoot(page), []);
      // the unlock token (the phone remote carries it) comes by itself, after the door
      await page.waitForFunction((id) => sessionStorage.getItem(`aurora-token-${id}`), p.id);
    }
  } finally {
    await setMode(api, "open");
  }
});

ui.test("sign-in required, the session ran out while the device was away: the sign-in screen at once — no flash of the app, no toast, nothing reported — and the next load asks nothing it cannot have", {
  allow: [WALL_401],
}, async ({ page, context, goto, api, srv, profiles }) => {
  const p = profiles.lapsed;
  await setMode(api, "closed");
  try {
    const r = await record(page);
    await goto("#/", { wait: false });
    await signInWith(page, p.username, p.password);
    await waitForScreen(page);
    // The device goes away (an open tab would be told, and leave by itself —
    // signin.test.js); the session ends on the server; the browser still
    // holds its cookie and everything it remembers.
    await page.goto("about:blank");
    const cookie = (await context.cookies(srv.url)).map((c) => `${c.name}=${c.value}`).join("; ");
    assert.equal((await api.call("POST", "/api/auth/logout", {}, { cookie })).status, 200);
    assert.equal((await api.call("GET", "/api/library", undefined, { cookie })).status, 401, "the session is gone");

    r.mark();
    await page.goto(`${srv.url}/#/`);
    await page.waitForSelector(loginCard);
    await page.waitForTimeout(600);
    let seen = await r.seen();
    assert.deepEqual(seen.surfaces, ["login"], "the sign-in screen and nothing before it");
    assert.deepEqual(seen.toasts, [], "no toast about requests that were bound to be refused");
    assert.equal(r.late("me"), 0);
    // this one load asked as the remembered profile (it could not know) — the
    // page's own early requests, which no screen and no error report ever sees
    // (and the large picture Home opened on, which is asked for before anybody has answered: hero.js)
    assert.deepEqual(r.log.refused.filter((u) => !/^\/(api|img\/ext)\b/.test(u)), []);
    assert.deepEqual(await reportedAboutBoot(page), [], "an expected refusal is not an error report");
    assert.equal(await page.evaluate(() => localStorage.getItem("aurora-early")), null, "the device has learned it is signed out");

    // from now on: the two questions a stranger may ask, nothing else
    r.mark();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(loginCard);
    await page.waitForTimeout(600);
    for (const q of ["profiles", "state", "home"]) assert.equal(r.of(q).length, 0, `${q} was asked again`);
    assert.deepEqual(r.log.refused.filter((u) => /\/api\/(me|server-info|profiles|home)/.test(u)), []);
    seen = await r.seen();
    assert.deepEqual(seen.surfaces, ["login"]);

    // whose it was is remembered: the password alone lets them in
    await answer(page, "password", p.password);
    await waitForScreen(page);
    await inside(page, "Lapsed");
    // (it was refused before the door: it is there now)
    await page.waitForFunction(() => { const i = document.querySelector("#app .home .hero-img"); return i && i.complete && i.naturalWidth > 0; });
  } finally {
    await setMode(api, "open");
  }
});

ui.test("faces that stood open: the one who is signed in walks in with nothing to type; a sign-in that ended meanwhile is said, and the password is asked", {
  allow: [/Failed to load resource.*40[13]/],
}, async ({ page, context, goto, api, srv, profiles }) => {
  const p = profiles.regular;
  const faces = async () => {
    await page.evaluate(() => import("/js/face.js").then((m) => m.switchProfile()));
    await face(page, "Regular").waitFor();
    await page.evaluate(() => sessionStorage.clear());
  };
  await setMode(api, "closed");
  try {
    await goto("#/", { wait: false });
    await signInWith(page, p.username, p.password);
    await waitForScreen(page);
    await setMode(api, "transition");
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForScreen(page);

    await faces();
    await face(page, "Regular").click();
    await inside(page, "Regular");
    await page.waitForFunction((id) => sessionStorage.getItem(`aurora-token-${id}`), p.id);

    await faces();
    const cookie = (await context.cookies(srv.url)).map((c) => `${c.name}=${c.value}`).join("; ");
    assert.equal((await api.call("POST", "/api/auth/logout", {}, { cookie })).status, 200);
    await face(page, "Regular").click();
    await page.locator("#toasts", { hasText: "Your sign-in ended" }).waitFor();
    await face(page, "Regular").click(); // (the page has loaded again)
    await title(page, "Regular");
    await answer(page, "password", p.password);
    await inside(page, "Regular");
  } finally {
    await setMode(api, "open");
  }
});

ui.test("a new password is due: the page's early questions do not end the sign-in it will be saved with — reload after reload the screen is there, and saving lets the tab in", {
  allow: [WALL_401],
}, async ({ page, context, goto, api, srv, profiles }) => {
  const p = profiles.owing;
  await api.adminPost(`/api/admin/profiles/${p.id}/force-reset`, { on: true });
  await setMode(api, "closed");
  try {
    const r = await record(page);
    await goto("#/", { wait: false });
    await signInWith(page, p.username, p.password);
    await page.waitForSelector(wall);
    // The server stops requiring sign-in: from the next load on the page asks
    // for the wall's list early, as every open server's page does — with this
    // browser's cookie, which is a must-reset profile's.
    await setMode(api, "transition");
    const cookie = async () => (await context.cookies(srv.url)).map((c) => `${c.name}=${c.value}`).join("; ");
    const stillDue = async () => (await api.call("GET", "/api/me", undefined, { cookie: await cookie() })).body.passwordResetRequired === true;
    for (const round of [1, 2, 3]) {
      r.mark();
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector(wall);
      await page.waitForTimeout(400);
      const seen = await r.seen();
      assert.deepEqual(seen.surfaces, ["reset"], `load ${round}: the "pick a new password" screen and nothing else`);
      assert.deepEqual(seen.toasts, []);
      assert.equal(await stillDue(), true, `load ${round}: the sign-in is still there, and still owes a password`);
    }
    assert.equal(await page.evaluate(() => localStorage.getItem("aurora-authmode")), "transition");
    assert.ok(r.early("profiles") >= 1, "the wall's list was asked for early on the last load");
    assert.ok(r.log.refused.some((u) => /\/api\/profiles$/.test(u)), "...and refused, not read as leaving");
    assert.equal(await page.locator("#app .screen").count(), 0);
    assert.deepEqual(await reportedAboutBoot(page), []);

    // (signed in with the password moments ago: the server does not ask for it again — auth-round)
    assert.equal(await page.locator('.door input[name="currentPassword"]').count(), 0);
    await answer(page, "newPassword", "boot-fresh-1");
    await inside(page, "Owing");
    p.password = "boot-fresh-1";
  } finally {
    await setMode(api, "open");
  }
});

ui.test("the kids hop: a kids profile is never asked for early (its door runs first), and a grown-up who comes back through the PIN is", async ({ page, goto, signIn, srv, profiles }) => {
  if (!srv.kidsAvailable) return;
  const r = await record(page);
  await signIn(profiles.grown);
  await goto("#/");
  // grown-up → kids profile, through the wall
  await page.click("#face");
  await page.click('[data-ui="you.switch"]');
  await face(page, "Small").click();
  await inside(page, "Small");
  await page.waitForFunction(() => document.documentElement.hasAttribute("data-kids"));
  assert.equal(await page.evaluate(() => localStorage.getItem("aurora-early")), null, "a kids profile is entered through its door, never ahead of it");

  r.mark();
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForScreen(page);
  await inside(page, "Small");
  assert.equal(r.early("state"), 0);
  assert.equal(r.early("home"), 0);
  assert.equal(r.early("profiles"), 1, "the list itself is anyone's");
  assert.equal(r.late("profiles"), 0);
  assert.equal(await page.evaluate(() => document.documentElement.hasAttribute("data-kids")), true);
  // (its Home is an empty one here — nothing in this library is rated for it)
  assert.deepEqual((await r.seen()).surfaces.filter((s) => s !== "error"), ["screen"], "the kids profile comes straight back, no wall on the way");
  assert.deepEqual(r.log.refused, []);

  // kids profile → grown-up: the passcode, then early again as the grown-up.
  // (Children mode, 2026-11-11: its menu has no Switch profile — the wall is
  // reached here as a tab that remembers no profile reaches it.)
  await page.evaluate(() => localStorage.removeItem("aurora-profile"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await face(page, "Grown").click();
  await title(page, "Leave Children mode");
  await answer(page, "pin", PIN);
  await inside(page, "Grown");
  assert.equal(await page.evaluate(() => localStorage.getItem("aurora-early")), "open");
  r.mark();
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForScreen(page);
  assert.equal(r.early("state"), 1);
  assert.equal(r.late("state"), 0);
  assert.equal(await page.evaluate(() => document.documentElement.hasAttribute("data-kids")), false);
  assert.deepEqual(r.log.refused, []);
});

// The server takes its heavy answers in turn (1.6.93, lib/admission.js: Home,
// the library list, a search — four in hand per client, more wait, far more
// are told 429). The page now asks for Home before its code runs, beside
// everything boot asks: that must stay far inside a client's share.
ui.test("a normal boot never meets the server's turn-taking: no 429 on any route, alone or with two tabs opening at once, and never more than two heavy requests in flight", async ({ page, context, goto, signIn, srv, profiles, lib }) => {
  const HEAVY = /\/api\/(home|library|search)(\?|$)/;
  // In flight = asked and not yet ended, kept per REQUEST (a set, not a count
  // that goes up and down). One trap: a request cut off by its page being
  // navigated away gets NO requestfinished / requestfailed from the browser.
  // The loads below leave by way of about:blank, and on a slow run the
  // warm-up's Home was still on its way then — a plain counter stayed one too
  // high for the rest of the test ("2 at once" with one request listed).
  // Checked against the server's own log: it saw that request closed by the
  // client 60 ms BEFORE the next load's Home arrived — one per load, never two
  // at once. So: when a page moves to another document, the requests its old
  // document had open are over; and a closed tab's are too.
  const seen = { refused: [], open: new Set(), most: 0, heavy: [] };
  const watch = (p) => {
    p.on("request", (req) => {
      if (!HEAVY.test(req.url())) return;
      seen.open.add(req);
      seen.most = Math.max(seen.most, seen.open.size);
      seen.heavy.push(req.url().replace(/^https?:\/\/[^/]+/, "").split("?")[0]);
    });
    const done = (req) => { seen.open.delete(req); };
    p.on("requestfinished", done);
    p.on("requestfailed", done);
    const mine = (req) => { try { return req.frame().page() === p; } catch { return true; } };
    const dropMine = () => { for (const req of [...seen.open]) if (mine(req)) seen.open.delete(req); };
    let doc = "about:blank";
    p.on("framenavigated", (frame) => {
      if (frame !== p.mainFrame()) return;
      const now = frame.url().split("#")[0]; // (a change of #route is the same document: its requests live on)
      if (now !== doc) { doc = now; dropMine(); }
    });
    p.on("close", dropMine);
    p.on("response", (res) => { if (res.status() === 429) seen.refused.push(res.url()); });
  };
  watch(page);
  await signIn(profiles.grown);
  await goto("#/"); // (the device learns what a returning one knows: the next loads ask early)
  const routes = ["#/", "#/movies", "#/search", `#/movie/${lib.film1.id}`, `#/show/${lib.show.id}`];
  for (const hash of routes) {
    seen.most = 0; seen.heavy.length = 0;
    // one tab, loaded cold on that route
    await page.goto("about:blank");
    seen.open.clear(); // (the only tab is on a blank page: nothing of the app is in flight, whatever events are still on their way)
    await page.goto(`${srv.url}/${hash}`);
    await waitForScreen(page);
    await page.waitForTimeout(700);
    assert.deepEqual(seen.refused, [], `${hash}: told to wait (429)`);
    assert.ok(seen.most <= 2, `${hash}: ${seen.most} heavy requests in flight at once (${seen.heavy.join(", ")})`);
    // (Home may be asked again later — a library change refreshes it — but never twice at once:
    // the page's early request is the one boot uses; the "asked once, early" count is the test above)
    if (hash === "#/") assert.ok(seen.heavy.includes("/api/home") && seen.most === 1, `Home's boot: ${seen.most} at once (${seen.heavy.join(", ")})`);
    // two tabs of the same browser (one client, to the server) opening it in the same instant
    seen.most = 0; seen.heavy.length = 0;
    const second = await context.newPage();
    watch(second);
    await page.goto("about:blank");
    seen.open.clear();
    await Promise.all([page.goto(`${srv.url}/${hash}`), second.goto(`${srv.url}/${hash}`)]);
    await Promise.all([waitForScreen(page), waitForScreen(second)]);
    await page.waitForTimeout(700);
    assert.deepEqual(seen.refused, [], `${hash}, two tabs: told to wait (429)`);
    assert.ok(seen.most <= 4, `${hash}, two tabs: ${seen.most} heavy requests in flight at once — a client's whole share is 4 (${seen.heavy.join(", ")})`);
    await second.close();
  }
});

ui.test("no line: the page says it did not open, and opens by itself when the line is back", { allow: [/ERR_INTERNET_DISCONNECTED/, /Failed to (load resource|fetch)|Importing a module script failed/] }, async ({ page, context, srv, goto, signIn, freshProfile }) => {
  await setMode(srv.api, "open");
  await signIn(await freshProfile());
  await goto("#/movies");
  await context.setOffline(true);
  await page.waitForSelector("#offline-banner");
  await page.evaluate(() => { location.hash = "#/household"; });
  await page.waitForSelector("#app .empty [data-again]");
  await context.setOffline(false);
  await page.waitForSelector('#app .empty-title:text-is("Nothing here yet")', { timeout: 30000 });
  assert.equal(await page.locator("#offline-banner").count(), 0);
});

ui.test("the server does not answer at the start: Downloads, lit, saying so; it fills itself in when the server is back", { viewport: PHONE, allow: [/ERR_FAILED|ERR_CONNECTION|Failed to load resource|WebSocket/] }, async ({ page, signIn, freshProfile, srv, lib }) => {
  await signIn(await freshProfile());
  let down = true;
  await page.route(/\/api\//, (route) => (down ? route.abort() : route.continue()));
  await page.goto(`${srv.url}/#/movie/${lib.film1.id}`);
  const says = page.locator(".dl-note", { hasText: "Can't reach Aurora" });
  await says.waitFor();
  assert.equal(await page.getAttribute("#dock [aria-current]", "data-place"), "downloads");
  down = false;
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await says.waitFor({ state: "hidden" });
  await waitForScreen(page);
  assert.equal(await page.evaluate(() => location.hash), "#/downloads");
});

// (a server that has just started sends its page with the single modules, until they are put together)
const packed = (srv) => until(async () => /boot\.pack\.js\?v=/.test(await (await fetch(srv.url)).text()), "the page with its modules in one file");
// (the pages that are loaded are counted, not the times the file is asked for: Safari asks again on its own terms)
for (const [times, what] of [[1, "it is loaded again by itself"], [2, "lost again, the page says so and has a way on"]]) {
  ui.test(`a part of the site is lost on the way: ${what}`, { allow: [/Failed to (load resource|fetch dynamically imported module)|Importing a module script failed/, /This page didn't open/] }, async ({ page, signIn, srv, freshProfile }) => {
    await setMode(srv.api, "open");
    await signIn(await freshProfile());
    await packed(srv);
    let pages = 0;
    page.on("request", (r) => { if (r.isNavigationRequest()) pages++; });
    await page.route(/\/js\/boot\.pack\.js/, (route) => (pages <= times ? route.abort() : route.continue()));
    await page.goto(`${srv.url}/#/`, { waitUntil: "domcontentloaded" });
    if (times > 1) await page.click("#not-whole button");
    await waitForScreen(page, { timeout: 30000 });
    assert.equal(pages, times + 1);
    if (times > 1) return;
    // a page's own code
    await page.route(/\/js\/screens\.calendar\.pack\.js/, (route) => route.abort());
    await page.evaluate(() => { location.hash = "#/calendar"; });
    await page.waitForSelector('#app .empty-title:text-is("This page didn\'t open")');
  });
}

// After an update the server has the old page's files no more (404). `times`: how many loads still bring the old page.
for (const [times, what] of [[1, "the new page comes by itself"], [2, "Try again ends on the new page"], [99, "where there is no new page the words stand; nothing goes round in a circle"]]) {
  ui.test(`a part that an update took away: ${what}`, { allow: [/Failed to load resource|Importing a module script failed/] }, async ({ page, signIn, srv, freshProfile }) => {
    await setMode(srv.api, "open");
    await signIn(await freshProfile());
    await packed(srv);
    let pages = 0;
    const gone = [];
    page.on("response", (r) => { if (r.status() === 404 && /boot\.pack\.js/.test(r.url())) gone.push(pages); });
    await page.route(`${srv.url}/`, async (route) => {
      if (++pages > times) return route.continue();
      const res = await route.fetch();
      await route.fulfill({ response: res, body: (await res.text()).replace(/(boot\.pack\.js\?v=)\w+/g, "$1anolderone") });
    });
    await page.goto(`${srv.url}/`, { waitUntil: "domcontentloaded" });
    if (times > 1) {
      await page.waitForSelector("#not-whole button");
      assert.equal(pages, 2, "once by itself, then it asks");
      await page.click("#not-whole button");
    }
    if (times < 99) {
      await waitForScreen(page, { timeout: 30000 });
      assert.equal(await page.locator("#not-whole").count(), 0);
    } else {
      await page.waitForTimeout(2500);
      await page.waitForSelector("#not-whole button");
    }
    assert.equal(pages, Math.min(times, 2) + 1);
    assert.ok(gone.length && Math.max(...gone) <= times, `the server had it no more: ${gone}`);
  });
}

// The same with the page the device keeps (sw.js): it opens without waiting for the server, so it can
// be of the day before. (Safari does not say to the worker that a page is loaded again.)
for (const [what, want] of [["loaded again by the site, it is the server's", "s"], ["when an update took a part of it away, it is the server's one load later", "ks"]]) {
  ui.test(`a kept page: ${what}`, async ({ srv, freshProfile }) => {
    await setMode(srv.api, "open");
    await packed(srv);
    const context = await ui.browser.newContext({ viewport: PHONE, serviceWorkers: "allow" });
    try {
      let { page } = await opener(ui)(srv, await freshProfile(), PHONE, { context, hash: "#/" });
      await until(() => page.evaluate(async () => !!(await (await caches.open("aurora-shell-v1")).match("/__shell-version"))), "a whole copy");
      // every load from here on writes down whose page it was: "k" the kept one, "s" the server's
      await context.addInitScript(() => addEventListener("DOMContentLoaded", () => { if (!window.kept) localStorage.loads = (localStorage.loads || "") + "s"; }));
      await page.evaluate(async (gone) => {
        const c = await caches.open("aurora-shell-v1"), was = await c.match("/");
        let html = (await was.text()).replace("<head>", '<head><script>window.kept = 1; localStorage.loads = (localStorage.loads || "") + "k";</script>');
        if (gone) { html = html.replace(/(boot\.pack\.js\?v=)\w+/g, "$1anolderone"); await c.delete("/js/boot.pack.js"); }
        await c.put("/", new Response(html, { headers: was.headers }));
        if (!gone) setTimeout(() => window.__auroraAgain(0), 0);
      }, want === "ks");
      if (want === "ks") { // (opened again: a tab of its own, Chrome takes the same address in the same tab for a reload)
        await page.close();
        page = await context.newPage();
        await page.goto(`${srv.url}/`, { waitUntil: "domcontentloaded" });
      }
      const loads = () => page.evaluate(() => localStorage.getItem("loads") || "");
      await until(async () => (await loads()).length >= want.length, "loaded again", 20000).catch(async (e) => { throw new Error(`${e.message}: "${await loads()}"`); });
      await waitForScreen(page, { timeout: 30000 });
      assert.equal(await loads(), want);
    } finally { await context.close(); }
  });
}

ui.test("phone: the styles are lost for good: the words and the way on are on the screen", { viewport: PHONE, allow: [/Failed to (load resource|fetch)/] }, async ({ page, srv, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await page.route(/\/css\/aurora\.css/, (route) => route.abort());
  await page.goto(`${srv.url}/#/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#not-whole button", { timeout: 30000 });
  await page.waitForTimeout(1500); // (the site itself draws on, without its styles)
  const at = await page.locator("#not-whole button").boundingBox();
  assert.ok(at.x > 0 && at.x + at.width < PHONE.width && at.y + at.height < PHONE.height, JSON.stringify(at));
  assert.equal(await page.evaluate(() => innerWidth), PHONE.width);
});

ui.run({ concurrency: 1 });
