// Home's trailer (public/js/quietTrailer.js): a title that is only suggested plays it in its picture
// after a rest, without sound, once. YouTube's window is a small page of our own here that speaks as
// YouTube's does; what it is told is kept, so the test can ask for it.
const assert = require("node:assert/strict");
const { suite, PHONE } = require("./helpers");

const ui = suite();
const ALLOW = [/Failed to load resource.*\/api\/(item|discover|library\/for)\b/, /Failed to load resource.*404/];

const FAKE = `<!doctype html><body style="margin:0;background:#264"><script>
const told = [];
const say = (m) => parent.postMessage(JSON.stringify(m), "*");
let state = 1, at = 0;
addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  told.push(m.func || m.event);
  if (m.func === "pauseVideo") state = 2;
  if (m.func === "playVideo") state = 1;
  say({ event: "infoDelivery", info: { playerState: state, told, currentTime: at, duration: 60 } });
});
setInterval(() => { if (state === 1) at += 0.1; say({ event: "infoDelivery", info: { playerState: state, told, currentTime: at, duration: 60 } }); }, 100);
addEventListener("aurora-end", () => { at = 59.5; });
addEventListener("aurora-at", (e) => { at = e.detail; });
</script>`;

const prepare = async ({ page, lib }, { none = false, only = false, source } = {}) => {
  const st = { asked: 0, films: 0 };
  const card = (x, i) => ({ id: x.id, type: x.seasons ? "show" : "movie", title: x.title, year: x.year, cover: x.cover, backdrop: x.backdrop || x.cover, imdbId: `tt990000${i}` });
  const hero = [lib.film1, lib.film2].map(card);
  const shelf = Array.from({ length: 18 }, (_, i) => ({ id: `fake-${i}`, type: "movie", title: `Shelf title ${i}`, year: 2001, cover: lib.film1.cover }));
  const watching = [{ id: "continue", title: "Continue Watching", items: [{ ...hero[0], progress: { position: 600, duration: 1500 } }] }];
  const body = { hero: none ? hero.slice(0, 1) : only ? [card(lib.film3 || lib.show, 3)] : [card(lib.film3 || lib.show, 3), ...hero], rows: [...watching, ...["recs", "because", "movies"].map((id) => ({ id, title: `Shelf ${id}`, items: shelf.map((x) => ({ ...x, id: `${id}-${x.id}` })) }))] };
  await page.route(/\/api\/home\?/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }));
  await page.route(/\/api\/trailer\?/, (r) => { st.asked++; return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(source || { source: "youtube", ids: ["abcdefghijk"] }) }); });
  await page.route(/^https:\/\/www\.youtube-nocookie\.com\//, (r) => { st.films++; return r.fulfill({ status: 200, contentType: "text/html", body: FAKE }); });
  // (a computer with much to do measures a slow line, and a slow line gets no trailer: "Full quality" is not measured.
  // And what the page heard last of the film's time.)
  await page.addInitScript(() => { try { localStorage.setItem("aurora-data-mode", "full"); } catch {} });
  await page.addInitScript(() => addEventListener("message", (e) => { try { const { info } = JSON.parse(e.data); if (info.currentTime != null) window.filmTime = info.currentTime; } catch {} }));
  return st;
};
const fakeFrame = (page) => page.frames().find((f) => f.url().startsWith("https://www.youtube-nocookie.com"));
const told = (page) => fakeFrame(page).evaluate(() => told);
const plays = (page) => page.waitForSelector(".filmed .hero-film.in", { state: "attached" });
const pictureBack = (page) => page.waitForFunction(() => !document.querySelector(".filmed, .hero-film, .hero-sound"));

ui.test("a suggestion: it plays without sound after a rest, a button turns the sound on, and at the end the picture is back for good", { allow: ALLOW }, async (h) => {
  const { page, goto, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  const st = await prepare(h, { only: true }); // (no other title comes after it, with a film of its own)
  await goto("#/");
  await page.waitForSelector(".hero-shade", { state: "attached" });
  await page.waitForTimeout(2500);
  assert.equal(await page.locator(".filmed").count(), 0, "not before its time");
  await plays(page);
  assert.match(fakeFrame(page).url(), /[?&]mute=1/);
  assert.ok(!(await told(page)).includes("unMute"));

  const button = page.locator(".hero-sound");
  assert.equal(await button.getAttribute("aria-label"), "Sound on");
  await button.click();
  assert.equal(await button.getAttribute("aria-label"), "Sound off");
  await fakeFrame(page).waitForFunction(() => told.includes("unMute"));
  await button.click();
  await fakeFrame(page).waitForFunction(() => told[told.length - 1] === "mute");

  await button.focus();
  await fakeFrame(page).evaluate(() => dispatchEvent(new Event("aurora-end")));
  await pictureBack(page);
  assert.ok(await page.evaluate(() => !!document.activeElement.closest(".hero-do")), "focus stands on the title's own buttons");
  assert.equal(st.films, 1);
});

// How far its trailer is, on the picture's horizon. The film here is 60 s long and ends 1.4 s early.
const LONG = 58.6;
const NEAR = 0.02; // (a second of it, and a little: a busy computer hears and draws late)
const lightAt = (page) => page.evaluate(() => {
  const sun = document.querySelector(".film-light .sun").getBoundingClientRect(), line = document.querySelector(".hero > .horizon:not(.film-light)").getBoundingClientRect();
  const window = document.querySelector(".film-lit > div").getBoundingClientRect(), p = (sun.left - line.left) / line.width;
  return { p, low: (sun.top - line.top) / line.height, reach: (window.right - line.left) / line.width - p, film: globalThis.filmTime };
});
const filmAt = async (page, s) => {
  await fakeFrame(page).evaluate((x) => dispatchEvent(new CustomEvent("aurora-at", { detail: x })), s);
  await page.waitForFunction((x) => window.filmTime >= x && window.filmTime < x + 5, s);
};
// (within a second of the film's time: both go on while they are asked)
const together = (page) => page.waitForFunction((long) => {
  const sun = document.querySelector(".film-light .sun").getBoundingClientRect(), line = document.querySelector(".hero").getBoundingClientRect();
  return Math.abs(((sun.left - line.left) / line.width) * long - window.filmTime) < 1;
}, LONG);

ui.test("while it plays, the horizon is lit as far as the film is: evenly, never back, and gone with the film", { allow: ALLOW }, async (h) => {
  const { page, goto, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  await prepare(h);
  await goto("#/");
  await page.waitForSelector(".hero-shade", { state: "attached" });
  const still = () => page.evaluate(() => [".hero-do", "#app [data-row-id]"].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; }));
  await page.waitForSelector("#app [data-row-id]");
  const before = await still();
  assert.equal(await page.locator(".film-light").count(), 0, "not while the picture is the title's own");
  await plays(page);
  await together(page);
  assert.ok((await lightAt(page)).p < 0.3, "where the film is, and it has only begun");

  await filmAt(page, 20);
  await together(page);
  const third = await lightAt(page);
  assert.ok(third.p > 20 / LONG - NEAR && third.p < third.film / LONG + NEAR, `a third of the way: ${JSON.stringify(third)}`);
  assert.ok(Math.abs(third.low - (2 * third.p - 1) ** 2) < 0.02, `on the line itself: ${JSON.stringify(third)}`);
  assert.ok(Math.abs(third.reach - 0.05) < 0.002, "lit up to the sun, and a breath behind it");
  assert.deepEqual(await still(), before, "the words' buttons and the row beneath stand where they stood");

  // …in any window that has trailers
  const size = page.viewportSize();
  for (const width of [1000, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const on = await lightAt(page);
    assert.ok(on.p > third.p - NEAR / 2 && Math.abs(on.low - (2 * on.p - 1) ** 2) < 0.02 && Math.abs(on.reach - 0.05) < 0.002, `${width} px: ${JSON.stringify(on)}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} px: nothing reaches out of the page`);
  }
  await page.setViewportSize(size);

  // it runs by itself: nothing but transforms, and not a line of JavaScript a frame
  const run = await page.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest(".film-light") && a.effect.getTiming().duration > 1000)
    .map((a) => [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k).filter((x) => !/^(offset|easing|composite|computedOffset)$/.test(x))))].join()));
  assert.deepEqual(run, ["transform", "transform", "transform", "transform"]);
  assert.equal(await page.locator(".film-light").getAttribute("aria-hidden"), "true");

  // the film falls behind (it waited for the line): the light waits for it, and does not go back
  await filmAt(page, 5);
  const seen = [];
  const waits = () => seen.length > 2 && seen[seen.length - 1] - seen[seen.length - 3] < 0.0001;
  while (!waits() && seen.length < 40) { seen.push((await lightAt(page)).p); await page.waitForTimeout(100); }
  assert.ok(waits(), `it waits: ${seen}`);
  assert.ok(seen.every((p, i) => p > Math.max(third.p, ...seen.slice(0, i)) - NEAR / 2), `never back: ${third.p}, ${seen}`);

  await fakeFrame(page).evaluate(() => dispatchEvent(new Event("aurora-end")));
  await page.waitForFunction(() => !document.querySelector(".film-light"));
  assert.equal(await page.locator(".hero > .horizon").count(), 1, "the plain line is left");
});

ui.test("another suggestion: the light goes with its film, and the next one's begins with its own", { allow: ALLOW }, async (h) => {
  const { page, goto, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  await prepare(h);
  await goto("#/");
  await plays(page);
  await filmAt(page, 40);
  await together(page);
  const name = await page.locator(".hero-name").innerText();
  const at = (await lightAt(page)).p;
  await page.evaluate(() => { for (const n of document.querySelectorAll(".hero-film, .film-light")) n.dataset.first = ""; }); // (the next title's come soon after)
  await page.locator('[data-ui="home.hero.more"]').click();
  await page.locator('[data-ui="home.hero.another"]').click();
  await page.waitForFunction((was) => document.querySelector(".hero-name").innerText !== was, name);
  const [left, film] = await page.evaluate(() => { const s = document.querySelector("[data-first] .sun"); return [s && s.getBoundingClientRect().left / document.querySelector(".hero").offsetWidth, window.filmTime]; });
  assert.ok(left == null || (left > at - NEAR / 2 && left < film / LONG + NEAR), `it fades where the film was (from ${at}, the film at ${film / LONG}), and jumps nowhere: ${left}`);
  await page.waitForFunction(() => !document.querySelector("[data-first]"));
  await plays(page);
  await together(page);
  assert.ok((await lightAt(page)).p < 0.3, "the next title's own film");
});

ui.test("a picture that comes late does not take the film away that waits in its place; a window made narrow ends it", { allow: ALLOW }, async (h) => {
  const { page, goto, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  const st = await prepare(h, { only: true });
  let late = 0;
  await page.route(/\/img\//, async (r) => {
    if (!/[?&]w=1\d\d\d\b/.test(r.request().url())) return r.fallback(); // (the large picture alone)
    late++;
    for (const end = Date.now() + 15000; !st.films && Date.now() < end;) await new Promise((ok) => setTimeout(ok, 50));
    await r.fallback();
  });
  await goto("#/");
  await plays(page);
  assert.ok(late, "the picture did wait for the film");
  await page.waitForSelector(".hero-img.in", { state: "attached" });
  await page.waitForTimeout(1000); // (what goes is taken out after 700 ms)
  assert.equal(await page.locator(".filmed .hero-film.in").count(), 1);
  await page.setViewportSize({ width: 700, height: 800 });
  await pictureBack(page);
});

ui.test("down to the shelves ends it; the same title does not begin again", { allow: ALLOW }, async (h) => {
  const { page, goto, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  const st = await prepare(h);
  await goto("#/");
  await plays(page);
  await page.evaluate(() => scrollTo({ top: innerHeight, behavior: "instant" }));
  await pictureBack(page);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(6500);
  assert.equal(st.films, 1);
  assert.equal(await page.locator(".filmed").count(), 0);
});

ui.test("never for what somebody is watching, and never when it is switched off", { allow: ALLOW }, async (h) => {
  const { page, goto, signIn, freshProfile, api } = h;
  const me = await freshProfile();
  await signIn(me);
  const st = await prepare(h, { none: true });
  await goto("#/");
  await page.waitForSelector('[data-row-id="continue"] .card');
  await page.waitForTimeout(6000);
  assert.deepEqual([st.asked, await page.locator(".hero").count()], [0, 0], "nothing to suggest but a title that is being watched");

  await page.unroute(/\/api\/home\?/);
  await prepare(h);
  await goto("#/preferences/watching");
  await page.locator(".set-main .line", { hasText: "Trailers on Home" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll(".set-main .line")].find((l) => /Trailers on Home/.test(l.innerText)).getAttribute("aria-checked") === "false");
  for (const end = Date.now() + 10000; ;) {
    const all = await api.get("/api/profiles");
    if ((all.profiles || all).find((x) => x.id === me.id).prefs?.homeTrailers === false) break;
    assert.ok(Date.now() < end, "the choice is on the profile");
    await new Promise((r) => setTimeout(r, 100));
  }
  await goto("#/");
  await page.waitForSelector(".hero-shade", { state: "attached" });
  await page.waitForTimeout(6000);
  assert.equal(await page.locator(".hero-film").count(), 0, "switched off");
});

const FINGER = { hasTouch: true, isMobile: false };
for (const [name, options] of [["a phone", { viewport: PHONE }], ["a phone on its side", { viewport: { width: 932, height: 430 }, device: FINGER }]]) {
  ui.test(`${name} shows the picture alone`, { ...options, allow: ALLOW }, async (h) => {
    const { page, goto, signIn, freshProfile } = h;
    await signIn(await freshProfile());
    const st = await prepare(h);
    await goto("#/");
    await page.waitForSelector("#app [data-row-id]");
    await page.waitForTimeout(6000);
    assert.equal(st.asked, 0);
  });
}

ui.test("a tablet plays it too, lying and upright: the whole picture, clear of the words, on through a turn; beside another app, as narrow as a phone, it ends", { viewport: { width: 1180, height: 820 }, device: FINGER, allow: ALLOW }, async (h) => {
  const { page, goto, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  const st = await prepare(h, { only: true });
  await goto("#/");
  await plays(page);
  const box = (s) => page.evaluate((x) => { const b = document.querySelector(x).getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; }, s);
  for (const [width, height] of [[1180, 820], [820, 1180], [744, 1133], [1366, 1024]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    const size = `${width} × ${height}`, hero = await box(".hero"), film = await box(".hero-film"), sound = await box(".hero-sound"), buttons = await box(".hero-do"), last = await box(".hero-do > :last-child");
    assert.ok(await page.locator(".filmed .hero-film.in").count(), `${size}: it plays on`);
    assert.ok(Math.abs(film.right - width) < 1 && film.bottom >= hero.bottom - 1 && film.left <= (width < 1000 ? 0.5 : width * 0.23), `${size}: in the picture's place ${JSON.stringify(film)}`);
    assert.ok(sound.right <= width && sound.right - sound.left >= 44 && sound.bottom - sound.top >= 44, `${size}: a finger finds the sound`);
    assert.ok(last.right < sound.left || buttons.top > sound.bottom || buttons.bottom < sound.top, `${size}: the sound lies over no button`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${size}: nothing reaches out of the page`);
  }
  await page.locator(".hero-sound").tap();
  await fakeFrame(page).waitForFunction(() => told.includes("unMute"));
  assert.match(page.url(), /#\/$/, "the picture under the button did not open the title");
  await page.setViewportSize({ width: 507, height: 1024 });
  await pictureBack(page);
  assert.equal(st.films, 1);
});

ui.test("a computer's narrower window plays it as well", { viewport: { width: 900, height: 800 }, allow: ALLOW }, async (h) => {
  const { page, goto, signIn, freshProfile } = h;
  await signIn(await freshProfile());
  await prepare(h, { only: true });
  await goto("#/");
  await plays(page);
  await together(page);
});

ui.test("Apple's list is made small: one picture of each size, the lightest, no larger than its place, with the best stereo", async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/");
  const v = (w, h, bits, host, codec = "avc1.640028", more = "") => `#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=1,BANDWIDTH=${bits},RESOLUTION=${w}x${h},CODECS="${codec},mp4a.40.2"${more},AUDIO="audio-160_${host}"\nv/${host}-${w}-${bits}.m3u8`;
  const a = (rate, host, name, extra) => `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-${rate}_${host}",NAME="${name}",${extra}URI="s/${host}-${rate}-${name}.m3u8"`;
  const text = ["#EXTM3U",
    a(64, "ak", "English", 'DEFAULT=YES,CHANNELS="2",'), a(160, "ak", "French", 'CHANNELS="2",'), a(160, "ak", "English", 'DEFAULT=YES,CHANNELS="2",'), a(384, "ak", "English", 'DEFAULT=YES,CHANNELS="6",'), a(256, "vod", "English", 'DEFAULT=YES,CHANNELS="2",'),
    v(640, 360, 900000, "ak"), v(1280, 720, 4000000, "ak"), v(1280, 720, 3000000, "ak"), v(1920, 1080, 8000000, "ak"), v(1920, 1080, 6000000, "vod"), v(3840, 2160, 20000000, "ak"),
    v(1920, 1080, 5000000, "ak", "hvc1.2.4"), v(1920, 1080, 5500000, "ak", "avc1.640028", ",VIDEO-RANGE=PQ"),
  ].join("\n");
  const lean = (tall) => page.evaluate(async ([t, x]) => (await import("/js/quietTrailer.js")).lean(t, "https://a.example/x/main.m3u8", x), [text, tall]);
  const uris = (s) => s.split("\n").filter((l) => l.startsWith("https"));
  assert.deepEqual(uris(await lean(700)), ["https://a.example/x/v/ak-640-900000.m3u8", "https://a.example/x/v/ak-1280-3000000.m3u8"]);
  const full = await lean(1400);
  assert.deepEqual(uris(full).map((u) => u.split("/").pop()), ["ak-640-900000.m3u8", "ak-1280-3000000.m3u8", "ak-1920-8000000.m3u8"]);
  assert.match(full, /URI="https:\/\/a\.example\/x\/s\/ak-160-English\.m3u8"/);
  assert.equal(await page.evaluate(async () => (await import("/js/quietTrailer.js")).lean("#EXTM3U", "https://a.example/x.m3u8", 700)).catch(() => "threw"), null, "an empty list is no trailer, and no fault");
});

ui.run({ concurrency: 3 });
