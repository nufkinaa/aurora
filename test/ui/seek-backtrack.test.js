// A far seek fetches only the segment it needs (streaming round 3,
// 2026-11-29 — docs/qa/streaming-round-3/web.md; the patch at the top of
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
// Here the line is a throttle in front of the test server, slow enough that
// a segment is still arriving when the click lands.
const assert = require("node:assert/strict");
const { suite, player, warmJit, goto, FILM_SECONDS } = require("./helpers");
const throttle = require("../../tools/throttle-proxy");

const ui = suite({ setup: async (srv) => { await warmJit(srv, srv.lib.film2.id); } });

ui.test("a far seek loads the wanted segment first, never the one before it", async ({ page, srv, signIn, freshProfile, lib }) => {
  // (a 60-s film whose segments are ~6 s and ~100-300 kB: at 600 kbit/s one takes seconds)
  // (the page itself loads at full speed — its code is then in the browser's cache —
  // and the line is made slow before the film is opened)
  const line = await throttle.start({ listen: 0, host: "127.0.0.1", to: srv.port, quiet: true, down: 0, up: 0, latency: 20 });
  const viaLine = { ...srv, url: `http://127.0.0.1:${line.port}` };
  try {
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
    // a segment half in (its first part played as it came, the rest on its way), then the click far ahead
    await page.waitForFunction(() => window.__loads.length >= 2 && Object.keys(window.__partial).some((sn) => Number(sn) > 0 && !window.__done[sn]), null, { timeout: 30000 });
    const at = await page.evaluate(() => performance.now());
    await player.scrubTo(page, 0.8);
    await page.waitForFunction((want) => { const v = document.querySelector(".player video"); return v && Math.abs(v.currentTime - want) < 6 && !v.seeking && v.readyState >= 3; }, FILM_SECONDS * 0.8, { timeout: 45000 });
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

ui.run();
