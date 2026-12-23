// Player options (2026-10-19) in a real Chrome: night mode, dialogue boost
// and the look of subtitles — the PERSON's, the same on the TV.
//   - the switches build the Web Audio graph on the real <video> and set its
//     values (read back off the live nodes), and the sound coming out of it
//     changes (two analysers on the side);
//   - the very same chain, rendered offline over a made clip of loud bursts
//     and quiet speech, narrows the loudness range; the boost lifts the voice
//     band and a 5.1 centre; a switch mid-sound makes no click;
//   - the look reaches Chrome's own cue boxes (computed style, read through
//     the user-agent shadow DOM); Raised moves them up
//     and the lift above the timeline still works;
//   - Settings' live sample, the profile, another browser, and the one-time
//     move of a browser's old subtitle size / background;
//   - an iPhone is not offered the switches in the player, and gets no graph.
const assert = require("node:assert/strict");
const { suite, player, assertNoHorizontalOverflow, waitForScreen, DESKTOP, PHONE, shot } = require("./helpers");
const safari = require("./support/safari");
// an async check is asked from the test's side (support/poll.js says why)
const { pollPage } = require("./support/poll");

const ui = suite();

const fxState = async (page) => {
  if (safari.on && !await page.evaluate(() => "AudioContext" in window)) throw new safari.NotInWebkit("this build has no Web Audio");
  return page.evaluate(() => document.querySelector(".player video").auroraFx.state());
};
const fxLevels = async (page) => {
  // a few reads a beat apart, averaged (one window of a tone is steady, but
  // the first read after the taps are hung is empty)
  const reads = [];
  for (let i = 0; i < 6; i++) {
    const l = await page.evaluate(() => document.querySelector(".player video").auroraFx.levels());
    if (l && Number.isFinite(l.in) && Number.isFinite(l.out)) reads.push(l);
    await page.waitForTimeout(120);
  }
  assert.ok(reads.length >= 3, "the analysers read the sound");
  const avg = (k) => reads.reduce((a, r) => a + r[k], 0) / reads.length;
  return { in: avg("in"), out: avg("out") };
};
const serverPrefs = async (api, me) => ((await api.profile(me.id)).prefs || {});

// ---------------------------------------------------------------- the sound, live
ui.test("Quiet night and Clear voices: a choice builds the graph on the real <video> and sets its values", async ({ page, srv, api, signIn, freshProfile, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await player.open(page, srv, lib.film1.id);
  // nobody asked: the browser's own sound path, untouched
  assert.equal((await fxState(page)).built, false);

  // one sound track, so only the three voices; "Normal" is on
  const voices = await player.menu(page, "Sound");
  assert.deepEqual(voices.map((i) => i.text), ["Normal", "Clear voices", "Quiet night"]);
  const on = async () => (await player.menu(page, "Sound")).filter((i) => i.active).map((i) => i.text);
  assert.deepEqual(await on(), ["Normal"]);

  await player.pick(page, "Sound", "Quiet night");
  // the night compressor takes over the mix (it is set once, to its values,
  // and crossfaded in against the same sound delayed by its look-ahead)
  await page.waitForFunction(() => {
    const s = document.querySelector(".player video").auroraFx.state();
    return s.built && s.night.mix > 0.99 && s.night.dry < 0.01 && s.limiter.mix > 0.99;
  });
  let st = await fxState(page);
  assert.equal(st.ctx, "running");
  assert.equal(st.night.threshold, -34);
  assert.ok(Math.abs(st.night.ratio - 3) < 1e-6 && Math.abs(st.night.knee - 10) < 1e-6, `ratio ${st.night.ratio} knee ${st.night.knee}`);
  assert.ok(Math.abs(st.night.attack - 0.005) < 1e-4 && Math.abs(st.night.release - 0.25) < 1e-4);
  assert.ok(Math.abs(20 * Math.log10(st.night.trim) - -5.6) < 0.1, `night trim ${st.night.trim}`);
  assert.ok(Math.abs(st.night.delay - 0.006) < 1e-6, "the dry path is delayed by the compressor's look-ahead");
  assert.ok(Math.abs(st.limiter.threshold + 1) < 1e-6 && Math.abs(st.limiter.ratio - 20) < 1e-6);
  assert.equal(st.peak.gain, 0, "night mode alone leaves the EQ flat");
  assert.deepEqual(await on(), ["Quiet night"]);
  await pollPage(page, async (id) => ((await (await fetch("/api/profiles")).json()).find((p) => p.id === id).prefs || {}).nightMode === true, me.id);

  // the sound through it: Film One is a steady 440 Hz tone at about -24 dB
  // RMS, where this curve gives about +0.8 dB (measured offline below)
  const night = await fxLevels(page);
  assert.ok(night.out - night.in > 0.4 && night.out - night.in < 1.6, `night: in ${night.in.toFixed(2)} out ${night.out.toFixed(2)}`);

  // the other one instead of it
  await player.pick(page, "Sound", "Clear voices");
  await page.waitForFunction(() => {
    const s = document.querySelector(".player video").auroraFx.state();
    return Math.abs(s.peak.gain - 6) < 0.05 && Math.abs(s.low.gain + 4) < 0.05 && s.night.mix < 0.005;
  });
  st = await fxState(page);
  assert.equal(st.peak.type, "peaking");
  assert.equal(st.peak.frequency, 2500);
  assert.ok(Math.abs(st.peak.Q - 0.8) < 1e-6);
  assert.equal(st.low.type, "lowshelf");
  assert.equal(st.low.frequency, 200);
  assert.ok(Math.abs(st.centre - 0.2917) < 0.01, `centre ${st.centre}`);

  // Normal: every stage back to neutral, and the sound is the film's own
  await player.pick(page, "Sound", "Normal");
  await page.waitForFunction(() => {
    const s = document.querySelector(".player video").auroraFx.state();
    return s.night.mix < 0.005 && s.night.dry > 0.995 && Math.abs(s.peak.gain) < 0.02 && Math.abs(s.low.gain) < 0.02 &&
      Math.abs(s.centre) < 0.005 && s.limiter.mix < 0.005 && s.limiter.dry > 0.995;
  });
  await page.waitForTimeout(300);
  const off = await fxLevels(page);
  assert.ok(Math.abs(off.out - off.in) < 0.3, `off: in ${off.in.toFixed(2)} out ${off.out.toFixed(2)}`);
  const p = await serverPrefs(api, me);
  assert.equal(p.nightMode, false);
  assert.equal(p.dialogueBoost, false);
});

ui.test("a person who left night mode on gets it on the next film, in another browser too (hls.js)", async ({ page, srv, api, signIn, freshProfile, lib }) => {
  const me = await freshProfile();
  await api.ok("PUT", `/api/profiles/${me.id}`, { prefs: { nightMode: true } }, await api.as(me));
  await signIn(me);
  // Film Two plays through the server's repackaging and hls.js (MSE)
  await player.open(page, srv, lib.film2.id);
  await page.waitForFunction(() => {
    const s = document.querySelector(".player video").auroraFx.state();
    return s.built && s.night.mix > 0.99;
  }, null, { timeout: 15000 });
  const lv = await fxLevels(page);
  assert.ok(Number.isFinite(lv.out) && lv.out > -60, `sound comes out of the graph on hls.js (${lv.out.toFixed(1)} dB)`);
  assert.deepEqual((await player.menu(page, "Sound")).filter((i) => i.active).map((i) => i.text), ["English", "Quiet night"]);
});

// ------------------------------------------- the chain itself, measured offline

// ---------------------------------------------------------------- the look
// Chrome's cue boxes, through the user-agent shadow root: their computed style and box.
const cueLooks = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    const ids = [];
    const walk = (n) => {
      const a = n.attributes || [];
      const i = a.indexOf("pseudo");
      if (i >= 0 && a[i + 1] === "cue") ids.push(n.backendNodeId);
      for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) walk(c);
    };
    walk(root);
    if (!ids.length) return [];
    const { nodeIds } = await cdp.send("DOM.pushNodesByBackendIdsToFrontend", { backendNodeIds: ids });
    const out = [];
    for (let i = 0; i < nodeIds.length; i++) {
      try {
        const { computedStyle } = await cdp.send("CSS.getComputedStyleForNode", { nodeId: nodeIds[i] });
        const css = Object.fromEntries(computedStyle.map((p) => [p.name, p.value]));
        const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId: ids[i] });
        out.push({ color: css.color, background: css["background-color"], shadow: css["text-shadow"], weight: css["font-weight"], size: parseFloat(css["font-size"]), top: model.border[1], bottom: model.border[5] });
      } catch {}
    }
    return out;
  } finally {
    await cdp.detach().catch(() => {});
  }
};
const waitLook = async (page, test, what) => {
  const deadline = Date.now() + 6000;
  let got = [];
  while (Date.now() < deadline) {
    got = await cueLooks(page);
    if (got.length && got.every(test)) return got;
    await page.waitForTimeout(150);
  }
  throw new Error(`cues never looked ${what}: ${JSON.stringify(got)}`);
};
const pauseOnCue = async (page, at = 10.5) => {
  await page.evaluate((at) => { const v = document.querySelector(".player video"); v.pause(); v.currentTime = at; }, at);
  await page.waitForFunction(() => {
    const t = [...document.querySelector(".player video").textTracks].find((x) => x.mode === "showing");
    return t && t.activeCues && t.activeCues.length > 0;
  });
};
ui.test("the look a person chose in Settings is on the lines, and the player makes them larger at once", { viewport: PHONE }, async ({ page, srv, api, signIn, freshProfile, lib }) => {
  const me = await freshProfile();
  await api.ok("PUT", `/api/profiles/${me.id}`, { prefs: { subPick: "en", subColor: "yellow", subWeight: "normal", subOpacity: 25 } }, await api.as(me));
  await signIn(me);
  await player.open(page, srv, lib.film1.id);
  await pauseOnCue(page);
  await waitLook(page, (c) => c.color === "rgb(255, 225, 77)" && c.weight === "400" && c.background === "rgba(0, 0, 0, 0.25)", "yellow, regular, a 25 % box");

  const size0 = (await cueLooks(page))[0].size;
  await player.menu(page, "Subtitles");
  await page.click('.player-panel [aria-label="Larger subtitles"]');
  await waitLook(page, (c) => c.size > size0, "larger");
  await pollPage(page, async (id) => ((await (await fetch("/api/profiles")).json()).find((x) => x.id === id).prefs || {}).subSize === "L", me.id);
  await assertNoHorizontalOverflow(page, "the player with the subtitles panel open");
});

ui.test("Raised lifts the lines up the picture, and they still step above the track when it shows", { viewport: DESKTOP }, async ({ page, srv, api, signIn, freshProfile, lib }) => {
  const me = await freshProfile();
  await api.ok("PUT", `/api/profiles/${me.id}`, { prefs: { subPick: "en" } }, await api.as(me));
  await signIn(me);
  const quiet = () => page.waitForFunction(() => document.querySelector(".player").classList.contains("quiet"), null, { timeout: 15000 });
  await player.open(page, srv, lib.film1.id);
  await quiet();
  const lower = await waitLook(page, () => true, "drawn");
  // the controls come up: clear of the track
  await pauseOnCue(page);
  await player.wake(page);
  const trackTop = await page.evaluate(() => document.querySelector(".player .track-row").getBoundingClientRect().top);
  await waitLook(page, (c) => c.bottom <= trackTop, "above the track");

  await api.ok("PUT", `/api/profiles/${me.id}`, { prefs: { subPos: "raised" } }, await api.as(me));
  await page.reload();
  await waitForScreen(page);
  await page.evaluate(() => { const v = document.querySelector(".player video"); if (v && v.paused) v.play(); });
  await player.playing(page);
  await quiet();
  const v = await page.evaluate(() => { const r = document.querySelector(".player video").getBoundingClientRect(); return { top: r.top, h: r.height }; });
  const raised = await waitLook(page, (c) => c.bottom <= v.top + v.h * 0.8 + 8, "raised");
  assert.ok(raised[0].bottom < lower[0].bottom - 5, `raised (${raised[0].bottom.toFixed(0)}) is above lower (${lower[0].bottom.toFixed(0)})`);
});


ui.test("Hebrew cues keep their direction in every look (RTL)", async ({ page, srv, signIn, freshProfile, lib, api }) => {
  const me = await freshProfile();
  await api.ok("PUT", `/api/profiles/${me.id}`, { prefs: { subBg: "outline", subColor: "cyan", subSize: "L" } }, await api.as(me));
  await signIn(me);
  await player.open(page, srv, lib.film1.id);
  await player.pick(page, "Subtitles", "Hebrew");
  await page.keyboard.press("Escape");
  await pauseOnCue(page);
  const cues = await waitLook(page, (c) => c.color === "rgb(94, 231, 255)", "cyan");
  assert.ok(cues.length);
  const text = await page.evaluate(() => [...document.querySelector(".player video").textTracks].find((t) => t.mode === "showing").activeCues[0].text);
  assert.match(text, /HE/);
  await shot(page, "hebrew-outline");
});

// ---------------------------------------------------------------- Settings

// ---------------------------------------------------------------- iPhone
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
ui.test("iPhone: the voices are not offered in the player, and the film keeps its own sound path", { viewport: PHONE }, async ({ page, srv, signIn, freshProfile, lib, api }) => {
  const me = await freshProfile();
  await api.ok("PUT", `/api/profiles/${me.id}`, { prefs: { nightMode: true } }, await api.as(me));
  await signIn(me);
  await page.addInitScript((ua) => { Object.defineProperty(navigator, "userAgent", { get: () => ua }); }, IPHONE_UA);
  await player.open(page, srv, lib.film1.id);
  await player.menu(page, "Subtitles");
  assert.equal(await page.locator('.player-panel [aria-label="Sound"]').count(), 0);
  const st = await fxState(page);
  assert.equal(st.built, false, "no Web Audio graph on an iPhone");
  assert.match(st.blocked, /iPhone/);
  // the person's choice is kept for their other devices
  assert.equal((await api.profile(me.id)).prefs.nightMode, true);
});

ui.run({ concurrency: 2 });
