// The admin page (public/admin.html), a smoke test: the password gate, the
// People tab, approving a waiting profile, Children mode's controls.
//
// The password is the private instance's own: scripts/ui-test-server.js makes
// one up for every boot and writes it into that instance's config.json. The
// real server's password is never read or used.
const assert = require("node:assert/strict");
const { suite, openDetails: more } = require("./helpers");

let kidsAvailable = true;
const ui = suite({
  setup: async (srv) => {
    srv.profiles.anna = await srv.api.createProfile("Anna");
    srv.profiles.ben = await srv.api.createProfile("Ben", { open: true });
    const status = await srv.api.call("GET", "/api/kids/status");
    kidsAvailable = status.status === 200 && Array.isArray(status.body.ages);
  },
});

const enter = async (page, srv) => {
  await page.goto(`${srv.url}/admin`);
  await page.fill('.gate input[aria-label="Admin password"]', srv.adminPassword);
  await page.click(".gate button");
  await page.waitForSelector(".gate", { state: "detached" });
};
const people = async (page) => {
  await page.click('.tab[data-tab="profiles"]');
  await page.waitForSelector("#people-table tr.person-row");
};
const names = (page) => page.evaluate(() => [...document.querySelectorAll("#people-table tr.person-row .pwho b")].map((b) => b.textContent).sort());
const toastSays = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.body.innerText), re.source);

ui.test("the gate refuses a wrong password and shows nothing behind it", { allow: [/Failed to load resource.*403.*\/api\/admin\//] }, async ({ page, srv }) => {
  const adminCalls = [];
  page.on("response", (r) => { if (/\/api\/admin\//.test(r.url())) adminCalls.push(r.status()); });
  await page.goto(`${srv.url}/admin`);
  await page.waitForSelector(".gate input");
  assert.deepEqual(adminCalls, [], "the page asked the admin API for something before the password was given");

  await page.fill('.gate input[aria-label="Admin password"]', "not-the-password");
  await page.click(".gate button");
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".gate .pw-err")).visibility === "visible");
  assert.equal(await page.locator(".gate").count(), 1);
  assert.equal(await page.inputValue(".gate input"), "");
  assert.deepEqual(adminCalls, [403], "one refused check of the password, and nothing else");
});

ui.test("the right password opens the panel, and the People tab lists everyone", async ({ page, srv, api }) => {
  await enter(page, srv);
  assert.equal(await page.locator(".tab.active").getAttribute("data-tab"), "overview");
  await people(page);
  const everyone = (await api.profiles()).map((p) => p.name).sort();
  assert.deepEqual(await names(page), everyone);
  assert.equal(await page.textContent("#profiles-count"), String(everyone.length));
  // nobody is waiting: the requests card stays out of the way
  assert.ok(await page.locator("#req-card").evaluate((c) => c.classList.contains("hidden")));
  // the sign-in switch is there, on "Open"
  assert.match(await page.textContent("#auth-modes"), /Open/);

  // the search box narrows the table
  await page.fill("#people-search", "ann");
  await page.waitForFunction(() => document.querySelectorAll("#people-table tr.person-row").length === 1);
  assert.deepEqual(await names(page), ["Anna"]);
  await page.fill("#people-search", "zzzz");
  await page.waitForFunction(() => !document.getElementById("people-empty").classList.contains("hidden"));
});

ui.test("a profile request shows up in the requests card by itself, and Approve makes it a profile", async ({ page, srv, api }) => {
  await enter(page, srv);
  await people(page);
  const card = page.locator("#req-card");
  assert.ok(await card.evaluate((c) => c.classList.contains("hidden")));

  // someone at the profile wall asks for a profile while the admin is looking
  await api.requestProfile("Cleo");
  await page.waitForFunction(() => !document.getElementById("req-card").classList.contains("hidden"));
  const row = page.locator("#profile-requests tr", { hasText: "Cleo" });
  await row.waitFor();
  assert.match(await row.textContent(), /Cleo Tester/, "the real name the person gave");
  assert.equal(await page.textContent("#req-count"), "1");
  assert.ok(!(await names(page)).includes("Cleo"), "a request is not a profile until it is approved");
  assert.ok(!(await api.profiles()).some((p) => p.name === "Cleo"));

  await row.locator("button[data-req-ok]").click();
  await toastSays(page, /Approved "Cleo"/);
  await page.waitForFunction(() => document.getElementById("req-card").classList.contains("hidden"));
  await page.waitForFunction(() => [...document.querySelectorAll("#people-table tr.person-row .pwho b")].some((b) => b.textContent === "Cleo"));
  assert.ok((await api.profiles()).some((p) => p.name === "Cleo" && p.hasPassword), "the approved profile is not on the wall");
});

ui.test("a request can be rejected, and then it is gone", async ({ page, srv, api }) => {
  await api.requestProfile("Dora");
  await enter(page, srv);
  await people(page);
  const row = page.locator("#profile-requests tr", { hasText: "Dora" });
  await row.waitFor();
  await row.locator("button[data-req-no]").click();
  // (rejecting asks first)
  const ask = page.locator("dialog.ask");
  if (await ask.count()) await ask.locator(".ask-yes").click();
  await toastSays(page, /Rejected "Dora"/);
  await page.waitForFunction(() => !document.querySelector("#profile-requests tr") || !/Dora/.test(document.getElementById("profile-requests").innerText));
  assert.ok(!(await api.profiles()).some((p) => p.name === "Dora"));
  assert.deepEqual((await api.adminGet("/api/admin/people")).requests, []);
});

// Children mode (2026-11-11) replaced the kids-profile switch: it is turned
// on from the account itself; the sheet says how it stands and has the two
// ways out an admin needs — Turn off (the passcode stays) and Clear passcode.
ui.test("a person's sheet shows Children mode: Turn off keeps the passcode, Clear passcode turns it off with it", async ({ page, srv, api, profiles, t }) => {
  if (!kidsAvailable) return t.skip("this server has no kids profiles (GET /api/kids/status)");
  const ben = profiles.ben;
  const turnOn = (body) => api.call("POST", `/api/profiles/${ben.id}/child-mode`, body);
  await enter(page, srv);
  await people(page);
  const open = async () => {
    await page.click(`#people-table tr.person-row[data-person="${ben.id}"]`);
    await page.locator("#person-sheet[open]").waitFor();
    return page.locator("#person-sheet[open] .kids-admin");
  };
  let box = await open();
  assert.match(await box.textContent(), /Off\. It is turned on from the account itself/);
  assert.equal(await box.locator("button[data-child]").count(), 0, "nothing to turn off, no passcode to clear");

  // the account turns it on (the first time: with its passcode)
  assert.equal((await turnOn({ maxAge: 7, newPasscode: "2468" })).status, 200);
  await page.keyboard.press("Escape");
  await page.click('.tab[data-tab="profiles"]');
  await people(page);
  await page.waitForFunction((id) => /children mode · 7\+/.test(document.querySelector(`#people-table tr[data-person="${id}"]`).textContent), ben.id);
  box = await open();
  assert.match(await box.textContent(), /On — 7\+/);
  assert.match(await box.textContent(), /Passcode:\s*set/);
  await box.locator('button[data-child="off"]').click();
  await toastSays(page, /Children mode is off for "Ben"/);
  assert.equal((await api.profile(ben.id)).kids, null);
  assert.equal((await api.get(`/api/profiles/${ben.id}/child-mode`)).passcodeSet, true, "Turn off keeps the passcode");

  // on again — one click now — and the passcode cleared by the admin
  assert.equal((await turnOn({ maxAge: 12 })).status, 200);
  await page.keyboard.press("Escape");
  await page.click('.tab[data-tab="profiles"]');
  await people(page);
  box = await open();
  await box.locator('button[data-child="clear"]').click();
  await page.locator("dialog.ask .ask-yes").click();
  await toastSays(page, /Passcode cleared — Children mode is off for "Ben"/);
  const view = await api.get(`/api/profiles/${ben.id}/child-mode`);
  assert.deepEqual([view.on, view.passcodeSet], [false, false]);
});

ui.test("Reset password says what it does, shows that a reset is pending, and says so when there is no password to reset", async ({ page, srv, api }) => {
  const withPw = await api.createProfile("Resetta");
  const noPw = await api.createProfile("Nopass", { open: true });
  const person = (id) => api.adminGet("/api/admin/people").then((d) => d.people.find((p) => p.id === id));
  const open = async (id) => {
    await page.click(`#people-table tr.person-row[data-person="${id}"]`);
    await page.locator("#person-sheet[open]").waitFor();
  };
  const reset = page.locator('#person-sheet [data-act="reset"]');
  const ask = page.locator("dialog.ask");

  await enter(page, srv);
  await people(page);
  await open(withPw.id);
  assert.match(await reset.textContent(), /Reset password\s*signs them out everywhere and requires a new password before they can use Aurora again/);
  await reset.click();
  await ask.waitFor();
  const question = await ask.textContent();
  assert.match(question, /signs them out everywhere now and requires a new password before they can use Aurora again/);
  assert.match(question, /forgotten the current password, use "Set password"/);
  await ask.locator(".ask-yes").click();
  await toastSays(page, /"Resetta" is signed out everywhere and must set a new password/);
  assert.equal((await person(withPw.id)).mustReset, true);
  // pending, where the admin looks: on the sheet, in the table, and on the button
  await page.waitForFunction(() => /password reset pending/.test(document.querySelector("#person-sheet h3").textContent));
  await page.waitForFunction((id) => /password reset pending/.test(document.querySelector(`#people-table tr[data-person="${id}"]`).textContent), withPw.id);
  assert.match(await reset.textContent(), /Withdraw password reset\s*a reset is pending: they can do nothing until they set a new password/);
  // the profile's own password opens nothing now
  const token = await api.token(withPw);
  assert.equal((await api.call("GET", "/api/library", undefined, { "X-Profile-Token": token })).status, 401);
  // withdrawn with one press (no question asked for letting go)
  await reset.click();
  await toastSays(page, /Reset withdrawn/);
  assert.equal((await person(withPw.id)).mustReset, false);
  await page.waitForFunction((id) => !/password reset pending/.test(document.querySelector(`#people-table tr[data-person="${id}"]`).textContent), withPw.id);
  await page.click("#person-sheet [data-close]");

  // no password: nothing to reset — said before, and after
  await open(noPw.id);
  assert.match(await reset.textContent(), /no password to reset \(opens without one\) — this only signs them out everywhere/);
  await reset.click();
  await ask.waitFor();
  assert.match(await ask.textContent(), /"Nopass" has no password to reset/);
  await ask.locator(".ask-yes").click();
  await toastSays(page, /No password to reset — "Nopass" was signed out everywhere/);
  assert.equal((await person(noPw.id)).mustReset, false);
  assert.match(await reset.textContent(), /^\s*Reset password/, "nothing is pending");
});

ui.test("every tab of the panel opens without an error", async ({ page, srv }) => {
  await enter(page, srv);
  const tabs = await page.evaluate(() => [...document.querySelectorAll(".tab[data-tab]")].map((t) => t.dataset.tab));
  assert.ok(tabs.length >= 5, JSON.stringify(tabs));
  for (const tab of tabs) {
    await page.click(`.tab[data-tab="${tab}"]`);
    await page.waitForFunction((t) => document.querySelector(`.tab[data-tab="${t}"]`).classList.contains("active"), tab);
    await page.waitForTimeout(400); // each tab fetches its own data on opening
  }
});

// ---- Server → Actions (src/lib/adminactions.js) ----
const actionsTab = async (page) => {
  await page.click('.tab[data-tab="server"]');
  await page.click('#subtabs [data-sub="actions"]');
  await page.waitForSelector('#pane-actions.active [data-action="versions"]');
};
const runAction = async (page, id, { confirm = false, timeout = 60000 } = {}) => {
  // the output card keeps the previous run until this one answers: wait for THIS action's title
  const title = await page.textContent(`#ac-groups .ac-row:has([data-action="${id}"]) b`);
  await page.evaluate(() => { document.querySelector("#ac-out-title").textContent = ""; document.querySelector("#ac-out-state").textContent = ""; });
  await page.click(`#pane-actions [data-action="${id}"]`);
  if (confirm) await page.click("dialog.ask .ask-yes");
  await page.waitForFunction((t) => document.querySelector("#ac-out-title").textContent === t && /done|failed/.test(document.querySelector("#ac-out-state").textContent), title, { timeout });
  return { state: await page.textContent("#ac-out-state"), output: await page.textContent("#ac-out") };
};

ui.test("an action runs from its button: the output shows, and it lands in Recent runs", async ({ page, srv }) => {
  await enter(page, srv);
  await actionsTab(page);
  const r = await runAction(page, "versions");
  assert.match(r.state, /done/);
  assert.match(r.output, /node v\d+\./);
  await page.waitForFunction(() => /Tool versions/.test(document.querySelector("#ac-runs").textContent));
  // a recorded run opens again from the list
  await page.click("#ac-runs .ac-run");
  await page.waitForFunction(() => /node v\d+\./.test(document.querySelector("#ac-out").textContent));
});

ui.test("Back up now makes a snapshot that shows in the Backups table as intact, and Verify agrees", async ({ page, srv }) => {
  await enter(page, srv);
  await actionsTab(page);
  const made = await runAction(page, "backup-now");
  assert.match(made.state, /done/, made.output);
  assert.match(made.output, /Made aurora-backup-\d{8}-\d{6}\.tar\.gz/);
  await more(page, "ac-backups");
  await page.waitForSelector("#ac-bk-rows tr");
  assert.match(await page.textContent("#ac-bk-rows tr"), /aurora-backup-.*intact/s);
  const verify = await runAction(page, "backup-verify");
  assert.match(verify.state, /done/, verify.output);
  assert.match(verify.output, /All \d+ snapshots? are intact/);
});

ui.test("the health checks run from the page and the Alerts card fills in", async ({ page, srv }) => {
  await enter(page, srv);
  await actionsTab(page);
  const r = await runAction(page, "health-run");
  assert.match(r.state, /done/, r.output);
  assert.match(r.output, /Disk/);
  await more(page, "ac-alerts");
  await page.waitForFunction(() => document.querySelectorAll("#ac-al-checks > div").length > 0);
  assert.match(await page.textContent("#ac-al-delivery"), /server log/);
});

// ---------- Downloads tab: "Downloads at once" and the second-source line ----------
const downloadsTab = async (page) => {
  await page.click('.tab[data-tab="downloads"]');
  await more(page, "d-limits");
  await page.waitForFunction(() => document.querySelector("#lim-slots") && document.querySelector("#lim-slots").value !== "");
};

ui.test("In flight: a job trying a second source gets one line under it; holding for viewers is said in the card", async ({ page, srv }) => {
  const racing = {
    id: "aaaaaaaaaaaa", infoHash: "a".repeat(40), fileIdx: 0, imdbId: "tt9000001", title: "Slow Film", label: "Slow Film", type: "movie",
    quality: "1080p", sizeBytes: 4e9, status: "downloading", phase: "downloading", progress: 0.12, downloadSpeed: 150000, peers: 2, at: new Date().toISOString(),
    race: {
      state: "racing", why: "projected to take 6.8 h more (a download this size should take under 2.0 h)",
      attempts: [
        { role: "original", infoHash: "a".repeat(40), provider: "FirstProvider", progress: 0.12, downloadSpeed: 150000, etaSec: 24500, peers: 2 },
        { role: "challenger", infoHash: "b".repeat(40), provider: "SecondProvider", progress: 0.03, downloadSpeed: 4200000, etaSec: 930, peers: 31 },
      ],
    },
    raceNote: null,
  };
  const noted = { ...racing, id: "bbbbbbbbbbbb", title: "Stuck Film", label: "Stuck Film", race: null, raceNote: "No healthy source was found at 1080p — still trying the original." };
  const plain = { ...racing, id: "cccccccccccc", title: "Fine Film", label: "Fine Film", race: null, raceNote: null };
  await page.route("**/api/downloads", (route) => route.fulfill({ json: [racing, noted, plain] }));
  await page.route("**/api/admin/aria2-limits", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const body = await res.json();
    body.slots = { ...body.slots, maxActive: 4, cap: 2, holding: true, watching: 1, holdAt: 2, queued: 3 };
    await route.fulfill({ json: body });
  });
  await enter(page, srv);
  await downloadsTab(page);
  const notes = page.locator("#dl-jobs .fl-row .fl-note:not(:empty)");
  await notes.first().waitFor();
  assert.equal(await notes.count(), 2, "the racing job and the one with a note — not the ordinary one");
  const line = await notes.first().innerText();
  assert.match(line, /trying a second source/);
  assert.match(line, /both running/);
  assert.match(line, /the first was slow: projected to take 6\.8 h more/);
  assert.match(line, /first FirstProvider · 12% · 146 KB\/s · ~6\.8h left/);
  assert.match(line, /second SecondProvider · 3% · 4\.0 MB\/s · ~16m left/);
  assert.match(await notes.nth(1).innerText(), /No healthy source was found at 1080p/);
  assert.equal(await page.locator("#dl-jobs > .fl-row").count(), 3, "still one row per download");
  // the holding line sits over the list as well
  assert.match(await page.textContent("#dl-hold"), /Holding at 2 at once while someone is watching · 3 queued/);
  assert.match(await page.textContent("#lim-holding"), /holding at 2 while someone is watching/);
  assert.match(await page.textContent("#lim-status"), /3 queued — they start when viewing stops/);
});

// ---------- Downloads tab: what My List downloads left behind (src/media/mylistdl.js) ----------

// ---------- Server → Status: the Healer card (src/lib/healer.js) ----------

// one at a time: these tests share the admin's queue and the list of people

// ---- Insights → the TV app's frame timings (lib/usage.js perf) ----

// ---------- what the robustness work added to the page ----------

ui.test("Server → Health says who restarts the server; an unsupervised one says so and the Restart button is refused in a sentence", { allow: [/Failed to load resource.*409/] }, async ({ page, srv }) => {
  await enter(page, srv);
  await page.click('.tab[data-tab="server"]');
  await more(page, "sv-watchdog");
  await more(page, "sv-healer");
  await page.waitForFunction(() => /supervis/.test(document.getElementById("sv-health").textContent));
  assert.match(await page.textContent("#sv-health"), /not supervised.*a crash or a hang lasts until somebody starts it again/s);
  // the healer lists it as a finding (the private instance runs bare)
  await page.click("#healer-run-btn");
  await page.waitForFunction(() => /Nothing restarts Aurora if it stops/.test(document.getElementById("hl-checks").textContent));
  // Restart: asked, refused, and the server is still there
  await page.waitForSelector("#update-restart-btn");
  await page.click("#update-restart-btn");
  await page.click("dialog.ask .ask-yes");
  await page.waitForFunction(() => /not restarted/.test(document.getElementById("sv-update").textContent), null, { timeout: 15000 });
  assert.match(await page.textContent("#sv-update"), /not running under a supervisor/);
  assert.equal((await fetch(`${srv.url}/healthz`)).status, 200);
});

ui.test("Server → Encoding: 'Automatic: N now, because …' with the numbers; a fixed number sticks; Automatic comes back", async ({ page, srv }) => {
  await enter(page, srv);
  await page.click('.tab[data-tab="server"]');
  await more(page, "sv-encoding");
  await page.waitForFunction(() => /Automatic: \d+ now, because \d+ CPU threads/.test(document.getElementById("en-sentence").textContent));
  const stats = await page.textContent("#en-stats");
  assert.match(stats, /at once/);
  assert.match(stats, /CPU threads/);
  assert.doesNotMatch(stats, /object Object/, "the processor's name, not an object");
  assert.match(stats, /memory free/);
  assert.match(await page.textContent("#en-running"), /What fits at once: 1080p → 1080p × \d+ · 1080p → 720p × \d+ · 4K → 1080p × \d+/);
  assert.equal(await page.inputValue("#en-limit"), "auto");
  // a fixed number
  await page.selectOption("#en-limit", "3");
  await page.click("#en-apply");
  await page.waitForFunction(() => /Fixed at 3 at once/.test(document.getElementById("en-sentence").textContent));
  await page.reload();
  await page.fill('.gate input[aria-label="Admin password"]', srv.adminPassword);
  await page.click(".gate button");
  await page.waitForSelector(".gate", { state: "detached" });
  await page.click('.tab[data-tab="server"]');
  await more(page, "sv-encoding");
  await page.waitForFunction(() => /Fixed at 3 at once/.test(document.getElementById("en-sentence").textContent));
  assert.equal(await page.inputValue("#en-limit"), "3");
  // and back
  await page.selectOption("#en-limit", "auto");
  await page.click("#en-apply");
  await page.waitForFunction(() => /^Automatic: /.test(document.getElementById("en-sentence").textContent));
});

ui.test("Actions → Data safety and Backups: all saved; the second location and the restore test are shown; 'Test a restore now' passes", async ({ page, srv }) => {
  await enter(page, srv);
  await actionsTab(page);
  await more(page, "ac-data");
  await more(page, "ac-backups");
  await page.waitForFunction(() => /all saved/.test(document.getElementById("ds-state").textContent));
  assert.match(await page.textContent("#ds-state"), /each written atomically with a last-good copy beside it/);
  assert.match(await page.textContent("#ds-recoveries"), /No file has ever needed recovering/);
  // one disk only: said, with the setting to change
  await page.waitForFunction(() => /Second location/.test(document.getElementById("ac-bk-where").textContent));
  assert.match(await page.textContent("#ac-bk-where"), /Second location: not set.*backupMirrorDir/s);
  assert.match(await page.textContent("#ac-bk-advice"), /same disk as the data/);
  assert.match(await page.textContent("#ac-bk-drill"), /Restore test: not run yet/);
  // make a backup, then prove it restores
  const made = await runAction(page, "backup-now");
  assert.match(made.state, /done/, made.output);
  await page.click("#ac-bk-drill-btn");
  await page.waitForFunction(() => /Restore test:\s*works/.test(document.getElementById("ac-bk-drill").textContent), null, { timeout: 30000 });
  assert.match(await page.textContent("#ac-bk-drill"), /aurora-backup-\d{8}-\d{6}\.tar\.gz restores \d+ profiles?, [\d,]+ history rows/);
  // the same from the fixed list of actions
  const drill = await runAction(page, "backup-drill");
  assert.match(drill.state, /done/, drill.output);
  assert.match(drill.output, /restores: \d+ profiles?.*Live data was not touched/s);
});


ui.run({ concurrency: 1 });
