// Sign-in modes other than "open": the login screen of a server that
// requires sign-in, and what happens to a signed-in tab when its sign-in is
// taken away. The mode is one switch for the whole private server, so these
// run one at a time and each sets the mode it needs.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");
const { at, face, answer, title, press, says, who, inside } = require("./support/door");

const ui = suite({
  setup: async (srv) => {
    // profiles that sign in: a password and a username each
    const claimed = async (name) => {
      const p = await srv.api.createProfile(name);
      const username = name.toLowerCase();
      await srv.api.post("/api/auth/claim", { profileId: p.id, username }, await srv.api.as(p));
      return { ...p, username };
    };
    srv.profiles.reset = await claimed("Resetter");
    srv.profiles.leaver = await claimed("Leaver");
    // a password, no username: the profile wall's unlock is its only way in
    srv.profiles.walled = await srv.api.createProfile("Walled");
    srv.profiles.walledOut = await srv.api.createProfile("Walkout");
    srv.profiles.live = await srv.api.createProfile("Livewire");
    srv.profiles.stub = await srv.api.createProfile("Stubbed", { open: true });
    srv.profiles.mover = await claimed("Mover");
    srv.profiles.keeper = await claimed("Keeper");
  },
});

const setMode = (api, mode) => api.adminPost("/api/admin/auth-mode", { mode });
// Before the sign-in a closed server refuses the shell's own first requests
// (version, downloads, AI status): the browser prints a line for each.
const WALL_401 = /Failed to load resource.*401/;

const loginCard = `${at} :is(input.in[name="username"], input.in[name="password"])`; // the closed server's first question (or, for whoever was last here, the second)
const signInWith = async (page, username, password) => {
  await answer(page, "username", username);
  await answer(page, "password", password);
};

// ---------- the forced password reset: a page that cannot be got round ----------
const due = "Choose a new password";
// Everything a person can try to make it go away. None of it may.
const tryToDismiss = async (page) => {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.mouse.click(8, 8);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent("ui-back", { cancelable: true })));
  await page.evaluate(() => { location.hash = "#/movies"; });
  await page.evaluate(() => history.back());
  await page.waitForTimeout(400);
  assert.equal(await page.locator(`${at} input[type="password"]`).isVisible(), true, "the question is still there");
  assert.equal(await page.locator('.door [data-ui="door.back"]').isVisible(), false, "and there is no Back");
  assert.equal(await page.evaluate(() => document.elementFromPoint(640, 30).closest(".door") !== null), true, "the app is out of reach behind it");
};
const refusedInPage = (page, url, token = null) => page.evaluate(async ({ url, token }) => {
  const r = await fetch(url, { headers: token ? { "X-Profile-Token": token } : {} });
  const b = await r.json().catch(() => ({}));
  return { status: r.status, reset: b.passwordResetRequired === true };
}, { url, token });
const RESET_401 = /Failed to load resource.*401/;
const isDue = async (api, p) => (await api.adminGet("/api/admin/people")).people.find((x) => x.id === p.id).mustReset;
const unlockWith = async (page, p) => { await face(page, p.name).click(); await answer(page, "password", p.password); };

ui.test("sign-in required: a forced reset blocks everything after signing in — no way round it, a reload and a deep link come back to it, and saving it lets the tab in", {
  allow: [WALL_401, /status of 400.*\/api\/auth\/password/],
}, async ({ page, goto, api, srv, profiles }) => {
  const p = profiles.reset;
  const forced = await api.adminPost(`/api/admin/profiles/${p.id}/force-reset`, { on: true });
  assert.equal(forced.mustReset, true);
  await setMode(api, "closed");
  try {
    await goto("#/", { wait: false });
    await signInWith(page, p.username, p.password);

    await title(page, due); // (the old one was typed a moment ago: it is not asked for again)
    assert.equal(await page.locator("#app .screen").count(), 0);
    // and the server means it: this sign-in opens nothing
    for (const url of ["/api/library", "/api/home", `/api/profiles/${p.id}/state`, `/img/${srv.lib.film1.id}`, `/stream/${srv.lib.film1.id}`]) {
      assert.deepEqual(await refusedInPage(page, url), { status: 401, reset: true }, url);
    }
    await tryToDismiss(page);

    // a reload, and a link opened cold: the same question. (This browser typed the password moments
    // ago, so the server lets it save without the current one.)
    await page.reload();
    await title(page, due);
    await page.goto(`${srv.url}/#/list`);
    await page.reload();
    await title(page, due);
    assert.equal(await page.locator("#app .screen").count(), 0);
    await tryToDismiss(page);

    await answer(page, "newPassword", "abc");
    await says(page, /at least 4/);
    await answer(page, "newPassword", p.password);
    await says(page, /old password|different one/);
    assert.equal(await page.inputValue(`${at} input[name="newPassword"]`), p.password, "a refusal never clears what was typed");
    assert.equal(await isDue(api, p), true);

    // saved: straight into the app
    await answer(page, "newPassword", "fresh-pass-1");
    await inside(page, "Resetter");
    assert.equal((await refusedInPage(page, "/api/library")).status, 200);

    // the server agrees: the old password is gone, the new one signs in with nothing due
    assert.equal((await api.call("POST", "/api/auth/login", { username: p.username, password: p.password })).status, 401);
    const next = await api.post("/api/auth/login", { username: p.username, password: "fresh-pass-1" });
    assert.equal(next.mustReset, false);
    assert.equal(await isDue(api, p), false);
    p.password = "fresh-pass-1";

    // a reload stays signed in and asks for nothing
    await page.reload();
    await inside(page, "Resetter");
  } finally {
    await setMode(api, "open");
  }
});

ui.test("sign-in required: \"Sign out\" on the reset screen goes back to the sign-in screen, and the reset is still due", {
  allow: [WALL_401],
}, async ({ page, goto, api, profiles }) => {
  const p = profiles.leaver;
  await api.adminPost(`/api/admin/profiles/${p.id}/force-reset`, { on: true });
  await setMode(api, "closed");
  try {
    await goto("#/", { wait: false });
    await signInWith(page, p.username, p.password);
    await title(page, due);
    await press(page, "Sign out");
    await page.waitForSelector(loginCard, { timeout: 10000 });
    assert.equal(await page.locator("#app .screen").count(), 0);
    assert.equal(await page.evaluate(async () => (await (await fetch("/api/me")).json()).user), null, "the browser holds no sign-in");
    assert.equal(await page.evaluate(() => localStorage.getItem("aurora-profile")), null);
    assert.equal((await api.adminGet("/api/admin/people")).people.find((x) => x.id === p.id).sessions, 0, "the restricted sign-in ended on the server");
    // signing in again meets the same screen
    await signInWith(page, p.username, p.password);
    await title(page, due);
  } finally {
    await api.adminPost(`/api/admin/profiles/${p.id}/force-reset`, { on: false });
    await setMode(api, "open");
  }
});

ui.test("a face whose password is due meets the same question; a reload asks the old one first, and saving lets the tab in and keeps it in", {
  allow: [RESET_401],
}, async ({ page, goto, api, profiles }) => {
  const p = profiles.walled;
  await api.adminPost(`/api/admin/profiles/${p.id}/force-reset`, { on: true });
  await goto("#/", { wait: false });
  await face(page, p.name).click();
  await page.click('[data-ui="signin.keep"]'); // (not kept here: only this tab's unlock, which is not enough by itself to set a new one)
  await answer(page, "password", p.password);
  await title(page, due);
  assert.equal(await page.locator("#app .screen").count(), 0);
  // the unlock this tab was handed opens nothing on the server
  const held = await page.evaluate((id) => sessionStorage.getItem(`aurora-token-${id}`), p.id);
  assert.ok(held);
  for (const url of ["/api/library", `/api/profiles/${p.id}/state`, `/api/profiles/${p.id}/watchlist`]) {
    assert.deepEqual(await refusedInPage(page, url, held), { status: 401, reset: true }, url);
  }
  await tryToDismiss(page);

  await page.reload();
  await answer(page, "currentPassword", p.password);
  await answer(page, "newPassword", "walled-new-1");
  await inside(page, "Walled");
  p.password = "walled-new-1";
  // the tab holds a fresh unlock: what it asks for next goes through
  assert.equal(await page.evaluate(async (id) => (await fetch(`/api/profiles/${id}/state`, { headers: { "X-Profile-Token": sessionStorage.getItem(`aurora-token-${id}`) || "" } })).status, p.id), 200);
  await page.reload();
  await inside(page, "Walled");
});

ui.test("\"Sign out\" there goes back to the faces; the profile stays shut until a new password is set, and nobody else is touched", {
  allow: [RESET_401],
}, async ({ page, goto, api, profiles }) => {
  const p = profiles.walledOut;
  await api.adminPost(`/api/admin/profiles/${p.id}/force-reset`, { on: true });
  await goto("#/", { wait: false });
  await unlockWith(page, p);
  await title(page, due);
  const held = await page.evaluate((id) => sessionStorage.getItem(`aurora-token-${id}`), p.id);
  await press(page, "Sign out");
  await face(page, p.name).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("aurora-profile")), null);
  assert.equal(await page.evaluate((id) => sessionStorage.getItem(`aurora-token-${id}`), p.id), null);
  assert.equal((await api.call("GET", `/api/profiles/${p.id}/state`, undefined, { "X-Profile-Token": held })).status, 401, "the unlock is over on the server too");
  assert.equal(await isDue(api, p), true);
  await face(page, profiles.stub.name).click();
  await inside(page, profiles.stub.name);
});

ui.test("a tab that is inside the profile when the admin forces the reset is put out at once, and meets the screen when it comes back", {
  allow: [RESET_401],
}, async ({ page, goto, api, signIn, profiles }) => {
  const p = profiles.live;
  await signIn(p);
  await goto("#/");
  assert.equal(await who(page), p.name);
  // the tab's socket has said who it is
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 40; i++) {
      const people = await api.adminGet("/api/admin/people");
      if ((people.clients || []).some((c) => c.profile === p.name)) return;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("the tab never showed up among the connected clients");
  });
  const r = await api.adminPost(`/api/admin/profiles/${p.id}/force-reset`, { on: true });
  assert.equal(r.kicked, 1, "the tab's socket was told");
  await toastSays(page, "time for a new password");
  // out: the faces, nothing of the app left
  await face(page, p.name).waitFor();
  assert.equal(await page.locator("#app .screen").count(), 0);
  // back in with the current password: the question, not the app
  await unlockWith(page, p);
  await title(page, due);
  assert.equal(await page.locator("#app .screen").count(), 0);
  await api.adminPost(`/api/admin/profiles/${p.id}/force-reset`, { on: false });
});

ui.test("a refusal that says a new password is due raises the screen over a running app, whatever the page", {
  allow: [RESET_401],
}, async ({ page, goto, signIn, profiles }) => {
  // (the server's answers are stood in for: once a reset is forced a tab is
  // signed out first, so a running tab only meets the refusal in a race —
  // this is that race, held still)
  const p = profiles.stub;
  await signIn(p);
  await goto("#/movies");
  await page.route("**/api/me", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ authMode: "open", user: null, passwordResetRequired: true, resetProfile: { id: p.id, name: p.name, avatar: "🦊", color: "#2c9fe0" } }),
  }));
  // (everything about the person is refused, as the server does it: My List itself may lie ready from
  // before, and is then not asked for again)
  await page.route(`**/api/profiles/${p.id}/**`, (route) => route.fulfill({
    status: 401, contentType: "application/json",
    body: JSON.stringify({ error: "A new password is needed before this profile can be used again.", signinRequired: true, passwordResetRequired: true, profileId: p.id }),
  }));
  // (a page with nothing to do fetches My List ahead: that answer, from before the refusal, is let go)
  await page.evaluate(async (id) => (await import("/js/api.js")).forgetWarm(`/api/profiles/${id}/watchlist`), p.id);
  await goto("#/list", { wait: false });
  await page.waitForSelector(`${at} input[name="currentPassword"]`);
  assert.match(await page.textContent(at), new RegExp(p.name));
  await tryToDismiss(page);
  // one screen, however many requests were refused
  await page.evaluate(() => { for (let i = 0; i < 4; i++) window.dispatchEvent(new CustomEvent("aurora-password-reset", { detail: {} })); });
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".door .door-page").count(), 1);
});

ui.test("while sign-ins are set up: a name to sign in with, once; Back lets nobody in and keeps nothing", {
  allow: [/Failed to load resource.*\/unlock/],
}, async ({ page, goto, api, profiles }) => {
  const p = profiles.stub;
  await setMode(api, "transition");
  try {
    await goto("#/", { wait: false });
    await face(page, p.name).click();
    await title(page, "Pick a username");
    await page.keyboard.press("Escape");
    await face(page, p.name).waitFor();
    assert.equal(await page.locator("#app .screen").count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("aurora-profile")), null);
    await face(page, p.name).click();
    await answer(page, "username", "stubbed");
    await answer(page, "newPassword", "stub-pass-1");
    await title(page, "Add your email");
    await press(page, "Not now");
    await inside(page, p.name);
    assert.equal((await api.call("POST", "/api/auth/login", { username: "stubbed", password: "stub-pass-1" })).status, 200);
  } finally {
    await setMode(api, "open");
  }
});

// Another device of the same person: a sign-in of its own, by the API.
const otherDevice = async (api, p) => {
  const r = await api.post("/api/auth/login", { username: p.username, password: p.password });
  return { session: r.session, headers: { "X-Session": r.session } };
};
const toastSays = (page, text) =>
  page.waitForFunction((t) => document.getElementById("toasts").innerText.includes(t), text);

ui.test("\"Sign out everywhere else\" on another device sends this tab to the sign-in screen at once", {
  allow: [WALL_401],
}, async ({ page, goto, api, profiles }) => {
  const p = profiles.mover;
  await setMode(api, "closed");
  try {
    await goto("#/", { wait: false });
    await signInWith(page, p.username, p.password);
    await inside(page, p.name);
    const phone = await otherDevice(api, p);
    // The tab's socket connected before the sign-in; it has to have connected
    // again, signed in, for the server to know it as this profile's (a closed
    // server drops what a stranger's socket says). Wait for that.
    await assert.doesNotReject(async () => {
      for (let i = 0; i < 40; i++) {
        const people = await api.adminGet("/api/admin/people");
        if ((people.clients || []).some((c) => c.profile === p.name)) return;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error("the signed-in tab never showed up among the connected clients");
    });

    const r = await api.post(`/api/profiles/${p.id}/signout-everywhere`, {}, phone.headers);
    assert.ok(r.ended >= 1, "the tab's session was ended");
    assert.equal(r.told, 1, "one socket — the tab's — was told");
    await toastSays(page, "signed out here from another device");
    await page.waitForSelector(loginCard, { timeout: 10000 });
    assert.equal(await page.locator("#app .screen").count(), 0, "nothing of the app is left behind the sign-in screen");
  } finally {
    await setMode(api, "open");
  }
});

ui.test("the tab that presses \"Sign out everywhere else\" stays signed in; the other device is out", {
  allow: [WALL_401],
}, async ({ page, goto, api, profiles }) => {
  const p = profiles.keeper;
  await setMode(api, "closed");
  try {
    await goto("#/", { wait: false });
    await signInWith(page, p.username, p.password);
    await inside(page, p.name);
    const tv = await otherDevice(api, p);
    assert.ok((await api.get("/api/me", tv.headers)).user, "the other device is signed in");

    await goto("#/preferences/devices");
    await page.click('[data-ui="settings.signout.all"]');
    await page.click('.modal .btn:has-text("Sign out")');
    await toastSays(page, "Only this device is signed in now");
    assert.equal((await api.get("/api/me", tv.headers)).user, null, "the other device's session is gone");

    // this tab: no sign-in screen, no reload, and its requests still go through
    await page.waitForTimeout(2500);
    assert.equal(await page.locator(loginCard).count(), 0);
    assert.equal(await page.locator("#toasts", { hasText: "from another device" }).count(), 0);
    const status = await page.evaluate(async (id) => (await fetch(`/api/profiles/${id}/state`)).status, p.id);
    assert.equal(status, 200);
    await goto("#/list");
    await page.waitForFunction(() => document.getElementById("app").innerText.includes("My List"));
  } finally {
    await setMode(api, "open");
  }
});

ui.test("the server starts to require sign-in under an open tab: the tab goes to the sign-in screen", {
  allow: [WALL_401],
}, async ({ page, goto, api, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  try {
    await setMode(api, "closed");
    // the next thing the viewer does is refused by the wall
    await goto("#/list", { wait: false });
    await toastSays(page, "Sign in again");
    await page.waitForSelector(loginCard, { timeout: 10000 });
    assert.equal(await page.locator("#app .screen").count(), 0);
  } finally {
    await setMode(api, "open");
  }
});

ui.run({ concurrency: 1 });
