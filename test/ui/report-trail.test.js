// "Report a problem" (js/report.js): one question, four answers, a line if you like; and what the
// viewer did before goes along — never anything typed but a search that was run. The admin reads
// it as a timeline (and in Copy for Claude), and whoever sent it hears when it is fixed.
const assert = require("node:assert/strict");
const { suite, player, openAdmin, shot, PHONE } = require("./helpers");

const ui = suite();
const SECRET = "hunter2Secret";
const TYPED = "my-private-words";

const answer = async (page, which, more) => {
  await page.click(`.report [data-ui="report.answer"]:has-text("${which}")`);
  if (more) await page.fill(".report textarea", more);
  await page.click('[data-ui="report.send"]');
  await page.waitForSelector(".report", { state: "detached" });
};
const sent = async (srv, startsWith) => (await srv.api.adminGet("/api/admin/reports")).reports.find((x) => x.text.startsWith(startsWith));

ui.test("from Settings on a phone: an answer is enough; what the viewer did goes along, nothing typed but the search; and the person hears once when it is fixed", { viewport: PHONE }, async ({ page, srv, signIn, freshProfile, goto, api }) => {
  await signIn(await freshProfile());
  await goto("#/movies");
  await page.evaluate(() => {
    const box = document.createElement("div");
    box.id = "rt-fields";
    box.style.cssText = "position:fixed;top:200px;left:20px;z-index:99;display:grid";
    box.innerHTML = '<input type="password" id="rt-pw" aria-label="Password"><textarea id="rt-msg" aria-label="Message"></textarea>';
    document.body.prepend(box);
  });
  await page.click("#rt-pw");
  await page.keyboard.type(SECRET);
  await page.click("#rt-msg");
  await page.keyboard.type(TYPED);
  await page.evaluate(() => document.getElementById("rt-fields").remove());
  await goto("#/search?q=zebra%20crossing");
  await page.waitForTimeout(1200);
  await goto("#/preferences/devices");
  await page.click('[data-ui="you.report"]');
  const send = page.locator('[data-ui="report.send"]');
  assert.equal(await send.isDisabled(), true, "nothing to send yet");
  await page.click('.report [data-ui="report.answer"]:has-text("Something else")');
  assert.equal(await send.isDisabled(), true, "something else needs a word");
  const box = await send.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= PHONE.height, "Send is on the screen");
  await answer(page, "It stops or stutters", "every few minutes");

  const r = await sent(srv, "It stops or stutters: every few minutes");
  const ctx = JSON.stringify(r.context);
  for (const bad of [SECRET, TYPED]) assert.ok(!ctx.includes(bad), `"${bad}" never reaches the server`);
  assert.ok(!r.context.trail.some((e) => e.k === "key" && e.key.length === 1), "no single character among the keys");
  assert.ok(r.context.trail.some((e) => e.k === "nav" && e.s === "/movies"));
  assert.ok(r.context.trail.some((e) => e.k === "tap" && e.ui === "you.report"));
  assert.equal(r.context.env.app, "web");
  assert.ok(r.context.reqs.length > 0 && r.context.reqs.every((q) => !q.p.includes("?")), "no query strings");
  assert.ok(r.context.srv && r.context.srv.v, "the server's side is attached");

  await api.adminPost(`/api/admin/reports/${r.id}/status`, { status: "closed" });
  await page.reload({ waitUntil: "domcontentloaded" });
  const fixed = () => page.waitForFunction(() => /Fixed: “It stops or stutters/.test(document.getElementById("toasts").innerText), null, { timeout: 15000 });
  await fixed();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app .screen");
  await page.waitForTimeout(6000);
  assert.ok(!/Fixed:/.test(await page.innerText("#toasts")), "said once");
});

ui.test("a report from inside the player, in full screen: its seeks, waits and state come along", async ({ page, srv, signIn, freshProfile, lib }) => {
  await signIn(await freshProfile());
  await player.open(page, srv, lib.film1.id, { min: 1 });
  await player.wake(page);
  await page.evaluate(() => document.querySelector(".player").requestFullscreen().catch(() => {}));
  await page.waitForFunction(() => !!document.fullscreenElement).catch(() => {});
  await page.evaluate(() => { const v = document.querySelector(".player video"); v.currentTime = Math.min(v.duration - 5, 20); });
  await player.playing(page, { min: 20 });
  await page.evaluate(async () => (await import("/js/report.js")).showReportSheet({ hint: "from the player" })); // (as its menu does)
  await page.waitForSelector(".report");
  assert.equal(await page.evaluate(() => !document.fullscreenElement || document.fullscreenElement.contains(document.querySelector(".report"))), true, "over the film, where it can be seen");
  await answer(page, "It won't play", "picture froze in the player");
  const r = await sent(srv, "It won't play: picture froze in the player");
  const seek = r.context.trail.find((e) => e.k === "play" && e.e === "seek");
  assert.ok(seek && seek.to >= 19, `the seek: ${JSON.stringify(r.context.trail.filter((e) => e.k === "play"))}`);
  assert.equal(r.context.player.id, lib.film1.id);
  assert.ok(r.context.player.pos >= 19);
  assert.equal(r.context.itemId, lib.film1.id);
});

ui.test("the admin: the steps as a timeline (escaped, the bad ones marked), the facts as tables, and Copy for Claude carries them", { permissions: ["clipboard-read", "clipboard-write"] }, async ({ page, srv }) => {
  // a hostile client's report, straight to the server
  const res = await fetch(`${srv.url}/api/reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: "trail for the admin",
      profile: "nobody",
      context: {
        route: "#/movie/abc",
        trail: [
          { t: 64000, k: "nav", s: "/movie/:id", id: "abc" },
          { t: 60000, k: "tap", ui: "detail.play" },
          { t: 50000, k: "toast", m: "<img src=x onerror=window.__pwned=1>" },
          { t: 40000, k: "req", m: "GET", p: "/api/item/abc", s: 500, ms: 3100 },
          { t: 30000, k: "play", e: "stall", ms: 4200, at: 612 },
          { t: 1000, k: "tap", ui: "report.send" },
          { t: 500, k: "bogus", m: "dropped" },
        ],
        env: { app: "web", v: "1.15.27", screen: "1920×1080 @1x", tz: "Asia/Jerusalem" },
        player: { id: "abc", pos: 612, path: "jit", ahead: 0 },
        reqs: [{ t: 40000, m: "GET", p: "/api/item/abc", s: 500, ms: 3100 }],
      },
    }),
  });
  assert.equal(res.status, 200);
  await openAdmin(page, srv, "reports");
  await page.locator(".rows a", { hasText: "trail for the admin" }).click();
  await page.locator("summary", { hasText: "What they did just before" }).click();
  const steps = page.locator(".steps li");
  await steps.first().waitFor();
  const lines = await steps.allInnerTexts();
  assert.deepEqual(lines.map((l) => l.replace(/\s+/g, " ").trim().replace(/^(−\d+:\d\d) ?/, "$1 ")), [
    "−1:04 opened /movie/:id (abc)",
    "−1:00 pressed detail.play",
    "−0:50 was shown: “‹img src=x onerror=window.__pwned=1›”",
    "−0:40 GET /api/item/abc → 500 in 3.1 s",
    "−0:30 stalled 4.2 s at 10:12",
    "−0:01 pressed report.send",
  ]);
  assert.equal(await page.evaluate(() => window.__pwned), undefined, "no markup ran");
  await page.locator("summary", { hasText: "The player" }).click();
  await page.locator("summary", { hasText: "Their device" }).click();
  const all = await page.locator(".screen").innerText();
  assert.match(all, /position\s+10:12/i);
  assert.match(all, /Asia\/Jerusalem/);
  // Copy for Claude: the whole report as text
  await page.click("[data-do=claude]");
  await page.waitForSelector("#toast.on");
  const text = (await page.evaluate(() => navigator.clipboard.readText())).split("\r").join("");
  assert.match(text, /trail for the admin/);
  assert.match(text, /−0:40  !! GET \/api\/item\/abc → 500 in 3\.1 s/);
  assert.match(text, /What the server knew then:|Everything else it carried:/);
});

ui.run({ concurrency: 1 });
