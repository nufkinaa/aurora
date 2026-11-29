// A progress save the server refuses while the line is up (a 502 from the
// proxy while the server restarts) is sent again a few seconds later — not
// only at the next reconnect or reload (streaming round 3, 2026-11-29: the
// household's admin stats had 26 such 502s in four weeks, on 9 web devices).
const assert = require("node:assert/strict");
const { suite, player, FILM_SECONDS } = require("./helpers");

const ui = suite();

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

ui.run();
