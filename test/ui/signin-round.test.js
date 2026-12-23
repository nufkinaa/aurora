// Signing in, asking for a profile, a forgotten password and Google, one question at a time on the
// door (public/js/screens/login.js), against a private instance whose Google is the test stand-in
// (src/lib/googlemock.js, on only for private test instances).
const assert = require("node:assert/strict");
const { suite, PHONE, assertNoHorizontalOverflow } = require("./helpers");
const { at, face, answer, title, press, says, inside } = require("./support/door");

const ui = suite({
  server: {
    env: { AURORA_GOOGLE_MOCK: "1" },
    seed: {
      // a profile that signs in with Google only (the stand-in's "Cy Test"), no password
      "profiles.json": {
        profiles: [
          { id: "default00001", name: "Watcher", color: "#e05f2c", avatar: "W" },
          { id: "gonly0000001", name: "Cy", color: "#8b7bff", avatar: "C", username: "cy", email: "cy.test@example.test", googleSub: "mock-sub-cy", claimedAt: Date.now() },
        ],
        state: {}, pending: [], access: {},
      },
    },
  },
  setup: async (srv) => {
    const claimed = async (name) => {
      const p = await srv.api.createProfile(name);
      const username = name.toLowerCase();
      await srv.api.post("/api/auth/claim", { profileId: p.id, username }, await srv.api.as(p));
      return { ...p, username };
    };
    srv.profiles.dana = await claimed("Dana");
    srv.profiles.eli = await claimed("Eli");
    srv.profiles.fay = await claimed("Fay");
    srv.profiles.wally = await srv.api.createProfile("Wally"); // a password, no username: the wall only
  },
});

const setMode = (api, mode) => api.adminPost("/api/admin/auth-mode", { mode });
const WALL_401 = /Failed to load resource.*401/;
const closed = (name, options, fn) => ui.test(name, { ...options, allow: [WALL_401, ...(options.allow || [])] }, async (h) => {
  await setMode(h.api, "closed");
  try {
    await h.goto("#/", { wait: false });
    await title(h.page, "Sign in");
    await fn(h);
  } finally { await setMode(h.api, "open"); }
});
const google = async (page, words, account) => {
  const b = page.locator(`${at} button`, { hasText: words });
  await b.waitFor();
  const [popup] = await Promise.all([page.waitForEvent("popup"), b.click()]);
  await popup.click(`#acct-${account}`);
};
const field = (page, name) => page.locator(`${at} input.in[name="${name}"]`);
const canSignIn = async (api, username, password) => (await api.call("POST", "/api/auth/login", { username, password })).status === 200;

ui.test("a link to a film, opened by somebody who is not signed in: the door says so, and the film is there right after", { viewport: { width: 390, height: 844 }, allow: [WALL_401] }, async ({ page, goto, api, lib, profiles }) => {
  await setMode(api, "closed");
  try {
    await goto(`#/movie/${lib.film1.id}`, { wait: false });
    await title(page, "Sign in");
    await page.locator(".door-sub", { hasText: "opens right after" }).waitFor();
    await answer(page, "username", profiles.dana.username);
    await answer(page, "password", profiles.dana.password);
    await page.waitForFunction((name) => (document.querySelector("#app h1") || {}).textContent === name, lib.film1.title);
  } finally { await setMode(api, "open"); }
});

closed("signing in: named fields a password manager knows, Show and Hide, and a wrong one keeps what was typed", {}, async ({ page, profiles }) => {
  const told = (name) => field(page, name).evaluate((i) => ({ type: i.type, auto: i.autocomplete, named: !!(i.getAttribute("aria-label") || document.getElementById(i.getAttribute("aria-labelledby"))) }));
  assert.deepEqual(await told("username"), { type: "text", auto: "username", named: true });
  await field(page, "username").press("Enter");
  await says(page, /Type your username or email/);
  assert.equal(await field(page, "username").getAttribute("aria-invalid"), "true");
  await answer(page, "username", profiles.dana.username);
  await title(page, "Your password");
  assert.deepEqual(await told("password"), { type: "password", auto: "current-password", named: true });
  await field(page, "password").fill("not-the-password");
  await press(page, "Show");
  assert.equal(await field(page, "password").getAttribute("type"), "text");
  await press(page, "Hide");
  await field(page, "password").press("Enter");
  await says(page, /don't match/);
  assert.equal(await field(page, "password").inputValue(), "not-the-password");
  // Back keeps the name; and in
  await page.keyboard.press("Escape");
  assert.equal(await field(page, "username").inputValue(), profiles.dana.username);
  await field(page, "username").press("Enter");
  await answer(page, "password", profiles.dana.password);
  await inside(page, "Dana");
});

closed("a password manager that fills both at once: one press signs in", {}, async ({ page, profiles }) => {
  await page.evaluate((v) => { document.querySelector('.door input.sr[name="password"]').value = v; }, profiles.dana.password);
  await answer(page, "username", profiles.dana.username);
  await inside(page, "Dana");
});

closed("a phone, asking for a profile: one question at a time, each says what is wrong, Back keeps the answers, and the admin has it", { viewport: PHONE }, async ({ page, api }) => {
  await press(page, "Ask for a profile");
  await title(page, "What's your name?");
  await field(page, "name").press("Enter");
  await says(page, /Type your name/);
  await answer(page, "name", "Gil");
  assert.equal(await field(page, "email").getAttribute("inputmode"), "email");
  await answer(page, "email", "not an email");
  await says(page, /doesn't look like an email/);
  await press(page, "Pick a username");
  await answer(page, "username", "gil");
  assert.equal(await field(page, "password").getAttribute("autocomplete"), "new-password");
  await answer(page, "password", "abc");
  await says(page, /at least 4/i);
  await page.click('.door [data-ui="door.back"]');
  assert.equal(await field(page, "username").inputValue(), "gil");
  await field(page, "username").press("Enter");
  await answer(page, "password", "Long-Movie-Night-42");
  await answer(page, "note", "From upstairs");
  await title(page, "has your request");
  const req = (await api.adminGet("/api/admin/people")).requests.find((r) => r.name === "Gil");
  assert.ok(req, "the request reached the admin");
  await api.adminPost(`/api/admin/profile-requests/${req.id}/reject`);
});

closed("a username somebody has: back to that question, with the server's words", { allow: [/status of (400|409)/] }, async ({ page, profiles }) => {
  await press(page, "Ask for a profile");
  await answer(page, "name", "Another Dana");
  await press(page, "Pick a username");
  await answer(page, "username", profiles.dana.username);
  await answer(page, "password", "Long-Movie-Night-42");
  await press(page, "Send");
  await title(page, "Pick a username");
  await says(page, /taken|already/i);
});

closed("Google, for somebody new: the request still needs a password", {}, async ({ page, api }) => {
  await press(page, "Ask for a profile");
  await google(page, "Continue with Google", "mock-sub-ana");
  await page.waitForFunction((sel) => (document.querySelector(sel) || {}).value === "Ana Test", `${at} input.in[name="name"]`);
  await field(page, "name").press("Enter");
  await field(page, "password").press("Enter");
  await says(page, /at least 4/i);
  await answer(page, "password", "ana-pass-1");
  await press(page, "Send");
  await title(page, "has your request");
  const req = (await api.adminGet("/api/admin/people")).requests.find((r) => r.email === "ana.test@example.test");
  assert.equal(req.viaGoogle, true);
  await api.adminPost(`/api/admin/profile-requests/${req.id}/approve`);
  assert.ok(await canSignIn(api, "ana.test@example.test", "ana-pass-1"));
});

closed("a profile with only Google chooses a first password at its next sign-in, and is in", {}, async ({ page, api }) => {
  await google(page, "Continue with Google", "mock-sub-cy");
  await title(page, "Choose a password");
  await answer(page, "newPassword", "cy-pass-77");
  await inside(page, "Cy");
  assert.ok(await canSignIn(api, "cy", "cy-pass-77"));
});

closed("a forgotten password on a phone: ask the admin, the page goes on by itself after a yes, and the other devices are out", { viewport: PHONE }, async ({ page, api, profiles }) => {
  const p = profiles.eli;
  const other = (await api.post("/api/auth/login", { username: p.username, password: p.password })).session;
  await answer(page, "username", p.username);
  await press(page, "Forgot your password?");
  assert.equal(await field(page, "username").inputValue(), p.username, "the name came along");
  await field(page, "username").press("Enter");
  await title(page, "has your message");
  const asked = (await api.adminGet("/api/admin/people")).resetRequests.find((r) => r.profileId === p.id);
  await api.adminPost(`/api/admin/reset-requests/${asked.id}/approve`);
  await title(page, "Choose a new password");
  assert.equal(await page.getByRole("switch", { name: "Sign out everywhere else" }).getAttribute("aria-checked"), "true");
  await answer(page, "newPassword", "eli-new-pass");
  await inside(page, "Eli");
  assert.equal((await api.call("GET", "/api/me", undefined, { "X-Session": other })).body.user, null, "the other device was signed out");
  assert.ok(await canSignIn(api, p.username, "eli-new-pass"));
});

closed("a forgotten password with a code from the admin: a wrong one says so, any case is fine", { allow: [/status of 400.*\/api\/auth\/reset\/code/] }, async ({ page, api, profiles }) => {
  const p = profiles.fay;
  await answer(page, "username", p.username);
  await press(page, "Forgot your password?");
  await press(page, "I have a code");
  await answer(page, "code", "AAAA-AAAA");
  await says(page, /didn't work/);
  const { code } = await api.adminPost(`/api/admin/profiles/${p.id}/reset-code`);
  await answer(page, "code", code.toLowerCase());
  await answer(page, "newPassword", "fay-new-pass");
  await inside(page, "Fay");
});

closed("a forgotten password, with Google", {}, async ({ page }) => {
  await answer(page, "username", "cy");
  await press(page, "Forgot your password?");
  await google(page, "Use Google", "mock-sub-cy");
  await title(page, "Choose a new password");
  await answer(page, "newPassword", "cy-reset-88");
  await inside(page, "Cy");
});

// An iPhone's Home Screen app has one window: Google opens in it, and the answer finishes in a fresh page
const IPHONE = { viewport: { width: 393, height: 852 }, device: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } };
const onHomeScreen = (page) => page.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));
const googleHere = async (page, words, account) => {
  const windows = [];
  page.on("popup", (p) => windows.push(p));
  await page.locator(`${at} button`, { hasText: words }).tap();
  await page.locator(account ? `#acct-${account}` : "#mock-cancel").tap();
  assert.equal(windows.length, 0, "no second window");
};
const homeScreen = (name, fn) => ui.test(`Home Screen app: ${name}`, { ...IPHONE, allow: [WALL_401, /status of 404.*web-finish/] }, async (h) => {
  await setMode(h.api, "closed");
  try { await onHomeScreen(h.page); await fn(h); } finally { await setMode(h.api, "open"); }
});

homeScreen("Google signs in, and the title one was sent opens", async ({ page, goto, lib }) => {
  await goto(`#/movie/${lib.film1.id}`, { wait: false });
  await googleHere(page, "Continue with Google", "mock-sub-cy");
  await inside(page, "Cy");
  await page.waitForFunction((name) => (document.querySelector("#app h1") || {}).textContent === name, lib.film1.title);
  assert.equal(await page.evaluate(() => localStorage.getItem("aurora-google")), null, "nothing of it is kept");
});

homeScreen("Google cancelled says so on the door; somebody new goes on asking for a profile", async ({ page, goto }) => {
  await goto("#/", { wait: false });
  await googleHere(page, "Continue with Google", null);
  await says(page, /cancelled/i);
  await googleHere(page, "Continue with Google", "mock-sub-ben");
  await title(page, "What's your name?");
  assert.equal(await field(page, "name").inputValue(), "Ben Test");
});

homeScreen("somebody else's answer from Google, sent as a link, signs nobody in", async ({ page, goto, srv }) => {
  const start = await fetch(`${srv.url}/api/auth/google/web-start?intent=login&here=${"a".repeat(24)}`, { redirect: "manual" });
  const to = new URL(start.headers.get("location"), srv.url);
  const [state, redirect] = ["state", "redirect_uri"].map((k) => to.searchParams.get(k));
  await fetch(`${srv.url}/__mock-google/choose?${new URLSearchParams({ state, redirect_uri: redirect, sub: "mock-sub-cy" })}`);
  await goto(`#/google/${state}`, { wait: false });
  await title(page, "Sign in");
  assert.equal(await page.evaluate(() => location.hash), "#/");
});

ui.test("a TV's code scanned with an iPhone: the door says the TV is next, and where the Home Screen app takes the code", { ...IPHONE, allow: [WALL_401, /status of 404/] }, async ({ page, srv, api, profiles }) => {
  await setMode(api, "closed");
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => false }));
    const tv = await api.post("/api/auth/device/start", {});
    await page.goto(srv.url + tv.linkPath);
    await page.locator(".door-sub", { hasText: `The TV is next. Aurora is on your Home Screen? Open it there: Settings, Devices, Sign in a TV, and type ${tv.code}.` }).waitFor();
    await answer(page, "username", profiles.dana.username);
    await answer(page, "password", profiles.dana.password);
    await title(page, "Sign this TV in?");
    await press(page, "Yes, sign it in");
    await title(page, "Look at the TV");
  } finally { await setMode(api, "open"); }
});

ui.test("a forgotten password on a face: nothing to type but the code, then straight in", async ({ page, goto, api, profiles }) => {
  const p = profiles.wally;
  await goto("#/", { wait: false });
  await face(page, p.name).click();
  await press(page, "Forgot your password?");
  await press(page, "I have a code");
  const { code } = await api.adminPost(`/api/admin/profiles/${p.id}/reset-code`);
  await answer(page, "code", code);
  await answer(page, "newPassword", "wally-new-1");
  await inside(page, p.name);
});

closed("every question fits a small phone, right to left too, with room for a finger", { viewport: { width: 320, height: 640 }, device: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } }, async ({ page, profiles }) => {
  const fits = async (what) => {
    await assertNoHorizontalOverflow(page, what);
    const wrong = await page.$$eval(".door button, .door input.in, .door h1", (els) => els.filter((e) => e.offsetParent).map((e) => { const b = e.getBoundingClientRect(); return [e.textContent.trim() || e.name, b]; })
      .filter(([, b]) => b.left < 0 || b.right > 320.5 || b.height < 24).map(([t, b]) => `${t} ${b.left}..${b.right} ${b.height}`));
    assert.deepEqual(wrong, [], what);
  };
  for (const dir of ["ltr", "rtl"]) {
    await page.evaluate((d) => { document.documentElement.dir = d; }, dir);
    await title(page, "Sign in");
    await fits(`sign in ${dir}`);
    await answer(page, "username", profiles.dana.username);
    await title(page, "Your password");
    await fits(`password ${dir}`);
    await press(page, "Forgot your password?");
    await title(page, "Forgot your password?");
    await fits(`forgotten ${dir}`);
    await page.click('.door [data-ui="door.back"]');
    await press(page, "Ask for a profile");
    await title(page, "What's your name?");
    await fits(`asking ${dir}`);
    await press(page, "Sign in");
  }
});

ui.run({ concurrency: 1 });
