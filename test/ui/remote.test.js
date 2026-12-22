// The phone as a remote and Play on TV, in real Chrome against a simulated TV
// (support/sim-tv.js: the TV app's side of the channel, in node). And this website as the one
// being steered, from a second page.
const assert = require("node:assert/strict");
const { suite, PHONE, assertNoHorizontalOverflow } = require("./helpers");
const { SimTV } = require("./support/sim-tv");

const ui = suite();
const DESKTOP = { width: 1440, height: 900 };
const until = async (what, fn, ms = 12000) => {
  for (const end = Date.now() + ms; ;) {
    if (await fn()) return;
    if (Date.now() > end) assert.fail(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 60));
  }
};
const last = (tv, cmd) => tv.log.filter((l) => l.cmd === cmd).pop() || null;
const says = (page, text, timeout = 12000) => page.waitForFunction((t) => document.getElementById("toasts").innerText.includes(t), text, { timeout });
const is = (page, state) => page.waitForSelector(`.rm[data-state="${state}"]`, { timeout: 20000 });
const press = (page, name) => page.getByRole("button", { name, exact: true }).click();
const withTv = (opts, fn) => async (h) => {
  const profile = await h.freshProfile();
  const tv = new SimTV({ url: h.srv.url, profile, name: "Living room TV", ...opts });
  await tv.start();
  try { await h.signIn(profile); await fn({ ...h, profile, tv }); } finally { await tv.stop(); }
};
// a finger's swipe (what a real touch sends)
const swipe = async (page, dx, dy) => {
  const box = await page.locator(".rm-pad").boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 6; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / 6, y: y + (dy * i) / 6 }] }); await page.waitForTimeout(16); }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
};

ui.test("a phone: the bar is there by itself while the TV plays, pauses it and opens the remote; it goes when the TV stops", { viewport: PHONE }, withTv({}, async ({ page, goto, lib, tv }) => {
  await goto("#/movies");
  assert.equal(await page.locator(".tvbar").count(), 0, "nothing plays: no bar");
  await tv.open_(lib.film2.id, { position: 5 });
  tv.report();
  await page.waitForSelector(".tvbar");
  assert.equal(await page.innerText(".tvbar-words"), "Test Film Two\nOn Living room TV");
  await page.click('[data-ui="tvbar.playpause"]');
  await until("the TV to pause", () => tv.now.paused);
  await page.waitForFunction(() => /Paused on/.test(document.querySelector(".tvbar").innerText));
  await page.click('[data-ui="tvbar.open"]');
  await is(page, "playing");
  assert.equal(await page.locator(".tvbar").count(), 0, "not over the remote itself");
  await press(page, "Close the remote");
  await page.waitForSelector(".tvbar");
  await tv.handle({ cmd: "stop" });
  tv.report();
  await page.waitForSelector(".tvbar", { state: "detached" });
}));

ui.test("a phone: pause, ten seconds, the bar let go is one seek, subtitles and their timing, sound, volume, the pad, Stop, and something new from where it was left", { viewport: PHONE }, withTv({}, async ({ page, goto, api, lib, tv, profile }) => {
  await api.setProgress(profile, lib.film1.id, 20, 60);
  await tv.open_(lib.film2.id, { position: 5 });
  await goto(`#/remote/${tv.deviceId}`, { selector: ".rm" });
  await is(page, "playing");
  assert.equal(await page.innerText(".rm-words h1"), "Test Film Two");
  await until("a state every second while the page is open", () => tv.watched);

  await press(page, "Pause");
  await until("the pause", () => tv.now.paused);
  await press(page, "Play");
  await until("playing again", () => !tv.now.paused);
  await press(page, "Forward 10 seconds");
  await until("+10", () => last(tv, "skip")?.args.by === 10);

  const seek = page.locator(".rm-seek input");
  await seek.evaluate((n) => { n.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); for (const v of ["200", "333"]) { n.value = v; n.dispatchEvent(new Event("input", { bubbles: true })); } n.dispatchEvent(new Event("change", { bubbles: true })); });
  await until("the seek", () => last(tv, "seek"));
  assert.ok(Math.abs(last(tv, "seek").args.to - tv.now.item.duration * 0.333) < 1);
  assert.equal(tv.log.filter((l) => l.cmd === "seek").length, 1, "the TV hears once, not on every step of the finger");

  const [first] = tv.state().now.subs;
  await press(page, "Subtitles");
  await page.locator(".pick-one .line", { hasText: first.label }).first().click();
  await until("the subtitles", () => tv.now.sub === first.id);
  await page.waitForSelector(".tool.on");
  await press(page, "Subtitles");
  await press(page, "Subtitles later");
  await until("the timing", () => tv.now.subDelay === 0.5);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".pick-one", { state: "detached" });
  const other = tv.state().now.audios[1];
  await press(page, "Sound");
  await page.locator(".pick-one .line", { hasText: other.label }).first().click();
  await until("the sound", () => tv.now.audio === other.id);

  await press(page, "Volume up");
  await until("louder", () => tv.volume.level > 0.55);
  await press(page, "Mute");
  await until("silent", () => tv.volume.muted);
  await press(page, "Unmute");
  await until("heard", () => !tv.volume.muted);

  await page.getByRole("tab", { name: "Pad" }).click();
  tv.keys.length = 0;
  await swipe(page, 60, 0);
  await until("a swipe is an arrow", () => tv.keys[0] === "right");
  tv.keys.length = 0;
  for (const name of ["Up", "Left", "OK", "Back"]) await press(page, name);
  await until("four presses", () => tv.keys.length === 4);
  assert.deepEqual(tv.keys, ["up", "left", "ok", "back"]);
  tv.keys.length = 0;
  await swipe(page, 0, 200);
  await until("a long swipe keeps stepping", () => tv.keys.filter((k) => k === "down").length >= 2);
  await assertNoHorizontalOverflow(page, "the pad");

  await page.getByRole("tab", { name: "Playing" }).click();
  await page.click('[data-ui="remote.more"]');
  await page.click('[data-ui="remote.stop"]');
  await is(page, "idle");
  await page.locator('[data-ui="remote.play"]', { hasText: "Test Film One" }).click();
  await until("played there", () => last(tv, "play_item"));
  assert.equal(last(tv, "play_item").args.item.id, lib.film1.id);
  assert.ok(Math.abs(last(tv, "play_item").args.position - 20) < 0.5);
  await is(page, "playing");
  await press(page, "Close the remote");
  await until("the TV rests again", () => !tv.watched);
}));

ui.test("an episode: Next moves the TV on; a phone on its side shows both halves", { viewport: PHONE }, withTv({}, async ({ page, goto, lib, tv }) => {
  await tv.open_(lib.e1.id);
  await goto(`#/remote/${tv.deviceId}`, { selector: ".rm" });
  await is(page, "playing");
  assert.equal(await page.innerText(".rm-words h1"), "Test Show");
  assert.match(await page.innerText(".rm-words p"), /^S1 E1/);
  await press(page, "Next episode");
  await until("episode 2", () => tv.now.item.id === lib.e2.id);
  await page.waitForFunction(() => /^S1 E2/.test(document.querySelector(".rm-words p").innerText));
  await page.setViewportSize({ width: 844, height: 390 });
  assert.equal(await page.locator(".rm-pad").isVisible() && await page.locator(".rm-play").isVisible(), true);
  await assertNoHorizontalOverflow(page, "on its side");
}));

ui.test("only your own TV: another person's is never offered; none on says how to get one; one that does not answer is said so, and so is its leaving", { viewport: PHONE }, async (h) => {
  const { page, srv, lib, freshProfile, signIn, goto } = h;
  const [mine, other] = [await freshProfile(), await freshProfile()];
  const theirs = new SimTV({ url: srv.url, profile: other, name: "Dana's TV" });
  const quiet = new SimTV({ url: srv.url, profile: mine, name: "Quiet TV", silent: true });
  await theirs.start();
  await theirs.open_(lib.film1.id);
  theirs.report();
  try {
    await signIn(mine);
    await goto("#/remote", { selector: ".rm" });
    await is(page, "empty");
    await page.waitForFunction(() => /No TV is on/.test(document.querySelector(".rm-none").innerText));
    assert.match(await page.innerText(".rm-none"), new RegExp(`signed in as ${mine.name}`));
    await quiet.start();
    await is(page, "idle");
    await page.getByRole("tab", { name: "Pad" }).click();
    await press(page, "OK");
    await says(page, "didn't answer");
    await quiet.stop();
    await is(page, "empty");
  } finally {
    await theirs.stop();
    await quiet.stop();
  }
});

ui.test("a TV that asks who is watching: it is told what to play and as whom, the phone says where the PIN goes, and the remote carries on once it is in", { viewport: PHONE }, async ({ page, srv, api, lib, freshProfile, signIn, goto }) => {
  const profile = await freshProfile();
  await api.setProgress(profile, lib.film1.id, 20, 60);
  const tv = new SimTV({ url: srv.url, profile, name: "Living room TV", wall: true, wallDoor: "needs-pin" });
  await tv.start();
  try {
    await signIn(profile);
    await goto(`#/remote/${tv.deviceId}`, { selector: ".rm" });
    await is(page, "idle");
    await page.locator('[data-ui="remote.play"]', { hasText: "Test Film One" }).click();
    await says(page, "Enter your PIN on Living room TV to play Test Film One");
    assert.equal(last(tv, "play_item").from.profileId, profile.id);
    await tv.enterProfile(profile);
    await is(page, "playing");
    await press(page, "Pause");
    await until("the remote steers it", () => tv.now?.paused);
  } finally { await tv.stop(); }
});

ui.test("Play on the TV from a card's menu: one press, one question, and the remote opens", { viewport: DESKTOP }, withTv({}, async ({ page, goto, lib, tv }) => {
  await goto("#/movies");
  await page.evaluate(async () => { const { state } = await import("/js/state.js"); while (!state.tvs().length) await new Promise((r) => setTimeout(r, 100)); });
  await page.locator('.card[aria-label^="Test Film Two"]').first().click({ button: "right" });
  await page.click('[data-ui="menu.playontv"]');
  await page.waitForFunction(() => /Play “Test Film Two” on Living room TV\?/.test(document.querySelector(".modal")?.innerText || ""));
  assert.equal(last(tv, "play_item"), null, "nothing before the answer");
  await page.click(".modal .btn-primary");
  await until("the TV to be told", () => last(tv, "play_item")?.args.item.id === lib.film2.id);
  await is(page, "playing");
  assert.equal(await page.locator(".rm-pad").isVisible(), true, "a computer shows both halves");
}));

ui.test("a computer: the remote opens where the TV is, with Play under the keyboard", { viewport: DESKTOP }, withTv({}, async ({ page, goto, lib, tv }) => {
  await tv.open_(lib.film2.id, { position: 20 });
  await goto(`#/remote/${tv.deviceId}`, { selector: ".rm" });
  await is(page, "playing");
  await page.waitForFunction(() => document.activeElement.matches(".rm-play"));
  assert.match(await page.innerText(".rm-times"), /^0:(1\d|2\d|3\d)\s+-0:/, "the time bar is where the TV is");
}));

ui.test("Continue here: the TV is paused and this browser plays on from the same second", { viewport: DESKTOP }, withTv({}, async ({ page, goto, lib, tv }) => {
  await tv.open_(lib.film1.id, { position: 30 });
  await goto(`#/remote/${tv.deviceId}`, { selector: ".rm" });
  await is(page, "playing");
  await page.click('[data-ui="remote.more"]');
  await page.locator(".menu-line", { hasText: "Continue on this computer" }).click();
  await until("the TV paused", () => tv.now.paused);
  await page.waitForFunction((id) => location.hash.startsWith(`#/play/${id}`), lib.film1.id);
  await page.waitForFunction(() => document.querySelector(".player video")?.currentTime > 28, null, { timeout: 25000 });
}));

ui.test("this website steered from a phone: a film starts here from where it was left, pauses, and Stop leaves the player", { viewport: PHONE }, async ({ page, srv, api, lib, freshProfile, signIn, goto }) => {
  const profile = await freshProfile();
  await api.setProgress(profile, lib.film1.id, 20, 60);
  const desk = await ui.browser.newContext({ viewport: DESKTOP, serviceWorkers: "block" });
  await desk.route((url) => url.origin !== srv.url && /^https?:$/.test(url.protocol), (r) => r.fulfill({ status: 404, body: "" }).catch(() => {}));
  const dp = await desk.newPage();
  const errors = [];
  dp.on("pageerror", (e) => errors.push(e.message));
  try {
    await dp.addInitScript((id) => { localStorage.setItem("aurora-profile", id); localStorage.setItem("aurora-kbd-hint", "1"); localStorage.setItem("aurora-device-name", "Office PC"); }, profile.id);
    await dp.goto(`${srv.url}/#/`, { waitUntil: "domcontentloaded" });
    await dp.waitForSelector("#app .screen");
    await signIn(profile);
    await goto("#/remote", { selector: ".rm" });
    await is(page, "idle");
    assert.match(await page.innerText(".rm-where"), /Office PC/);
    await page.locator('[data-ui="remote.play"]').first().click();
    await dp.waitForFunction((id) => location.hash.startsWith(`#/play/${id}`), lib.film1.id);
    await dp.waitForFunction(() => document.querySelector(".player video")?.currentTime >= 19, null, { timeout: 25000 });
    await is(page, "playing");
    await press(page, "Pause");
    await dp.waitForFunction(() => document.querySelector(".player video").paused);
    await page.click('[data-ui="remote.more"]');
    await page.click('[data-ui="remote.stop"]');
    await dp.waitForFunction(() => !location.hash.startsWith("#/play/"));
    await is(page, "idle");
    assert.deepEqual(errors, []);
  } finally { await desk.close().catch(() => {}); }
});

ui.run({ concurrency: 1 });
