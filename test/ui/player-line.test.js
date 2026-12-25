// The player when the line or the server lets it down: the film goes on, at the
// spot it was at, without an error card and without stepping down onto an
// encode for nothing. (Each of these froze or restarted a real person's film
// between October and December 2026.) Test Film One plays as the file itself,
// Test Film Two (MKV, AC-3) as the jit stream through hls.js.
const assert = require("node:assert/strict");
const { suite, player, warmJit, FILM_SECONDS } = require("./helpers");

const ui = suite({ setup: async (srv) => { await warmJit(srv, srv.lib.film2.id); } });

const noError = async (page) => assert.equal(await page.locator(".player .error-card, .player-error").count(), 0, "no error card");

// ---------- how a film is opened: as the file, or as its own picture in a stream ----------
// On a line not known to carry the film's busy stretches it opens as its own
// picture copied into the jit stream, so hls.js holds a deep buffer
// (playstart.js fileNeedsBuffer) — and nothing is encoded for it.
const watch = (page, srv) => {
  const asked = [];
  page.on("request", (r) => {
    const u = r.url().replace(srv.url, "");
    if (/\/stream\//.test(u)) asked.push(u);
  });
  return asked;
};

ui.test("a line known to be thin for the film: its own picture as a jit stream, nothing encoded", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile(), { line: 300 });
  const asked = watch(page, srv);
  const marks = player.marks(page);
  await player.open(page, srv, lib.film1.id);
  const path = await marks.wait((m) => m.name === "path", 8000, "the path mark");
  assert.equal(path.path, "jit", "opened as the stream");
  await player.advancing(page, { by: 1, timeout: 20000 });
  const s = await player.state(page);
  assert.ok(/\/jit\/index\.m3u8/.test(s.src) || asked.some((u) => /\/jit\/index\.m3u8/.test(u)), `the single jit playlist (${s.src})`);
  assert.deepEqual(asked.filter((u) => /\/jit\/master\.m3u8/.test(u)), [], "no master playlist: no lighter rendition is offered");
  assert.deepEqual(asked.filter((u) => /[?&]v=h264/.test(u)), [], "no encoded rendition was asked for");
  assert.deepEqual(asked.filter((u) => /\/stream\/video\//.test(u)), [], "the file itself was not opened");
  const d = marks.named("decision").map((m) => m.why || "").join(" | ");
  assert.match(d, /its own picture as a stream/);
});

ui.test("a line not known at all: the same — a first play is the deep-buffered stream", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile(), { line: 0 });
  const marks = player.marks(page);
  await player.open(page, srv, lib.film1.id);
  assert.equal((await marks.wait((m) => m.name === "path", 8000)).path, "jit");
  await player.advancing(page, { by: 1, timeout: 20000 });
});

ui.test("a line known to be fast keeps the file", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile(), { line: 100000 });
  const asked = watch(page, srv);
  const marks = player.marks(page);
  await player.open(page, srv, lib.film1.id);
  assert.equal((await marks.wait((m) => m.name === "path", 8000)).path, "direct");
  await player.advancing(page, { by: 1, timeout: 20000 });
  assert.deepEqual(asked.filter((u) => /\/jit\//.test(u)), [], "no jit stream");
});

ui.test("switched off on this device (aurora-ladder-first = 0): the file, whatever the line", async ({ page, srv, signIn, freshProfile, lib }) => {
  await page.addInitScript(() => { try { localStorage.setItem("aurora-ladder-first", "0"); } catch {} });
  await signIn(await freshProfile(), { line: 300 });
  const marks = player.marks(page);
  await player.open(page, srv, lib.film1.id);
  assert.equal((await marks.wait((m) => m.name === "path", 8000)).path, "direct");
});

// ---------- a thin buffer ----------
// The line watcher reads "under 8 s ahead and not gaining" as a line falling
// behind. With a file the browser decides how much it keeps in hand, and a few
// seconds is normal: on a fast line that is no reason for a step-down. The
// browser's buffer is played here by the page (the element's `buffered`).
const fakeBuffer = (page, lineKbps, { streams = true } = {}) => page.addInitScript(({ kbps, streams }) => {
  if (kbps) try { localStorage.setItem("aurora-line-kbps", JSON.stringify({ kbps, at: Date.now() })); } catch {}
  const real = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "buffered");
  Object.defineProperty(HTMLMediaElement.prototype, "buffered", {
    configurable: true,
    get() {
      const f = window.__fakeBuf;
      if (!f || !this.closest || !this.closest(".player") || (!streams && this.currentSrc.includes("blob:"))) return real.get.call(this);
      const end = f.end0 + (f.rate * (performance.now() - f.t0)) / 1000;
      return { length: 1, start: () => 0, end: () => end };
    },
  });
}, { kbps: lineKbps, streams });
// from now on: 7.5 s ahead, growing at 0.7 s a second
const thinBuffer = (page) => page.evaluate(() => {
  const v = document.querySelector(".player video");
  window.__fakeBuf = { t0: performance.now(), end0: v.currentTime + 7.5, rate: 0.7 };
});

const run = async ({ page, srv, signIn, freshProfile, lib }, lineKbps, path = "direct") => {
  await fakeBuffer(page, lineKbps);
  await signIn(await freshProfile());
  const capped = [];
  page.on("request", (r) => { if (/[?&]v=h264-(480|720)/.test(r.url())) capped.push(r.url().replace(srv.url, "")); });
  const marks = player.marks(page);
  await player.open(page, srv, lib.film1.id, { min: 1 });
  assert.equal((await marks.wait((m) => m.name === "path", 5000)).path, path);
  await page.waitForTimeout(6500); // (the watcher lets a start settle for 6 s)
  await thinBuffer(page);
  await page.waitForTimeout(12000);
  return { capped, downs: marks.named("step-down").concat(marks.all.filter((m) => m.name === "client_switch")) };
};

ui.test("a file played as it is, a browser that keeps only a few seconds in hand, a fast line: no step-down onto an encode", async (ctx) => {
  const { capped, downs } = await run(ctx, 200000);
  assert.deepEqual(capped, [], "the player asked the server for a smaller re-encode");
  assert.deepEqual(downs, []);
  assert.equal(await ctx.page.evaluate(() => document.querySelector(".player video").paused), false);
});

// (a line known to be thin for the file opens it as its own picture in a jit
// stream — playstart.js fileNeedsBuffer — and the same watcher steps that down)
ui.test("…and with the line known to be thin for that file the step-down still comes before the freeze", async (ctx) => {
  const { capped } = await run(ctx, 1, "jit");
  assert.ok(capped.length >= 1, "no smaller re-encode was asked for");
});

// (stepped down onto the encode, and that is refused: its job died, 404. Back
// to the file, once — not the dying encode rebuilt until the error card)
ui.test("stepped down off the file, the encode refused: back to the file, no error card, no second step-down", { allow: [/Failed to load resource.*404/] }, async ({ page, srv, signIn, freshProfile, lib }) => {
  await page.addInitScript(() => { try { localStorage.setItem("aurora-ladder-first", "0"); } catch {} });
  await fakeBuffer(page, null, { streams: false });
  await signIn(await freshProfile(), { line: 1 });
  await page.route(/\/stream\/transcode\/[^/]+\/jit\//, (route) => route.fulfill({ status: 404, body: "no jit for this file" }));
  const segs = [];
  await page.route(/\/stream\/transcode\/[^/]+\/\d+\/seg\d+\.ts/, (route) => {
    segs.push(route.request().url());
    return route.fulfill({ status: 404, body: "Not found" });
  });
  const marks = player.marks(page);
  // (not the other two's film: these pages are one viewer to the server, and
  // a viewer's new stream of a film stops the one before)
  await player.open(page, srv, lib.e1.id, { min: 1 });
  assert.equal((await marks.wait((m) => m.name === "path", 5000)).path, "direct");
  await page.waitForTimeout(6500); // (the watcher lets a start settle for 6 s)
  await thinBuffer(page);
  await marks.wait((m) => m.name === "step-down", 20000, "the step-down");
  const refused = await marks.wait((m) => m.name === "jit-refused", 15000, "the refused encode noticed");
  await page.evaluate(() => { window.__fakeBuf = null; });
  const back = await marks.wait((m) => m.name === "path" && m.path === "direct" && m.ms >= refused.ms, 5000, "back to the file");
  assert.ok(back, "the file again");
  assert.ok(segs.length > 0, "the encode's segments were asked for (and refused)");
  await player.advancing(page, { by: 1, timeout: 15000 });
  await page.waitForTimeout(4000);
  assert.equal(marks.named("step-down").length, 1, "one step-down, not another onto the same refusal");
  await noError(page);
});

// ---------- the server takes a stream back ----------
// (each refused rung leaves the ladder by its own name: read as a level number
// the previous drop had shifted, the second refusal froze a 4K film for 57 s)
ui.test("both encoded rungs refused: each leaves the ladder by name, the copy plays on", { allow: [/Failed to load resource.*404/] }, async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile(), { line: 300 });
  const refused = [];
  // The test films are 360p, so their real ladder is the copy alone: two lighter
  // H.264 rungs are written into its master here (the server would offer them for
  // a taller film), and every request for either is refused below.
  await page.route(/\/jit\/master\.m3u8/, async (route) => {
    const res = await route.fetch();
    const body = await res.text();
    const NL = String.fromCharCode(10);
    const extra = [
      '#EXT-X-STREAM-INF:BANDWIDTH=220000,AVERAGE-BANDWIDTH=180000,RESOLUTION=480x270,CODECS="avc1.64001e,mp4a.40.2"',
      "index.m3u8?v=h264-480",
      '#EXT-X-STREAM-INF:BANDWIDTH=300000,AVERAGE-BANDWIDTH=250000,RESOLUTION=560x316,CODECS="avc1.64001e,mp4a.40.2"',
      "index.m3u8?v=h264-720",
    ].join(NL);
    return route.fulfill({ response: res, body: body.trimEnd() + NL + extra + NL });
  });
  await page.route(/\/stream\/transcode\/[^/]+\/jit\/[^?]+\?(.*&)?v=h264-(480|720)/, (route) => {
    refused.push(/v=(h264-\d+)/.exec(route.request().url())[1]);
    return route.fulfill({ status: 404, body: "This file cannot be re-encoded on the full timeline" });
  });
  const marks = player.marks(page);
  await player.open(page, srv, lib.film2.id, { min: 0.5 });
  await player.advancing(page, { by: 2, timeout: 30000 });
  assert.ok(refused.length > 0, "an encoded rung was asked for (the thin line's start)");
  const dropped = marks.named("ladder-drop").map((m) => m.v);
  for (const v of new Set(refused)) assert.ok(dropped.includes(v), `${v} was refused and left the ladder (dropped: ${dropped.join(", ")})`);
  assert.ok(!dropped.includes("copy"), "the copy stayed");
  assert.equal(marks.named("jit-refused").length, 0, "a refused encoded rung is not the stream refused");
  await noError(page);
});

// (its index turned out not to describe the file: every further segment and
// the playlist answer 404)
ui.test("a jit stream withdrawn mid-film: playback goes on, from where it was, on the offset path", { allow: [/Failed to load resource.*404/] }, async ({ page, srv, signIn, freshProfile, lib, t }) => {
  await signIn(await freshProfile());
  // segments 0 and 1 come through; from segment 2 on the stream is gone
  // (a 60 s film is otherwise in the buffer before anything can fail)
  let jitSegs = 0;
  let refused = 0;
  let firstRefusal = 0;
  let movedAt = 0;
  const offsets = [];
  await page.route(/\/stream\/transcode\/[^/]+\/jit\/seg(\d+)\./, (route) => {
    const k = Number(/seg(\d+)\./.exec(route.request().url())[1]);
    if (k >= 2) { if (!refused) firstRefusal = Date.now(); refused++; return route.fulfill({ status: 404, body: "No usable index in this file" }); }
    jitSegs++;
    return route.continue();
  });
  // …and, as on the server, once the file is declined its playlist is gone too
  await page.route(/\/stream\/transcode\/[^/]+\/jit\/(index|master)\.m3u8/, (route) => (refused ? route.fulfill({ status: 404, body: "No usable index in this file" }) : route.continue()));
  let posAtMove = null;
  page.on("request", (req) => {
    const m = /\/stream\/transcode\/[^/]+\/(\d+)\/index\.m3u8/.exec(req.url());
    if (m) {
      if (!offsets.length) {
        movedAt = Date.now();
        page.evaluate(() => { const v = document.querySelector(".player video"); return v ? v.currentTime : null; }).then((p) => { posAtMove = p; }, () => {});
      }
      offsets.push(Number(m[1]));
    }
  });
  await player.open(page, srv, lib.film2.id, { min: 0.5 });
  assert.ok(jitSegs > 0, "it was playing the jit stream");
  const t0 = Date.now();
  for (;;) {
    if (offsets.length) break;
    if (Date.now() - t0 > 60000) throw new Error(`the player never moved to the offset path (${refused} segments refused)`);
    await page.waitForTimeout(250);
  }
  for (let i = 0; posAtMove == null && i < 20; i++) await page.waitForTimeout(100);
  assert.ok(refused > 0, "the 404s were met");
  t.diagnostic(`moved to the offset path ${movedAt - firstRefusal} ms after the first 404 (${refused} refused), at ${posAtMove}`);
  // (an offset job begins at the whole second two before the picture — startTranscodeAt)
  assert.ok(posAtMove != null && offsets[0] >= Math.floor(posAtMove) - 3, `it went on from the picture (${posAtMove}), not from the start (asked ${offsets[0]})`);
  assert.ok(movedAt - firstRefusal < 8000, `it left the refused stream at once, not after the stall ladder (${movedAt - firstRefusal} ms)`);
  await player.advancing(page, { by: 1, timeout: 30000 });
  await noError(page);
});

// ---------- a connection that goes silent, or away ----------
// (the browser gets no more bytes and nothing says so)
ui.test("a file whose bytes stop coming is opened again at the same spot, with no step down", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  const id = lib.film1.id;
  const meta = await (await fetch(`${srv.url}/stream/video/${id}`, { method: "HEAD" })).headers;
  const total = Number(meta.get("content-length"));
  assert.ok(total > 1e6, `the test film is ${total} bytes`);
  // The first answer carries only the first fifth of the film; the browser's
  // next ask (the rest) is never answered — a connection that died. Once the
  // player has opened the file again, every ask is let through.
  const cut = Math.floor(total / 5);
  let state = "first";
  const asks = [];
  await page.route(new RegExp(`/stream/video/${id}`), async (route) => {
    const range = route.request().headers().range || "";
    asks.push({ t: Date.now(), range, state });
    if (state === "first") {
      state = "cut";
      const r = await route.fetch({ headers: { ...route.request().headers(), range: `bytes=0-${cut - 1}` } });
      const body = await r.body();
      return route.fulfill({ status: 206, headers: { ...r.headers(), "content-range": `bytes 0-${cut - 1}/${total}`, "content-length": String(body.length) }, body });
    }
    if (state === "cut") { state = "hung"; return; } // never answered
    return route.continue();
  });
  const marks = player.marks(page);
  await player.open(page, srv, id, { min: 0.3 });
  const kick = await marks.wait((m) => m.name === "file-kick", 40000, "the file kick");
  // the file asked for again (under a fresh address: the old loader is the dead one)
  for (let i = 0; i < 50 && asks.length < 3; i++) await page.waitForTimeout(100);
  assert.ok(asks.length >= 3, `asks: ${JSON.stringify(asks)}`);
  assert.equal(marks.named("step-down").length, 0, "stepped down onto an encode for a dead connection");
  // and it plays on past where the cut was
  await page.waitForFunction((t) => document.querySelector(".player video").currentTime > t + 3, kick.at || 0, { timeout: 30000 });
  await player.advancing(page);
});

ui.test("a segment that gets no answer is asked for again within seconds, on the same rung", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  // the first ask for the segment twelve seconds in goes unanswered for good (a
  // connection that died under it); every later ask is let through
  const asks = [];
  let dead = null; // its name, off the playlist
  page.on("response", async (r) => {
    if (dead || !/\/jit\/index\.m3u8/.test(r.url())) return;
    let at = 0;
    for (const l of (await r.text().catch(() => "")).split("\n")) {
      const m = /^#EXTINF:([\d.]+)/.exec(l);
      if (m) at += parseFloat(m[1]);
      else if (l && l[0] !== "#" && !dead && at > 12.5) dead = l.replace(/\?.*/, "");
    }
  });
  const mk = player.marks(page);
  await page.route(/\/jit\/seg\d+\.ts/, (route) => {
    if (!dead || !route.request().url().includes(dead)) return route.continue();
    asks.push({ t: Date.now(), url: route.request().url() });
    if (asks.length === 1) return; // never answered
    return route.continue();
  });
  await player.open(page, srv, lib.film2.id, { min: 1 });
  const until = Date.now() + 30000;
  while (asks.length < 2 && Date.now() < until) await page.waitForTimeout(250);
  assert.ok(asks.length >= 2, `the unanswered segment was never asked for again (hls.js's own timeout is 60 s): ${asks.length} ask(s), ${asks.map((a) => a.url.replace(/^.*\/jit\//, "")).join(" ")}`);
  const gap = asks[1].t - asks[0].t;
  assert.ok(gap >= 7000 && gap < 13000, `asked again ${gap} ms after the first ask`);
  const rung = (u) => (/[?&]v=([^&]+)/.exec(u) || [])[1] || "copy";
  assert.equal(rung(asks[1].url), rung(asks[0].url), "the same rendition, not a lighter one");
  // …before the player had to step down for want of it (a lighter rung is an encode)
  assert.equal(mk.named("step-down").length, 0, `stepped down: ${JSON.stringify(mk.named("step-down"))}`);
  // and the film plays through that stretch
  await page.waitForFunction(() => document.querySelector(".player video").currentTime > 25, null, { timeout: 60000 });
  await player.advancing(page);
});

// (offline every ask fails at once and hls.js backs off to 8 s: back online
// it does not wait that out)
ui.test("back online, the stream asks for its next segment at once", { allow: [/ERR_INTERNET_DISCONNECTED/] }, async ({ page, context, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  const segs = [];
  page.on("request", (r) => { if (/\/jit\/seg\d+\.ts/.test(r.url())) segs.push(Date.now()); });
  // (a line, not a LAN: from the fourth segment on each answer takes a second,
  // so hls.js is still fetching when the Wi-Fi goes)
  await page.route(/\/jit\/seg000(0[3-9]|[1-9]\d)\.ts/, async (route) => { await new Promise((r) => setTimeout(r, 1000)); try { await route.continue(); } catch {} });
  const marks = player.marks(page);
  await player.open(page, srv, lib.film2.id, { min: 0.3 });
  // offline while hls.js is still fetching: its next asks fail and it backs off
  await context.setOffline(true);
  await page.waitForTimeout(9000);
  const back = Date.now();
  await context.setOffline(false);
  const until = back + 6000;
  while (!segs.some((t) => t >= back) && Date.now() < until) await page.waitForTimeout(100);
  const first = segs.find((t) => t >= back);
  assert.ok(first, "no segment was asked for in the 6 s after the device came back online");
  assert.ok(first - back < 1500, `the first ask after coming back online was ${first - back} ms later`);
  await marks.wait((m) => m.name === "online", 5000, "the online mark");
  await player.advancing(page);
  // a line that was gone is not a slow one: the picture stays what it was
  await page.waitForTimeout(4000);
  assert.equal(marks.named("step-down").length, 0, JSON.stringify(marks.named("step-down")));
});

// (a proxy's 502 while the server restarts)
ui.test("a save answered 502 is sent again within seconds, and the position lands", { allow: [/status of 502/] }, async ({ page, srv, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  const asks = [];
  let refuse = false; // from the leave on: the first saves are answered 502
  await page.route(/\/api\/profiles\/[^/]+\/progress$/, (route) => {
    if (route.request().method() !== "POST" || !refuse) return route.continue();
    asks.push(Date.now());
    // (leaving saves twice at once: the whole burst is refused, as a restarting server would)
    if (Date.now() - asks[0] < 1500) return route.fulfill({ status: 502, body: "Bad Gateway" });
    return route.continue();
  });
  await goto("#/movies");
  await player.open(page, srv, lib.film1.id);
  await player.scrubTo(page, 0.5);
  await page.waitForFunction((want) => Math.abs(document.querySelector(".player video").currentTime - want) < 3, FILM_SECONDS / 2);
  await player.advancing(page, { by: 1 });
  // leaving saves: the first answer is the 502
  refuse = true;
  await player.press(page, "Back");
  await page.waitForSelector(".player", { state: "detached" });
  const until = Date.now() + 15000;
  const later = () => asks.filter((t) => t - asks[0] >= 1500);
  while (!later().length && Date.now() < until) await page.waitForTimeout(250);
  assert.ok(later().length >= 1, `asked ${asks.length} time(s), all in the refused burst: the save was never sent again`);
  assert.ok(later()[0] - asks[0] < 9000, `sent again ${later()[0] - asks[0]} ms later`);
  const saved = (await api.state(me)).progress[lib.film1.id];
  assert.ok(saved && saved.position > 10, `the position reached the server (${saved && saved.position})`);
});

ui.run({ concurrency: 3 });
