// A title's page: what a person does on it, and what must stay true after.
// (How it looks is not tested here.)
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { suite, DESKTOP, PHONE } = require("./helpers");
const { SimTV } = require("./support/sim-tv");

const ui = suite();
const play = (page) => page.locator('[data-ui="detail.play"]');
const tools = (page) => page.locator(".title-page .tool");
const row = (page, key) => page.locator(`[data-ep="${key}"]`);
const more = async (page, line) => {
  await page.locator('[data-ui="detail.more"]').click();
  await page.getByRole("menuitem", { name: line }).or(page.getByRole("menuitemcheckbox", { name: line })).click();
};
const at = (page) => page.evaluate(() => location.hash);
// Something this private server cannot do (it has no way out): answered here.
const answer = (page, url, body) => page.route(url, (r) => r.fulfill({ json: typeof body === "function" ? body(r) : body }));
const until = async (fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error("it never came"); };
const say = (page, message) => page.evaluate(async (m) => (await import("/js/ws.js")).emit(m), message);

ui.test("a film: Play opens it; left part-way it says Resume; More starts it over", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto(`#/movie/${lib.film1.id}`);
  assert.match(await play(page).textContent(), /^Play$/);
  assert.match(await page.textContent(".title-page"), /ends \d/, "it is here, so the page says when it would end");
  await play(page).click();
  await page.waitForFunction((id) => location.hash === `#/play/${id}`, lib.film1.id);
  await api.setProgress(me, lib.film1.id, 40, lib.film1.duration);
  await goto("#/");
  await goto(`#/movie/${lib.film1.id}`);
  await page.waitForFunction(() => /Resume/.test(document.querySelector('[data-ui="detail.play"]')?.textContent || ""));
  await more(page, "Start from the beginning");
  await page.waitForFunction(() => /restart=1/.test(location.hash));
});

ui.test("Mark as watched, from More, is kept on the server; Undo brings the place back", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film1.id, 40, lib.film1.duration);
  await signIn(me);
  await goto(`#/movie/${lib.film1.id}`);
  await more(page, "Mark as watched");
  await page.getByText("Watch again").waitFor();
  assert.equal((await api.state(me)).progress[lib.film1.id].finished, true);
  await page.locator(".toast").getByText("Undo").click();
  await page.getByText("Resume").waitFor();
  const p = (await api.state(me)).progress[lib.film1.id];
  assert.equal(p.finished, false);
  assert.equal(Math.round(p.position), 40);
});

ui.test("a show opens at your episode; one press plays it; Watched up to here ticks all before it and folds them", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  await goto(`#/show/${lib.show.id}`);
  await row(page, "1x2").locator('[data-ui="detail.episode.wish"]').click();
  await page.getByRole("menuitem", { name: "Watched up to here" }).click();
  await page.locator(".ep-fold").waitFor();
  await page.waitForFunction(() => /S1 E3/.test(document.querySelector('[data-ui="detail.play"]')?.textContent || ""));
  const seen = (await api.state(me)).progress;
  for (const e of [lib.e1, lib.e2]) assert.equal(seen[e.id].finished, true, `episode ${e.episode}`);
  assert.ok(!(seen[lib.e3.id] || {}).finished, "the one after it is not touched");
  await page.locator(".toast").getByText("Undo").click();
  await page.locator(".ep-fold").waitFor({ state: "detached" });
  await api.setProgress(me, lib.e2.id, 11, lib.e2.duration);
  await goto("#/");
  await goto(`#/show/${lib.show.id}`);
  await page.waitForFunction(() => /S1 E2/.test(document.querySelector('[data-ui="detail.play"]')?.textContent || ""));
  await row(page, "1x3").locator(".ep-go").click();
  await page.waitForFunction((id) => location.hash === `#/play/${id}`, lib.e3.id);
});

ui.test("an episode's row says that it is on the server, and which one is yours: half-way, then the next; none on a show nobody began", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  const imdbId = "tt9000003";
  const seasons = [{ number: 1, episodes: [1, 2, 3, 4].map((episode) => ({ season: 1, episode, title: `Part ${episode}`, released: "2020-01-01T00:00:00Z" })) }];
  await page.route(new RegExp(`/api/(item|library)/${lib.show.id}`), async (r) => { const x = await r.fetch(); const j = await x.json(); (j.item || j).imdbId = imdbId; await r.fulfill({ response: x, json: j }); });
  await page.route(/\/api\/discover\/meta/, (r) => r.fulfill({ json: { id: imdbId, imdbId, type: "show", title: lib.show.title, seasons } }));
  const open = async (to = "") => { await goto("#/"); await goto(`#/show/${lib.show.id}${to}`); await row(page, "1x4").waitFor(); };
  const rows = () => page.evaluate(() => [...document.querySelectorAll(".ep")].map((e) => [e.dataset.ep, e.querySelectorAll(".ep-here").length, e.querySelector(".ep-mine")?.textContent || ""]));
  // (the page opens with the history it has, and paints again when the server's is another one)
  const mineIs = (want) => page.waitForFunction((w) => JSON.stringify([...document.querySelectorAll(".ep")].map((e) => [e.dataset.ep, e.querySelector(".ep-mine")?.textContent || ""]).filter((x) => x[1])) === w, JSON.stringify(want));
  await open();
  assert.deepEqual(await rows(), [["1x1", 1, ""], ["1x2", 1, ""], ["1x3", 1, ""], ["1x4", 0, ""]]);
  assert.match(await row(page, "1x4").innerText(), /Not here yet/);
  assert.match(await row(page, "1x1").locator(".ep-go").getAttribute("aria-label"), /on the server$/);

  await api.setProgress(me, lib.e1.id, 11, lib.e1.duration);
  await open();
  await mineIs([["1x1", "You're here"]]);
  assert.match(await row(page, "1x1").locator(".ep-go").getAttribute("aria-label"), /^You're here, 1\. /);

  // (…also when the address names another one: that is where they look, not where they are)
  await page.evaluate(() => { location.hash = "#/"; });
  await api.setProgress(me, lib.e1.id, lib.e1.duration, lib.e1.duration);
  await page.route(/\/api\/profiles\/[^/]+\/state/, async (r) => { await new Promise((go) => setTimeout(go, 1200)); await r.continue(); }); // (a slow server: the page stands before its answer)
  await open("?s=1&e=3");
  await mineIs([["1x2", "Up next"]]);
});

ui.test("an address that names an episode opens there, and Play means that one", { viewport: PHONE }, async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/show/${lib.show.id}?s=1&e=3`);
  await page.waitForFunction(() => /S1 E3/.test(document.querySelector('[data-ui="detail.play"]')?.textContent || ""));
  await page.waitForFunction(() => { const r = document.querySelector('[data-ep="1x3"]')?.getBoundingClientRect(); return r && r.top >= 0 && r.bottom <= innerHeight; });
  await play(page).evaluate((b) => b.click());
  await page.waitForFunction((id) => location.hash === `#/play/${id}`, lib.e3.id);
});

ui.test("Play pressed on a list goes on here, on the very episode it named, once; one nobody knows only opens the page", async ({ page, goto, signIn, freshProfile, lib }) => {
  const asked = [];
  await page.route(/\/api\/(downloads|torrents\/sources)(\?|$)/, (r) => { if (r.request().method() === "POST" || /sources/.test(r.request().url())) asked.push(r.request().url()); return r.continue(); });
  await signIn(await freshProfile());
  await goto(`#/show/${lib.show.id}?s=1&e=3&save=1`, { selector: "#app .player" });
  assert.equal(await at(page), `#/play/${lib.e3.id}`);
  await page.goBack();
  await play(page).waitFor();
  await page.waitForTimeout(1200);
  assert.match(await at(page), /^#\/show\//, "Back does not press it again");
  await goto(`#/show/${lib.show.id}?s=7&e=9&save=1`);
  await play(page).waitFor();
  await page.waitForTimeout(1200);
  assert.match(await at(page), /^#\/show\//, "never another one in its place");
  assert.deepEqual(asked, []);
});

ui.test("an address can open the versions of a title", async ({ page, goto, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await goto(`#/movie/${lib.film1.id}?versions=1`);
  await page.getByRole("dialog", { name: "Versions" }).waitFor();
  await page.goBack();
  await page.getByRole("dialog", { name: "Versions" }).waitFor({ state: "detached" });
  assert.match(await at(page), /versions=1/, "Back closed the list, not the page");
});

ui.test("the version you choose is the one that plays, there and after a reload", async ({ page, srv, goto, signIn, freshProfile, api }) => {
  const name = "Test Film Three (2022)";
  const dir = path.join(srv.library.movies, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const n of ["", " (2)", " (3)"]) fs.copyFileSync(path.join(srv.extras, "movies", name, `${name}.mp4`), path.join(dir, `${name}${n}.mp4`));
  await api.rescan();
  let film = null;
  for (let i = 0; i < 60 && !((film && film.versions) || []).length; i++) {
    const found = (await api.library()).movies.find((m) => m.title === "Test Film Three");
    film = found && await api.item(found.id);
    if (!((film && film.versions) || []).length) await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(film.versions.length, 3);
  await signIn(await freshProfile());
  await goto(`#/movie/${film.id}`);
  await more(page, "Versions");
  const here = page.locator(".version[role=radio]");
  await here.nth(2).click();
  await page.waitForFunction(() => document.querySelectorAll(".version[role=radio]")[2]?.getAttribute("aria-checked") === "true");
  await page.keyboard.press("Escape");
  await play(page).click();
  await page.waitForFunction((id) => location.hash === `#/play/${id}`, film.versions[2].id);
  // another one from inside the player: the page it was opened from once, not twice
  await page.evaluate(() => window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })));
  await page.locator('[data-ui="player.settings.open"]').click();
  await page.locator('[data-ui="player.versions"]').click();
  await page.getByRole("dialog", { name: "Versions" }).waitFor();
  await here.nth(1).click();
  await page.waitForFunction((id) => location.hash === `#/play/${id}`, film.versions[1].id);
  await page.goBack();
  await page.waitForFunction(() => location.hash.startsWith("#/movie/"));
  await page.goBack();
  await page.waitForFunction(() => !location.hash.startsWith("#/movie/"));
  await goto(`#/movie/${film.id}`);
  await more(page, "Versions");
  await here.nth(2).click();
  await page.keyboard.press("Escape");
  await goto("#/");
  await page.reload({ waitUntil: "domcontentloaded" });
  await goto(`#/movie/${film.id}`);
  await play(page).click();
  await page.waitForFunction((id) => location.hash === `#/play/${id}`, film.versions[2].id);
});

const META = { type: "movie", imdbId: "tt7777001", title: "Somewhere Else", year: 2020, synopsis: "A film that is not here.", genres: ["Drama"], runtime: "100 min", rating: 7.2, trailers: [] };
const FILE = { infoHash: "a".repeat(40), fileIdx: 0, quality: "1080p", sizeBytes: 2e9, seeders: 50, recommended: true, release: "Somewhere.Else.2020.1080p", languages: ["EN"] };
const notHere = async (page) => {
  await answer(page, "**/api/discover/meta/movie/tt7777001*", META);
  await answer(page, /\/api\/torrents\/sources/, { streams: [FILE, { ...FILE, infoHash: "b".repeat(40), recommended: false, quality: "2160p", sizeBytes: 2e10 }], release: { state: "good" } });
  const asked = [];
  await page.route(/\/api\/downloads$/, (r) => {
    if (r.request().method() !== "POST") return r.continue();
    const b = r.request().postDataJSON();
    asked.push(b);
    return r.fulfill({ json: { job: { id: "job1", status: "downloading", phase: "finding", progress: 0, mine: true, ...b } } });
  });
  return asked;
};

ui.test("not here yet: Play fetches the best one, says how long, and starts it by itself when it is in", { allow: [/downloads\/job1\/seen/] }, async ({ page, goto, signIn, freshProfile, lib }) => {
  const asked = await notHere(page);
  await signIn(await freshProfile());
  await goto("#/discover/movie/tt7777001");
  await play(page).waitFor();
  assert.doesNotMatch(await page.textContent(".title-page"), /ends \d/);
  await play(page).click();
  await page.locator(".title-page.waiting").waitFor();
  assert.deepEqual(asked.map((b) => b.infoHash), [FILE.infoHash]);
  const job = { id: "job1", imdbId: "tt7777001", type: "movie", title: META.title, mine: true, status: "downloading", phase: "downloading" };
  await say(page, { type: "download_update", job: { ...job, progress: 0.5, etaSec: 110 } });
  await page.getByText("Ready in about 2 minutes").waitFor();
  // it lands: the film is in the library now, under this title
  await page.route(/\/api\/library(\?|$)/, async (r) => { const res = await r.fetch(); const j = await res.json(); j.movies.push({ ...lib.film1, imdbId: "tt7777001" }); await r.fulfill({ response: res, json: j }); });
  await say(page, { type: "download_update", job: { ...job, status: "done", progress: 1, libraryId: lib.film1.id } });
  await page.waitForFunction((id) => location.hash === `#/play/${id}`, lib.film1.id);
});

ui.test("not here yet: Keep browsing leaves, and nothing starts by itself behind you", async ({ page, goto, signIn, freshProfile, lib }) => {
  await notHere(page);
  await signIn(await freshProfile());
  await goto("#/discover/movie/tt7777001");
  await play(page).click();
  await page.getByRole("button", { name: "Keep browsing" }).click();
  await page.waitForFunction(() => location.hash === "#/" || location.hash === "");
  await say(page, { type: "download_update", job: { id: "job1", imdbId: "tt7777001", type: "movie", title: META.title, mine: true, status: "done", progress: 1, libraryId: lib.film1.id } });
  await page.getByText(/is ready/).first().waitFor();
  assert.ok(!/play/.test(await at(page)));
});

for (const [name, viewport] of [["computer", DESKTOP], ["phone", PHONE]]) {
  ui.test(`${name}: the button and the five tools are there at once and never move or change order, however late the rest comes`, { viewport }, async ({ page, goto, signIn, freshProfile, lib }) => {
    let let_ = null;
    const gate = new Promise((r) => { let_ = r; });
    await page.route("**/api/item/**", async (r) => { await gate; await r.continue(); });
    await signIn(await freshProfile());
    await goto(`#/movie/${lib.film1.id}`);
    const look = () => tools(page).evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return [b.dataset.ui, Math.round(r.top)]; }));
    await tools(page).first().waitFor();
    const before = await look();
    assert.deepEqual(before.map((b) => b[0]).filter((i) => i !== "detail.offline"), ["detail.mylist", "detail.rate", "detail.recommend", "detail.more"]);
    // (every frame: a hop that is over by the time one looks is a hop)
    await page.evaluate(() => {
      window.__tops = [];
      const f = () => { const b = document.querySelector('.tool[data-ui="detail.more"]'); if (b) window.__tops.push(Math.round(b.getBoundingClientRect().top)); requestAnimationFrame(f); };
      f();
    });
    let_();
    await play(page).waitFor();
    await page.waitForTimeout(900);
    const after = await look();
    assert.deepEqual(after.map((b) => b[0]), before.map((b) => b[0]));
    after.forEach((b, i) => assert.ok(Math.abs(b[1] - before[i][1]) <= 6, `${b[0]} moved from ${before[i][1]} to ${b[1]}`));
    const tops = await page.evaluate(() => window.__tops);
    assert.ok(tops.length > 1 && Math.max(...tops) - Math.min(...tops) <= 6, `on the way: ${[...new Set(tops)].join(", ")}`);
  });
}

ui.test("Rate: three words, kept; pressed again it is taken back; an old star rating shows as the nearest word", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.post(`/api/profiles/${me.id}/rating`, { itemId: lib.film2.imdbId || lib.film2.id, stars: 3 }, await api.as(me));
  await signIn(me);
  await goto(`#/movie/${lib.film2.id}`);
  const rate = page.locator('[data-ui="detail.rate"]').first();
  await page.waitForFunction(() => document.querySelector('.tool[data-ui="detail.rate"]')?.textContent === "It was good");
  await rate.click();
  await page.getByRole("menuitemcheckbox", { name: "Loved it" }).or(page.getByRole("menuitem", { name: "Loved it" })).click();
  await page.waitForFunction(() => document.querySelector('.tool[data-ui="detail.rate"]')?.textContent === "Loved it");
  await page.waitForTimeout(300);
  assert.deepEqual(Object.values((await api.state(me)).ratings), [5]);
  await rate.click();
  await page.locator(".menu").getByText("Loved it").click();
  await page.waitForFunction(() => document.querySelector('.tool[data-ui="detail.rate"]')?.textContent === "Rate");
});

for (const [name, viewport] of [["computer", DESKTOP], ["phone", PHONE]]) {
  ui.test(`${name}: Share with sixty people — who you share with first, a name found by typing, several at once, Send never covered`, { viewport }, async ({ page, goto, signIn, freshProfile, lib }) => {
    const people = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, name: `Person ${String.fromCharCode(65 + (i % 26))}${i}`, avatar: "x", color: "#555", state: "ok", line: null }));
    let sent = null;
    await answer(page, /recommend\/people/, { people });
    await answer(page, /\/household(\?|$)/, { items: [{ hh: { from: [{ id: "p41", at: "2026-12-01T00:00:00Z" }] } }] });
    await answer(page, /\/household\/sent/, { items: [{ hh: { to: [{ id: "p17", at: "2026-12-10T00:00:00Z" }] } }] });
    await page.route(/\/recommend$/, (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: { sent: sent.to.map((id) => ({ to: id, name: id })), refused: [] } }); });
    await signIn(await freshProfile());
    await goto(`#/movie/${lib.film1.id}`);
    await play(page).waitFor();
    await page.locator('[data-ui="detail.recommend"]').click();
    const person = page.locator('[data-ui="recommend.person"]');
    await person.first().waitFor();
    assert.deepEqual(await person.evaluateAll((l) => l.slice(0, 2).map((b) => b.dataset.pid)), ["p17", "p41"]);
    await person.first().click();
    await page.getByLabel("Find someone").fill("a52");
    assert.equal(await person.count(), 1);
    await person.click();
    const send = page.locator('[data-ui="recommend.send"]');
    assert.equal(await send.textContent(), "Send to 2");
    // a line of news while the sheet is open does not lie over Send
    await page.evaluate(async () => (await import("/js/ui.js")).toast("Something else happened"));
    await page.waitForTimeout(400);
    assert.ok(await send.evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }));
    await send.click();
    await page.getByText(/^Sent to/).waitFor();
    assert.deepEqual(sent.to.sort(), ["p17", "p52"]);
  });
}

ui.test("My List: on and off from the page, kept on the server; when it fails the button goes back and says so", { allow: [/Failed to load resource.*\/watchlist/] }, async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  let fail = false;
  await page.route("**/api/profiles/*/watchlist", (r) => (r.request().method() === "POST" && fail ? r.fulfill({ status: 503, contentType: "application/json", body: '{"error":""}' }) : r.continue()));
  const listed = async () => (await api.get(`/api/profiles/${me.id}/watchlist`, await api.as(me))).items.map((i) => i.id);
  const button = page.locator('[data-ui="detail.mylist"]');
  const says = (on) => page.locator(`[data-ui="detail.mylist"][aria-pressed="${on}"]`).waitFor();
  await goto(`#/movie/${lib.film2.id}`);
  await says(false);
  await button.click();
  await says(true);
  await until(async () => (await listed()).length === 1);
  assert.deepEqual(await listed(), [lib.film2.id]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await says(true);
  fail = true;
  await button.click();
  await page.locator(".toast").first().waitFor();
  await says(true);
  assert.deepEqual(await listed(), [lib.film2.id]);
  fail = false;
  await button.click();
  await says(false);
  await until(async () => (await listed()).length === 0);
});

ui.test("somebody recommended it: who, and what they wrote, on its page; Not for me puts it away", async ({ page, goto, signIn, api, lib }) => {
  const [dana, avi] = [await api.createProfile("Dana", { open: true }), await api.createProfile("Avi", { open: true })];
  await api.post(`/api/profiles/${dana.id}/recommend`, { to: [avi.id], title: { id: lib.film1.id }, note: "Short, sweet and very odd" });
  await signIn(avi);
  await goto(`#/movie/${lib.film1.id}`);
  const said = page.locator(".from-them");
  await said.getByText("Short, sweet and very odd").waitFor();
  assert.match(await said.innerText(), /Dana/);
  await said.getByRole("button", { name: "Not for me" }).click();
  await said.waitFor({ state: "hidden" });
  assert.ok(!(await api.get(`/api/profiles/${avi.id}/household`)).items.some((i) => i.id === lib.film1.id));
});

ui.test("a TV of yours is on: More plays it there, from where you stopped, after one question", { viewport: PHONE }, async ({ page, srv, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await api.setProgress(me, lib.film2.id, 40, lib.film2.duration);
  const tv = new SimTV({ url: srv.url, profile: me, name: "Living room TV" });
  await tv.start();
  try {
    await signIn(me);
    await goto(`#/movie/${lib.film2.id}`);
    await play(page).waitFor();
    await page.evaluate(async () => { const { state } = await import("/js/state.js"); while (!state.tvs || !state.tvs().length) await new Promise((r) => setTimeout(r, 100)); });
    await more(page, "Play on Living room TV");
    const yes = page.locator(".modal .btn-primary").or(page.locator(".rm-sheet-wrap.on .rm-sheet-row", { hasText: "Living room TV" })).first();
    await yes.waitFor();
    const told = () => tv.log.filter((l) => l.cmd === "play_item").pop();
    assert.equal(told(), undefined, "nothing before the answer");
    await yes.click();
    await until(() => told());
    assert.equal(told().args.item.id, lib.film2.id);
    assert.ok(Math.abs(told().args.position - 36) <= 2, `from where it stopped: ${told().args.position}`);
  } finally { await tv.stop(); }
});

ui.test("rated and put on My List before the page's own questions are answered: both stay, whatever those answers still say", async ({ page, goto, signIn, freshProfile, api, lib }) => {
  const me = await freshProfile();
  await signIn(me);
  // the list's and the history's answers are made now and come when the test says so
  let come;
  const held = new Promise((r) => { come = r; });
  let slow = /\/watchlist$/;
  await page.route(/\/api\/profiles\/[^/]+\/(watchlist|state)$/, async (route) => {
    if (route.request().method() !== "GET" || !slow.test(route.request().url())) return route.continue();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await goto(`#/movie/${lib.film2.id}`); // (the first page after a start has the history in hand)
  slow = /\/(watchlist|state)$/;
  const asked = page.waitForRequest(/\/state$/);
  await goto(`#/movie/${lib.film1.id}`);
  await asked;
  await page.click('.tool[data-ui="detail.rate"]');
  await page.click('.menu-line:has-text("Loved it")');
  await page.click('.tool[data-ui="detail.mylist"]');
  const now = () => page.evaluate(() => [document.querySelector('.tool[data-ui="detail.rate"]').textContent, document.querySelector('[data-ui="detail.mylist"]').getAttribute("aria-pressed")]);
  await until(async () => (await api.state(me)).ratings[lib.film1.imdbId]);
  assert.deepEqual(await now(), ["Loved it", "true"]);
  slow = /nothing/;
  come();
  for (let i = 0; i < 15; i++) { await page.waitForTimeout(100); assert.deepEqual(await now(), ["Loved it", "true"]); }
});

// where the trailer's button stands against the bar, and what a finger there meets
const trailerAt = (page) => page.evaluate(() => {
  const box = (e) => { const { top, bottom, left, right } = e.getBoundingClientRect(); return { top, bottom, left, right }; };
  const it = document.querySelector(".title-page .trailer-mark"), b = box(it);
  const first = [...document.querySelectorAll("#back, #bar .brand")].filter((e) => e.getClientRects().length);
  const there = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
  return { ...b, bar: box(document.getElementById("bar")), wide: innerWidth, brand: Math.max(...first.map((e) => box(e).right)), hit: it.contains(there), there: there && `${there.tagName} ${there.id} ${there.className}` };
});
// (on a busy machine the page that fades in is still over it)
const trailerReady = async (page) => { let at; for (let i = 0; i < 50 && !(at = await trailerAt(page)).hit; i++) await page.waitForTimeout(100); return at; };
const withTrailer = (page, id) => answer(page, `**/api/discover/meta/movie/${id}*`, { imdbId: id, type: "movie", title: "Test Film", year: 2020, synopsis: "A film. ".repeat(60), genres: ["Drama"], cast: [], trailers: ["abcdefghijk"] });

ui.test("a phone and a tablet: Trailer stands at the end of the top line, not in the picture, and leaves and returns with it", { viewport: PHONE }, async ({ page, context, goto, signIn, freshProfile }) => {
  await page.route("https://www.youtube-nocookie.com/**", (r) => r.fulfill({ contentType: "text/html", body: "" }));
  await withTrailer(page, "tt7700043");
  await answer(page, /\/api\/torrents\/sources\?/, { imdbId: "tt7700043", streams: [] });
  await signIn(await freshProfile());
  await goto("#/discover/movie/tt7700043");
  const mark = page.locator(".title-page .trailer-mark");
  await mark.waitFor();
  const cdp = await context.newCDPSession(page);
  const none = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const [width, height, insets] of [[320, 568, none], [390, 844, { ...none, top: 59, bottom: 34 }], [820, 1180, { ...none, top: 24 }], [667, 375, { ...none, left: 47, right: 47 }]]) {
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    const at = await trailerReady(page), size = `${width}x${height}: ${JSON.stringify(at)}`;
    assert.ok(at.hit, `a finger on it presses it, ${size}`);
    assert.ok(at.top >= insets.top && at.bottom <= at.bar.bottom + 1, `in the top line, under no camera, ${size}`);
    assert.ok(at.bottom - at.top >= 44, `as tall as a finger, ${size}`);
    assert.ok(at.right <= width - insets.right && at.right > width - insets.right - 40, `at its end, ${size}`);
    assert.ok(at.left > at.brand + 24, `well away from what stands at its start, ${size}`);
  }
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: none });
  await page.setViewportSize(PHONE);
  await page.evaluate(() => { document.querySelector("#app .screen").style.minHeight = "3000px"; window.scrollTo(0, 900); });
  await page.waitForFunction(() => document.querySelector(".trailer-mark").getBoundingClientRect().bottom <= 0 && document.getElementById("bar").getBoundingClientRect().bottom <= 0);
  await page.evaluate(() => window.scrollTo(0, 600));
  await page.waitForFunction(() => document.querySelector(".trailer-mark").getBoundingClientRect().top >= 0);
  await page.waitForTimeout(400);
  assert.ok((await trailerReady(page)).hit, "it is back with the bar, wherever the page stands");
  await mark.tap();
  await page.locator(".trailer-film").waitFor();
  assert.equal((await trailerAt(page)).hit, false, "nothing of it lies over what it opened");
});

ui.test("a window whose bar is full keeps Trailer in the picture, clear of the bar", { viewport: { width: 900, height: 700 } }, async ({ page, goto, signIn, freshProfile }) => {
  await withTrailer(page, "tt7700043");
  await answer(page, /\/api\/torrents\/sources\?/, { imdbId: "tt7700043", streams: [] });
  await signIn(await freshProfile());
  await goto("#/discover/movie/tt7700043");
  await page.locator(".title-page .trailer-mark").waitFor();
  const at = await trailerAt(page);
  assert.ok(at.hit && at.top >= at.bar.bottom, JSON.stringify(at));
});

ui.test("a title that is gone says so and leads Home", { allow: [/Failed to load resource.*404/] }, async ({ page, goto, signIn, freshProfile }) => {
  await signIn(await freshProfile());
  await goto("#/movie/000000000000");
  await page.getByText("It isn't here any more").waitFor();
  await page.getByRole("button", { name: "Go to Home" }).click();
  await page.waitForFunction(() => location.hash === "#/");
});

ui.run({ concurrency: 3 });
