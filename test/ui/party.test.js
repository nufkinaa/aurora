// Watch parties in real browsers: three people (two desktops and a phone)
// watching one film, measured against the SERVER's clock (how far each
// one's picture is from where the party's film is at that instant).
//
// The rule (elia, 2026-10-27): "sync once on join, then send each action
// (stop / play / skip); fix alignment only when someone stops, or once every
// 20 minutes" — and the film's speed is never touched. So this checks:
// joining lands on the party; ordinary watching with no
// seeks and no speed changes at all; each play / pause / jump followed
// within about a second, a pause on the same frame; a member whose film
// stalls is waited for and everyone starts again together; a dropped
// connection comes back by itself; a host who leaves hands the party over.
//
// The film is a half-hour copy of the test film (looped, no metadata, so it
// is also the "own file" case): long enough that a jump far ahead has to be
// fetched, which is how the stall is made — one guest's video requests are
// held for a few seconds.
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { suite, shot, player, signIn: signInAs, goto: gotoOn, PHONE, DESKTOP } = require("./helpers");

const NORMAL_PLAY_S = 15;

const ui = suite({
  setup: async (srv) => {
    const src = path.join(srv.library.movies, "Test Film One (2020)", "Test Film One (2020).mp4");
    const dir = path.join(srv.library.movies, "My Own Film (2026)");
    fs.mkdirSync(dir, { recursive: true });
    execFileSync(process.env.FFMPEG_PATH || "ffmpeg", ["-nostdin", "-v", "error", "-y", "-stream_loop", "29", "-i", src, "-c", "copy", path.join(dir, "My Own Film (2026).mp4")], { stdio: ["ignore", "ignore", "pipe"], timeout: 60000 });
    await srv.api.rescan();
    for (let i = 0; i < 120; i++) {
      const lib = await srv.api.library();
      const f = lib.movies.find((m) => m.title === "My Own Film");
      if (f && f.duration > 1000) { srv.lib.long = f; break; }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.ok(srv.lib.long, "the long film is in the library");
  },
});

// One sample of a page: its picture's time, and where the party's film is
// at the same instant by the server's clock (the app's own modules).
const sample = (page) => page.evaluate(async () => {
  const m = await import("/js/party.js");
  const s = await import("/js/partySync.js");
  const v = document.querySelector(".player video");
  const st = m.party.current && m.party.current.state;
  const now = m.serverNow();
  return {
    t: v ? v.currentTime : null,
    target: st ? s.targetOf(st, now) : null,
    moving: !!(st && st.playing && s.startsIn(st, now) === 0),
    paused: v ? v.paused : null,
    rate: v ? v.playbackRate : null,
    wall: performance.timeOrigin + performance.now(),
  };
});
const pct = (xs, p) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN; };
const ms = (x) => (x == null ? "?" : `${Math.round(x * 1000)} ms`);
const note = (...a) => console.log("  [party]", ...a);
// Seeks and speed changes on a page's video, counted from now.
const countMoves = (page) => page.evaluate(() => {
  const v = document.querySelector(".player video");
  window.__partyMoves = { seeks: 0, rates: 0 };
  if (!window.__partyMovesArmed) {
    window.__partyMovesArmed = true;
    v.addEventListener("seeking", () => window.__partyMoves.seeks++);
    v.addEventListener("ratechange", () => window.__partyMoves.rates++);
  }
});
const movesOf = (page) => page.evaluate(() => window.__partyMoves);

ui.test("three people watch together: land on join, calm while watching, every action followed, a stall waited for, a dropped line and a host who hands over", { timeout: 240000 }, async ({ page, srv, context, signIn, freshProfile }) => {
  const film = srv.lib.long;
  const [host, guestA, guestB] = [await freshProfile(), await freshProfile(), await freshProfile()];
  await signIn(host);
  await player.open(page, srv, film.id);
  await player.advancing(page);
  await player.pick(page, "Settings", "Watch together");
  await shot(page, "party-before");
  await page.click('.player [data-ui="player.party.ask"]');
  await page.locator(`.share-people [data-pid="${guestA.id}"]`).click();
  await shot(page, "party-ask");
  await page.locator('[data-ui="party.ask.send"]').click();
  // back to the film, which says who was asked; the panel is a press away, and Space is still the film's
  await page.waitForFunction(() => /been asked in/.test(document.querySelector(".player .player-note").innerText));
  await page.waitForSelector(".player .player-panel", { state: "detached", timeout: 3000 });
  for (const paused of [true, false]) {
    await page.keyboard.press("Space");
    await page.waitForFunction((p) => document.querySelector(".player video").paused === p, paused, { timeout: 5000 });
  }
  await page.mouse.move(500, 300);
  await page.click('.player [data-ui="player.party"]');
  await page.waitForSelector(".player .party-code");
  const code = (await page.textContent(".player .party-code b")).trim();
  assert.match(code, /^[A-Z0-9]{4}$/);
  assert.equal((await srv.api.get(`/api/party?profile=${guestA.id}`)).parties.length, 1, "it stands on the Home of who was asked");
  assert.equal((await srv.api.get(`/api/party?profile=${guestB.id}`)).parties.length, 0, "and of nobody else");
  assert.ok(await page.locator('.player [data-ui="player.party.share"]').isVisible(), "the invite can be shared");

  const browser = context.browser();
  const ctxA = await browser.newContext({ viewport: DESKTOP, serviceWorkers: "block" });
  const ctxB = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: 2, serviceWorkers: "block" });
  // (the phone's sockets, so the test can drop its connection)
  await ctxB.addInitScript(() => {
    const W = window.WebSocket;
    window.__partySockets = [];
    window.WebSocket = function (...a) { const w = new W(...a); window.__partySockets.push(w); return w; };
    window.WebSocket.prototype = W.prototype;
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  });
  const errors = [];
  try {
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    for (const p of [pageA, pageB]) {
      p.setDefaultTimeout(20000);
      p.on("pageerror", (e) => errors.push(String(e)));
    }
    await signInAs(pageA, srv, guestA);
    await signInAs(pageB, srv, guestB);
    // by the invite link
    for (const p of [pageA, pageB]) {
      await gotoOn(p, srv, `#/party/${code}`, { selector: "#app .player video" });
      await p.waitForFunction(() => /You are watching with/.test(document.querySelector(".player .player-note").innerText), null, { timeout: 20000 });
    }
    const pages = [page, pageA, pageB];
    const guests = [pageA, pageB];
    const settle = (t = 2500) => new Promise((r) => setTimeout(r, t));
    const until = (p, fn, timeout = 15000) => p.waitForFunction(fn, null, { timeout });
    const isPlaying = () => !document.querySelector(".player video").paused;
    const isPaused = () => document.querySelector(".player video").paused;
    // how long until every page in `list` satisfies fn (ms)
    const followed = async (list, fn) => { const t0 = Date.now(); await Promise.all(list.map((p) => until(p, fn))); return Date.now() - t0; };
    // everyone's error against the party's line, at one instant
    const errorsNow = async () => (await Promise.all(pages.map(sample))).map((x) => (x.moving && !x.paused ? Math.abs(x.t - x.target) : null));

    // ---- joining lands on the party (sync once, and its one check)
    await Promise.all(pages.map((p) => until(p, isPlaying)));
    await settle(6000);
    const landed = await errorsNow();
    note(`landed: host ${ms(landed[0])}, guest ${ms(landed[1])}, phone ${ms(landed[2])} from the party's line`);
    assert.ok(landed.every((x) => x != null && x < 0.5), `everyone landed within half a second: ${landed}`);

    // ---- ordinary watching: nobody is moved, nobody's speed is touched
    await Promise.all(guests.map(countMoves));
    const errs = [];
    const spreads = [];
    const end = Date.now() + NORMAL_PLAY_S * 1000;
    while (Date.now() < end) {
      const s = await Promise.all(pages.map(sample));
      if (s.every((x) => x.moving && !x.paused)) {
        s.forEach((x) => errs.push(Math.abs(x.t - x.target)));
        const ref = s[0].wall;
        const adj = s.map((x) => x.t + (ref - x.wall) / 1000);
        spreads.push(Math.max(...adj) - Math.min(...adj));
      }
      assert.ok(s.every((x) => x.rate === 1), `the film's speed is never touched: ${s.map((x) => x.rate)}`);
      await settle(1000);
    }
    const moves = await Promise.all(guests.map(movesOf));
    note(`${NORMAL_PLAY_S} s of watching: ${errs.length} samples, from the line p50 ${ms(pct(errs, 0.5))}, p95 ${ms(pct(errs, 0.95))}, max ${ms(Math.max(...errs))}; between people p95 ${ms(pct(spreads, 0.95))}; guests' seeks ${moves.map((m) => m.seeks)}, speed changes ${moves.map((m) => m.rates)}`);
    assert.deepEqual(moves, [{ seeks: 0, rates: 0 }, { seeks: 0, rates: 0 }], "no seeks and no speed changes while watching");
    assert.ok(errs.length > NORMAL_PLAY_S, `samples: ${errs.length}`);
    assert.ok(pct(spreads, 0.95) < 0.5, `in step while watching: p95 ${pct(spreads, 0.95)}`);

    // ---- the host pauses: everyone, within about a second, on one frame
    await player.press(page, "Play/Pause");
    const pauseMs = await followed(guests, isPaused);
    await settle(1200);
    const frames = await Promise.all(pages.map((p) => p.evaluate(() => document.querySelector(".player video").currentTime)));
    note(`pause followed in ${pauseMs} ms; frames ${frames.map((x) => x.toFixed(3)).join(" / ")}`);
    assert.ok(pauseMs < 1500, `pause followed in ${pauseMs} ms`);
    assert.ok(Math.max(...frames) - Math.min(...frames) < 0.1, `paused on one frame: ${frames}`);

    // ---- the phone presses play: the others follow at once
    await pageB.$eval(".player .player-keys .big", (b) => b.click());
    const playMs = await followed([page, pageA], isPlaying);
    await settle(3000);
    const afterPlay = await errorsNow();
    note(`the phone's play followed in ${playMs} ms; then ${afterPlay.map((x) => ms(x)).join(" / ")} from the line`);
    assert.ok(playMs < 1500, `play followed in ${playMs} ms`);

    // ---- the host jumps (the scrubber): everyone lands and goes on together
    const before = (await sample(page)).t;
    await player.scrubTo(page, 0.2);
    const jumpMs = await followed(guests, () => Math.abs(document.querySelector(".player video").currentTime - 360) < 30);
    await Promise.all(pages.map((p) => until(p, isPlaying)));
    await settle(3000);
    const afterJump = await errorsNow();
    note(`jump from ${before.toFixed(1)} s followed in ${jumpMs} ms; then ${afterJump.map((x) => ms(x)).join(" / ")} from the line`);
    assert.ok(afterJump.every((x) => x != null && x < 0.5), `together after the jump: ${afterJump}`);

    // ---- a stall: guest A's video requests are held while the host jumps far
    const held = [];
    const pattern = (url) => /\/stream\//.test(url.pathname) || /\.(mp4|m4s|ts)$/.test(url.pathname);
    await pageA.route(pattern, (route) => { held.push(route); });
    await player.scrubTo(page, 0.75);
    await until(page, () => { const w = document.querySelector(".player .party-wait"); return w && /Waiting for/.test(w.textContent); });
    assert.match(await page.textContent(".player .party-wait"), new RegExp(`Waiting for ${guestA.name}`));
    await Promise.all([page, pageB].map((p) => until(p, isPaused, 8000)));
    await settle(2500);
    await pageA.unroute(pattern);
    for (const r of held.splice(0)) r.continue().catch(() => {});
    await Promise.all(pages.map((p) => until(p, isPlaying)));
    await until(page, () => !document.querySelector(".player .party-wait").textContent);
    await settle(3000);
    const afterStall = await errorsNow();
    note(`after the stall everyone started together: ${afterStall.map((x) => ms(x)).join(" / ")} from the line`);
    assert.ok(afterStall.every((x) => x != null && x < 0.5), `together after the stall: ${afterStall}`);

    // ---- the phone's connection drops: it comes back by itself, and follows
    const closed = await pageB.evaluate(() => { const l = window.__partySockets || []; l.forEach((w) => w.close()); return l.length; });
    assert.ok(closed > 0, "the phone's socket was closed");
    await settle(5000);
    const party = await srv.api.get(`/api/party/${code}`);
    assert.equal(party.members.length, 3);
    assert.ok(party.members.every((m) => !m.away), "the phone is back in the party");
    await player.press(page, "Play/Pause");
    const pause2 = await followed(guests, isPaused);
    note(`after the phone's dropped line: back in the party; a pause followed in ${pause2} ms`);
    await player.press(page, "Play/Pause");
    await Promise.all(guests.map((p) => until(p, isPlaying)));

    // ---- the host leaves the player: the party goes on, guest A hosts
    await gotoOn(page, srv, "#/movies");
    await until(pageA, () => /follow you now/.test(document.getElementById("toasts").innerText));
    const after = await srv.api.get(`/api/party/${code}`);
    assert.equal(after.host.name, guestA.name);
    assert.equal(after.members.length, 2);
    await player.press(pageA, "Play/Pause");
    await until(pageB, isPaused, 10000);
    assert.deepEqual(errors, []);
  } finally {
    await ctxA.close().catch(() => {});
    await ctxB.close().catch(() => {});
  }
});


ui.test("made on the title's page the party begins with the film; put away, it stands where it stood", { timeout: 90000 }, async ({ page, srv, signIn, freshProfile }) => {
  const film = srv.lib.long;
  const settle = (t) => new Promise((r) => setTimeout(r, t));
  await signIn(await freshProfile());
  await gotoOn(page, srv, `#/title/${film.id}`);
  const code = await page.evaluate(async (it) => {
    const { createParty, sendPartyState } = await import("/js/party.js");
    const p = await createParty({ id: it.id, type: "movie", title: it.title });
    sendPartyState(false, 0, "sync");
    location.hash = `#/play/${encodeURIComponent(it.id)}?party=${p.code}`;
    return p.code;
  }, film);
  await player.advancing(page);
  const state = async () => (await srv.api.get(`/api/party/${code}`)).state;
  const comes = async (what, ok) => { for (let i = 0; i < 40; i++) { if (ok(await state())) return; await settle(250); } assert.fail(`${what}: ${JSON.stringify(await state())}`); };
  await comes("the party plays", (st) => st.playing);

  // a phone's browser stops the film when it is put away, and says nothing else
  const away = (hidden) => page.evaluate((h) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
    if (h) document.querySelector(".player video").pause();
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  const at = await page.evaluate(() => document.querySelector(".player video").currentTime);
  await away(true);
  await comes("nobody looks: it stands", (st) => !st.playing);
  await settle(4000);
  await away(false);
  await settle(1500);
  const now = await page.evaluate(() => { const v = document.querySelector(".player video"); return { t: v.currentTime, paused: v.paused }; });
  assert.ok(now.paused && Math.abs(now.t - at) < 1, `it stands where it stood (${at} → ${JSON.stringify(now)})`);
  await player.press(page, "Play/Pause");
  await comes("Play sets the party going", (st) => st.playing);
});

ui.test("on to the next episode: from its own start, for everybody; one whose screen was away follows when it is back", { timeout: 120000 }, async ({ page, srv, context, signIn, freshProfile, lib }) => {
  const [host, guest] = [await freshProfile(), await freshProfile()];
  await signIn(host);
  await player.open(page, srv, lib.e1.id);
  await player.advancing(page);
  const code = await page.evaluate(async (e) => {
    const { createParty, sendPartyState } = await import("/js/party.js");
    const p = await createParty({ id: e.id, title: e.title, showTitle: "Test Show", season: 1, episode: 1 });
    const v = document.querySelector(".player video");
    v.currentTime = 20;
    sendPartyState(true, 20, "sync");
    return p.code;
  }, lib.e1);
  await player.advancing(page);
  const ctx = await context.browser().newContext({ viewport: PHONE, hasTouch: true, isMobile: true, serviceWorkers: "block" });
  try {
    const other = await ctx.newPage();
    other.setDefaultTimeout(20000);
    await signInAs(other, srv, guest);
    await gotoOn(other, srv, `#/party/${code}`, { selector: "#app .player video" });
    await player.advancing(other);
    const away = (hidden) => other.evaluate((h) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
      if (h) document.querySelector(".player video").pause();
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await away(true);
    await player.press(page, "Next episode");
    const early = (p) => p.waitForFunction((id) => { const v = document.querySelector(".player video"); return location.hash.includes(id) && v && !v.paused && v.currentTime > 1 && v.currentTime < 15; }, lib.e2.id);
    await early(page);
    let now;
    for (let i = 0; i < 20 && !(now && now.state.playing); i++) { now = await srv.api.get(`/api/party/${code}`); await new Promise((r) => setTimeout(r, 200)); }
    assert.equal(now.item.id, lib.e2.id);
    assert.ok(now.state.playing && now.state.position < 15, JSON.stringify(now.state));
    assert.ok((await other.evaluate(() => location.hash)).includes(lib.e1.id), "nothing starts in a pocket");
    await away(false);
    await early(other);
  } finally {
    await ctx.close().catch(() => {});
  }
});

ui.run();
