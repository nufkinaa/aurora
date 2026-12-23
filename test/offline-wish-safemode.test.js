// "Save it here when it lands" while profiles.json cannot be read: the server runs with one
// made-up profile until the admin has put the file back (lib/jsonstore.js safe mode).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();

const data = path.join(H.root, "data");
fs.writeFileSync(path.join(data, "profiles.json"), '{"profiles":[{"id":"dana","na');
fs.writeFileSync(path.join(data, "offline-wishes.json"), JSON.stringify({
  wishes: [{ id: "w1", profileId: "dana", deviceId: "phone-0123456789", scope: "title", type: "movie", imdbId: "tt1000001", title: "A Film", quality: "720", state: "waiting", createdAt: 1, updatedAt: 1 }],
}));

test("the six-hourly tidy-up leaves the wishes of people it cannot know of, and takes them once they are gone for good", () => {
  const wishes = H.S("media/offlinewish");
  const { inSafeMode, leaveSafeMode } = H.S("lib/jsonstore");
  assert.equal(H.S("profiles").exists("dana"), false);
  assert.equal(inSafeMode("profiles.json"), true);
  assert.equal(wishes.prune(), 0);
  assert.equal(wishes.list("dana").length, 1);
  leaveSafeMode("profiles.json"); // the admin starts afresh
  assert.equal(wishes.prune(), 1);
  assert.equal(wishes.list("dana").length, 0);
});
