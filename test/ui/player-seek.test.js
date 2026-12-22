// Seeks in a film that is repackaged as it plays (hls.js, Test Film Two):
// inside what is buffered they land at once, and far away only the segment
// that is wanted is fetched.
const assert = require("node:assert/strict");
const { suite, player, warmJit, goto, FILM_SECONDS } = require("./helpers");
const throttle = require("../../tools/throttle-proxy");

const ui = suite({ setup: async (srv) => { await warmJit(srv, srv.lib.film2.id); } });

// ---------- inside the buffer ----------
// ms from the trusted input to the element's own "seeking"
const armSeekClock = (page) => page.evaluate(() => {
  const v = document.querySelector(".player video");
  window.__seekLag = [];
  let at = 0;
  const t = (e) => { if (e.isTrusted) at = performance.now(); };
  addEventListener("keydown", t, true);
  addEventListener("pointerup", t, true);
  v.addEventListener("seeking", () => { if (at) window.__seekLag.push(performance.now() - at); at = 0; });
});
const lags = (page) => page.evaluate(() => window.__seekLag.slice());
const fullyBuffered = (page) => page.waitForFunction(() => {
  const v = document.querySelector(".player video");
  // (hls.js holds 45 s ahead: the 60-s film, nearly all of it)
  return v && v.buffered.length && v.buffered.start(0) <= v.currentTime && v.buffered.end(0) >= Math.min(v.duration - 1, v.currentTime + 40);
}, null, { timeout: 30000 });

ui.test("a skip inside what is buffered lands at once, and three in a row add up", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film2.id, { min: 1 });
  await fullyBuffered(page);
  await armSeekClock(page);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());

  const before = (await player.state(page)).t;
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => window.__seekLag.length >= 1);
  const [lag] = await lags(page);
  // (it used to wait out a 250 ms debounce before touching the element)
  assert.ok(lag < 150, `the skip reached the element ${Math.round(lag)} ms after the press`);
  const at = (await player.state(page)).t;
  assert.ok(Math.abs(at - (before + 10)) < 2, `after one skip at ${at}, expected ${before + 10}`);

  // a burst still adds up: 10 + 10 + 10
  await page.waitForTimeout(1500);
  const b2 = (await player.state(page)).t;
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await page.waitForFunction((want) => Math.abs(document.querySelector(".player video").currentTime - want) < 2.5, b2 + 30, { timeout: 5000 });
  await player.advancing(page);
  assert.ok(b2 + 30 < FILM_SECONDS);
});

ui.test("a click on the timeline lands at once", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film2.id, { min: 1 });
  await fullyBuffered(page);
  await armSeekClock(page);
  await player.scrubTo(page, 0.7);
  await page.waitForFunction(() => window.__seekLag.length >= 1);
  const [lag] = await lags(page);
  assert.ok(lag < 150, `the click reached the element ${Math.round(lag)} ms after the release`);
  await page.waitForFunction((want) => Math.abs(document.querySelector(".player video").currentTime - want) < 3, FILM_SECONDS * 0.7);
  await player.advancing(page);
});

// ---------- far away, on a slow line ----------
// With segments played as they arrive, a seek that cut a load short left its
// half-made frame in hls.js, which then fetched the whole previous segment
// before the wanted one; and a seek back let the old spot's load run to its
// end first (the patches at the top of public/js/vendor/hls.min.js).
// The film through a slow line (600 kbit/s: a ~420 kB segment takes seconds),
// with every load hls.js starts, finishes and appends recorded. The page
// itself loads at full speed first (its code is then in the browser's cache).
const openSlow = async ({ page, srv, signIn, freshProfile, lib }) => {
  const line = await throttle.start({ listen: 0, host: "127.0.0.1", to: srv.port, quiet: true, down: 0, up: 0, latency: 20 });
  const viaLine = { ...srv, url: `http://127.0.0.1:${line.port}` };
  // (the suite answers every origin but the instance's with a 404: the line's is let through)
  await page.route((u) => u.origin === viaLine.url, (route) => route.continue());
  await signIn(await freshProfile());
  await page.addInitScript(() => {
    window.__loads = [];
    window.__warn = [];
    window.__partial = {};
    window.__done = {};
    let W;
    Object.defineProperty(window, "Hls", {
      configurable: true,
      get: () => W,
      set: (H) => {
        W = H && class extends H {
          constructor(c) {
            super({ ...c, debug: { log() {}, debug() {}, info() {}, warn: (...a) => window.__warn.push(a.join(" ")), error() {} } });
            this.on(H.Events.FRAG_LOADING, (_e, d) => window.__loads.push({ t: performance.now(), sn: d.frag.sn, start: d.frag.start, level: d.frag.level }));
            // a segment whose first part is in the buffer while the rest is still on its way
            this.on(H.Events.BUFFER_APPENDING, (_e, d) => { if (d.frag && d.frag.sn !== "initSegment") window.__partial[d.frag.sn] = true; });
            this.on(H.Events.FRAG_LOADED, (_e, d) => { window.__done[d.frag.sn] = true; });
          }
        };
      },
    });
  });
  await goto(page, viaLine, "#/movies");
  await page.evaluate(() => Promise.all(["/js/vendor/hls.min.js", "/js/screens/player.js"].map((u) => fetch(u).then((r) => r.arrayBuffer()).catch(() => null))));
  line.setDown(600);
  await player.open(page, viaLine, lib.film2.id, { min: 0.5 });
  return line;
};
// a segment past `fromSn` half in (its first part played as it came, the rest on its way)
const halfIn = (page, fromSn = 0) => page.waitForFunction((from) => Object.keys(window.__partial).some((sn) => Number(sn) > from && !window.__done[sn]), fromSn, { timeout: 30000 });
const landedNear = (page, want) => page.waitForFunction((w) => { const v = document.querySelector(".player video"); return v && Math.abs(v.currentTime - w) < 6 && !v.seeking && v.readyState >= 3; }, want, { timeout: 45000 });

ui.test("a far seek loads the wanted segment first, never the one before it", async (ctx) => {
  const { page } = ctx;
  const line = await openSlow(ctx);
  try {
    await page.waitForFunction(() => window.__loads.length >= 2, null, { timeout: 30000 });
    await halfIn(page, 0);
    const at = await page.evaluate(() => performance.now());
    await player.scrubTo(page, 0.8);
    await landedNear(page, FILM_SECONDS * 0.8);
    const after = await page.evaluate((at) => window.__loads.filter((l) => l.t > at), at);
    const landed = await page.evaluate(() => document.querySelector(".player video").currentTime);
    const warns = await page.evaluate(() => window.__warn.filter((w) => /missing keyframe/.test(w)));
    assert.ok(after.length >= 1, "the seek loaded something");
    const first = after[0];
    assert.ok(first.start <= landed + 0.5 && landed < first.start + 12, `the first load after the click is the wanted segment (sn ${first.sn} at ${first.start.toFixed(1)} s, landed at ${landed.toFixed(1)} s)`);
    const back = after.filter((l) => l.sn < first.sn);
    assert.deepEqual(back, [], `no going back for an earlier segment: ${JSON.stringify(after.map((l) => [l.sn, l.level]))}`);
    assert.deepEqual(warns, [], "no frame from the old spot reached the new segment");
    await player.advancing(page);
  } finally {
    await line.close();
  }
});

ui.test("a seek back does not wait for the old spot's segment to finish", async (ctx) => {
  const { page } = ctx;
  const line = await openSlow(ctx);
  try {
    // forward to 70 %, and once a segment there is half in, back to 15 %
    await player.scrubTo(page, 0.7);
    await landedNear(page, FILM_SECONDS * 0.7);
    const fwd = await page.evaluate(() => window.__loads[window.__loads.length - 1].sn);
    await halfIn(page, fwd - 1);
    const at = await page.evaluate(() => performance.now());
    await player.scrubTo(page, 0.15);
    await landedNear(page, FILM_SECONDS * 0.15);
    const want = FILM_SECONDS * 0.15;
    const ask = await page.evaluate(({ at, want }) => window.__loads.find((l) => l.t > at && l.start <= want + 0.5 && want < l.start + 12), { at, want });
    assert.ok(ask, "the segment at 15 % was asked for");
    const waited = ask.t - at;
    // (the old spot's segment takes seconds more on this line: it used to be let run to its end first)
    assert.ok(waited < 1500, `the wanted segment was asked for ${Math.round(waited)} ms after the click`);
    await player.advancing(page);
  } finally {
    await line.close();
  }
});

ui.run();
