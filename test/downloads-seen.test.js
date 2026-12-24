// "Ready to watch" is news until it is played, wherever it was opened from: the apps play from Home, a title's
// page, a notification and the TV's own home screen, and only their page "My downloads" says so itself.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();

test("a landed download is seen once the person who asked for it plays it, and by nobody else's playing", async () => {
  const file = path.join(H.movies, "Dune (2021)", "Dune (2021).mkv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(9000, 1));
  const scanner = H.S("media/scanner");
  scanner.scan();
  const id = scanner.idForPath(file);
  H.S("profiles")._internals.store.data.profiles.push({ id: "p-ann", name: "Ann", prefs: {} }, { id: "p-maya", name: "Maya", prefs: {} });
  const downloads = H.S("media/downloads");
  const job = { id: "j1", profile: "p-ann", type: "movie", title: "Dune", status: "done", destPath: file, doneAt: new Date().toISOString() };
  const other = { ...job, id: "j2", destPath: `${file}.other` };
  downloads._internals.store.data = [job, other];
  const base = await H.listen("routes/profiles", "routes/downloads");
  const watch = async (who) => {
    const r = await fetch(`${base}/api/profiles/${who}/progress`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itemId: id, position: 30, duration: 9000 }),
    });
    assert.equal(r.status, 200);
    await r.text();
    return (await (await fetch(`${base}/api/downloads?profile=p-ann`)).json()).find((j) => j.id === "j1").seenAt;
  };
  assert.equal(await watch("p-maya"), null, "somebody else watched it");
  const at = await watch("p-ann");
  assert.ok(at, "she watched it");
  assert.equal(await watch("p-ann"), at, "and it is written down once");
  assert.equal(other.seenAt, undefined, "her other one is news still");
});
