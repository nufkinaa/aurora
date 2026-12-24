// The TV app needs two patched packages (tv-native/patches, put on by
// patch-package). An upgrade that loses a patch builds and runs; what is lost
// only shows on people's TVs. So the lost patch fails here first:
//  - react-native: no pictures at all on a server that asks for a sign-in
//    (0.86 drops a single image's headers) — shipped broken twice.
//  - react-native-video: the player's own network timeouts (without them a
//    dead connection froze the film for half a minute), exact seeks, a quick
//    start only on a fast line, a memory cap on small TVs, a screen that is
//    kept lit (or let sleep) from the moment the app says so.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "tv-native", "patches");
const added = (name) => {
  const files = fs.readdirSync(DIR).filter((f) => f.startsWith(`${name}+`) && f.endsWith(".patch"));
  assert.equal(files.length, 1, `one patch for ${name}`);
  return fs.readFileSync(path.join(DIR, files[0]), "utf8").split("\n").filter((l) => /^\+(?!\+\+)/.test(l)).join("\n");
};

test("the react-native patch still sends a picture's headers", () => {
  assert.match(added("react-native"), /nativeProps\.headers = sourceHeaders/);
});

test("the react-native-video patch still has the player's timeouts, seeks, start and memory rules", () => {
  const p = added("react-native-video");
  for (const what of ["connectTimeout(", "readTimeout(", "aurora.http.bodyTimeoutMs", "setSeekParameters(", "aurora.start.fastMs", "aurora.buffer.real", "auroraMemoryAllows(", "setKeepScreenOn(preventsDisplaySleepDuringVideoPlayback)"]) {
    assert.ok(p.includes(what), what);
  }
});
