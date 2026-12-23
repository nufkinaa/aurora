// GET /api/popular, the shelf under an empty search box: what the household has been
// watching, and never what the person asking has just finished.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");

let base, profiles, scanner;
const ids = {};
before(async () => {
  const H = home({ libraries: { movies: [], shows: [] } });
  const movies = path.join(H.root, "films");
  for (const name of ["Alpha (2001)", "Beta (2002)"]) {
    fs.mkdirSync(path.join(movies, name), { recursive: true });
    fs.writeFileSync(path.join(movies, name, `${name}.mkv`), "x");
  }
  H.S("config").LIBRARIES.movies = [movies];
  profiles = H.S("profiles");
  for (const id of ["ann", "bob"]) profiles._internals.store.data.profiles.push({ id, name: id, color: "#888", avatar: "x" });
  scanner = H.S("media/scanner");
  scanner.scan();
  for (const m of scanner.index.movies) ids[m.title] = m.id;
  base = await H.listen("routes/api");
});
const shelf = async (p) => (await (await fetch(`${base}/api/popular?profile=${p}`)).json()).items.map((i) => i.title);

test("what most of the household watched comes first; a film somebody finishes leaves their own shelf at once and nobody else's", async () => {
  profiles.setProgress("ann", ids.Alpha, 600, 6000);
  profiles.setProgress("ann", ids.Beta, 600, 6000);
  profiles.setProgress("bob", ids.Beta, 600, 6000);
  assert.deepEqual(await shelf("ann"), ["Beta", "Alpha"]);
  profiles.setProgress("ann", ids.Beta, 5990, 6000);
  assert.deepEqual(await shelf("ann"), ["Alpha"]);
  assert.deepEqual(await shelf("bob"), ["Beta", "Alpha"]);
  assert.deepEqual(await shelf(""), ["Beta", "Alpha"]);
});
