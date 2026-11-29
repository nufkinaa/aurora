// "Let Aurora pick" on a real (private) server: the vibes over the routes, the
// one model call (a stub: test/ui/support/group-ai-stub.js — no key, nothing
// spent), the checks before the room sees anything (a made-up number dropped,
// a kid's age kept, nothing dealt before, the names put in), "Something
// else", "Swipe instead" and Play. The pure rules are in groupai.test.js.
// Like grouppick-server.test.js: a private instance, skipped without ffmpeg.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const haveFfmpeg = () => {
  try {
    const win = process.platform === "win32";
    return spawnSync(win ? "where" : "which", [win ? "ffmpeg.exe" : "ffmpeg"], { stdio: "ignore", windowsHide: true }).status === 0;
  } catch { return false; }
};
const until = async (what, fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

test("let Aurora pick, end to end", { skip: !haveFfmpeg() && "ffmpeg not found", timeout: 240000 }, async (t) => {
  const { start, certificatesSeed, IDS } = require("../scripts/ui-test-server");
  const { makeApi } = require("./ui/helpers");
  const srv = await start({
    seed: { "cache/certificates.json": certificatesSeed({ film1: 0, film2: 18, film3: 12, show: 7 }) },
    preload: [path.join(__dirname, "ui", "support", "group-ai-stub.js")],
    env: { UI_GROUP_AI_STUB: "1" },
  });
  const api = makeApi(srv);
  const calls = () => { try { return JSON.parse(fs.readFileSync(path.join(srv.dataDir, "group-ai-calls.json"), "utf8")); } catch { return []; } };
  try {
    const dana = await api.createProfile("Dana", { open: true });
    const avi = await api.createProfile("Avi", { open: true });
    const noa = await api.createProfile("Noa", { open: true, kids: { maxAge: 12 } });
    const lib = await api.library();
    const film2 = lib.movies.find((m) => m.imdbId === IDS.film2) || lib.movies.find((m) => /two/i.test(m.title));
    const G = (p, rest = "") => `/api/profiles/${p.id}/group${rest}`;
    const read = async (p, code, dev) => (await api.get(`${G(p, `/${code}`)}?device=${dev}`)).session;
    let code = null;
    let firstPicks = [];

    await t.test("options: the vibe chips, and that the AI is there", async () => {
      const o = await api.get(G(dana, "/options"));
      assert.equal(o.ai, true);
      assert.deepEqual(o.vibes.slice(0, 3), [{ id: "funny", label: "Funny" }, { id: "cozy", label: "Cozy" }, { id: "light", label: "Something light" }]);
    });

    await t.test("the host lets Aurora pick; every seat says its vibe; the last one sends ONE ask", async () => {
      const r = await api.post(G(dana), { settings: { kind: "both" }, device: "tv1", role: "screen", app: "tv" });
      code = r.session.code;
      await api.post(G(avi, "/join"), { code, device: "ph-avi", app: "phone" });
      await api.post(G(noa, "/join"), { code, device: "ph-noa", app: "phone" });
      assert.equal((await api.call("POST", G(avi, `/${code}/ai`), { device: "ph-avi" })).status, 403, "from the lobby it is the host's");
      const s = (await api.post(G(dana, `/${code}/ai`), { device: "tv1" })).session;
      assert.equal(s.phase, "vibe");
      assert.deepEqual([s.ai.vibed, s.ai.of], [0, 2]);
      assert.equal((await api.call("POST", G(dana, `/${code}/vibe`), { device: "tv1", moods: ["funny"] })).status, 409, "the TV is only the screen");
      const a = (await api.post(G(avi, `/${code}/vibe`), { device: "ph-avi", moods: ["funny", "made-up", "thrilling"], text: "nothing too long <script>" })).session;
      assert.deepEqual(a.ai.mine, { moods: ["funny", "thrilling"], text: "nothing too long script", given: true });
      assert.equal(calls().length, 0);
      await api.post(G(noa, `/${code}/vibe`), { device: "ph-noa", moods: ["cozy"] });
      const done = await until("the picks", async () => { const x = await read(dana, code, "tv1"); return x.phase === "ai" ? x : null; });
      assert.equal(calls().length, 1, "one model call");
      const c = calls()[0];
      assert.equal(c.stable[0], require("../src/media/groupai").STABLE, "the cacheable instructions first, as they are");
      assert.match(c.stable[1], /^People \(2\):\nP1 — taste: .*\nP2 — taste: /, "then the people, cached too");
      assert.ok(!/Dana|Avi|Noa/.test(c.stable.join("\n")), "no names in the cached part either");
      assert.equal(c.tag, " (pick together)");
      assert.ok(c.hasSchema);
      assert.ok(!/Dana|Avi|Noa/.test(c.variable), "the names never leave the server");
      assert.match(c.variable, /a child is here/);
      assert.match(c.variable, /^P1: Funny, Thrilling\. In their words: "nothing too long script"$/m);
      assert.ok(!c.variable.includes(film2.title) || !new RegExp(`^c\\d+ \\| ${film2.title}`, "m").test(c.variable), "an 18+ film is not even on the list for a 12-year-old");
      // the checks: the made-up number is gone, the names are in, nothing twice
      const picks = done.ai.picks;
      assert.ok(picks.length >= 1 && picks.length <= 3, JSON.stringify(picks.map((p) => p.card.title)));
      assert.equal(done.ai.source, "ai");
      assert.equal(new Set(picks.map((p) => p.key)).size, picks.length);
      assert.ok(picks.every((p) => !/\bP\d\b/.test(p.why)), "no tokens left in a reason");
      assert.match(picks[0].why, /Avi|Noa/);
      assert.ok(picks.every((p) => p.card.id !== film2.id), "the kid's age holds for the picks too");
      assert.ok(picks[0].for.length >= 1 && picks[0].for.every((n) => ["Avi", "Noa"].includes(n)));
      firstPicks = picks.map((p) => p.key);
    });

    await t.test("Something else: anyone; the same vibes, none of the same titles", async () => {
      const asked = await api.call("POST", G(avi, `/${code}/ask`), { device: "ph-avi" });
      assert.equal(asked.status, 200, JSON.stringify(asked.body));
      assert.equal(asked.body.session.phase, "thinking");
      const again = await until("new picks", async () => { const x = await read(avi, code, "ph-avi"); return x.phase === "ai" ? x : null; });
      if (calls().length === 1) {
        // the test library is four titles: after three picks nothing fresh is left — said plainly, no call spent
        assert.deepEqual(again.ai.picks, []);
        assert.match(again.ai.note, /Nothing new fits/);
        return;
      }
      assert.equal(calls().length, 2);
      assert.match(calls()[1].variable, /^P1: Funny, Thrilling\./m);
      assert.deepEqual(calls()[1].stable, calls()[0].stable, "the same room: the same cached bytes");
      assert.deepEqual(again.ai.picks.map((p) => p.key).filter((k) => firstPicks.includes(k)), [], "what was shown is not shown again");
      for (const k of firstPicks) assert.ok(!calls()[1].variable.includes(`| ${k} `), "nor offered to the model");
    });

    await t.test("Swipe instead: a deck from the picks, nothing the room was shown", async () => {
      const r = await api.call("POST", G(noa, `/${code}/again`), { device: "ph-noa" });
      if (r.status === 200) {
        assert.equal(r.body.session.phase, "swiping");
        assert.deepEqual(r.body.session.deck.map((c) => c.key).filter((k) => firstPicks.includes(k)), []);
      } else assert.match(r.body.error, /dealt every title that fits|Nothing new fits/, "the tiny test catalogue can run dry: said plainly");
      await api.post(G(dana, `/${code}/end`), { device: "tv1" });
    });

    await t.test("Play one of the picks: the evening is decided", async () => {
      const r = await api.post(G(dana), { settings: { kind: "both" }, device: "tv2", role: "voter", app: "tv" });
      const c2 = r.session.code;
      await api.post(G(dana, `/${c2}/ai`), { device: "tv2" });
      await api.post(G(dana, `/${c2}/vibe`), { device: "tv2", moods: [] });
      const s = await until("the picks", async () => { const x = await read(dana, c2, "tv2"); return x.phase === "ai" ? x : null; });
      if (!s.ai.picks.length) {
        assert.ok(s.ai.note, "nothing left in the test catalogue: the room is told");
        return;
      }
      const ch = await api.post(G(dana, `/${c2}/choose`), { device: "tv2", key: s.ai.picks[0].key });
      assert.equal(ch.session.phase, "chosen");
      assert.equal(ch.session.chosen.key, s.ai.picks[0].key);
    });
  } finally {
    srv.stop ? await srv.stop() : srv.stopSync && srv.stopSync();
  }
});
