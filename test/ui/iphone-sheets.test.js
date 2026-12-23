// The sheets on an iPhone: what a line of them says is what happens. In Chrome,
// told to do what Safari does (support/iphone.js): elia held a poster on his
// phone, pressed Details, and nothing came (nor from Play), because the new page
// carried the closed sheet's mark and was stepped back from.
"use strict";
const assert = require("node:assert/strict");
const { suite } = require("./helpers");
const { iphone, finger, UA } = require("./support/iphone");
const safari = require("./support/safari");

const PHONE = { width: 393, height: 852 };
const on = { viewport: PHONE, device: { userAgent: UA }, allow: [/404.*\/img\/still\//] }; // (a still not made yet)
const ui = suite();
const OPEN = ".ui-overlay:not(.leaving), .player-panel:not(.leaving)";
const at = (page) => page.evaluate(() => location.hash || "#/");
const lines = (page) => page.locator(".menu-wrap:not(.leaving) .menu-line");
const line = (page, name) => lines(page).filter({ hasText: name }).first();
// (the page is there, and still there after everything that lands late has landed)
const stays = async (page, hash, what) => {
  const right = (h) => (hash instanceof RegExp ? hash.test(h) : h === hash);
  for (let i = 0; i < 50 && !right(await at(page)); i++) await page.waitForTimeout(100);
  await page.waitForTimeout(600);
  assert.ok(right(await at(page)), `${what}: at ${await at(page)}, not ${hash}`);
  assert.equal(await page.locator(OPEN).count(), 0, `${what}: the sheet is gone`);
};
const begin = async ({ page, signIn, freshProfile }, o) => {
  const me = await freshProfile();
  await signIn(me);
  await iphone(page, o);
  return { me, ...(await finger(page)) };
};

// Every line of the menu that `open` opens on the page `from`, pressed one
// after the other: a page comes and stays, Back leads to `from`; a line that
// changes something has changed it.
const LEADS = [[/^(Play|Resume)/, /^#\/play\//], [/^Details/, /^#\/(movie|show|discover)\//], [/^Episodes/, /^#\/show\//]];
const pressAll = async (page, press, open, from, where, { not = null } = {}) => {
  const menu = async () => {
    await open();
    await lines(page).first().waitFor();
    await page.waitForTimeout(320); // (it has slid in)
    return lines(page).allInnerTexts();
  };
  let words = await menu();
  const done = [];
  for (const word of words) {
    const what = `${where}, ${word.split("\n")[0]}`;
    if (!(await lines(page).count())) words = await menu();
    if (not && not.test(word)) continue;
    await press(line(page, word.split("\n")[0]));
    const lead = LEADS.find(([re]) => re.test(word));
    if (lead) {
      await stays(page, lead[1], what);
      await page.goBack();
      await stays(page, from, `${what}, then Back`);
    } else if (/^Share/.test(word)) {
      await page.locator(".modal").waitFor();
      await page.goBack();
      await stays(page, from, `${what}, then Back`);
    } else {
      await stays(page, from, what);
      const now = await menu();
      assert.ok(!now.includes(word), `${what}: the line says the other thing now (${now.join(", ")})`);
      await press({ x: 150, y: 88 }); // (beside the sheet, on what lies under it: the page's name, another tab)
      await stays(page, from, `${where}, a press beside the sheet`);
    }
    done.push(word.split("\n")[0]);
  }
  if (await lines(page).count()) { await page.goBack(); await stays(page, from, `${where}: Back closes it`); }
  return done;
};
const card = (page, title) => page.locator(`#app .card[aria-label^="${title}"]`).first();

for (const lands of [0, 90]) {
  ui.test(`a poster held, then every line of its menu${lands ? "; steps back land late" : ""}`, on, async (h) => {
    const { page, lib, goto } = h;
    const { press, hold } = await begin(h, { lands });
    await goto("#/movies");
    const did = await pressAll(page, press, () => hold(card(page, lib.film1.title)), "#/movies", "Movies");
    assert.deepEqual(did, ["Play", "Details", "Add to My List", "Mark as watched", "Share"]);
    await goto("#/shows");
    await pressAll(page, press, () => hold(card(page, lib.show.title)), "#/shows", "Shows");
  });
}

// "Marked as watched, Undo" stays for some seconds. It lay over the lines of the next sheet, and
// took the press that was meant for Details, still when it had faded out.
ui.test("news on the screen lies over no line of a menu, and takes no press once it fades", on, async (h) => {
  const { page, lib, goto } = h;
  const { press, hold } = await begin(h);
  await goto("#/movies");
  await page.evaluate(async () => { (await import("/js/ui.js")).toast("Marked as watched", null, { label: "Undo", onClick: () => {} }).id = "news"; });
  await hold(card(page, lib.film1.title));
  await lines(page).first().waitFor();
  await page.waitForTimeout(320);
  const covered = () => page.evaluate(() => {
    if (!document.getElementById("news")) return "the news has gone";
    return [...document.querySelectorAll(".menu-line")].filter((l) => { const r = l.getBoundingClientRect(); return [0.1, 0.5, 0.9].some((x) => !l.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2))); }).map((l) => l.textContent).join(", ");
  });
  assert.equal(await covered(), "");
  await press(line(page, "Details"));
  await stays(page, /^#\/movie\//, "Details, with news on the screen");
  await page.evaluate(async () => { const n = (await import("/js/ui.js")).toast("Something else"); n.id = "fading"; n.classList.add("hide"); });
  assert.ok(await page.evaluate(() => { const n = document.getElementById("fading"); const r = n.getBoundingClientRect(); return !n.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), "what fades takes no press");
});

ui.test("Continue Watching: held, and by its dots", on, async (h) => {
  const { page, lib, goto, api } = h;
  const { me, press, hold } = await begin(h);
  await api.setProgress(me, lib.film2.id, 20, lib.film2.duration || 60);
  await api.setProgress(me, lib.e2.id, 20, lib.e2.duration || 60);
  await goto("#/");
  const film = page.locator(`#app .card.wide[aria-label^="${lib.film2.title}"]`).first();
  await film.waitFor();
  const did = await pressAll(page, press, () => hold(film), "#/", "Continue Watching held", { not: /^(Remove from this|Mark as)/ }); // (these take it off the row: the next test)
  for (const w of ["Resume", "Details"]) assert.ok(did.includes(w), `${w} is there: ${did.join(", ")}`);
});

ui.test("the dots of a show under way, and Remove", on, async (h) => {
  const { page, lib, goto, api } = h;
  const { me, press } = await begin(h, { lands: 40 });
  await api.setProgress(me, lib.film2.id, 20, lib.film2.duration || 60);
  await api.setProgress(me, lib.e2.id, 20, lib.e2.duration || 60);
  await goto("#/");
  const show = page.locator(`#app .card.wide[aria-label^="${lib.show.title}"]`).first();
  await show.waitFor();
  for (const [word, to] of [["Resume", `#/play/${lib.e2.id}`], ["Episodes", `#/show/${lib.show.id}`]]) {
    await press(show.locator(".card-more"));
    await lines(page).first().waitFor();
    await page.waitForTimeout(320);
    await press(line(page, word));
    await stays(page, to, word);
    await page.goBack();
    await stays(page, "#/", `${word}, then Back`);
    await show.waitFor();
  }
  await press(show.locator(".card-more"));
  await page.waitForTimeout(400);
  await press(line(page, "Remove"));
  await show.waitFor({ state: "detached" });
  await stays(page, "#/", "Remove");
});

ui.test("My List, Search and Downloads", on, async (h) => {
  const { page, lib, goto } = h;
  const film = { id: "a".repeat(12), infoHash: "a".repeat(40), fileIdx: 0, imdbId: "tt9100007", title: "Coming Film", label: "Coming Film", type: "movie", status: "downloading", phase: "downloading", progress: 0.4, etaSec: 900, mine: true, at: new Date().toISOString(), seenAt: null, smart: false, resolvedAt: null };
  await page.route((u) => u.pathname === "/api/downloads", (r) => r.fulfill({ json: [film] }));
  const { press, hold } = await begin(h);
  await goto("#/downloads");
  const coming = page.locator(".dl-row").first();
  await coming.waitFor();
  for (const [how, open] of [["dots", () => press(coming.locator('[data-ui="downloads.more"]'))], ["held", () => hold(coming)]]) {
    await open();
    await line(page, "Stop getting it").waitFor();
    await page.waitForTimeout(400);
    await press(line(page, "Stop getting it"));
    await page.locator(".modal").waitFor();
    await page.goBack();
    await stays(page, "#/downloads", `Downloads, ${how}, Stop getting it, then Back`);
  }
  await goto("#/search/Test");
  const found = card(page, lib.film1.title);
  await found.waitFor();
  await page.waitForTimeout(1200); // (what comes in late has come in)
  const place = await at(page);
  await hold(found);
  await page.waitForTimeout(400);
  await press(line(page, "Add to My List"));
  await stays(page, place, "Search, Add to My List");
  await hold(found);
  await page.waitForTimeout(400);
  await press(line(page, "Details"));
  await stays(page, `#/movie/${lib.film1.id}`, "Search, Details");
  await goto("#/list");
  await card(page, lib.film1.title).waitFor();
  for (const [word, to] of [["Play", `#/play/${lib.film1.id}`], ["Details", `#/movie/${lib.film1.id}`]]) {
    await hold(card(page, lib.film1.title));
    await page.waitForTimeout(400);
    await press(line(page, word));
    await stays(page, to, `My List, ${word}`);
    await page.goBack();
    await stays(page, "#/list", `My List, ${word}, then Back`);
  }
});

ui.test("a title's own menus, and the panels over a film", on, async (h) => {
  const { page, lib, goto, api } = h;
  const { me, press, hold } = await begin(h, { lands: 40 });
  const begun = () => api.setProgress(me, lib.e2.id, 20, lib.e2.duration || 60);
  const here = `#/show/${lib.show.id}`;
  const ep = page.locator('.ep[data-ep] .ep-go[aria-label*="2"]').first();
  for (const open of [() => hold(ep), () => press(page.locator('[aria-label="More about episode 2"]'))]) {
    await begun();
    await goto("#/shows");
    await goto(here);
    await ep.waitFor();
    await open();
    await page.waitForTimeout(400);
    await press(line(page, "Start from the beginning"));
    await stays(page, new RegExp(`^#/play/${lib.e2.id}`), "an episode from its beginning");
    await page.goBack();
    await stays(page, here, "Back from the film");
  }
  // in the player: another episode, from the panel; Back leads to the show, not to the first film
  await goto(`#/play/${lib.e2.id}`, { selector: "#app .player video" });
  await page.waitForFunction(() => { const v = document.querySelector(".player video"); return v && v.currentTime > 0.2; }, null, { timeout: 30000 });
  await press({ x: 196, y: 330 });
  await page.waitForTimeout(300);
  await page.evaluate(() => { if (!document.querySelector(".player-panel")) document.querySelector('.player [aria-label="Episodes"]').click(); });
  await page.locator(".player-panel .epi").nth(2).waitFor();
  await page.waitForTimeout(400);
  await press(page.locator(".player-panel .epi").nth(2));
  await stays(page, new RegExp(`^#/play/${lib.e3.id}`), "the third episode");
  await page.goBack();
  await stays(page, here, "Back from the third episode");
});

// A finger that rolls a little while it presses is a press: Safari reports every pixel.
ui.test("a press that moves six pixels is not taken for a pull; a real pull still is", on, async (h) => {
  const { page, goto } = h;
  const { pull } = await begin(h);
  await goto("#/movies");
  const menu = async () => { await page.locator("[data-ui='browse.sort.open']").click(); await lines(page).nth(2).waitFor(); await page.waitForTimeout(400); };
  await menu();
  await page.evaluate(() => addEventListener("touchmove", (e) => { window.taken = window.taken || e.defaultPrevented; }));
  const taken = async (far) => { await pull(lines(page).nth(2), far); return page.evaluate(() => !!window.taken); };
  assert.equal(await taken(6), false);
  if (!safari.on) { // (WebKit's build here makes no press of a touch: the menu stays)
    await page.locator(OPEN).waitFor({ state: "detached" }); // the line did its work
    await menu();
  }
  assert.equal(await taken(150), true);
  await stays(page, /^#\/movies/, "pulled away");
});

// The keyboard lies over a sheet at the foot of the page. The site puts the cursor in a field
// with preventScroll, and an iPhone keeps to that (WebKit bug 236584): it stays underneath.
ui.test("while the keyboard is up a sheet with a field stands on it, and comes down again", on, async (h) => {
  const { page, goto } = h;
  await begin(h);
  await goto("#/movies");
  const keys = (px) => page.evaluate((px) => {
    Object.defineProperty(visualViewport, "height", { configurable: true, get: () => document.documentElement.clientHeight - px });
    visualViewport.dispatchEvent(new Event("resize"));
  }, px);
  const foot = () => page.evaluate(() => Math.round(document.querySelector(".modal").getBoundingClientRect().bottom));
  await page.evaluate(async () => { const m = await import("/js/ui.js"); m.promptSheet({ title: "This device's name", text: "Your phone calls it this." }); });
  await page.locator(".modal input").waitFor();
  await page.waitForTimeout(500);
  assert.equal(await foot(), PHONE.height);
  await keys(336);
  assert.equal(await foot(), PHONE.height - 336);
  assert.ok(await page.evaluate(() => document.querySelector(".modal-foot").getBoundingClientRect().bottom <= document.documentElement.clientHeight - 336 && document.querySelector(".modal").getBoundingClientRect().top > 0), "all of it is seen, its buttons too");
  await keys(0);
  assert.equal(await foot(), PHONE.height);
  // (the cursor in a field is no keyboard: a sheet taller than the screen keeps its head and its buttons on it)
  await page.evaluate(() => { document.querySelector(".modal-body").append(Object.assign(document.createElement("div"), { style: "height: 1200px" })); });
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "INPUT");
  assert.ok(await page.evaluate(() => document.querySelector(".modal").getBoundingClientRect().top > 0), "no taller than the screen");
  await keys(80); // (a bar of the browser's own)
  assert.equal(await foot(), PHONE.height);
  // a field far down in a long sheet comes back into view when the sheet gets shorter
  await page.evaluate(() => { const i = document.activeElement; i.before(Object.assign(document.createElement("div"), { style: "height: 520px" })); i.scrollIntoView({ block: "nearest" }); });
  await keys(336);
  const field = await page.evaluate(() => { const f = document.activeElement.getBoundingClientRect(); const b = document.querySelector(".modal-body").getBoundingClientRect(); return { above: Math.round(f.top - b.top), below: Math.round(b.bottom - f.bottom) }; });
  assert.ok(field.above >= 0 && field.below >= 0, `the field is seen: ${JSON.stringify(field)}`);
  // the smallest phone: Children mode has two buttons and a field, and the field has its room
  await keys(0);
  await page.evaluate(() => history.back());
  await page.waitForSelector(".modal", { state: "detached" });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(async () => { (await import("/js/childmode.js")).openChildMode(); });
  await page.locator(".modal input").waitFor();
  await page.waitForTimeout(500);
  await page.locator(".modal input").focus();
  await keys(253);
  const small = await page.evaluate(() => { const f = document.activeElement.getBoundingClientRect(); const b = document.querySelector(".modal-body").getBoundingClientRect(); return { above: Math.round(f.top - b.top), below: Math.round(b.bottom - f.bottom) }; });
  assert.ok(small.above >= 0 && small.below >= 0, `the passcode is seen: ${JSON.stringify(small)}`);
});

// (WebKit's build here moves nothing for a finger: there it is told by who took the drag)
ui.test("the page under a sheet lies still under a finger; what is long in a sheet moves", on, async (h) => {
  const { page, lib, goto } = h;
  const { pull, hold } = await begin(h);
  await goto("#/movies");
  await page.addStyleTag({ content: "#app { min-height: 3000px }" });
  await page.evaluate(() => { window.took = []; addEventListener("touchmove", (e) => took.push(e.defaultPrevented)); });
  const drag = async (what) => {
    const y = await page.evaluate(() => { took = []; return scrollY; });
    await pull(what, -160);
    await page.waitForTimeout(250);
    return page.evaluate((y) => ({ moved: Math.round(scrollY - y), held: took.filter(Boolean).length > took.length / 2 }), y);
  };
  await hold(card(page, lib.film1.title));
  await lines(page).first().waitFor();
  assert.deepEqual(await drag({ x: 196, y: 240 }), { moved: 0, held: true }, "beside the sheet");
  assert.deepEqual(await drag(lines(page).first()), { moved: 0, held: true }, "on a menu that is all in sight");
  assert.equal(await lines(page).count() > 0, true, "the menu is still there");
  await page.goBack();
  await stays(page, "#/movies", "Back");
  await page.evaluate(async () => { const { openDialog } = await import("/js/ui.js"); openDialog({ title: "Long", body: Array.from({ length: 60 }, (_, i) => Object.assign(document.createElement("p"), { textContent: `Line ${i}` })) }); });
  await page.locator(".modal-body").waitFor();
  await page.waitForTimeout(320);
  assert.deepEqual(await drag({ x: 196, y: 600 }), { moved: 0, held: false }, "in a long sheet");
  if (!safari.on) assert.ok(await page.locator(".modal-body").evaluate((n) => n.scrollTop) > 60, "the sheet moved");
  await page.goBack();
  await stays(page, "#/movies", "Back");
  const free = await drag({ x: 196, y: 600 });
  assert.ok(!free.held && (safari.on || free.moved > 60), `with no sheet the page moves: ${JSON.stringify(free)}`);
});

// Safari paints a live blur in parts and loses some of them under a sheet that slides in
// (elia's photo: the left side and the top stayed clear). So nothing there has one, and what
// is read on it is read on a colour of its own.
ui.test("no sheet, dialog or panel leans on a live blur", on, async (h) => {
  const { page, lib, goto } = h;
  await begin(h);
  await goto("#/movies");
  const look = async (what) => {
    const bad = await page.evaluate(() => {
      const out = [];
      for (const n of document.querySelectorAll(".panel, .modal, .player-card, .player-note, .panel *, .modal *")) {
        const s = getComputedStyle(n);
        if (s.backdropFilter !== "none") out.push(`${n.className}: ${s.backdropFilter}`);
        if (n.matches(".panel, .modal, .player-card, .player-note") && (!/linear-gradient\(180deg, rgb\([^a]*\)$|linear-gradient\(rgb\([^a]*\)$/.test(s.backgroundImage))) out.push(`${n.className}: seen through, ${s.backgroundImage}`);
      }
      return out;
    });
    assert.deepEqual(bad, [], what);
  };
  await page.locator("[data-ui='browse.sort.open']").click();
  await page.locator(".menu").waitFor();
  await look("Sort and filter");
  await page.goBack();
  await stays(page, "#/movies", "Back");
  await page.evaluate(async () => { const m = await import("/js/ui.js"); m.confirmSheet({ title: "Sure?", text: "Words" }); });
  await page.locator(".modal").waitFor();
  await look("a question");
  await page.goBack();
  await goto(`#/play/${lib.e1.id}`, { selector: "#app .player video" });
  await page.waitForFunction(() => document.querySelector('.player [aria-label="Settings"]'));
  await page.evaluate(() => document.querySelector('.player [aria-label="Settings"]').click());
  await page.locator(".player-panel").waitFor();
  await look("the player's settings");
});

ui.run({ concurrency: 2 });
