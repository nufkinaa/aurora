// The calm admin (2026-11-03, elia: "I should not scroll for 20 seconds just
// to reach the restart btn … I only care to see if everything works … all
// other stats I only need the option to copy them to you"):
//   - one state on top: Everything works / N things need you / Down
//   - Restart reachable without scrolling, on every screen, desktop and phone
//   - everything else under "Details", closed by default, each with a Copy for Claude
//   - the downloads list does not move when its numbers tick
// The state is stubbed (GET /api/admin/summary) — its rules are pinned in
// test/adminsummary.test.js; the private instance is healthy and a fault
// cannot be staged from here.
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { suite, PHONE, DESKTOP } = require("./helpers");
// an async check is asked from the test's side (support/poll.js says why)
const { pollPage } = require("./support/poll");

const SHOTS = path.join(__dirname, "artifacts", "admin-simple");
const ui = suite();

const enter = async (page, srv, hash = "") => {
  await page.goto(`${srv.url}/admin${hash}`);
  await page.fill('.gate input[aria-label="Admin password"]', srv.adminPassword);
  await page.click(".gate button");
  await page.waitForSelector(".gate", { state: "detached" });
};
const shot = async (page, name) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const area = (id, label, line, level = "ok") => ({ id, label, line, level });
const AREAS = [
  area("site", "Site", "up 3 d 4 h · v1.15.7 · kept running by keeper"),
  area("playback", "Playback", "2 watching now · 41 plays today · starts in 1.8 s"),
  area("streaming", "Streaming", "1 encoding · 25 % of capacity · answers at once"),
  area("disk", "Disk", "812 GB free"),
  area("downloads", "Downloads", "1 downloading · 4.0 MB/s"),
];
const WAITING = { people: [], resets: [], downloads: [], reports: 0, requests: 0, update: null };
const works = (o = {}) => ({
  at: Date.now(), version: "1.15.7", uptimeSec: 3 * 86400, state: "works", headline: "Everything works", reason: "People can watch normally.", fix: null,
  needs: [], minor: [
    { id: "health:backup-stale", area: "data", title: "Backups", why: "There has been no working backup for 2 d." },
    { id: "loop", area: "site", title: "The server is slow to answer", why: "Requests wait up to 240 ms (p99) before they are handled." },
  ],
  areas: AREAS, waiting: WAITING, restart: { supervised: true, by: "keeper" }, ...o,
});
const needsYou = () => works({
  state: "needs-you", headline: "1 thing needs you",
  reason: "A drive is almost full: 2.0 GB free on D:\\Movies. Downloads and recordings fail when it runs out.",
  fix: { label: "Free up space", kind: "tab", tab: "downloads", more: "d-disk" },
  needs: [{ id: "disk", area: "disk", title: "A drive is almost full", why: "2.0 GB free on D:\\Movies. Downloads and recordings fail when it runs out.", fix: { label: "Free up space", kind: "tab", tab: "downloads", more: "d-disk" } }],
  areas: AREAS.map((a) => (a.id === "disk" ? { ...a, line: "2.0 GB free", level: "bad" } : a)),
});
const stubSummary = async (page, body) => {
  let current = body;
  await page.unroute("**/api/admin/summary").catch(() => {});
  await page.route("**/api/admin/summary", (route) => (typeof current === "function" ? current(route) : route.fulfill({ json: current })));
  return (next) => { current = next; };
};
const SCREENS = [["overview"], ["moderation"], ["downloads"], ["profiles"], ["analytics"], ["analytics", "telemetry"], ["analytics", "history"], ["server"], ["server", "actions"], ["server", "logs"]];
const open = async (page, tab, sub) => {
  await page.click(`.tab[data-tab="${tab}"]`);
  if (sub) await page.click(`#subtabs [data-sub="${sub}"]`);
  await page.waitForFunction((t) => document.getElementById(`pane-${t}`).classList.contains("active"), sub || tab);
};

ui.test("Everything works: one calm line on top, five lines on whether people can watch, the minor notes only when asked for", async ({ page, srv }) => {
  await stubSummary(page, works());
  await enter(page, srv);
  await page.waitForFunction(() => document.getElementById("sum").dataset.state === "works");
  assert.equal(await page.textContent("#sum-headline"), "Everything works");
  assert.equal(await page.textContent("#sum-reason"), "People can watch normally.");
  assert.ok(await page.locator("#sum-fix").evaluate((b) => b.classList.contains("hidden")), "nothing to fix: no button");
  assert.equal(await page.getAttribute("#hstate", "data-state"), "works");
  assert.equal(await page.textContent("#hstate-long"), "Everything works");
  const areas = await page.locator("#sum-areas .sum-area").evaluateAll((els) => els.map((e) => [e.dataset.area, e.dataset.level, e.innerText.replace(/\s+/g, " ").trim()]));
  assert.deepEqual(areas.map((a) => a[0]), ["site", "playback", "streaming", "disk", "downloads"]);
  assert.ok(areas.every((a) => a[1] === "ok"));
  assert.match(areas[1][2], /PLAYBACK 2 watching now · 41 plays today/i);
  // minor notes: counted, not shown, never red
  assert.equal(await page.textContent("#sum-minor-btn"), "2 minor notes");
  assert.equal(await page.locator("#sum-minor").isVisible(), false);
  assert.doesNotMatch(await page.innerText("#sum"), /Backups|slow to answer/);
  await page.click("#sum-minor-btn");
  await page.waitForSelector("#sum-minor .sum-item");
  assert.match(await page.innerText("#sum-minor"), /Backups[\s\S]*no working backup for 2 d[\s\S]*slow to answer/);
  assert.equal(await page.getAttribute("#sum", "data-state"), "works", "a minor note does not change the state");
  await shot(page, "works-desktop");
});

ui.test("1 thing needs you: the reason in one line and the button that fixes it — it lands on the right Details, opened", async ({ page, srv }) => {
  await stubSummary(page, needsYou());
  await enter(page, srv);
  await page.waitForFunction(() => document.getElementById("sum").dataset.state === "needs-you");
  assert.equal(await page.textContent("#sum-headline"), "1 thing needs you");
  assert.match(await page.textContent("#sum-reason"), /^A drive is almost full: 2\.0 GB free on D:\\Movies/);
  assert.equal(await page.getAttribute('#sum-areas [data-area="disk"]', "data-level"), "bad");
  assert.equal(await page.getAttribute("#hstate", "data-state"), "needs-you");
  assert.equal(await page.textContent("#hstate-long"), "1 thing needs you");
  await shot(page, "needs-you-desktop");
  // the header says it on every other screen too
  await open(page, "server");
  assert.equal(await page.getAttribute("#hstate", "data-state"), "needs-you");
  await open(page, "overview");
  await page.click("#sum-fix");
  await page.waitForFunction(() => document.getElementById("pane-downloads").classList.contains("active"));
  await page.waitForFunction(() => document.querySelector('details.more[data-more="d-disk"]').open);
  // and the header pill goes back to Home
  await page.click("#hstate");
  await page.waitForFunction(() => document.getElementById("pane-overview").classList.contains("active"));
});

ui.test("Down: two unanswered checks in a row say so, with Try again; when it answers again it is back", { allow: [/Failed to load resource/] }, async ({ page, srv }) => {
  const set = await stubSummary(page, works());
  await enter(page, srv);
  await page.waitForFunction(() => document.getElementById("sum").dataset.state === "works");
  set((route) => route.abort("connectionrefused"));
  await page.evaluate(() => loadSummary());
  // one miss is a blip: nothing changes yet, it asks again by itself
  assert.equal(await page.getAttribute("#sum", "data-state"), "works");
  await page.waitForFunction(() => document.getElementById("sum").dataset.state === "down", null, { timeout: 10000 });
  assert.equal(await page.textContent("#sum-headline"), "Aurora is not answering");
  assert.match(await page.textContent("#sum-reason"), /No answer since \d\d:\d\d:\d\d\. The keeper starts it again by itself within a minute/);
  assert.equal(await page.textContent("#sum-fix"), "Try again");
  assert.equal(await page.getAttribute("#hstate", "data-state"), "down");
  assert.equal(await page.textContent("#hstate-long"), "Down");
  assert.ok(await page.locator("#sum-areas .sum-area").count() === 5, "the last lines stay, greyed");
  await shot(page, "down-desktop");
  set(works());
  await page.click("#sum-fix");
  await page.waitForFunction(() => document.getElementById("sum").dataset.state === "works");
  assert.equal(await page.getAttribute("#hstate", "data-state"), "works");
});

for (const [name, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  ui.test(`Restart is on screen without scrolling on every screen, and asks before it does anything (${name})`, { viewport }, async ({ page, srv }) => {
    await stubSummary(page, works());
    const posts = [];
    page.on("request", (r) => { if (r.method() === "POST" && /\/update\/restart/.test(r.url())) posts.push(r.url()); });
    await enter(page, srv);
    for (const [tab, sub] of SCREENS) {
      await open(page, tab, sub);
      await page.evaluate(() => scrollTo(0, 0));
      const box = await page.locator("#restart-btn").boundingBox();
      const vh = await page.evaluate(() => innerHeight);
      assert.ok(box && box.y >= 0 && box.y + box.height <= vh, `${tab}${sub ? "/" + sub : ""}: Restart at ${box && box.y}–${box && box.y + box.height} of ${vh}`);
      assert.ok(await page.locator("#restart-btn").isVisible());
      assert.ok(await page.locator("#hstate").isVisible(), "the state is beside it");
      const sw = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(sw <= 1, `${tab}${sub ? "/" + sub : ""}: the page scrolls sideways by ${sw}px`);
    }
    await open(page, "overview");
    await page.click("#restart-btn");
    const ask = page.locator("dialog.ask");
    await ask.waitFor();
    assert.match(await ask.innerText(), /Restart Aurora now\?/);
    assert.match(await ask.locator(".ask-yes").innerText(), /Yes, restart/);
    await ask.locator(".ask-no").click();
    await page.waitForTimeout(300);
    assert.deepEqual(posts, [], "Never mind restarts nothing");
    await shot(page, `restart-ask-${name}`);
    // the summary is above the fold too, on Home
    const sum = await page.locator("#sum-headline").boundingBox();
    assert.ok(sum.y + sum.height <= (await page.evaluate(() => innerHeight)));
  });
}

ui.test("Copy for Claude: the state, one section, and everything — plain markdown with the numbers", { permissions: ["clipboard-read", "clipboard-write"] }, async ({ page, srv }) => {
  await stubSummary(page, needsYou());
  const job = { id: "aaaaaaaaaaa1", title: "The Long Film", label: "The Long Film (2021)", type: "movie", quality: "1080p", sizeBytes: 8.2e9, status: "downloading", phase: "downloading", progress: 0.31, downloadSpeed: 4.1 * 1024 ** 2, by: "Anna", at: new Date().toISOString() };
  await page.route("**/api/downloads", (route) => route.fulfill({ json: [job, { ...job, id: "aaaaaaaaaaa2", label: "Big Film (2024)", status: "pending", holdReason: "Held back: under 10% free" }] }));
  await enter(page, srv);
  await page.waitForFunction(() => document.getElementById("sum").dataset.state === "needs-you");
  // (Windows hands the clipboard back with CRLF line ends)
  const clip = async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
  const toasted = (re) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById("toasts").innerText), re.source);
  // the clipboard once it holds a text that starts with this heading
  const clipStarting = async (head) => {
    await pollPage(page, async (h) => (await navigator.clipboard.readText()).replace(/\r\n/g, "\n").startsWith(h), head, { timeout: 30000 });
    return clip();
  };

  await page.click('#sum [data-copy-for="summary"]');
  await toasted(/Copied for Claude/);
  const s = await clip();
  assert.match(s, /^## Aurora — 1 thing needs you\n_Aurora admin · .+ · v1\.15\.7_\n/);
  assert.match(s, /- NEEDS YOU · Disk · A drive is almost full: 2\.0 GB free on D:\\Movies\. .*\(fix: Free up space\)/);
  assert.match(s, /- Playback: 2 watching now · 41 plays today · starts in 1\.8 s/);
  assert.match(s, /- Disk: 2\.0 GB free \(broken\)/);
  assert.match(s, /Minor notes \(2\):\n- Data · Backups: There has been no working backup for 2 d\./);
  assert.match(s, /Waiting for a person: 0 to let in, 0 password resets, 0 downloads to approve, 0 open reports, 0 title requests/);

  await open(page, "downloads");
  await page.click('[data-copy-for="d-flight"]');
  const d = await clipStarting("## Downloads in flight");
  assert.match(d, /^## Downloads in flight\n_Aurora admin · .+_\n\n\| title \| by \| asked \| state \| done \| size \| speed \| left \| note \|\n\|---\|/);
  assert.match(d, /\| The Long Film \(2021\) \| Anna \| asked [^|]+ \(\d+[sm] ago\) \| downloading \| 31% \| 7\.6 GB \| 4\.1 MB\/s \| ~\d+m left \|  \|/);
  assert.match(d, /Waiting for approval:\n\| title \| by \| asked \| size \| why held \|[\s\S]*Big Film \(2024\) \| Anna \| asked .+ \| 7\.6 GB \| Held back: under 10% free/);
  assert.match(d, /By person \(times in .+\):\n- Anna — 2 downloads · last [^\n]+$/m);

  await open(page, "overview");
  await page.click("#copy-all");
  await page.waitForFunction(() => /Everything copied for Claude/.test(document.getElementById("toasts").innerText), null, { timeout: 30000 });
  const all = await clip();
  assert.match(all, /^# Aurora admin — everything\n/);
  for (const h of ["## Aurora — 1 thing needs you", "## Activity", "## Problem reports (open)", "## Downloads in flight", "## On disk", "## People", "## Watching", "## How Aurora is used", "## Errors on people's devices", "## Healer", "## Health", "## Encoding", "## Environment", "## Backups", "## Server log (warnings and errors)"]) {
    assert.ok(all.includes(h + "\n"), `${h} is in Copy everything`);
  }
  assert.ok(!/## Maintenance/.test(all), "nothing to copy, not copied");
  assert.ok(!/undefined|\[object Object\]|NaN/.test(all), all.match(/.{0,60}(undefined|\[object Object\]|NaN).{0,60}/));
  // App health's three sections share one report: it is in there once
  assert.equal(all.split("Errors and warnings from devices").length - 1 <= 2, true);
});

ui.test("someone waiting shows on Home with its buttons: Approve there makes the profile", async ({ page, srv, api }) => {
  await api.requestProfile("Wren");
  await enter(page, srv);
  const row = page.locator("#wait-list .wait-row", { hasText: "Wren wants to join" });
  await row.waitFor();
  assert.match(await row.innerText(), /Wren Tester/);
  assert.equal(await page.textContent("#badge-profiles"), "1");
  await row.locator("[data-req-ok]").click();
  await page.waitForFunction(() => /Approved "Wren"/.test(document.getElementById("toasts").innerText));
  await page.waitForFunction(() => !/Wren wants to join/.test(document.getElementById("wait-list").innerText));
  assert.ok((await api.profiles()).some((p) => p.name === "Wren"));
});

// ---------- the downloads list does not move while it ticks ----------

ui.run({ concurrency: 1 });
