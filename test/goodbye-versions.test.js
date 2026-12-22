// The goodbye of an app that asked for one file of a title and was given the version its person
// chose: what plays is stopped, whichever of the title's ids it names.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();

test("a goodbye reaches every version of its title, and nothing of another", async () => {
  const film = (dir, name) => {
    fs.mkdirSync(path.join(H.movies, dir), { recursive: true });
    fs.writeFileSync(path.join(H.movies, dir, name), Buffer.alloc(4096, 1));
  };
  film("Heat (1995)", "Heat (1995).mp4");
  film("Heat (1995)", "Heat (1995) (2).mp4");
  film("Ronin (1998)", "Ronin (1998).mp4");
  const scanner = H.S("media/scanner");
  scanner.scan();
  const heat = scanner.index.movies.find((m) => m.title === "Heat");
  const { ids } = H.S("media/versions").group(heat.id);
  assert.equal(ids.length, 2);

  const said = { jit: [], remux: [] };
  H.S("media/jit").release = (key) => said.jit.push(key.replace(/-\d+$/, ""));
  H.S("media/remux").release = (id) => said.remux.push(id);
  const base = await H.listen("routes/stream");
  const bye = async (id) => (await fetch(`${base}/stream/transcode/${id}/jit/bye`, { method: "POST" })).status;
  assert.equal(await bye(ids[1]), 204);
  assert.deepEqual(said.jit.sort(), [...ids].sort());
  assert.deepEqual(said.remux.sort(), [...ids].sort());
  assert.equal(await bye("gone"), 204);
  assert.equal(said.jit.length, 2);
});
