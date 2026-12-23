// The franchise list read ahead, a file at a time (media/franchises warm). warm() must
// give exactly the catalogue the first read in one go gives, and once it has run,
// catalogue() reads nothing.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const franchises = require("../src/media/franchises");

const shape = (cat) => JSON.stringify({
  all: cat.all,
  byId: [...cat.byId.keys()],
  byTitle: [...cat.byTitle].map(([k, v]) => [k, v.map((f) => f.id)]),
  byTmdbCollection: [...cat.byTmdbCollection].map(([k, v]) => [k, v.id]),
});

test("warm() builds the same catalogue as the first synchronous read, and catalogue() then reads nothing", async () => {
  franchises._reset();
  const sync = shape(franchises.catalogue());
  franchises._reset();
  await franchises.warm();
  const read = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = (...a) => { reads++; return read(...a); };
  let warmed;
  try { warmed = shape(franchises.catalogue()); } finally { fs.readFileSync = read; }
  assert.strictEqual(reads, 0);
  assert.strictEqual(warmed, sync);
  franchises._reset();
});

test("somebody who needs the list during warm() has it at once, and warm() leaves it alone", async () => {
  franchises._reset();
  const p = franchises.warm();
  const first = franchises.catalogue();
  await p;
  assert.strictEqual(franchises.catalogue(), first);
  franchises._reset();
});
