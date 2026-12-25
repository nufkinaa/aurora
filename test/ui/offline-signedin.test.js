// A server that requires a sign-in, and everything in one visit: signed in, a film kept, Aurora
// shut. Then it is opened where there is no connection. A password cannot be checked there, so
// none may be asked for: Aurora knows who is signed in, comes up on Downloads, and the film plays.
const net = require("node:net");
const { suite, DESKTOP } = require("./helpers");
const { answer, inside } = require("./support/door");
const { controlled, save, card, plays, assert } = require("./support/saving");

const ui = suite({
  setup: async (srv) => {
    srv.profiles.flyer = await srv.api.createProfile("Flyer");
    await srv.api.post("/api/auth/claim", { profileId: srv.profiles.flyer.id, username: "flyer" }, await srv.api.as(srv.profiles.flyer));
    await srv.api.adminPost("/api/admin/auth-mode", { mode: "closed" });
  },
});

const oneVisit = async (srv, { id, name, password }) => {
  const context = await ui.browser.newContext({ viewport: DESKTOP, serviceWorkers: "allow" });
  const page = await context.newPage();
  await page.goto(`${srv.url}/`, { waitUntil: "domcontentloaded" });
  await answer(page, "username", "flyer");
  await answer(page, "password", password);
  await inside(page, name);
  await controlled(page);
  assert.equal(await save(page, srv.lib.film1.id), "original");
  await page.waitForFunction(async (state) => !!(await caches.match(state)), `/api/profiles/${id}/state`);
  await page.waitForTimeout(800); // (who is signed in is written down with it)
  await page.close();
  return context;
};
const opened = async (context, srv) => {
  const page = await context.newPage();
  await page.goto(`${srv.url}/`, { waitUntil: "domcontentloaded" });
  await card(page, "Test Film One").waitFor({ timeout: 15000 });
  assert.equal(await page.locator(".door").count(), 0, "no password is asked for");
  await card(page, "Test Film One").click();
  await plays(page);
};

ui.test("no connection: it comes up as whoever is signed in, and the film plays", async ({ srv, profiles }) => {
  const context = await oneVisit(srv, profiles.flyer);
  try {
    await context.setOffline(true);
    await opened(context, srv);
  } finally { await context.close(); }
});

// (the last one: it takes the server away)
ui.test("Wi-Fi that is there and carries nothing, as on a plane: the same, after a few seconds", async ({ srv, profiles }) => {
  const context = await oneVisit(srv, profiles.flyer);
  const lines = [];
  const mute = net.createServer((c) => { lines.push(c); c.on("error", () => {}); });
  try {
    await srv.stop();
    await new Promise((ok, no) => mute.on("error", no).listen(Number(new URL(srv.url).port), "127.0.0.1", ok));
    await opened(context, srv);
  } finally { await context.close(); lines.forEach((c) => c.destroy()); mute.close(); }
});

ui.run({ concurrency: 1 });
