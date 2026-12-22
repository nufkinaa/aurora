// "Something wrong with this one?" in the website: from a film's page, an
// episode's menu and the player.
//
// The private instance cannot download anything (no network, no torrent),
// so the answers that would need one are stubbed in the browser with the
// exact shapes src/media/replace.js sends: the source list, the request, the
// cancel. What the server can answer offline (who may) and its refusals are
// the real server's. The replacement itself (the swap, the id, the
// carry-over) is tested in test/replace-version.test.js.
const assert = require("node:assert/strict");
const { suite, PHONE, DESKTOP, player, certificatesSeed, openDetails } = require("./helpers");

const ui = suite({
  // (a kids profile only opens a title rated for it)
  server: { seed: { "cache/certificates.json": certificatesSeed({ film1: 0, show: 7, film2: 18 }) } },
  setup: async (srv) => {
    srv.profiles.kid = await srv.api.createProfile("Kiddo", { open: true, kids: { maxAge: 7 } });
  },
});

const HASH = (c) => String(c).repeat(40);
const stream = (c, over = {}) => ({
  infoHash: HASH(c), fileIdx: 0, quality: "1080p", qualityLabel: "1080p", sizeBytes: 2.1e9, sizeString: "2.1 GB", seeders: 120,
  provider: "TestProv", release: `Test.Film.One.2020.1080p.WEB-${c.toUpperCase()}`, cam: false, dubbed: false, languages: [], tags: [], pack: false, ...over,
});
const STREAMS = [
  stream("b", { recommended: true }),
  stream("c", { quality: "720p", qualityLabel: "720p", sizeBytes: 9e8, seeders: 40, release: "Test.Film.One.2020.720p.BluRay" }),
  stream("d", { release: "Test.Film.One.2020.1080p.HC", badHere: { reason: "burned", label: "Burned-in subtitles" } }),
];

// The answers a real download would need, stubbed: GET …/sources, POST, POST …/cancel.
const stubReplace = async (page, { streams = STREAMS, active = null } = {}) => {
  const calls = { posts: [], cancels: [] };
  let live = active;
  await page.route((url) => /^\/api\/replace\/[^/]+\/sources$/.test(url.pathname), (route) => route.fulfill({ json: { streams, current: { quality: "1080p", sizeBytes: 1.5e9, release: "Test.Film.One.2020.1080p.HC.WEB" } } }));
  await page.route((url) => /^\/api\/replace\/[^/]+\/cancel$/.test(url.pathname), (route) => {
    calls.cancels.push(JSON.parse(route.request().postData() || "{}"));
    live = null;
    route.fulfill({ json: { ok: true } });
  });
  await page.route((url) => /^\/api\/replace\/[^/]+$/.test(url.pathname), async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      const body = JSON.parse(req.postData() || "{}");
      calls.posts.push({ url: req.url(), body });
      live = { id: "r1", libraryId: "x", reason: body.reason, reasonLabel: { burned: "Burned-in subtitles", picture: "Bad picture", sound: "Bad sound", language: "Wrong language", other: "Other" }[body.reason], status: "approved", phase: null, progress: 0, waiting: false, jobId: "j1", by: "me", mine: true };
      return route.fulfill({ json: { ok: true, replacement: live, job: { id: "j1", status: "approved" } } });
    }
    if (!live) return route.fallback(); // the real server answers what it can
    const real = await route.fetch();
    const json = await real.json();
    return route.fulfill({ json: { ...json, active: live, can: false, code: "busy" } });
  });
  return calls;
};

const ask = async (page) => {
  await page.locator('[data-ui="detail.more"]').click();
  await page.locator('.menu [data-ui="detail.replace"]').click();
};

for (const [vp, viewport] of [["computer", DESKTOP], ["phone", PHONE]]) {
  ui.test(`${vp}: say what is wrong, and the best other one is on its way; Undo keeps yours`, { viewport }, async ({ page, signIn, freshProfile, goto, lib }) => {
    const calls = await stubReplace(page);
    const me = await freshProfile();
    await signIn(me);
    await goto(`#/movie/${lib.film1.id}`);
    await ask(page);
    await page.getByRole("button", { name: "The sound is bad" }).click();
    await page.getByText("This one plays until then").waitFor();
    assert.equal(calls.posts.length, 1);
    assert.equal(calls.posts[0].body.reason, "sound");
    assert.deepEqual(calls.posts[0].body.source, { infoHash: HASH("b"), fileIdx: 0 });
    await page.locator(".toast").getByText("Undo").click();
    await page.getByText("Yours stays").waitFor();
    assert.equal(calls.cancels.length, 1);
  });
}

ui.test("burned-in subtitles: never another one with burned-in subtitles; nothing better is said, and the words go to the admin", async ({ page, signIn, freshProfile, goto, lib }) => {
  const calls = await stubReplace(page, { streams: [stream("b", { recommended: true, hardsub: true }), stream("c", { cam: true, prerelease: "CAM", tags: ["CAM"] }), stream("d", { badHere: { reason: "burned", label: "Burned-in subtitles" } })] });
  let told = null;
  await page.route("**/api/reports", (r) => { told = r.request().postDataJSON(); return r.fulfill({ json: { ok: true } }); });
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  await ask(page);
  await page.getByRole("button", { name: "Subtitles are part of the picture" }).click();
  await page.locator('[data-ui="replace.other.send"]').click();
  await page.getByText("Sent. Thank you.").waitFor();
  assert.equal(calls.posts.length, 0);
  assert.match(JSON.stringify(told), /Subtitles are part of the picture/);
});

ui.test("opened again while another one is on its way: how long, and only who asked can stop it", async ({ page, signIn, freshProfile, goto, lib }) => {
  await stubReplace(page, { active: { id: "r1", libraryId: lib.film1.id, reason: "language", reasonLabel: "Wrong language", status: "downloading", phase: "downloading", progress: 0.45, etaSec: 100, waiting: false, jobId: "j1", by: "Somebody Else", mine: false } });
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}`);
  await ask(page);
  await page.getByText("Ready in about 2 minutes").waitFor();
  assert.equal(await page.locator('[data-ui="replace.cancel"]').count(), 0);
  // finished, and somebody is playing the old one
  await page.evaluate(async (id) => (await import("/js/ws.js")).emit({ type: "download_update", job: { id: "j1", status: "downloading", phase: "copying", progress: 1, replaceWait: true, replaces: { id: "r1", libraryId: id } } }), lib.film1.id);
  await page.getByText("It takes over when nobody is watching this one").waitFor();
});

ui.test("the player's menu opens the same sheet over the film", async ({ page, srv, signIn, freshProfile, lib }) => {
  await stubReplace(page);
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id);
  await player.menu(page, "Settings");
  await page.click('.player .menu [data-ui="player.replace"]');
  await page.locator('[data-ui="replace.reason"]').first().waitFor();
  await page.keyboard.press("Escape");
  await page.waitForSelector(".modal.wrong", { state: "detached" });
  assert.ok(await page.locator(".player video").count(), "the player is still there");
});

ui.test("a kids profile: no entry on the title page, and the server refuses it", { allow: [/Failed to load resource.*403.*\/api\/replace\//] }, async ({ page, api, signIn, goto, lib, profiles }) => {
  await signIn(profiles.kid);
  await goto(`#/movie/${lib.film1.id}`);
  await page.locator('[data-ui="detail.more"]').click();
  await page.locator(".menu").waitFor();
  assert.equal(await page.locator('.menu [data-ui="detail.replace"]').count(), 0);
  const r = await api.call("GET", `/api/replace/${lib.film1.id}?profile=${profiles.kid.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.can, false);
  assert.equal(r.body.code, "kids");
  assert.equal(r.body.why, "A kids profile can't replace a copy.");
  const post = await api.call("POST", `/api/replace/${lib.film1.id}`, { profile: profiles.kid.id, reason: "burned", source: { infoHash: HASH("b") } });
  assert.equal(post.status, 403);
  assert.equal(post.body.code, "kids");
});

ui.test("the real server: a grown-up may, a source the title does not offer is refused, nothing to cancel", async ({ api, freshProfile, lib }) => {
  const me = await freshProfile();
  const r = await api.call("GET", `/api/replace/${lib.film1.id}?profile=${me.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.can, true, JSON.stringify(r.body));
  assert.equal(r.body.item.title, "Test Film One");
  assert.equal(r.body.active, null);
  assert.equal(r.body.reasons.length, 5);
  const ep = await api.call("GET", `/api/replace/${lib.e2.id}?profile=${me.id}`);
  assert.equal(ep.body.item.type, "episode");
  assert.equal(ep.body.item.display, "Test Show · S1 E2");
  assert.equal((await api.call("POST", `/api/replace/${lib.film1.id}`, { profile: me.id, reason: "nope", source: { infoHash: HASH("b") } })).body.code, "reason");
  // (offline: the source list cannot be fetched, so nothing can be checked against it — refused)
  const bad = await api.call("POST", `/api/replace/${lib.film1.id}`, { profile: me.id, reason: "burned", source: { infoHash: HASH("b") } });
  assert.ok(bad.status >= 400 && ["provider", "source"].includes(bad.body.code), JSON.stringify(bad));
  assert.equal((await api.call("POST", `/api/replace/${lib.film1.id}/cancel`, { profile: me.id })).status, 404);
  assert.equal((await api.call("GET", "/api/replace/000000000000?profile=" + me.id)).status, 404);
  // the admin's list is there (empty: nothing was replaced)
  assert.deepEqual((await api.adminGet("/api/admin/replacements")).replacements, []);
  const people = await api.adminGet("/api/admin/people");
  assert.ok(people.people.every((p) => Array.isArray(p.replaced)), "every person's sheet carries their replaced copies");
});

ui.test("My downloads: a replacement waiting to take over says so; a finished one says what it replaced", async ({ page, signIn, freshProfile, goto, lib }) => {
  const base = {
    infoHash: HASH("b"), fileIdx: 0, imdbId: "tt9000001", title: "Test Film One", label: "Test Film One — another version", type: "movie",
    season: null, episode: null, quality: "1080p", sizeBytes: 2.1e9, poster: null, provider: null, copyProgress: null, downloadSpeed: 0, peers: 0,
    error: null, at: new Date().toISOString(), approvedAt: new Date().toISOString(), holdReason: null, autoApproved: true, seenAt: null, smart: false,
    resolvedAt: null, race: null, raceNote: null, mine: true, by: "Me", replaces: { id: "r1", libraryId: lib.film1.id, reason: "burned", reasonLabel: "Burned-in subtitles" },
  };
  const jobs = [
    { ...base, id: "aaaaaaaaaaaa", status: "downloading", phase: "copying", progress: 1, doneAt: null, libraryId: null, replaceWait: true },
    { ...base, id: "bbbbbbbbbbbb", status: "done", phase: null, progress: 1, doneAt: new Date().toISOString(), libraryId: lib.film1.id, replaceWait: false, seenAt: new Date().toISOString() },
  ];
  await page.route((url) => url.pathname === "/api/downloads", (route) => route.fulfill({ json: jobs }));
  await signIn(await freshProfile());
  await goto("#/downloads");
  await page.waitForSelector('.dl-row[data-id="aaaaaaaaaaaa"]');
  assert.match(await page.locator('.dl-row[data-id="aaaaaaaaaaaa"] .dl-status').innerText(), /Ready[\s\S]*Waiting for nobody to be playing the old copy/);
  assert.match(await page.locator('.dl-row[data-id="bbbbbbbbbbbb"] .dl-status').innerText(), /Replaced the old copy \(Burned-in subtitles\)/);
});

ui.test("admin: Inbox lists the replaced copies — who, what, why, old → new, how it went", async ({ page, srv }) => {
  const rows = [{
    id: "r1", at: Date.now() - 60000, by: "x", byName: "Grown Up", libraryId: "y", type: "movie", title: "Test Film One", display: "Test Film One",
    reason: "burned", reasonLabel: "Burned-in subtitles", note: "white letters", status: "done", progress: 1, waiting: false,
    old: { release: "Test.Film.One.2020.1080p.HC.WEB", quality: "1080p", sizeBytes: 1.5e9 }, new: { release: "Test.Film.One.2020.1080p.WEB-B", quality: "1080p", sizeBytes: 2.1e9 },
  }];
  await page.route((url) => url.pathname === "/api/admin/replacements", (route) => route.fulfill({ json: { replacements: rows } }));
  await page.goto(`${srv.url}/admin`);
  await page.fill('.gate input[aria-label="Admin password"]', srv.adminPassword);
  await page.click(".gate button");
  await page.waitForSelector(".gate", { state: "detached" });
  await page.click('.tab[data-tab="moderation"]');
  await openDetails(page, "in-replaced");
  await page.waitForFunction(() => /Grown Up/.test((document.querySelector("#replacements") || {}).innerText || ""));
  const text = await page.locator("#replacements").innerText();
  assert.match(text, /Grown Up/);
  assert.match(text, /Test Film One/);
  assert.match(text, /Burned-in subtitles/);
  assert.match(text, /white letters/);
  assert.match(text, /Test\.Film\.One\.2020\.1080p\.HC\.WEB/);
  assert.match(text, /→ Test\.Film\.One\.2020\.1080p\.WEB-B/);
  assert.match(text, /done/);
});

ui.run({ concurrency: 2 });
