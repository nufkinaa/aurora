// Several files of one title, on a real (private) server: the one a person
// chose is the one that plays, on every way in, and only for that person.
// elia: "when there are more than two copies, it always loads the 'best' copy
// and not the one we choose".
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

test("the chosen version plays, not the first one", { skip: !haveFfmpeg() && "ffmpeg not found", timeout: 240000 }, async (t) => {
  const { start } = require("../scripts/ui-test-server");
  const { makeApi } = require("./ui/helpers");
  const srv = await start();
  const api = makeApi(srv);
  try {
    const dana = await api.createProfile("Dana", { open: true });
    const avi = await api.createProfile("Avi", { open: true });
    const movies = path.join(srv.root, "media", "movies");
    const film = path.join(movies, "Test Film One (2020)");
    const first = path.join(film, "Test Film One (2020).mp4");
    fs.copyFileSync(first, path.join(film, "Test Film One (2020) (2).mp4"));
    fs.copyFileSync(first, path.join(film, "Test Film One (2020) (3).mp4"));
    const season = path.join(srv.root, "media", "shows", "Test Show", "Season 1");
    fs.copyFileSync(path.join(season, "Test Show S01E02.mp4"), path.join(season, "Test Show S01E02 (2).mp4"));
    await api.rescan();
    const ask = (id, who, more = "") => api.get(`/api/item/${id}?profile=${who.id}${more}`);
    const main = (await api.library()).movies.find((m) => m.title === "Test Film One");

    await t.test("a film's three files are three versions, each with its own address", async () => {
      const it = await ask(main.id, dana);
      assert.equal(it.id, main.id, "nothing chosen: the first one");
      assert.equal(it.versions.length, 3);
      assert.equal(new Set(it.versions.map((v) => v.id)).size, 3);
      assert.deepEqual(it.versions.map((v) => v.fileName), ["Test Film One (2020).mp4", "Test Film One (2020) (2).mp4", "Test Film One (2020) (3).mp4"]);
      const third = await fetch(`${srv.url}/stream/video/${it.versions[2].id}`, { headers: { Range: "bytes=0-9" } });
      assert.equal(third.status, 206);
      await third.arrayBuffer();
    });

    await t.test("the third one chosen: Play opens it, whichever id was asked for, and only for that person", async () => {
      const third = (await ask(main.id, dana)).versions[2].id;
      await api.post(`/api/profiles/${dana.id}/version`, { itemId: third });
      const it = await ask(main.id, dana);
      assert.equal(it.id, third);
      assert.equal(it.videoUrl, `/stream/video/${third}`);
      assert.equal(it.title, "Test Film One");
      assert.equal(it.versions.length, 3, "the others are still offered");
      assert.equal((await ask(it.versions[1].id, dana)).id, third);
      assert.equal((await ask(main.id, avi)).id, main.id, "somebody else's choice is their own");
      assert.equal((await ask(main.id, dana, "&exact=1")).id, main.id, "a watch party plays what the host plays");
    });

    await t.test("one place to resume, whichever version it was watched in, and one card on Home", async () => {
      const it = await ask(main.id, dana);
      await api.setProgress(dana, main.id, 30, 60);
      const { progress } = await api.state(dana);
      assert.equal(progress[it.id].position, 30);
      const { rows } = await api.get(`/api/home?profile=${dana.id}`);
      const going = rows.find((r) => r.id === "continue");
      assert.equal(going.items.filter((c) => c.title === "Test Film One").length, 1);
    });

    await t.test("an episode with two files: the same", async () => {
      const show = (await api.library()).shows.find((s) => s.title === "Test Show");
      const eps = (await ask(show.id, dana)).seasons[0].episodes.filter((e) => e.episode === 2);
      assert.equal(eps.length, 2);
      await api.post(`/api/profiles/${dana.id}/version`, { itemId: eps[1].id });
      assert.equal((await ask(eps[0].id, dana)).id, eps[1].id);
      assert.deepEqual((await ask(show.id, dana)).chosenVersions, [eps[1].id]);
      assert.equal((await ask(show.id, avi)).chosenVersions, undefined);
    });

    await t.test("the chosen file is gone: the first one plays again", async () => {
      fs.unlinkSync(path.join(film, "Test Film One (2020) (3).mp4"));
      await api.rescan();
      const it = await ask(main.id, dana);
      assert.equal(it.id, main.id);
      assert.equal(it.versions.length, 2);
    });

    await t.test("a title that is not here cannot be chosen", async () => {
      assert.equal((await api.call("POST", `/api/profiles/${dana.id}/version`, { itemId: "nothere" })).status, 404);
    });
  } finally {
    await srv.stop();
  }
});
