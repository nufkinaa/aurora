// A far seek fetches only the segment it needs (streaming round 3,
// 2026-11-29 — docs/qa/streaming-round-3/web.md; the patches at the top of
// public/js/vendor/hls.min.js).
//
// With segments played as they arrive (progressive loading), a seek that cut
// a segment's load short left that load's last, half-made frame in hls.js's
// video parser. The next segment (the one the seek wanted) then began with a
// frame from the OLD spot in the film: hls.js saw "a missing keyframe",
// computed its first keyframe hundreds of seconds away, and went back for the
// WHOLE previous segment before asking for the wanted one again — two or
// three segments for every far seek on a real line.
//
// …and a seek BACK let the load for the old spot run to its end before the
// wanted segment was asked for (hls.js cancelled a load only on a seek
// forward): seconds of a thin line spent on a segment nobody will watch.
//
// Here the line is a throttle in front of the test server, slow enough that
// a segment is still arriving when the click lands.
const assert = require("node:assert/strict");
const { suite, player, warmJit, goto, FILM_SECONDS } = require("./helpers");
const throttle = require("../../tools/throttle-proxy");

const ui = suite({ setup: async (srv) => { await warmJit(srv, srv.lib.film2.id); } });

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
