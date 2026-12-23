// The language check's rules (media/langcheck.js): what a finished file's
// audio tracks and release name say, against what the request was after.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const L = require("../src/media/langcheck");
const { iso1, sameLanguage } = require("../src/lib/lang");

const t = (language, title = null) => ({ language, title });

test("right: a track in a wanted language, in any code form", () => {
  assert.equal(L.verdict({ audio: [t("heb")], want: ["he"] }).verdict, "right");
  assert.equal(L.verdict({ audio: [t("rus"), t("eng")], want: ["en"] }).verdict, "right", "one of several dubs is enough");
  assert.equal(L.verdict({ audio: [t("en-US")], want: ["eng"] }).verdict, "right");
});

test("a track's title beats its tag (a dub tagged 'eng')", () => {
  const v = L.verdict({ audio: [t("eng", "Russian Dub")], want: ["en"] });
  assert.equal(v.verdict, "wrong");
  assert.deepEqual(v.has, ["ru"]);
  assert.equal(L.verdict({ audio: [t(null, "Hebrew AC3")], want: ["he"] }).verdict, "right");
  // …also in the language's own name
  assert.equal(L.verdict({ audio: [t("eng", "עברית")], want: ["he"] }).verdict, "right");
  assert.deepEqual(L.verdict({ audio: [t("und", "Русский дубляж")], want: ["he", "en"] }), { verdict: "wrong", has: ["ru"], named: [], untagged: 0 });
  assert.equal(L.verdict({ audio: [t(null, "Swedish 5.1")], want: ["sv"] }).verdict, "right");
  // (the film's name is not)
  assert.equal(L.verdict({ audio: [t("eng", "Swedish.Auto.2010.1080p.BluRay")], want: ["en"] }).verdict, "right");
  assert.equal(L.verdict({ audio: [t("eng", "Swedish Auto")], want: ["en"] }).verdict, "right");
  assert.equal(L.verdict({ audio: [t("eng", "The.Italian.Job.2003.1080p.BluRay.x264")], want: ["en"] }).verdict, "right");
  assert.equal(L.verdict({ audio: [t("eng", "The.Italian.Job.2003.1080p.BluRay.RUSSIAN")], want: ["en"] }).verdict, "wrong");
});

test("wrong: every track says its language and none is wanted", () => {
  const v = L.verdict({ audio: [t("rus"), t("ukr")], want: ["en"] });
  assert.equal(v.verdict, "wrong");
  assert.deepEqual(v.has, ["ru", "uk"]);
});

test("unknown: untagged audio, no audio read, or the tags and the name disagree", () => {
  assert.equal(L.verdict({ audio: [t("und"), t(null)], want: ["he"] }).verdict, "unknown");
  assert.equal(L.verdict({ audio: null, want: ["he"] }).verdict, "unknown");
  assert.equal(L.verdict({ audio: [], want: ["he"] }).verdict, "unknown");
  assert.equal(L.verdict({ audio: [t("rus"), t(null)], want: ["he"] }).verdict, "unknown", "the untagged track could be the one");
  assert.equal(L.verdict({ audio: [t("eng")], release: "Film.2020.1080p.HEBREW.WEB", want: ["he"] }).verdict, "unknown", "the name claims Hebrew, the tag says English");
});

test("the release name counts when a track says nothing", () => {
  assert.equal(L.verdict({ audio: [t("rus"), t(null)], release: "Film.2020.1080p.HEBREW.WEB-DL", want: ["he"] }).verdict, "right");
});

test("with nothing to look for: wrong only when every track is in the copy-replaced's language", () => {
  assert.equal(L.verdict({ audio: [t("eng")], want: [], wrong: ["en"] }).verdict, "wrong");
  assert.equal(L.verdict({ audio: [t("fre")], want: [], wrong: ["en"] }).verdict, "unknown");
  assert.equal(L.verdict({ audio: [t("eng")], want: [], wrong: [] }).verdict, "unknown");
});

// TMDB's code for Cantonese is "cn", a file's is "chi" or "yue": every copy of Ip Man was
// fetched whole, found "wrong" and thrown away for the next one.
test("one language under two codes is one language", () => {
  assert.equal(L.verdict({ audio: [t("chi")], want: ["en", "cn"] }).verdict, "right");
  assert.equal(L.verdict({ audio: [t("yue")], want: ["en", "cn"] }).verdict, "right");
  assert.equal(L.verdict({ audio: [t("rus")], want: ["cn"] }).verdict, "wrong");
  assert.equal(L.lines.keptWrong(["ru"], [iso1("cn")]), "This copy is in Russian — no copy in Chinese was found.");
  assert.equal(L.verdict({ audio: [t("heb")], want: ["iw"] }).verdict, "right");
  assert.equal(L.verdict({ audio: [t("nob")], want: ["nb"] }).verdict, "right");
  // a language it had no name for "said nothing", though it is not the one wanted
  assert.equal(L.verdict({ audio: [t("geo")], want: ["en"] }).verdict, "wrong");
  assert.ok(sameLanguage("geo", "ka"));
});

test("the sentences", () => {
  assert.equal(L.UNKNOWN_LINE, "This copy doesn't say its language — report it again if it's wrong.");
  assert.equal(L.lines.lead(["ru"], ["he", "en"]), "That copy was in Russian, not Hebrew or English");
  assert.equal(L.lines.keptWrong(["ru", "uk"], ["en"]), "This copy is in Russian and Ukrainian — no copy in English was found.");
  assert.equal(L.lines.none(["he"], 1), "No copy in Hebrew could be found — the one copy tried was in another language. Try again later.");
  assert.equal(L.lines.none([], 3), "No copy in the right language could be found — the 3 copies tried were in another language. Try again later.");
});

// Haven S3E7 (2026-11-20): a Russian voice-over pack, two untagged tracks,
// landed for "Wrong language" as "doesn't say its language".
test("a voice-over release whose tracks say nothing is in the voice-over's language", () => {
  const ru = "Тайны Хейвена / Haven [S01-05] (2010-2014) WEB-DLRip | Sony Sci-Fi";
  const v = L.verdict({ audio: [t(null), t(null)], release: ru, want: ["en"] });
  assert.equal(v.verdict, "wrong");
  assert.deepEqual(v.has, ["ru"], "what the person is told it was in");
  assert.equal(L.verdict({ audio: [t("rus"), t(null)], release: ru, want: ["en"] }).verdict, "wrong");
  // its tracks say English is there: right (the players start on the title's own language)
  assert.equal(L.verdict({ audio: [t("rus"), t("eng")], release: ru, want: ["en"] }).verdict, "right");
  // a Russian speaker: not wrong
  assert.equal(L.verdict({ audio: [t(null)], release: ru, want: ["ru"] }).verdict, "unknown");
  // nothing to look for: no verdict from the name alone
  assert.equal(L.verdict({ audio: [t(null)], release: ru, want: [] }).verdict, "unknown");
});
