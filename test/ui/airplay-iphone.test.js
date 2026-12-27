// AirPlay from an iPhone, on a private server that requires sign-in, in real
// Chrome given an iPhone's user agent and screen. Chrome plays HLS natively
// (it answers "maybe" for application/vnd.apple.mpegurl, as Safari does), so
// the player takes exactly the iPhone's path: no hls.js, the jit stream in
// fMP4 on the element's own src. WebKit's AirPlay API is stubbed (no Apple
// device in the rig); what a TV fetches is fetched by Node with no cookie
// and no header — all a receiver has.
//
// Matan: "it shows that it's a sound file and not a video" — on a server
// that requires sign-in, iOS handed the TV the session's own address the
// moment AirPlay was picked; the TV was refused it. Now the element is on
// the link's twin of its stream: from its first address where a TV was near
// lately, else as AirPlay is pressed (js/airplay.js).
const assert = require("node:assert/strict");
const { suite, player } = require("./helpers");

const MATAN_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.1 Mobile/15E148 Safari/604.1";
const IPHONE = { width: 430, height: 745 };

// A machine of 4 CPU threads or fewer (a GitHub runner: 4, shared with this
// Chrome) has room for about one automatic encode, and this file needs the
// 'No picture there?' encode while the iPhone's own stream is still held: it
// was told "Server is busy" there. On such a machine the admin's fixed limit
// of 2 (the server's old default) is set, as an admin would; on the home PC
// (12 threads) the budget stays automatic, as before.
const os = require("os");
const SMALL = (typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length) <= 4;
const ui = suite({
  ...(SMALL ? { server: { seed: { "settings.json": { maxEncodes: 2 } } } } : {}),
  setup: async (srv) => {
    const p = await srv.api.createProfile("Pocket");
    await srv.api.post("/api/auth/claim", { profileId: p.id, username: "pocket" }, await srv.api.as(p));
    srv.profiles.viewer = { ...p, username: "pocket" };
  },
});

const setMode = (api, mode) => api.adminPost("/api/admin/auth-mode", { mode });
const WALL_401 = /Failed to load resource.*401/;

// an iPhone: its user agent (the player decides native HLS from it), and
// WebKit's AirPlay surface on the <video>
const asIPhone = (page) => page.addInitScript((ua) => {
  Object.defineProperty(navigator, "userAgent", { get: () => ua });
  window.__air = { wireless: false, picker: 0 };
  window.WebKitPlaybackTargetAvailabilityEvent = function WebKitPlaybackTargetAvailabilityEvent() {};
  Object.defineProperty(HTMLMediaElement.prototype, "webkitCurrentPlaybackTargetIsWireless", {
    configurable: true,
    get() { return window.__air.wireless; },
  });
  HTMLMediaElement.prototype.webkitShowPlaybackTargetPicker = function () { window.__air.picker++; };
}, MATAN_UA);
// What Safari makes of a playlist with subtitles, and Chrome does not: a track of its own per subtitle, by
// the name the playlist gives it, on the element a moment after the film's address (and all it gives a
// TV is the first track that is "showing"). In Safari they go with the address; Chrome keeps what a page
// added for good, so the same ones serve the next playlist, switched off in between.
const safariTracks = (page) => page.addInitScript(() => {
  window.__tv = [];
  const made = new Map();
  document.addEventListener("loadedmetadata", async (e) => {
    const v = e.target;
    window.__tv = [];
    for (const t of made.values()) t.mode = "disabled";
    const src = v.getAttribute("src") || "";
    if (!/\/stream\/airplay\//.test(src)) return;
    const names = [...(await (await fetch(new URL(src).pathname + new URL(src).search)).text()).matchAll(/TYPE=SUBTITLES[^\n]*NAME="([^"]*)"/g)].map((m) => m[1]);
    if (v.getAttribute("src") !== src) return;
    window.__tv = names.map((n) => made.get(n) || made.set(n, v.addTextTrack("subtitles", n, "")).get(n));
    // (its own pick, by the language of the phone: whatever comes first here)
    window.__tv[window.__tv.length - 1].mode = "showing";
  }, true);
});
// Which of the TV's subtitles are on, and what this page's own tracks are doing.
const subsNow = (page) => page.evaluate(() => {
  const els = [...document.querySelectorAll(".player video track")];
  return {
    tv: window.__tv.filter((t) => t.mode === "showing").map((t) => t.label),
    here: els.filter((t) => t.track.mode === "showing").map((t) => t.label),
    handed: els.filter((t) => t.hasAttribute("src")).length,
  };
});
const tvInReach = (page) => page.evaluate(() => {
  const e = new Event("webkitplaybacktargetavailabilitychanged");
  e.availability = "available";
  document.querySelector(".player video").dispatchEvent(e);
});
const wireless = (page, on) => page.evaluate((on) => {
  window.__air.wireless = on;
  document.querySelector(".player video").dispatchEvent(new Event("webkitcurrentplaybacktargetiswirelesschanged"));
}, on);
const srcOf = (page) => page.evaluate(() => document.querySelector(".player video").getAttribute("src") || "");
const bare = async (url) => {
  const r = await fetch(url, { redirect: "manual" });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get("content-type") || "", text: buf.toString("utf8"), bytes: buf.length };
};
// The controls on a phone-sized page (the shared helpers move the pointer
// at x = 500, off this 430-wide screen)
let wakeX = 150;
const wake = async (page) => {
  wakeX = wakeX === 150 ? 170 : 150;
  await page.mouse.move(wakeX, 300);
  await page.waitForFunction(() => { const p = document.querySelector(".player"); return !!p && !p.classList.contains("quiet") && !p.classList.contains("waiting"); });
};
const press = async (page, label) => { await wake(page); await page.click(player.ctrl(label)); };
const uris = (m3u8) => m3u8.split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
// signed in the way a browser is on a closed server: the session cookie
const cookieSignIn = async (srv, context, p) => {
  const login = await fetch(`${srv.url}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: p.username, password: p.password }),
  });
  assert.equal(login.status, 200);
  const sid = /aurora_session=([^;]+)/.exec(login.headers.get("set-cookie"))[1];
  await context.addCookies([{ name: "aurora_session", value: sid, url: srv.url }]);
  return sid;
};
// This page is on 127.0.0.1, which no TV can reach: the server gives its
// home-network address for the link instead (routes/airplay.js), and the
// twin is on that address — which this machine reaches too. The rig answers
// every other address with a 404; that one is let through to the server.
// null (the test is skipped): this machine has no home-network address.
const lanThrough = async (srv, context, sid, id) => {
  const r = await fetch(`${srv.url}/api/airplay/link`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: `aurora_session=${sid}` },
    body: JSON.stringify({ path: `/stream/transcode/${id}/jit/index.m3u8?seg=fmp4` }),
  });
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  if (!body.origin) return null;
  const lan = new URL(body.origin).origin;
  await context.route((url) => url.origin === lan, (route) => route.continue());
  return lan;
};
// what a receiver fetches, through the private server's own address
const viaSrv = (srv, url) => { const u = new URL(url); return `${srv.url}${u.pathname}${u.search}`; };

ui.test("an iPhone on a server that requires sign-in: on the link's twin as AirPlay is pressed, never while a film starts; AirPlay hands the TV that address untouched; 'No picture there?' sends the encode; back after", {
  viewport: IPHONE,
  allow: [WALL_401],
}, async ({ page, context, srv, api, lib, profiles, signIn, t }) => {
  const p = profiles.viewer;
  await signIn(p); // (asked while the server is still open)
  await setMode(api, "closed");
  try {
    const sid = await cookieSignIn(srv, context, p);
    const lan = await lanThrough(srv, context, sid, lib.film2.id);
    if (!lan) return void t.skip("this machine has no home-network address for a TV to reach");
    await asIPhone(page);
    const marks = player.marks(page);
    await player.open(page, srv, lib.film2.id, { min: 1 });
    // the iPhone's own path: native HLS, the jit stream in Apple's fMP4 — no hls.js, no blob
    const plain = await srcOf(page);
    assert.equal(plain, `/stream/transcode/${lib.film2.id}/jit/index.m3u8?seg=fmp4`);
    assert.equal(await page.evaluate(() => !!window.Hls), false, "hls.js never loaded");
    // (and no Web Audio graph on an iPhone: the sound path is the element's own)
    assert.equal(await page.evaluate(() => document.querySelector(".player video").auroraFx.state().built), false);
    // the TV can't fetch that address: the session's own
    assert.equal((await bare(`${srv.url}${plain}`)).status, 401);

    // ---- a TV comes in reach: nothing moves; AirPlay is pressed: the twin ----
    await player.waitClock(page, 3, 40);
    const before = await player.clock(page);
    await tvInReach(page);
    await page.waitForTimeout(1500);
    assert.equal(await srcOf(page), plain, "the film goes on where it is");
    await press(page, "AirPlay");
    assert.equal(await page.evaluate(() => window.__air.picker), 1);
    await page.waitForFunction(() => /\/air\/[^/]+\/stream\/transcode\//.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 10000 });
    const twin = await srcOf(page);
    const tu = new URL(twin);
    assert.equal(tu.origin, lan, "on the address the TV reaches (and this machine too)");
    assert.match(tu.pathname, new RegExp(`^/air/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+/stream/transcode/${lib.film2.id}/jit/index\\.m3u8$`));
    assert.equal(tu.search, "?seg=fmp4", "exactly the stream it was playing");
    await marks.wait((m) => m.name === "airplay" && m.did === "twin", 5000, "the twin's mark");
    // the film goes on, from where it was — no resume card, no restart
    await player.advancing(page, { by: 1, timeout: 20000 });
    const after = await player.clock(page);
    assert.ok(after >= before - 1, `went on from ${before}s, at ${after}s`);
    assert.equal(await page.locator(".player .player-error").count(), 0);
    // what the TV will fetch: no cookie, no header — and it plays
    const media = await bare(viaSrv(srv, twin));
    assert.equal(media.status, 200, media.text);
    assert.match(media.text, /#EXT-X-MAP:URI="init\.mp4/);
    const seg = await bare(viaSrv(srv, new URL(uris(media.text)[1], twin).href));
    assert.equal(seg.status, 200);
    assert.ok(seg.bytes > 1000);

    // ---- AirPlay with a subtitle on (the player put English on by itself):
    // the master that carries it, told what its picture is ----
    assert.deepEqual((await player.state(page)).showing, ["English"]);
    await wireless(page, true);
    await page.waitForFunction(() => /\/stream\/airplay\//.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 10000 });
    const withSub = await srcOf(page);
    assert.equal(new URL(withSub).origin, lan);
    assert.match(new URL(withSub).pathname, new RegExp(`^/air/[^/]+/stream/airplay/${lib.film2.id}/master\.m3u8$`));
    assert.match(new URL(withSub).search, /^\?seg=fmp4&sub=0&s=[\w-]+$/);
    const master = await bare(viaSrv(srv, withSub));
    assert.equal(master.status, 200, master.text);
    const inf = /#EXT-X-STREAM-INF:([^\n]*)/.exec(master.text)[1];
    assert.match(inf, /RESOLUTION=\d+x\d+/, inf);
    assert.match(inf, /CODECS="avc1\.[0-9a-f]{6},mp4a\.40\.2"/, inf);
    assert.match(inf, /SUBTITLES="subs"/, inf);
    assert.match(master.text, /#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English"[^\n]*DEFAULT=YES/);
    await page.locator(".player .player-note", { hasText: "Playing on the TV." }).waitFor({ timeout: 15000 });
    await wireless(page, false);
    // (back where the TV was: the address says where it begins — playstart.js nativeStartUrl)
    await page.waitForFunction(() => /\/air\/[^/]+\/stream\/transcode\/[^?]+\/jit\/index\.m3u8\?seg=fmp4(&start=\d+&until=\d+)?$/.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector(".player video").readyState >= 2, null, { timeout: 15000 });
    await page.evaluate(() => document.querySelector(".player video").play().catch(() => {}));
    await player.advancing(page, { by: 0.5, timeout: 20000 });
    await page.waitForFunction(() => !document.querySelector(".player .note-act"), null, { timeout: 15000 });

    // ---- subtitles off, AirPlay again: nothing on the element changes ----
    await player.pick(page, "Subtitles", "Off");
    const twinNow = await srcOf(page);
    await wireless(page, true);
    const toastAct = page.locator(".player .player-note", { hasText: "Playing on the TV." }).locator(".note-act");
    // (the element was given another address a moment ago: for ten seconds after that Safari's word is
    // taken for its own change — js/airplay.js SETTLE_MS)
    await toastAct.waitFor({ timeout: 15000 });
    assert.equal(await toastAct.textContent(), "No picture there?");
    assert.equal(await srcOf(page), twinNow, "the TV plays the very address the phone played");

    // ---- 'No picture there?': the encode, which every Apple TV decodes ----
    await toastAct.click();
    await page.waitForFunction(() => /v=h264/.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 10000 });
    const simple = await srcOf(page);
    assert.match(new URL(simple).pathname, new RegExp(`^/air/[^/]+/stream/transcode/${lib.film2.id}/jit/index\\.m3u8$`));
    assert.equal(new URL(simple).search, "?v=h264&seg=fmp4");
    const enc = await bare(viaSrv(srv, simple));
    assert.equal(enc.status, 200, enc.text);
    assert.match(enc.text, /#EXTINF/);
    assert.equal(await page.locator(".player .player-error").count(), 0, "no error card while on AirPlay");

    // ---- subtitles chosen here meanwhile: the TV gets them, with the picture it can show; and off again ----
    await player.pick(page, "Subtitles", "English");
    await page.waitForFunction(() => /\/stream\/airplay\//.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 10000 });
    assert.match(new URL(await srcOf(page)).search, /^\?v=h264&seg=fmp4&sub=0&s=[\w-]+$/);
    await player.pick(page, "Subtitles", "Off");
    await page.waitForFunction((s) => document.querySelector(".player video").getAttribute("src").split("/stream/")[1] === s, simple.split("/stream/")[1], { timeout: 10000 });

    // ---- AirPlay ends: the phone's own stream again (its twin), near where the TV was ----
    await wireless(page, false);
    await page.waitForFunction((id) => {
      const s = document.querySelector(".player video").getAttribute("src") || "";
      return s.includes(`/stream/transcode/${id}/jit/index.m3u8?seg=fmp4`) && !/v=h264/.test(s);
    }, lib.film2.id, { timeout: 15000 });
    assert.match(await srcOf(page), /\/air\//, "a later start uses the twin too");
    await page.waitForFunction(() => document.querySelector(".player video").readyState >= 2, null, { timeout: 15000 });
    await page.evaluate(() => document.querySelector(".player video").play().catch(() => {}));
    await player.advancing(page, { by: 0.5, timeout: 20000 });
    assert.equal(await page.locator(".player .player-error").count(), 0);

    // ---- leaving: the goodbye names the link, which is what the server knows this player by ----
    const link = (await srcOf(page)).split("/air/")[1].split("/")[0];
    await page.evaluate(() => {
      navigator.sendBeacon = (to, said) => { if (/\/jit\/bye$/.test(to)) window.__bye = Promise.resolve(said ? said.text() : "{}"); return true; };
      location.hash = "#/";
    });
    await page.waitForFunction(() => !!window.__bye, null, { timeout: 10000 });
    assert.deepEqual(JSON.parse(await page.evaluate(() => window.__bye)), { link });
  } finally {
    await setMode(api, "open");
  }
});

ui.test("an iPhone's twin stops working (its link expired, or the server restarted): a fresh link, the same stream, the same spot", {
  viewport: IPHONE,
  allow: [WALL_401, /Failed to load resource.*\/air\//],
}, async ({ page, context, srv, api, lib, profiles, signIn, t }) => {
  const p = profiles.viewer;
  await signIn(p); // (asked while the server is still open)
  await setMode(api, "closed");
  try {
    const sid = await cookieSignIn(srv, context, p);
    const lan = await lanThrough(srv, context, sid, lib.film2.id);
    if (!lan) return void t.skip("this machine has no home-network address for a TV to reach");
    await asIPhone(page);
    const marks = player.marks(page);
    await player.open(page, srv, lib.film2.id, { min: 1 });
    await tvInReach(page);
    await press(page, "AirPlay");
    await page.waitForFunction(() => /\/air\//.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 10000 });
    const first = await srcOf(page);
    const tok1 = new URL(first).pathname.split("/")[2];
    await player.advancing(page, { by: 1, timeout: 20000 });
    // the link dies the way an expired one does: 401 on everything under it
    await page.route(`**/air/${tok1}/**`, (route) => route.fulfill({ status: 401, contentType: "application/json", body: '{"error":"This AirPlay link has expired","airplay":true}' }));
    const at = await player.clock(page);
    // (Chrome's native player asks for its segments as it goes; the reload makes it ask now)
    await page.evaluate(() => { const v = document.querySelector(".player video"); v.dispatchEvent(new Event("error")); });
    await page.waitForFunction((tok) => {
      const s = document.querySelector(".player video").getAttribute("src") || "";
      return /\/air\//.test(s) && !s.includes(tok);
    }, tok1, { timeout: 10000 });
    const second = await srcOf(page);
    assert.equal(new URL(second).search, new URL(first).search, "the same stream");
    assert.equal(new URL(second).pathname.split("/").slice(3).join("/"), new URL(first).pathname.split("/").slice(3).join("/"));
    await player.advancing(page, { by: 1, timeout: 20000 });
    const now = await player.clock(page);
    assert.ok(now >= at - 2, `the same spot: ${at}s before, ${now}s after`);
    assert.equal(await page.locator(".player .player-error").count(), 0);
    assert.equal(marks.named("airplay").filter((m) => m.did === "twin").length >= 2, true, JSON.stringify(marks.all));
  } finally {
    await setMode(api, "open");
  }
});

ui.test("an iPhone that had a TV near lately starts on the twin, and stays on it; a start that stands still with the film loaded is pressed again by itself", {
  viewport: IPHONE,
  allow: [WALL_401],
}, async ({ page, context, srv, api, lib, profiles, signIn, t }) => {
  const p = profiles.viewer;
  await signIn(p); // (asked while the server is still open)
  await setMode(api, "closed");
  try {
    const sid = await cookieSignIn(srv, context, p);
    const lan = await lanThrough(srv, context, sid, lib.film2.id);
    if (!lan) return void t.skip("this machine has no home-network address for a TV to reach");
    await asIPhone(page);
    // Safari as it was found: play() is answered, and nothing moves until it is asked once more
    await page.addInitScript(() => {
      localStorage.setItem("aurora-airplay-near", String(Date.now()));
      window.__srcs = [];
      const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
      Object.defineProperty(HTMLMediaElement.prototype, "src", { configurable: true, get() { return d.get.call(this); }, set(x) { if (/\/stream\//.test(x)) window.__srcs.push(x); d.set.call(this, x); } });
      const play = HTMLMediaElement.prototype.play;
      let asked = 0;
      HTMLMediaElement.prototype.play = function () { this.autoplay = false; return ++asked === 1 ? new Promise(() => {}) : play.call(this); };
    });
    const marks = player.marks(page);
    await page.goto(`${srv.url}/#/movie/${lib.film2.id}`);
    await page.locator('[data-ui="detail.play"]').waitFor();
    await page.waitForTimeout(2500); // (the page has asked for the link by then)
    await page.locator('[data-ui="detail.play"]').click();
    const kick = await marks.wait((m) => m.name === "start-kick", 15000, "pressed again");
    assert.equal(kick.did, "play");
    await player.advancing(page, { by: 1, timeout: 20000 });
    await tvInReach(page);
    await page.waitForTimeout(1500);
    const srcs = await page.evaluate(() => window.__srcs);
    assert.equal(srcs.length, 1, srcs.join("\n"));
    assert.match(srcs[0], /\/air\/[^/]+\/stream\/transcode\//);
    assert.equal(marks.named("start-kick").length, 1);
  } finally {
    await setMode(api, "open");
  }
});

ui.test("subtitles on a TV: the one chosen on the phone is switched on among the TV's own, and none of the page's are handed to it; back on the phone, the page's own", {
  viewport: IPHONE,
  allow: [WALL_401],
}, async ({ page, context, srv, api, lib, profiles, signIn, t }) => {
  const p = profiles.viewer;
  await signIn(p); // (asked while the server is still open)
  await setMode(api, "closed");
  try {
    const sid = await cookieSignIn(srv, context, p);
    const lan = await lanThrough(srv, context, sid, lib.film2.id);
    if (!lan) return void t.skip("this machine has no home-network address for a TV to reach");
    await asIPhone(page);
    await safariTracks(page);
    const marks = player.marks(page);
    await player.open(page, srv, lib.film2.id, { min: 1 });
    await player.pick(page, "Subtitles", "English");
    await page.waitForFunction(() => document.querySelectorAll(".player video track[src]").length === 1, null, { timeout: 15000 });
    assert.deepEqual(await subsNow(page), { tv: [], here: ["English"], handed: 1 });
    await tvInReach(page);
    await wireless(page, true);
    const settled = (want, words) => page.waitForFunction((want) => {
      const on = (window.__tv || []).filter((t) => t.mode === "showing").map((t) => t.label);
      return document.querySelector(".player video").readyState >= 1 && JSON.stringify(on) === JSON.stringify(want);
    }, want, { timeout: 15000 }).catch(async () => assert.fail(`${words}: ${JSON.stringify(await subsNow(page))}`));

    // the TV's English is on, and the page's own is neither on nor handed over
    await settled(["English"], "English on the TV");
    const said = await marks.wait((m) => m.name === "airplay" && /^subs-/.test(m.did || ""), 10000, "what became of it");
    assert.equal(said.did, "subs-on");
    assert.deepEqual(await subsNow(page), { tv: ["English"], here: [], handed: 0 });

    // another one, chosen on the phone while the TV plays
    await player.pick(page, "Subtitles", "Hebrew");
    await page.waitForFunction(() => /[?&]sub=1&/.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 10000 });
    await settled(["Hebrew"], "Hebrew on the TV");
    await page.waitForTimeout(800); // (and it stays so)
    assert.deepEqual(await subsNow(page), { tv: ["Hebrew"], here: [], handed: 0 });

    // none
    await player.pick(page, "Subtitles", "Off");
    await page.waitForFunction(() => !/\/stream\/airplay\//.test(document.querySelector(".player video").getAttribute("src") || ""), null, { timeout: 10000 });
    assert.deepEqual(await subsNow(page), { tv: [], here: [], handed: 0 });

    // on again, and AirPlay ends: the page's own, with its lines
    await player.pick(page, "Subtitles", "Hebrew");
    await settled(["Hebrew"], "Hebrew on the TV again");
    await wireless(page, false);
    await page.waitForFunction(() => {
      const t = [...document.querySelectorAll(".player video track")].filter((x) => x.track.mode === "showing");
      return t.length === 1 && t[0].label === "Hebrew" && t[0].track.cues && t[0].track.cues.length > 0;
    }, null, { timeout: 25000 });
    assert.equal(await page.locator(".player .player-error").count(), 0);
  } finally {
    await setMode(api, "open");
  }
});

ui.run({ concurrency: 1 });
