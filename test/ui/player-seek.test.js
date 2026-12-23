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
// The film through a slow line (600 kbit/s: a segment of two seconds, 140 kB, takes 1.9 s),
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
            window.__hls = super({ ...c, debug: { log() {}, debug() {}, info() {}, warn: (...a) => window.__warn.push(a.join(" ")), error() {} } });
            this.on(H.Events.FRAG_LOADING, (_e, d) => window.__loads.push({ t: performance.now(), sn: d.frag.sn, start: d.frag.start, level: d.frag.level }));
            // a segment whose first part is in the buffer while the rest is still on its way
            // (kept: how much of it was here then)
            this.on(H.Events.BUFFER_APPENDING, (_e, d) => { if (d.frag && d.frag.sn !== "initSegment") window.__partial[d.frag.sn] = window.__partial[d.frag.sn] || d.frag.stats.loaded / d.frag.stats.total; });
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
// How far in the segment being loaded is at the moment of a seek decides what has to happen, and a click
// takes as long as the machine is busy (a segment lasts under two seconds). So the moment is not left to
// chance: the segments after `after` are watched, and the seek to `sec` given from inside the page when one
// has between `from` and `to` bytes (below nothing: counted from its end) and, with `part`, its first part
// is in the buffer. window.__sought is when; answers which segment it was.
const seekWhen = (page, { after, from, to, part = false, sec }) => page.evaluate(({ after, from, to, part, sec }) => new Promise((done) => {
  const look = setInterval(() => {
    const f = window.__hls.streamController.fragCurrent;
    if (!f || f.sn <= after || window.__done[f.sn] || (part && !window.__partial[f.sn])) return;
    const n = from < 0 ? f.stats.loaded - (f.stats.total || Infinity) : f.stats.loaded;
    if (n < from || n > to) return;
    clearInterval(look);
    window.__sought = performance.now();
    document.querySelector(".player video").currentTime = sec;
    done(f.sn);
  }, 4);
}), { after, from, to, part, sec });
const landedNear = (page, want) => page.waitForFunction((w) => { const v = document.querySelector(".player video"); return v && Math.abs(v.currentTime - w) < 6 && !v.seeking && v.readyState >= 3; }, want, { timeout: 45000 });

ui.test("a far seek loads the wanted segment first, never the one before it", async (ctx) => {
  const { page } = ctx;
  const line = await openSlow(ctx);
  try {
    // (a segment's first part is playing, and the rest of it is cut off)
    await seekWhen(page, { after: 0, from: 1, to: 1e9, part: true, sec: FILM_SECONDS * 0.8 });
    await landedNear(page, FILM_SECONDS * 0.8);
    const after = await page.evaluate(() => window.__loads.filter((l) => l.t > window.__sought));
    const landed = await page.evaluate(() => document.querySelector(".player video").currentTime);
    const warns = await page.evaluate(() => window.__warn.filter((w) => /missing keyframe/.test(w)));
    assert.ok(after.length >= 1, "the seek loaded something");
    const first = after[0];
    assert.ok(first.start <= landed + 0.5 && landed < first.start + 12, `the first load after the seek is the wanted segment (sn ${first.sn} at ${first.start.toFixed(1)} s, landed at ${landed.toFixed(1)} s)`);
    const back = after.filter((l) => l.sn < first.sn);
    assert.deepEqual(back, [], `no going back for an earlier segment: ${JSON.stringify(after.map((l) => [l.sn, l.level]))}`);
    assert.deepEqual(warns, [], "no frame from the old spot reached the new segment");
    await player.advancing(page);
  } finally {
    await line.close();
  }
});

ui.test("a light segment is played as it arrives, not once it is all here", async (ctx) => {
  const { page } = ctx;
  const line = await openSlow(ctx);
  try {
    await player.scrubTo(page, 0.7);
    await landedNear(page, FILM_SECONDS * 0.7);
    const { sn, part } = await page.evaluate(() => { const { sn } = window.__loads.at(-1); return { sn, part: window.__partial[sn] || window.__partial[sn - 1] }; });
    assert.ok(part > 0 && part < 0.6, `${Math.round(part * 100)} % of segment ${sn} was here before any of it was played`);
  } finally {
    await line.close();
  }
});

// [what is told of the segment after the one landed on, how much of it is here (bytes): from, to, is it loaded to its end]
for (const [story, from, to, finished] of [
  ["has only been asked for", 0, 0, false],
  ["has just begun", 1, 45000, false],
  ["is nearly in, and is let finish", -11000, -1, true], // (counted from its end; the line carries 75 bytes a ms)
]) ui.test(`a seek back does not wait for the old spot's segment: it ${story}`, async (ctx) => {
  const { page } = ctx;
  const line = await openSlow(ctx);
  try {
    // forward to 70 %, and from there back to 15 %
    await player.scrubTo(page, 0.7);
    await landedNear(page, FILM_SECONDS * 0.7);
    const landed = await page.evaluate(() => window.__loads.at(-1).sn);
    const old = await seekWhen(page, { after: landed, from, to, sec: FILM_SECONDS * 0.15 });
    await landedNear(page, FILM_SECONDS * 0.15);
    const { waited, done } = await page.evaluate(({ old, want }) => {
      const ask = window.__loads.find((l) => l.t > window.__sought && l.start <= want && want < l.start + 12);
      return { waited: ask ? ask.t - window.__sought : null, done: !!window.__done[old] };
    }, { old, want: FILM_SECONDS * 0.15 });
    assert.ok(waited !== null, "the segment at 15 % was asked for");
    assert.ok(waited < 600, `the wanted segment was asked for ${Math.round(waited)} ms after the seek`);
    assert.equal(done, finished, finished ? "a segment nearly in was thrown away" : "the old spot's segment was loaded to its end");
    await player.advancing(page);
  } finally {
    await line.close();
  }
});

ui.run();
