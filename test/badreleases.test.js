// The copies of a title that are known to be bad (media/badreleases.js): whose word
// counts, what is taken back, and which copies are the same one.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
require("./support/home")();
const B = require("../src/media/badreleases");

const H = (c) => String(c).repeat(40).slice(0, 40);
const marks = (key) => B.forTitle(key).map((e) => `${e.h[0]}:${e.why}${e.auto ? ":auto" : ""}`);
beforeEach(() => { for (const k of Object.keys(B._internals.store.data)) delete B._internals.store.data[k]; });

test("names in other alphabets are compared by their letters: two Russian or Hebrew copies are two copies", () => {
  B.record("tt1", { infoHash: H("a"), release: "Дюна 2021 1080p", reason: "sound" });
  assert.equal(B.match("tt1", { infoHash: H("b"), release: "Солярис 2021 1080p" }), null, "another copy that shares only its year and size");
  assert.equal(B.match("tt1", { infoHash: H("c"), release: "дюна.2021.1080p" }).why, "sound", "the same one, from another provider");
  assert.equal(B._internals.relKey("Film.2020.1080p.WEB"), B._internals.relKey("Film 2020 1080p WEB"));
  assert.notEqual(B._internals.relKey("חולית 1080p"), B._internals.relKey("פאודה 1080p"));
});

test("nobody shares one torrent of a release, or it is a fake: another torrent of the same release is still good", () => {
  const release = "Film.2020.1080p.WEB-GROUP";
  B.record("tt5", { infoHash: H("a"), release, reason: "dead", auto: true });
  assert.equal(B.match("tt5", { infoHash: H("a"), release }).why, "dead");
  assert.equal(B.match("tt5", { infoHash: H("b"), release }), null, "a second torrent, with people on it");
  B.record("tt5", { infoHash: H("b"), release, reason: "fake", auto: true });
  assert.deepEqual(marks("tt5"), ["b:fake:auto", "a:dead:auto"], "each has its own mark");
  // what is wrong with the release itself is wrong with every torrent of it
  B.record("tt6", { infoHash: H("a"), release, reason: "language", auto: true });
  B.record("tt7", { infoHash: H("a"), release, reason: "burned", by: "one", rid: "r1" });
  for (const k of ["tt6", "tt7"]) assert.ok(B.match(k, { infoHash: H("b"), release: "film 2020 1080p web group" }), k);
});

test("a known fake that nobody shares today is still a fake next week", () => {
  const now = Date.now(), week = now + 7 * 86400e3;
  B.record("tt8", { infoHash: H("a"), reason: "fake", auto: true }, now);
  B.record("tt8", { infoHash: H("a"), reason: "dead", auto: true }, now + 1000);
  B.record("tt8", { infoHash: H("a"), reason: "fake", auto: true, passing: true }, now + 2000);
  assert.deepEqual(B.forTitle("tt8", week).map((e) => e.why), ["fake"]);
  // the other way round what is known for good takes the place of what passes
  B.record("tt9", { infoHash: H("a"), reason: "dead", auto: true }, now);
  B.record("tt9", { infoHash: H("a"), reason: "fake", auto: true }, now + 1000);
  assert.deepEqual(B.forTitle("tt9", week).map((e) => e.why), ["fake"]);
});

test("a cancelled request takes back its own mark, not what somebody said about the same copy before", () => {
  B.record("tt2", { infoHash: H("a"), reason: "burned", by: "one", rid: "r1" });
  B.record("tt2", { infoHash: H("a"), reason: "sound", by: "two", rid: "r2" });
  assert.deepEqual(marks("tt2"), ["a:sound"]);
  assert.equal(B.unrecord("tt2", "r2"), true);
  assert.deepEqual(marks("tt2"), ["a:burned"], "the first person's word stands again");
  assert.equal(B.forTitle("tt2")[0].by, "one");
  assert.equal(B.unrecord("tt2", "r1"), true);
  assert.deepEqual(marks("tt2"), []);
});

test("a full list: the server's own marks make room, a person's word stays", () => {
  B.record("tt3", { infoHash: H("a"), reason: "sound", by: "one", rid: "r1" });
  for (let i = 0; i < 30; i++) B.record("tt3", { infoHash: String(i).padStart(40, "b"), reason: "dead", auto: true });
  assert.equal(B.forTitle("tt3").length, 20);
  assert.ok(marks("tt3").includes("a:sound"));
});

test("the server's marks: dead and \"did not work\" pass after a few days, a fake does not", () => {
  const now = Date.now(), week = now + 7 * 86400e3;
  B.record("tt4", { infoHash: H("a"), reason: "dead", auto: true }, now);
  B.record("tt4", { infoHash: H("b"), reason: "fake", auto: true, passing: true }, now);
  B.record("tt4", { infoHash: H("c"), reason: "fake", auto: true }, now);
  assert.equal(B.forTitle("tt4", now).length, 3);
  assert.deepEqual(B.forTitle("tt4", week).map((e) => e.h), [H("c")]);
});
