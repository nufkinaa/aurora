// The profile menu on a computer (the avatar's chip, top right), redesigned
// 2026-12-11. elia: twelve plain lines, no icons, no grouping, while the
// phone's More menu shows the same places with icons, a rule between groups
// and the page you are on lit — "the two should feel like one product".
// Pinned here:
//  · every line leads with its icon, the icons in one column, the words in
//    the next (your name on the words' line, your avatar on the icons');
//  · the groups and their order: you | your places | help | the way out;
//  · the page you are on is lit, and said (aria-current), as More does;
//  · the keyboard: Enter opens it on its first line, the arrows walk it in
//    order and stay inside, Escape closes it and the chip has the focus
//    again; opened with a pointer, no line is lit until one is pointed at;
//  · rows are 40 px or more (56 with a second line, 44 under a finger);
//  · it hangs from its chip (8 below, right edges on one line) and never
//    runs off the foot of a short window: you and the way out stay in view,
//    the lines between them scroll.
const assert = require("node:assert/strict");
const { suite } = require("./helpers");

const ui = suite({
  setup: async (srv) => {
    // an account that can sign out (the menu's last line)
    const p = await srv.api.createProfile("Mira");
    await srv.api.post("/api/auth/claim", { profileId: p.id, username: "mira" }, await srv.api.as(p));
    srv.profiles.mira = { ...p, username: "mira" };
    // and one that keeps the classic look (its own, so no other test here sees it change)
    const c = await srv.api.createProfile("Otto");
    await srv.api.post("/api/auth/claim", { profileId: c.id, username: "otto" }, await srv.api.as(c));
    await srv.api.ok("PUT", `/api/profiles/${c.id}`, { look: "legacy" }, await srv.api.as(c));
    srv.profiles.otto = { ...c, username: "otto" };
  },
});
const WIDE = { width: 1440, height: 900 };
const NARROW = { width: 1024, height: 720 };
const SHORT = { width: 1024, height: 560 };
const PHONE = { width: 390, height: 844 };

// a browser signed in to an account: its session cookie, then its profile
const as = async ({ api, context, srv, signIn }, p) => {
  const login = await api.post("/api/auth/login", { username: p.username, password: p.password });
  await context.addCookies([{ name: "aurora_session", value: login.session, url: srv.url }]);
  await signIn(p);
  return p;
};
const asMira = (h) => as(h, h.profiles.mira);

// The open menu, at rest (it drops in: measured once that is over).
const settle = (page) => page.evaluate(() => Promise.all(document.querySelector(".nav-menu-wrap").getAnimations({ subtree: true })
  .filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
const openWithPointer = async (page) => {
  if ((page.viewportSize() || {}).width < 600) await page.tap("#nav-profile"); else await page.click("#nav-profile");
  await page.waitForSelector(".nav-menu");
  await settle(page);
};
const openWithKeys = async (page) => {
  // (the pointer somewhere the menu will not open under it: a row under a
  // resting pointer takes the focus, as everywhere on the site)
  await page.mouse.move(200, 400);
  await page.focus("#nav-profile");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".nav-menu");
  await settle(page);
};
// what the menu is made of, top to bottom: "head a b | c d | e"
const shape = (page) => page.evaluate(() => [...document.querySelectorAll(".nav-menu .nav-menu-head, .nav-menu .nav-menu-rule, .nav-menu .nav-menu-item")]
  .map((n) => (n.matches(".nav-menu-rule") ? "|" : n.matches(".nav-menu-head") ? "head" : n.dataset.menu)).join(" "));
const focused = (page) => page.evaluate(() => (document.activeElement && (document.activeElement.dataset.menu || document.activeElement.id)) || "");
const measure = (page) => page.evaluate(() => {
  const menu = document.querySelector(".nav-menu");
  const box = (n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height, mid: r.left + r.width / 2 }; };
  const rows = [...menu.querySelectorAll(".nav-menu-item")].map((n) => {
    const svg = n.querySelector(".nav-menu-icon svg");
    const cs = getComputedStyle(n);
    return {
      id: n.dataset.menu, tag: n.tagName, role: n.getAttribute("role"), h: n.offsetHeight, two: !!n.querySelector(".nav-menu-count"),
      words: n.querySelector(".nav-menu-label").textContent, sub: n.querySelector(".nav-menu-count")?.textContent || null,
      icon: svg ? box(svg) : null, iconHidden: n.querySelector(".nav-menu-icon")?.getAttribute("aria-hidden"), label: box(n.querySelector(".nav-menu-label")),
      color: cs.color, size: cs.fontSize, weight: cs.fontWeight,
    };
  });
  return {
    rows, menu: box(menu), chip: box(document.getElementById("nav-profile")), vw: innerWidth, vh: innerHeight,
    avatar: box(menu.querySelector(".nav-menu-head .avatar")), name: box(menu.querySelector(".nav-menu-name")),
    who: menu.querySelector(".nav-menu-name").textContent, at: menu.querySelector(".nav-menu-sub")?.textContent || null,
    rules: [...menu.querySelectorAll(".nav-menu-rule")].map((n) => ({ role: n.getAttribute("role"), h: n.offsetHeight })),
    menuRole: menu.getAttribute("role"), expanded: document.getElementById("nav-profile").getAttribute("aria-expanded"),
  };
});

const ORDER = ["switch", "children", "settings", "downloads", "saved", "calendar", "new", "group", "party", "apps", "report", "signout"];
const WORDS = {
  switch: "Switch profile", children: "Children mode", settings: "Settings", downloads: "My downloads", saved: "On this device",
  calendar: "Calendar", new: "What's new", group: "Pick together", party: "Join a watch party", apps: "Get the apps", report: "Report a problem", signout: "Sign out",
};

for (const [name, viewport] of [["1440 px", WIDE], ["1024 px", NARROW], ["a phone", PHONE]]) {
  ui.test(`${name}: every line has its icon, in one column, the words in the next; three groups and the way out; rows of 40 px or more`, { viewport }, async (h) => {
    const { page, goto } = h;
    const me = await asMira(h);
    await goto("#/");
    await openWithPointer(page);
    assert.equal(await shape(page), "head switch children settings | downloads saved calendar new group party | apps report | signout");
    const m = await measure(page);
    assert.equal(m.who, me.name);
    assert.equal(m.at, "@mira");
    assert.equal(m.menuRole, "menu");
    assert.equal(m.expanded, "true");
    assert.deepEqual(m.rows.map((r) => r.id), ORDER);
    assert.deepEqual(m.rules.map((r) => r.role), ["separator", "separator", "separator"]);
    for (const r of m.rules) assert.equal(r.h, 1, "a hairline");
    const floor = viewport === PHONE ? 44 : 40;
    for (const r of m.rows) {
      assert.equal(r.words, WORDS[r.id], r.id);
      assert.equal(r.role, "menuitem", r.id);
      assert.ok(r.icon, `${r.id}: no icon`);
      assert.equal(r.iconHidden, "true", `${r.id}: the icon is read out`);
      assert.deepEqual([r.icon.w, r.icon.h], [20, 20], `${r.id}: the icon's size`);
      assert.ok(r.h >= floor, `${r.id}: ${r.h}px tall`);
      if (viewport !== PHONE) assert.equal(r.h, r.two ? 56 : 40, `${r.id}: ${r.h}px tall`);
      // the icon stands in the middle of its row, the words on the row's line
      assert.ok(Math.abs((r.icon.top + r.icon.bottom) / 2 - (r.label.top + r.label.bottom) / 2) <= (r.two ? 9 : 1), `${r.id}: the icon is off the words' line`);
    }
    // one column of icons, one of words
    const iconLeft = m.rows.map((r) => Math.round(r.icon.left * 10) / 10);
    const labelLeft = m.rows.map((r) => Math.round(r.label.left * 10) / 10);
    assert.equal(new Set(iconLeft).size, 1, `the icons' column: ${iconLeft.join(" ")}`);
    assert.equal(new Set(labelLeft).size, 1, `the words' column: ${labelLeft.join(" ")}`);
    // you: the avatar on the icons' line, the name on the words'
    assert.ok(Math.abs(m.avatar.mid - m.rows[0].icon.mid) <= 0.5, `the avatar's middle ${m.avatar.mid} against the icons' ${m.rows[0].icon.mid}`);
    assert.ok(Math.abs(m.name.left - m.rows[0].label.left) <= 0.5, `the name starts at ${m.name.left}, the words at ${m.rows[0].label.left}`);
    // Get the apps is a page of its own: a link, drawn as the buttons are
    const apps = m.rows.find((r) => r.id === "apps"), plain = m.rows.find((r) => r.id === "report");
    assert.equal(apps.tag, "A");
    assert.deepEqual([apps.color, apps.size, apps.weight, apps.h], [plain.color, plain.size, plain.weight, plain.h]);
    // the way out keeps its red, and nothing else has it
    const out = m.rows.find((r) => r.id === "signout");
    assert.equal(out.color, "rgb(255, 130, 150)");
    assert.equal(m.rows.filter((r) => r.color === out.color).length, 1);
    // it hangs from its chip, inside the window
    assert.ok(Math.abs(m.menu.top - m.chip.bottom - 8) <= 1, `the menu starts ${m.menu.top - m.chip.bottom}px under its chip`);
    assert.ok(Math.abs(m.menu.right - m.chip.right) <= 1, `the menu ends ${m.menu.right - m.chip.right}px past its chip`);
    assert.ok(m.menu.left >= 8 && m.menu.bottom <= m.vh - 8, "inside the window");
    assert.equal(m.menu.w, 264);
  });
}

ui.test("the classic look: the same lines, icons, groups and rows", { viewport: WIDE }, async (h) => {
  const { page, goto } = h;
  await as(h, h.profiles.otto);
  await goto("#/");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.look || "legacy"), "legacy");
  await openWithPointer(page);
  assert.equal(await shape(page), "head switch children settings | downloads saved calendar new group party | apps report | signout");
  const m = await measure(page);
  for (const r of m.rows) {
    assert.ok(r.icon && r.icon.w === 20, `${r.id}: no icon`);
    assert.equal(r.h, r.two ? 56 : 40, `${r.id}: ${r.h}px tall`);
  }
  assert.equal(new Set(m.rows.map((r) => Math.round(r.icon.left))).size, 1);
  assert.ok(Math.abs(m.menu.top - m.chip.bottom - 8) <= 1 && Math.abs(m.menu.right - m.chip.right) <= 1, "it hangs from its chip");
  assert.ok(m.menu.bottom <= m.vh - 8);
  if (process.env.MENU_SHOTS) await page.screenshot({ path: `${process.env.MENU_SHOTS}/classic.png` });
});

ui.test("the page you are on is lit and said, as in the phone's More; on a page the menu has no line for, nothing is", { viewport: WIDE }, async (h) => {
  const { page, goto } = h;
  await asMira(h);
  const lit = () => page.evaluate(() => [...document.querySelectorAll(".nav-menu-item")].filter((n) => n.classList.contains("active") || n.hasAttribute("aria-current"))
    .map((n) => `${n.dataset.menu}:${n.classList.contains("active")}:${n.getAttribute("aria-current")}`));
  await goto("#/");
  await openWithPointer(page);
  assert.deepEqual(await lit(), []);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".nav-menu", { state: "detached" });
  for (const [hash, id] of [["#/calendar", "calendar"], ["#/preferences", "settings"], ["#/downloads", "downloads"]]) {
    await goto(hash);
    await openWithPointer(page);
    assert.deepEqual(await lit(), [`${id}:true:page`], hash);
    // lit: a pane of its own, unlike the line under it
    const [on, off] = await page.evaluate((id) => {
      const a = document.querySelector(`.nav-menu-item[data-menu="${id}"]`), b = document.querySelector('.nav-menu-item[data-menu="report"]');
      return [a, b].map((n) => { const cs = getComputedStyle(n); return `${cs.backgroundImage}|${cs.backgroundColor}`; });
    }, id);
    assert.notEqual(on, off, `${id} is drawn as any other line`);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".nav-menu", { state: "detached" });
  }
});

ui.test("the keyboard: Enter opens it on its first line, the arrows walk it in order and stay inside, Escape closes it and gives the chip the focus back", { viewport: WIDE }, async (h) => {
  const { page, goto } = h;
  await asMira(h);
  await goto("#/");
  assert.equal(await page.getAttribute("#nav-profile", "aria-haspopup"), "menu");
  assert.equal(await page.getAttribute("#nav-profile", "aria-expanded"), "false");
  await openWithKeys(page);
  assert.equal(await page.getAttribute("#nav-profile", "aria-expanded"), "true");
  const walked = [await focused(page)];
  for (let i = 1; i < ORDER.length; i++) { await page.keyboard.press("ArrowDown"); walked.push(await focused(page)); }
  assert.deepEqual(walked, ORDER, "down the menu, line by line");
  // the keyboard's line is drawn: turned over white, as More's is
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).backgroundColor), "rgb(255, 255, 255)");
  // the last line is the end: the arrows do not leave the menu, whichever way
  for (const key of ["ArrowDown", "ArrowRight", "ArrowLeft"]) { await page.keyboard.press(key); assert.equal(await focused(page), "signout", key); }
  const back = [];
  for (let i = 1; i < ORDER.length; i++) { await page.keyboard.press("ArrowUp"); back.push(await focused(page)); }
  assert.deepEqual(back, ORDER.slice(0, -1).reverse(), "and back up");
  await page.keyboard.press("ArrowUp");
  assert.equal(await focused(page), "switch", "the first line is the top");
  await page.keyboard.press("End");
  assert.equal(await focused(page), "signout");
  await page.keyboard.press("Home");
  assert.equal(await focused(page), "switch");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".nav-menu-wrap", { state: "detached" });
  assert.equal(await focused(page), "nav-profile", "the chip has the focus again");
  assert.equal(await page.getAttribute("#nav-profile", "aria-expanded"), "false");
  // and the arrows are the page's again
  await page.keyboard.press("ArrowLeft");
  assert.notEqual(await focused(page), "nav-profile");

  // Enter on a line goes there, and the menu is gone
  await openWithKeys(page);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(page), "settings");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => location.hash === "#/preferences");
  assert.equal(await page.locator(".nav-menu-wrap").count(), 0);
});

ui.test("opened with the pointer, no line is lit until one is pointed at or an arrow is pressed; a press beside it closes it", { viewport: WIDE }, async (h) => {
  const { page, goto } = h;
  await asMira(h);
  await goto("#/");
  await openWithPointer(page);
  assert.equal(await page.evaluate(() => !!document.activeElement.closest(".nav-menu-item")), false, "a line took the focus");
  const white = () => page.evaluate(() => [...document.querySelectorAll(".nav-menu-item")].filter((n) => getComputedStyle(n).backgroundColor === "rgb(255, 255, 255)").map((n) => n.dataset.menu));
  assert.deepEqual(await white(), []);
  // (2026-12-11, with the button states: the pointer gives a line the light
  // lift, not the keyboard's white row and ring — focus.js focuses what is
  // pointed at with focusVisible: false)
  await page.hover('.nav-menu-item[data-menu="calendar"]');
  await page.waitForFunction(() => { const bg = getComputedStyle(document.querySelector('.nav-menu-item[data-menu="calendar"]')).backgroundColor; return bg !== "rgba(0, 0, 0, 0)" && bg !== "rgb(255, 255, 255)"; });
  assert.deepEqual(await white(), [], "the pointer lit a line white, as the keyboard does");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(page), "new");
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.nav-menu-item[data-menu="new"]')).backgroundColor === "rgb(255, 255, 255)");
  assert.deepEqual(await white(), ["new"], "the keyboard's line is the white row");
  // beside the menu
  await page.mouse.click(300, 500);
  await page.waitForSelector(".nav-menu-wrap", { state: "detached" });
  assert.equal(await page.getAttribute("#nav-profile", "aria-expanded"), "false");
  // from nothing lit, the first arrow lands on the first line
  await page.mouse.move(200, 400);
  await openWithPointer(page);
  await page.mouse.move(200, 400);
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(page), "switch");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".nav-menu-wrap", { state: "detached" });
  // the browser's own Back, with the menu open: the page under it changes, the menu goes
  await goto("#/calendar");
  await openWithPointer(page);
  await page.goBack();
  await page.waitForSelector(".nav-menu-wrap", { state: "detached" });
  assert.equal(await page.evaluate(() => location.hash), "#/");
  assert.equal(await page.getAttribute("#nav-profile", "aria-expanded"), "false");
  // and the chip says what it opens
  assert.equal(await page.getAttribute("#nav-profile", "title"), "Profile menu");
});

ui.test("a window too short for it: the menu stays inside, you and Sign out stay in view, the lines between scroll and the keyboard reaches every one", { viewport: SHORT }, async (h) => {
  const { page, goto } = h;
  await asMira(h);
  await goto("#/");
  await openWithKeys(page);
  const at = () => page.evaluate(() => {
    const box = (n) => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
    const menu = document.querySelector(".nav-menu"), l = menu.querySelector(".nav-menu-list");
    const m = box(menu), lr = box(l), a = box(document.activeElement), head = box(menu.querySelector(".nav-menu-head")), out = box(menu.querySelector('[data-menu="signout"]'));
    const inside = (b, o) => b.top >= o.top - 1 && b.bottom <= o.bottom + 1;
    return {
      bottom: innerHeight - m.bottom, over: l.scrollHeight - l.clientHeight, top: l.scrollTop,
      above: l.classList.contains("more-above"), below: l.classList.contains("more-below"),
      focusInView: document.activeElement.closest(".nav-menu-list") ? inside(a, lr) : inside(a, m),
      // (clear of the fade at an end that has more)
      focusClear: !document.activeElement.closest(".nav-menu-list") || ((!l.classList.contains("more-above") || a.top >= lr.top + 40) && (!l.classList.contains("more-below") || a.bottom <= lr.bottom - 40)),
      headIn: inside(head, m) && head.bottom <= lr.top + 1, outIn: inside(out, m) && out.top >= lr.bottom - 1,
      page: document.body.scrollTop + window.scrollY,
    };
  });
  const a = await at();
  assert.ok(a.bottom >= 8, `the menu ends ${a.bottom}px above the window's foot`);
  assert.ok(a.over > 40, "the list has more than fits");
  assert.deepEqual([a.above, a.below], [false, true], "it fades where there is more: below");
  assert.ok(a.headIn && a.outIn, "you and Sign out are in view, either side of the list");
  const walked = [await focused(page)];
  for (let i = 1; i < ORDER.length; i++) {
    await page.keyboard.press("ArrowDown");
    walked.push(await focused(page));
    // (at rest: the list brings the line clear of its fade by scrolling, and
    // a slower machine reads the place before the scroll has landed)
    await page.waitForFunction(() => new Promise((res) => {
      const l = document.querySelector(".nav-menu-list");
      const t0 = l.scrollTop;
      setTimeout(() => res(l.scrollTop === t0), 120);
    }));
    const now = await at();
    assert.ok(now.focusInView, `${walked[i]} took the focus out of view`);
    assert.ok(now.focusClear, `${walked[i]} took the focus under the fade`);
  }
  assert.deepEqual(walked, ORDER, "line by line, also through the ones that were out of view");
  // (its edges are told on the scroll)
  await page.waitForFunction(() => { const l = document.querySelector(".nav-menu-list"); return l.scrollTop + l.clientHeight >= l.scrollHeight - 2 && !l.classList.contains("more-below"); });
  const b = await at();
  assert.deepEqual([b.above, b.below], [true, false], "and now above");
  assert.ok(b.headIn && b.outIn);
  assert.equal(b.page, 0, "the page behind did not move");
  // and back to the top
  await page.keyboard.press("Home");
  assert.equal(await focused(page), "switch");
  await page.waitForFunction(() => document.querySelector(".nav-menu-list").scrollTop === 0);
});

// (test/ui/niso-reports.test.js holds the count's words; here: how the line is drawn)
const job = (over = {}) => ({
  id: "aaaaaaaaaaaa", infoHash: "a".repeat(40), fileIdx: 0, imdbId: "tt7700002", title: "Some Film", label: "Some Film", type: "movie",
  season: null, episode: null, quality: "1080p", sizeBytes: 4e9, poster: null, provider: null,
  status: "downloading", phase: "downloading", copyProgress: null, progress: 0, downloadSpeed: 0, peers: 0,
  error: null, at: new Date().toISOString(), approvedAt: null, doneAt: null,
  holdReason: null, autoApproved: true, seenAt: null, smart: false, resolvedAt: null, libraryId: null,
  race: null, raceNote: null, mine: true, replaces: null, canceledBy: null, ...over,
});
const MINT = "rgb(140, 255, 190)";
for (const [what, jobs, words, live] of [
  ["quiet when nothing is moving", [job({ id: "b", status: "done", libraryId: "lib1" })], "1 ready", false],
  ["mint while one is coming down", [job(), job({ id: "b", status: "done", libraryId: "lib1" })], "1 downloading · 1 ready", true],
]) {
  ui.test(`My downloads says how many are where on a second line: ${what}`, { viewport: WIDE }, async (h) => {
    const { page, goto } = h;
    await page.route((url) => url.pathname === "/api/downloads", (route) => route.fulfill({ json: jobs }));
    await asMira(h);
    await goto("#/downloads");
    await page.waitForSelector(".dl-summary:not(.hidden)");
    await openWithPointer(page);
    const line = await page.evaluate(() => {
      const row = document.querySelector(".nav-menu-dl"), sub = row.querySelector(".nav-menu-count"), label = row.querySelector(".nav-menu-label").getBoundingClientRect(), cs = getComputedStyle(sub);
      return { words: sub.textContent, h: row.offsetHeight, live: row.classList.contains("live"), color: cs.color, size: cs.fontSize, under: sub.getBoundingClientRect().top >= label.bottom - 1, left: sub.getBoundingClientRect().left - label.left };
    });
    assert.deepEqual({ ...line, color: null }, { words, h: 56, live, color: null, size: "12px", under: true, left: 0 });
    assert.equal(line.color === MINT, live, `the line is ${line.color}`);
  });
}

ui.run({ concurrency: 2 });
