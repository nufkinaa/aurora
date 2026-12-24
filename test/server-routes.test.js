// Five routes on one real (private) server: the Calendar, Home's remark, the
// Clipwave Media Server API, a device's capability report and an AirPlay link; then the
// limits on requests. What they have in common is the wall in front of them and the
// made library; the rules themselves are in calendar.test.js, remarks.test.js and playpath.test.js.
// The library is made with ffmpeg: without it this is skipped.
"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { start, certificatesSeed, IDS } = require("../scripts/ui-test-server");
const { makeApi } = require("./ui/helpers");
const cal = require("./ui/support/calendar-seed");
const { skip } = require("./support/media");
const until = require("./support/until");

let srv, api;
before(async () => {
  if (skip) return;
  srv = await start({ seed: { ...cal.seed(), "cache/certificates.json": certificatesSeed({ film1: 0, film2: 18, show: 7 }) } });
  api = makeApi(srv);
}, { timeout: 60000 });
after(() => srv && srv.stop());

// ---------- the Calendar ----------
// (the instance has no way out, so the source provider "doesn't answer":
// nothing is ever downloaded here)
test("the calendar", { skip }, async (t) => {
  const lib = await api.library();
  const show = lib.shows.find((s) => s.title === "Test Show");
  const dana = await api.createProfile("Dana", { open: true });
  await cal.fill(api, dana, show.id);
  const all = (r) => [...r.upcoming, ...r.recent].flatMap((d) => d.items);

  await t.test("one person's releases, by day, with the words every app prints", async () => {
    const r = await api.get(`/api/profiles/${dana.id}/calendar?locale=en-GB`);
    assert.equal(r.today, cal.todayKey());
    assert.equal(r.counts.titles, 5);
    assert.equal(r.pending, 0);
    assert.equal(r.empty.pending, null);
    const up = r.upcoming.map((d) => [d.label, d.items.map((i) => `${i.title}: ${i.what}${i.detail ? ` (${i.detail})` : ""}`)]);
    assert.deepEqual(up[0], ["Tomorrow", ["Night Harbour: New episode (S1 E5 · The Lighthouse)"]]);
    assert.deepEqual(up[1][1], ["Test Show: Season 2 premiere (S2 E1 · Back Again)"]);
    assert.deepEqual(up[2][1], ["Quiet Fields: Season 2 premiere (S2 E1–E8 · 8 episodes)"]);
    assert.deepEqual(up[3][1], ["Glass Orchard: In cinemas"]);
    assert.deepEqual(up[4][1], ["Glass Orchard: Out to stream or buy"]);
    const recent = r.recent.map((d) => [d.label, d.items.map((i) => i.title)]);
    assert.deepEqual(recent[0], ["Yesterday", ["Night Harbour"]]);
    assert.deepEqual(recent.map((d) => d[1][0]), ["Night Harbour", "Test Show", "Paper Moons", "Night Harbour"]); // (E3, 8 days ago)
    const byKey = Object.fromEntries(all(r).map((i) => [i.key, i]));
    // the library's episodes: on the server, Play, no Save
    const owned = byKey[`${cal.IDS.show}:1:1`];
    assert.equal(owned.state, "have");
    assert.equal(owned.badge, "On the server");
    assert.equal(owned.canSave, false);
    assert.ok(owned.play && owned.play.id && owned.play.showId === show.id);
    assert.equal(owned.item.id, show.id, "a card of a library show opens the library page");
    assert.equal(owned.why, "In My List");
    // aired, not on the server: Save & watch
    const harbour = byKey[`${cal.IDS.harbour}:1:4`];
    assert.equal(harbour.canSave, true);
    assert.deepEqual(harbour.save, { imdbId: cal.IDS.harbour, type: "show", season: 1, episode: 4 });
    assert.equal(harbour.item.source, "stream");
    assert.equal(byKey[`${cal.IDS.harbour}:1:5`].canSave, false, "tomorrow's is not out yet");
    assert.equal(byKey[`${cal.IDS.fields}:2:1`].why, "In My List");
    assert.equal(byKey[`${cal.IDS.moons}:home`].canSave, true);
    assert.equal(byKey[`${cal.IDS.moons}:cinema`], undefined, "60 days ago is outside the window");
    assert.equal(byKey[`${cal.IDS.orchard}:cinema`].canSave, false, "a film in cinemas has nothing to save");
  });

  await t.test("the day names follow the asking device's locale", async () => {
    const us = await api.get(`/api/profiles/${dana.id}/calendar?locale=en-US`);
    const gb = await api.get(`/api/profiles/${dana.id}/calendar?locale=en-GB`);
    const farUs = us.upcoming.find((d) => !d.date);
    const farGb = gb.upcoming.find((d) => !d.date);
    assert.ok(farUs && farGb);
    assert.notEqual(farUs.label, farGb.label); // "Fri, Nov 27" / "Fri 27 Nov"
    const junk = await api.get(`/api/profiles/${dana.id}/calendar?locale=${encodeURIComponent("<b>")}`);
    assert.equal(junk.locale, "en-GB");
  });

  await t.test("an older app (TV 5.9.1 / phone 1.1.1) asks as it always did and gets what it always got", async () => {
    // the request those apps make: ?locale= only, no zone
    const r = await api.get(`/api/profiles/${dana.id}/calendar?locale=en-GB`);
    // every field tv-native/src/calendar.ts typed in 5.9.1, with its old shape
    for (const k of ["tz", "locale", "today", "upcoming", "recent", "counts", "pending", "empty"]) assert.ok(k in r, k);
    assert.deepEqual(Object.keys(r.counts).sort(), ["recent", "titles", "upcoming"]);
    for (const k of ["noTitles", "upcoming", "recent", "pending"]) assert.ok(k in r.empty, k);
    for (const d of [...r.upcoming, ...r.recent]) assert.deepEqual(Object.keys(d).sort(), ["date", "day", "items", "label"]);
    assert.equal(r.tz, Intl.DateTimeFormat().resolvedOptions().timeZone, "no zone asked: the household's");
    // the same 60/14-day lists as before the month grid (Paper Moons' cinema date, 60 days ago, stays out)
    assert.equal(r.counts.upcoming, 5);
    assert.equal(r.counts.recent, 4);
    assert.ok(r.upcoming.every((d) => d.day >= r.today) && r.recent.every((d) => d.day < r.today));
    // …and not the month's days, which it would download and never read
    assert.ok(!("grid" in r) && !("next" in r), "no grid for an app that did not ask");
  });

  await t.test("?grid=1 adds the month grid and next up beside the same two lists", async () => {
    const old = await api.get(`/api/profiles/${dana.id}/calendar?locale=en-GB`);
    const r = await api.get(`/api/profiles/${dana.id}/calendar?grid=1&locale=en-GB`);
    assert.deepEqual(r.upcoming, old.upcoming);
    assert.deepEqual(r.recent, old.recent);
    assert.deepEqual(r.counts, old.counts);
    assert.ok(r.grid && r.grid.byDay[r.today], "the grid has today");
    assert.equal(r.grid.byDay[r.today].label, "Today");
    const onGrid = Object.values(r.grid.byDay).flatMap((d) => d.items.map((i) => i.key));
    for (const d of [...r.upcoming, ...r.recent]) for (const i of d.items) assert.ok(onGrid.includes(i.key), i.key);
    assert.equal(r.next.title, "Night Harbour");
    assert.equal(r.next.when, "Tomorrow");
    assert.equal(r.empty.month, "Nothing out this month.");
    assert.equal(r.empty.day, "Nothing out on this day.");
  });

  await t.test("?tz= makes the days the asking device's; a zone that is not one is the household's", async () => {
    const east = await api.get(`/api/profiles/${dana.id}/calendar?grid=1&locale=en-US&tz=${encodeURIComponent("Pacific/Kiritimati")}`);
    assert.equal(east.tz, "Pacific/Kiritimati");
    assert.equal(east.grid.weekStart, 0, "an American device starts its week on Sunday");
    // a zone is known by its standard name, however it was spelled
    const odd = await api.get(`/api/profiles/${dana.id}/calendar?tz=${encodeURIComponent("pAcIfIc/kIrItImAtI")}`);
    assert.equal(odd.tz, "Pacific/Kiritimati");
    const junk = await api.get(`/api/profiles/${dana.id}/calendar?tz=${encodeURIComponent("Mars/Base")}`);
    assert.equal(junk.tz, Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  await t.test("guarded like the profile's own data", async () => {
    const ben = await api.createProfile("Ben"); // has a password
    assert.equal((await api.call("GET", `/api/profiles/${ben.id}/calendar`)).status, 401);
    assert.equal((await api.call("GET", `/api/profiles/${ben.id}/calendar`, undefined, await api.as(ben))).status, 200);
    assert.equal((await api.call("GET", "/api/profiles/nobody/calendar")).status, 404);
    assert.equal((await api.call("POST", `/api/profiles/${ben.id}/calendar/save`, { imdbId: cal.IDS.moons, type: "movie" })).status, 401);
  });

  await t.test("nothing in the list: the calendar says how to fill it", async () => {
    const eve = await api.createProfile("Eve", { open: true });
    const r = await api.get(`/api/profiles/${eve.id}/calendar`);
    assert.deepEqual([r.upcoming, r.recent, r.counts.titles], [[], [], 0]);
    assert.match(r.empty.noTitles, /^What is in your list, the shows you watch/);
  });

  await t.test("Save & watch: a bad request is refused; with no source provider it says so and starts nothing", async () => {
    const bad = await api.call("POST", `/api/profiles/${dana.id}/calendar/save`, { imdbId: "nope", type: "movie" });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.line, "That title couldn't be found.");
    const noEp = await api.call("POST", `/api/profiles/${dana.id}/calendar/save`, { imdbId: cal.IDS.harbour, type: "show" });
    assert.equal(noEp.status, 400);
    // the library's own episode: already there, nothing asked of anyone
    const have = await api.post(`/api/profiles/${dana.id}/calendar/save`, { imdbId: cal.IDS.show, type: "show", season: 1, episode: 2 });
    assert.deepEqual([have.ok, have.state, have.line], [true, "have", "Already on the server"]);
    const r = await api.post(`/api/profiles/${dana.id}/calendar/save`, { imdbId: cal.IDS.harbour, type: "show", season: 1, episode: 4 });
    assert.equal(r.ok, false);
    assert.ok(["sources", "none"].includes(r.why), r.why);
    assert.ok(r.line && r.line.length > 10);
    const jobs = await api.get("/api/downloads");
    assert.equal(jobs.length, 0, "nothing was queued");
  });

  await t.test("a kids profile sees only what it may", async () => {
    const kid = await api.createProfile("Noa", { open: true, kids: { maxAge: 7 } });
    await cal.fill(api, kid, show.id).catch(() => {}); // (some adds may be refused for a kids profile — fine)
    const r = await api.get(`/api/profiles/${kid.id}/calendar?grid=1`, { "X-Profile": kid.id });
    // Test Show is rated 7 (allowed); the catalogue titles have no rating: hidden
    const titles = new Set(all(r).map((i) => i.title));
    assert.ok(!titles.has("Night Harbour") && !titles.has("Paper Moons"), [...titles].join(", "));
    const onGrid = new Set(Object.values(r.grid.byDay).flatMap((d) => d.items.map((i) => i.title)));
    assert.ok(!onGrid.has("Night Harbour") && !onGrid.has("Paper Moons"), [...onGrid].join(", "));
    assert.ok(!r.next || !["Night Harbour", "Quiet Fields", "Glass Orchard"].includes(r.next.title), "next up is a title it may see");
    const no = await api.call("POST", `/api/profiles/${kid.id}/calendar/save`, { imdbId: cal.IDS.moons, type: "movie" }, { "X-Profile": kid.id });
    assert.equal(no.status, 403);
  });
});

// ---------- Home's remark ----------
test("Home's remark", { skip }, async (t) => {
  const dana = await api.createProfile("Rita");
  const eli = await api.createProfile("Eli");
  const noa = await api.createProfile("Nia", { open: true, kids: { maxAge: 7 } });
  const asDana = await api.as(dana);
  const asEli = await api.as(eli);
  const q = "?tzo=-120&tz=Asia%2FJerusalem";

  await t.test("the gate: no token, another profile's token, no such profile", async () => {
    assert.equal((await api.call("GET", `/api/profiles/${dana.id}/remark${q}`)).status, 401);
    assert.equal((await api.call("GET", `/api/profiles/${dana.id}/remark${q}`, undefined, asEli)).status, 401);
    assert.equal((await api.call("GET", `/api/profiles/nope00000000/remark${q}`, undefined, asDana)).status, 404);
  });

  await t.test("the answer: { id, text, kind }, a line that fits, held on the next visit", async () => {
    const r = await api.call("GET", `/api/profiles/${dana.id}/remark${q}&seen=em-1,zz-9,ex-2`, undefined, asDana);
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body).sort(), ["id", "kind", "text"]);
    assert.match(r.body.id, /^[a-z]+\d?-\d+$/);
    assert.ok(r.body.text.length > 0 && r.body.text.length <= 64, r.body.text);
    assert.ok(!["em-1", "ex-2"].includes(r.body.id), "an id the app says it saw is not said again");
    const again = await api.get(`/api/profiles/${dana.id}/remark${q}`, asDana);
    assert.deepEqual(again, r.body, "the same line within ten minutes");
    // a brand-new profile: nothing watched — Aurora says so, or speaks to the hour
    assert.ok(!r.body.kind.startsWith("kids-") && !r.body.kind.startsWith("roast-"));
  });

  await t.test("a kids profile is only ever spoken to kindly", async () => {
    const r = await api.get(`/api/profiles/${noa.id}/remark${q}`);
    assert.match(r.kind, /^kids-/);
  });

  await t.test("Wrapped of someone with nothing watched stays empty (no roasts invented)", async () => {
    const w = await api.get(`/api/profiles/${dana.id}/wrapped`, asDana);
    assert.equal(w.empty, true);
    assert.equal(w.roasts, undefined);
  });
});

// ---------- Clipwave: the clip-making app reads the library with a key ----------
test("the Clipwave API", { skip }, async (t) => {
  const B = `${srv.url}/clipwave/v1`;
  let key = null;
  let keyId = null;
  const H = () => ({ Authorization: `Bearer ${key}` });
  const get = async (p, headers = H()) => {
    const r = await fetch(B + p, { headers });
    const type = r.headers.get("content-type") || "";
    const body = type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer());
    return { status: r.status, headers: r.headers, body };
  };
  await t.test("no key, a wrong key, the admin password: 401 with the error shape", async () => {
    for (const headers of [{}, { Authorization: "Bearer cw_nope" }, { Authorization: `Bearer ${srv.adminPassword}` }, { "X-Admin-Password": srv.adminPassword }]) {
      const r = await get("/ping", headers);
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, "unauthorized");
      assert.ok(r.body.error.message);
    }
  });

  await t.test("only the admin makes, lists and removes keys; a key is shown once and never stored", async () => {
    assert.equal((await api.call("POST", "/api/admin/clipwave/tokens", { name: "x" })).status, 403);
    assert.equal((await api.call("GET", "/api/admin/clipwave/tokens")).status, 403);
    const made = await api.adminPost("/api/admin/clipwave/tokens", { name: "Laptop" });
    assert.match(made.token, /^cw_[A-Za-z0-9_-]{40,}$/);
    key = made.token;
    keyId = made.entry.id;
    const list = await api.adminGet("/api/admin/clipwave/tokens");
    assert.equal(list.path, "/clipwave");
    assert.equal(list.tokens.length, 1);
    assert.equal(list.tokens[0].name, "Laptop");
    assert.equal(list.tokens[0].start, key.slice(0, 7));
    assert.ok(!JSON.stringify(list).includes(key), "the list never carries the key");
    const file = require("fs").readFileSync(path.join(srv.dataDir, "clipwave-tokens.json"), "utf-8");
    assert.ok(!file.includes(key), "only its digest is kept");
  });

  await t.test("ping: name, version, the optional endpoints", async () => {
    const r = await get("/ping");
    assert.equal(r.status, 200);
    assert.equal(r.body.apiVersion, 1);
    assert.match(r.body.serverVersion, /^\d+\.\d+\.\d+/);
    assert.ok(r.body.capabilities.includes("clip"));
    assert.equal(r.headers.get("cache-control"), "private, no-store");
    const used = (await api.adminGet("/api/admin/clipwave/tokens")).tokens[0];
    assert.ok(used.lastUsedAt, "last used is noted");
  });

  let film1 = null;
  let film2 = null;
  let show = null;
  await t.test("search: case and accents, years, type filters, SxxEyy", async () => {
    let r = await get(`/search?q=${encodeURIComponent("TÉST fílm one")}`);
    assert.equal(r.status, 200);
    film1 = r.body.items.find((i) => i.title === "Test Film One");
    assert.ok(film1, JSON.stringify(r.body));
    assert.equal(r.body.items[0].id, film1.id, "the exact title comes first");
    assert.equal(film1.type, "movie");
    assert.equal(film1.year, 2020);
    assert.ok(film1.durationS > 0);
    assert.equal(film1.posterPath, `/v1/items/${film1.id}/poster`);
    assert.equal(film1.showId, null);
    assert.ok(!("video" in film1) && !("subtitles" in film1), "a summary has no file facts");
    r = await get("/search?q=test%202021&type=movie");
    film2 = r.body.items[0];
    assert.equal(film2.title, "Test Film Two");
    r = await get("/search?q=test%20show&type=show");
    assert.equal(r.body.total, 1);
    show = r.body.items[0];
    assert.equal(show.type, "show");
    assert.equal(show.durationS, null);
    assert.equal(show.seasonCount, 1);
    assert.equal(show.episodeCount, 3);
    r = await get("/search?q=test%20show%20s01e02&type=episode");
    assert.equal(r.body.total, 1);
    assert.equal(r.body.items[0].type, "episode");
    assert.equal(r.body.items[0].season, 1);
    assert.equal(r.body.items[0].episode, 2);
    assert.equal(r.body.items[0].showId, show.id);
    r = await get("/search?q=test%20show&type=episode&limit=2");
    assert.equal(r.body.total, 3);
    assert.equal(r.body.items.length, 2);
    r = await get("/search?q=test&limit=1&offset=1");
    assert.equal(r.body.items.length, 1);
    assert.equal((await get("/search?q=zzzz-nothing")).body.total, 0);
    assert.equal((await get("/search?q=x&type=album")).status, 400);
    assert.equal((await get("/search")).body.error.code, "bad_request");
  });

  await t.test("library: films and shows, sorted and paged", async () => {
    let r = await get("/library?type=movie&sort=title&order=asc");
    assert.ok(r.body.total >= 2);
    const titles = r.body.items.map((i) => i.title);
    assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })));
    assert.ok(r.body.items.every((i) => i.type === "movie"));
    r = await get("/library?type=show");
    assert.ok(r.body.items.every((i) => i.type === "show"));
    r = await get("/library?sort=year&order=desc&limit=1");
    assert.equal(r.body.items.length, 1);
    assert.ok(r.body.total >= 3);
    assert.equal((await get("/library?sort=rating")).status, 400);
  });

  let ep2 = null;
  await t.test("a show's episodes, all or one season", async () => {
    let r = await get(`/shows/${show.id}/episodes`);
    assert.equal(r.body.total, 3);
    assert.deepEqual(r.body.items.map((e) => e.episode), [1, 2, 3]);
    ep2 = r.body.items[1];
    assert.equal(ep2.showTitle, "Test Show");
    r = await get(`/shows/${show.id}/episodes?season=2`);
    assert.equal(r.body.total, 0);
    assert.equal((await get(`/shows/${film1.id}/episodes`)).status, 404);
    assert.equal((await get("/shows/nope/episodes")).body.error.code, "not_found");
  });

  await t.test("an item in full: file facts, audio tracks, subtitles; a show is not an item", async () => {
    let r = await get(`/items/${film2.id}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.video.container, "mkv");
    assert.equal(r.body.video.codec, "h264");
    assert.ok(r.body.video.width > 0 && r.body.video.height > 0 && r.body.video.sizeBytes > 0);
    assert.equal(r.body.video.fileName, "Test Film Two (2021).mkv");
    assert.deepEqual(r.body.audioTracks.map((a) => [a.index, a.language, a.default]), [[0, "en", true], [1, "he", false]]);
    assert.ok(r.body.audioTracks.every((a) => a.codec === "ac3"));
    const emb = r.body.subtitles.filter((s) => s.source === "embedded");
    assert.deepEqual(emb.map((s) => s.id).sort(), ["e_0", "e_1"]);
    assert.ok(emb.every((s) => s.format === "srt"));
    assert.deepEqual(r.body.chapters, []);
    assert.ok("overview" in r.body);
    r = await get(`/items/${film1.id}`);
    const ext = r.body.subtitles.filter((s) => s.source === "external");
    assert.equal(ext.length, 2);
    assert.ok(ext.every((s) => /^x_[A-Za-z0-9_-]+$/.test(s.id) && s.format === "srt"));
    assert.deepEqual(ext.map((s) => s.language).sort(), ["en", "he"]);
    r = await get(`/items/${ep2.id}`);
    assert.equal(r.body.type, "episode");
    assert.equal(r.body.episode, 2);
    assert.equal(r.body.video.container, "mp4");
    assert.equal((await get(`/items/${show.id}`)).status, 400);
    assert.equal((await get("/items/nope")).status, 404);
  });

  await t.test("subtitles: SRT, from a sidecar and from the file's own track", async () => {
    const item = (await get(`/items/${film1.id}`)).body;
    const en = item.subtitles.find((s) => s.language === "en");
    let r = await get(`/items/${film1.id}/subtitles/${en.id}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /^application\/x-subrip; charset=utf-8/);
    const srt = r.body.toString("utf-8");
    assert.match(srt, /^1\n\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}\n/);
    assert.match(srt, /EN/);
    r = await get(`/items/${film2.id}/subtitles/e_1`);
    assert.equal(r.status, 200);
    assert.match(r.body.toString("utf-8"), /HE/);
    assert.equal((await get(`/items/${film1.id}/subtitles/e_9`)).status, 404);
  });

  await t.test("the file: Range → 206, no Range → 200, past the end → 416", async () => {
    const size = (await get(`/items/${film1.id}`)).body.video.sizeBytes;
    let r = await get(`/items/${film1.id}/file`, { ...H(), Range: "bytes=0-1023" });
    assert.equal(r.status, 206);
    assert.equal(r.body.length, 1024);
    assert.equal(r.headers.get("content-range"), `bytes 0-1023/${size}`);
    assert.equal(r.headers.get("accept-ranges"), "bytes");
    assert.equal(r.headers.get("content-type"), "video/mp4");
    assert.ok(r.headers.get("etag") && r.headers.get("last-modified"));
    assert.equal(r.body.subarray(4, 8).toString("latin1"), "ftyp", "the file as it is on disk");
    r = await get(`/items/${film1.id}/file`, { ...H(), Range: `bytes=${size - 10}-` });
    assert.equal(r.status, 206);
    assert.equal(r.body.length, 10);
    r = await get(`/items/${film1.id}/file`);
    assert.equal(r.status, 200);
    assert.equal(r.body.length, size);
    r = await get(`/items/${film1.id}/file`, { ...H(), Range: `bytes=${size + 5}-` });
    assert.equal(r.status, 416);
    assert.equal(r.body.error.code, "range_not_satisfiable");
    assert.equal(r.headers.get("content-range"), `bytes */${size}`);
    r = await get(`/items/${film2.id}/file`, { ...H(), Range: "bytes=0-3" });
    assert.equal(r.headers.get("content-type"), "video/x-matroska");
    assert.equal((await get(`/items/${show.id}/file`)).status, 404);
  });

  await t.test("the poster, whole or scaled", async () => {
    let r = await get(`/items/${film1.id}/poster`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /^image\/(jpeg|png|webp)/);
    assert.ok(r.body.length > 100);
    r = await get(`/items/${film1.id}/poster?w=120`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /^image\/(jpeg|png|webp)/);
    r = await get(`/items/${ep2.id}/poster`);
    assert.equal(r.status, 200, "an episode shows its show's poster");
  });

  await t.test("clip: an MP4 of the part asked for; too long or backwards is refused", async () => {
    let r = await get(`/items/${film2.id}/clip?start=1&end=4&audioTrack=1`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "video/mp4");
    assert.ok(r.body.length > 1000);
    assert.equal(r.body.subarray(4, 8).toString("latin1"), "ftyp");
    assert.equal((await get(`/items/${film2.id}/clip?start=0&end=601`)).status, 400);
    assert.equal((await get(`/items/${film2.id}/clip?start=5&end=2`)).status, 400);
    assert.equal((await get(`/items/${film2.id}/clip?start=1&end=2&audioTrack=7`)).body.error.code, "bad_request");
  });

  await t.test("audio: the whole track as Ogg Opus (when this ffmpeg can)", async () => {
    const caps = (await get("/ping")).body.capabilities;
    if (!caps.includes("audio")) return t.diagnostic("this ffmpeg has no libopus: audio not offered");
    const r = await get(`/items/${film1.id}/audio`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "audio/ogg");
    assert.equal(r.body.subarray(0, 4).toString("latin1"), "OggS");
  });

  await t.test("anything else under /clipwave: 404 in the same shape; a removed key stops at once", async () => {
    const r = await get("/nothing-here");
    assert.equal(r.status, 404);
    assert.equal(r.body.error.code, "not_found");
    assert.equal((await api.call("DELETE", `/api/admin/clipwave/tokens/${keyId}`)).status, 403);
    assert.equal((await api.call("DELETE", `/api/admin/clipwave/tokens/${keyId}`, undefined, api.admin)).status, 200);
    assert.equal((await get("/ping")).status, 401);
    assert.equal((await api.call("DELETE", `/api/admin/clipwave/tokens/${keyId}`, undefined, api.admin)).status, 404);
  });
});

// ---------- what a device can play ----------
const call = async (srv, method, url, body, headers = {}) => {
  const res = await fetch(srv.url + url, {
    method,
    headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
};

// the realistic Mi TV / Amlogic report (tv-native/src/avCaps.ts builds the real one)
const MITV = {
  client: "tv", model: "MiTV-AFMU0", sdk: 34,
  video: { h264: { profiles: ["baseline", "main", "high"], maxW: 3840, maxH: 2160 }, hevc: { profiles: ["main", "main10"], maxW: 3840, maxH: 2160 }, vp9: { profiles: ["0", "2"] } },
  hdr: ["hdr10", "hlg"],
  audio: { decode: ["aac", "ac3", "eac3", "mp3", "opus", "flac"], passthrough: ["ac3", "eac3", "eac3-joc"], maxChannels: 8 },
  containers: { mp4: true, mkv: true, webm: true, ts: true },
  display: { w: 1920, h: 1080, hz: 60, modes: [[1920, 1080, 60], [1920, 1080, 24]] },
};
const CHROME = {
  client: "web",
  video: { h264: { profiles: ["baseline", "main", "high"] }, vp9: { profiles: ["0", "2"] }, av1: { profiles: ["main"] } },
  audio: { decode: ["aac", "mp3", "opus", "flac", "vorbis"], passthrough: [] },
  containers: { mp4: ["h264", "vp9", "av1"], mkv: ["h264", "vp9", "av1"], webm: ["vp9", "av1"] },
};

test("POST /api/caps → an id; /api/item?caps= carries how the title plays on that device", { skip }, async () => {
  // a report → its id (the same report, the same id)
  const a = await call(srv, "POST", "/api/caps", MITV);
  assert.equal(a.status, 200);
  assert.match(a.body.id, /^[0-9a-f]{16}$/);
  const again = await call(srv, "POST", "/api/caps", JSON.parse(JSON.stringify(MITV)));
  assert.equal(again.body.id, a.body.id);
  const kept = await call(srv, "GET", `/api/caps/${a.body.id}`);
  assert.equal(kept.status, 200);
  assert.equal(kept.body.client, "tv");
  assert.deepEqual(kept.body.audio.passthrough, ["ac3", "eac3", "eac3-joc"]);
  assert.equal((await call(srv, "POST", "/api/caps", { client: "toaster" })).status, 400);
  assert.equal((await call(srv, "GET", "/api/caps/0000000000000000")).status, 404);
  const chrome = (await call(srv, "POST", "/api/caps", CHROME)).body.id;

  const lib = (await call(srv, "GET", "/api/library")).body;
  const film1 = lib.movies.find((m) => /Film One/.test(m.title)); // MP4, H.264 + AAC
  const film2 = lib.movies.find((m) => /Film Two/.test(m.title)); // MKV, H.264 + AC-3 ×2
  assert.ok(film1 && film2, "the test library");

  // without ?caps=: the answer it always was
  const plain = (await call(srv, "GET", `/api/item/${film2.id}`)).body;
  assert.equal("play" in plain, false);
  // a report the server does not know: no decision (the client plays by its own rules)
  assert.equal("play" in (await call(srv, "GET", `/api/item/${film2.id}?caps=0123456789abcdef`)).body, false);

  // the Mi TV: AC-3 passed through, the file as it is
  const tv2 = (await call(srv, "GET", `/api/item/${film2.id}?caps=${a.body.id}`)).body.play;
  assert.equal(tv2.mode, "direct", tv2.why.join(" | "));
  assert.equal(tv2.audio, "passthrough");
  assert.equal(tv2.form, "ac3");
  assert.equal(tv2.fps, 25);
  assert.equal(tv2.tracks.length, 2);
  // Chrome: AC-3 is silent there → the picture copied, the sound made AAC
  const ch2 = (await call(srv, "GET", `/api/item/${film2.id}?caps=${chrome}`)).body.play;
  assert.equal(ch2.mode, "remux", ch2.why.join(" | "));
  assert.equal(ch2.audio, "convert");
  assert.equal(ch2.decodes, true);
  // both play Film One as it is
  for (const id of [a.body.id, chrome]) {
    assert.equal((await call(srv, "GET", `/api/item/${film1.id}?caps=${id}`)).body.play.mode, "direct");
  }

  // the person's "Surround sound: Stereo only" → decoded on the TV, never passed through
  const req = (await call(srv, "POST", "/api/profiles", { name: "Capsy", password: "pass-capsy", realName: "Capsy Tester", avatar: "🦊", color: "#2c9fe0" })).body;
  const p = (await call(srv, "POST", `/api/admin/profile-requests/${req.request.id}/approve`, {}, { "X-Admin-Password": srv.adminPassword })).body;
  const token = (await call(srv, "POST", `/api/profiles/${p.id}/unlock`, { password: "pass-capsy" })).body.token;
  const put = await call(srv, "PUT", `/api/profiles/${p.id}`, { prefs: { surround: "stereo", matchFrameRate: "off" } }, { "X-Profile-Token": token });
  assert.equal(put.status, 200);
  const prof = (await call(srv, "GET", "/api/profiles")).body.find((x) => x.id === p.id);
  assert.equal(prof.prefs.surround, "stereo");
  assert.equal(prof.prefs.matchFrameRate, "off");
  // (anything outside the closed sets is not stored)
  await call(srv, "PUT", `/api/profiles/${p.id}`, { prefs: { surround: "dolby", matchFrameRate: "sometimes" } }, { "X-Profile-Token": token });
  const prof2 = (await call(srv, "GET", "/api/profiles")).body.find((x) => x.id === p.id);
  assert.equal(prof2.prefs.surround, "stereo");
  assert.equal(prof2.prefs.matchFrameRate, "off");
  const st = (await call(srv, "GET", `/api/item/${film2.id}?profile=${p.id}&caps=${a.body.id}`, undefined, { "X-Profile-Token": token })).body.play;
  assert.equal(st.mode, "direct");
  assert.equal(st.audio, "decode");

  // the server said so in its log, once
  assert.ok(srv.log().some((l) => /\[play\] .*→ direct \(ac3\)/.test(l)), "a [play] line in the log");
});

test("an AirPlay link: none for a title the kids profile may not see; a grown-up's link stops when the profile becomes a kids one", { skip }, async () => {
  const lib = await api.library();
  const film1 = lib.movies.find((m) => m.imdbId === IDS.film1), film2 = lib.movies.find((m) => m.imdbId === IDS.film2);
  const ask = async (profile, path) => api.call("POST", "/api/airplay/link", { path }, await api.as(profile));
  const kid = await api.createProfile("Pip", { open: true, kids: { maxAge: 7 } });
  const no = await ask(kid, `/stream/transcode/${film2.id}/jit/index.m3u8?seg=fmp4`);
  assert.equal(no.status, 403);
  assert.equal(no.body.kids, true);
  const yes = await ask(kid, `/stream/video/${film1.id}`);
  assert.equal(yes.status, 200);
  assert.match(yes.body.url, new RegExp(`^/air/[^/]+/stream/video/${film1.id}$`));
  assert.equal(yes.body.needed, false, "an open server: the plain address plays for anyone on the network");
  assert.equal((await fetch(srv.url + yes.body.url)).status, 200);
  // a path no link may open is not signed at all
  for (const path of [`/stream/download/${film1.id}`, "/api/library", `/img/still/${film1.id}`, "/stream/video/x/../y"]) {
    assert.equal((await ask(kid, path)).status, 400, path);
  }
  assert.equal((await ask(kid, `/stream/video/${film1.id}?u=https://x`)).status, 400, "a query is the stream's own words only");
  assert.equal((await ask(kid, "/stream/video/000000000000")).status, 404);

  const grown = await api.createProfile("Gail");
  const link = await ask(grown, `/stream/transcode/${film2.id}/jit/index.m3u8?seg=fmp4`);
  assert.equal(link.status, 200);
  assert.equal((await fetch(srv.url + link.body.url)).status, 200);
  await api.childMode(grown, 7);
  try {
    const r = await fetch(srv.url + link.body.url);
    assert.equal(r.status, 403, "judged by the profile's rules NOW");
    assert.equal((await r.json()).kids, true);
  } finally {
    await api.childMode(grown, null);
  }
  assert.equal((await fetch(srv.url + link.body.url)).status, 200);
});

// ---------- what the server refuses ----------
test("request bodies: too large is 413, not JSON is 400 — as JSON, without a stack in the log", { skip }, async () => {
  const big = await fetch(`${srv.url}/api/usage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ x: "y".repeat(200 * 1024) }) });
  assert.equal(big.status, 413);
  assert.deepEqual(await big.json(), { error: "request body too large" });
  const auth = await fetch(`${srv.url}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "a", password: "p".repeat(20 * 1024) }) });
  assert.equal(auth.status, 413, "sign-in bodies are held to 16 kB");
  const bad = await fetch(`${srv.url}/api/usage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json" });
  assert.equal(bad.status, 400);
  await until(() => /\[http\] refused a request body \(entity\.too\.large\)/.test(srv.log().join("\n")), "a line in the log");
  const log = srv.log().join("\n");
  assert.doesNotMatch(log, /PayloadTooLargeError: request entity too large\n\s+at /, "no stack trace");
});

// (the last one: it uses up this address's allowance)
test("rate limits (enforced by default): a normal visit is never refused, a hammering client is — 429 with Retry-After", { skip }, async () => {
  // a first visit: Home, the library, the catalogue rows, a search typed at 10 letters a second
  const p = await api.createProfile("Visitor", { open: true });
  const h = await api.as(p);
  const visit = [`/api/home?profile=${p.id}`, "/api/library", "/api/catalog?type=movie&category=trending&page=0", "/api/catalog/genres?type=movie"];
  const codes = [];
  for (const u of visit) codes.push((await fetch(srv.url + u, { headers: h })).status);
  for (let k = 1; k <= 10; k++) {
    const q = encodeURIComponent("interstell".slice(0, k));
    codes.push(...(await Promise.all([`/api/search?v=2&q=${q}`, `/api/search/suggest?v=2&q=${q}`].map(async (u) => (await fetch(srv.url + u, { headers: h })).status))));
    await new Promise((r) => setTimeout(r, 100));
  }
  // person sheets, one after another: the old limit (40 a minute per address,
  // routes/api.js before this round) refused the 41st — and behind the site's
  // reverse proxy every visitor shared it
  for (let i = 0; i < 45; i++) codes.push((await fetch(`${srv.url}/api/person/${encodeURIComponent(`Some Person ${i}`)}`, { headers: h })).status);
  assert.ok(!codes.includes(429), `normal use was refused: ${codes}`);
  // a script: 400 X-Ray asks at once from one address (a LAN address: 4 x 60 allowed at once), and again
  // on a machine so busy that they took longer than the allowance to come back (80 a second)
  let refused = [];
  for (let k = 0; k < 6 && !refused.length; k++) {
    const many = await Promise.all(Array.from({ length: 400 }, (_, i) => fetch(`${srv.url}/api/xray?type=movie&imdbId=bad${i}`)));
    refused = many.filter((r) => r.status === 429);
  }
  assert.ok(refused.length > 0, "the hammer was refused");
  assert.ok(Number(refused[0].headers.get("retry-after")) >= 1);
  const m = await api.adminGet("/api/admin/metrics");
  assert.equal(m.rateLimits.mode, "enforce");
  const g = m.rateLimits.groups.find((x) => x.group === "xray");
  assert.ok(g.refused >= refused.length, JSON.stringify(g));
});
