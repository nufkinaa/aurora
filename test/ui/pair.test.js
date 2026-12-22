// Signing a TV in from a phone: the address the TV prints ("open {host}/link
// and type this code") and the confirm screen its QR opens.
const assert = require("node:assert/strict");
const { suite, assertNoHorizontalOverflow, PHONE } = require("./helpers");
const { at, answer, title, press, says } = require("./support/door");

const ui = suite({
  setup: async (srv) => {
    // A profile that signs in (a username on it), and a session of its own —
    // what a phone that is already signed in holds.
    const p = await srv.api.createProfile("Pairer");
    const claimed = await srv.api.post("/api/auth/claim", { profileId: p.id, username: "pairer" }, await srv.api.as(p));
    srv.profiles.pairer = { ...p, session: claimed.session };
  },
});

const MISS = /Failed to load resource.*\/api\/auth\/device\/describe/;
const code = `${at} input.in[name="code"]`;
// what a TV does: ask for a code, then poll with its secret
const startPairing = (api) => api.post("/api/auth/device/start");

ui.test("/link with no code opens the code field; a typed code goes on to the same confirm screen the QR opens, and the TV is signed in once", {
  allow: [MISS],
}, async ({ page, context, srv, api, signIn, profiles }) => {
  await context.addCookies([{ name: "aurora_session", value: profiles.pairer.session, url: srv.url }]);
  await signIn(profiles.pairer);
  await page.goto(`${srv.url}/link`, { waitUntil: "domcontentloaded" });
  await title(page, "Sign in a TV");
  assert.equal(new URL(page.url()).hash, "#/pair", "the bare /link lands on the code field, not on Home");

  // too short: answered at the field, nothing asked of the server
  await answer(page, "code", "abc");
  await says(page, /six letters and numbers/);
  // a well-formed code no TV is showing
  await answer(page, "code", "ZZZZZZ");
  await says(page, /No TV shows that code/);
  assert.equal(new URL(page.url()).hash, "#/pair");

  // the real one, typed the lazy way
  const tv = await startPairing(api);
  assert.match(tv.code, /^[A-Z2-9]{6}$/);
  await answer(page, "code", tv.code.toLowerCase());
  await page.waitForFunction((c) => location.hash === `#/pair/${c}`, tv.code);
  await title(page, "Sign this TV in?");
  assert.equal(await page.textContent(`${at} .door-code`), tv.code);

  // nothing is approved until the press
  assert.deepEqual(await api.post("/api/auth/device/poll", { code: tv.code, secret: tv.secret }), { pending: true });
  await press(page, "Yes, sign it in");
  await title(page, "Look at the TV");

  // the TV's poll gets a session for that profile — once
  const got = await api.post("/api/auth/device/poll", { code: tv.code, secret: tv.secret });
  assert.equal(got.ok, true);
  assert.equal(got.profile.id, profiles.pairer.id);
  assert.match(got.session, /^[0-9a-f]{64}$/);
  assert.equal((await api.call("POST", "/api/auth/device/poll", { code: tv.code, secret: tv.secret })).status, 410, "a code is single-use");
});

ui.test("a typed code on a phone that is not signed in asks for the sign-in first, and never approves by itself", {
  viewport: PHONE,
}, async ({ page, srv, api, signIn, freshProfile, profiles }) => {
  await signIn(await freshProfile());
  await page.goto(`${srv.url}/link`, { waitUntil: "domcontentloaded" });
  await title(page, "Sign in a TV");
  await assertNoHorizontalOverflow(page, "the code field on a phone");
  const tv = await startPairing(api);
  await answer(page, "code", tv.code);
  await title(page, "Who are you?");
  await assertNoHorizontalOverflow(page, "the confirm page on a phone");
  assert.equal(await page.locator(`${at} button:has-text("Yes, sign it in")`).count(), 0);
  assert.deepEqual(await api.post("/api/auth/device/poll", { code: tv.code, secret: tv.secret }), { pending: true });
  // signing in there brings the question back, still unanswered
  await press(page, "Sign in");
  await answer(page, "username", "pairer");
  await answer(page, "password", profiles.pairer.password);
  await title(page, "Sign this TV in?");
  assert.deepEqual(await api.post("/api/auth/device/poll", { code: tv.code, secret: tv.secret }), { pending: true });
});

ui.test("a code that has run out says so and offers the code field", {
  allow: [MISS],
}, async ({ page, signIn, freshProfile, goto }) => {
  await signIn(await freshProfile());
  await goto("#/pair/QQQQQQ", { wait: false });
  await title(page, "That code has ended");
  await press(page, "Type the new code");
  await page.waitForSelector(code);
  assert.equal(await page.evaluate(() => location.hash), "#/pair");
});

ui.run({ concurrency: 1 });
