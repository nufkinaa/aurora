// Hebrew subtitles for anything (media/subai.js): a title with no Hebrew gets
// one translated from its best other track — in a private copy of the server
// with a temp library, through the real subtitle routes, with the MODEL
// replaced by a fake that answers in Hebrew (never the network: AI calls cost
// money, and AURORA_AI_MOCK is for devices, not for this).
//
// Pinned:
//   * the file "<video>.Hebrew (AI).srt" is written beside the video, listed
//     as "עברית (AI)" (lang he, ai) after the people's sidecars, and every cue
//     keeps the source's exact timing;
//   * the model gets numbered lines in batches, with context; a line it left
//     out is asked for again, alone;
//   * POST /api/subtitles/fetch for Hebrew with no providers' answer starts
//     it and says so ({ ai }); a title with Hebrew is never translated;
//   * budgets: too long, too dear, the day's titles — refused before a call;
//     a translation that came back with too many holes is thrown away;
//   * who wants Hebrew (Settings, or the last pick by hand), landed/played;
//   * off without a key, or with "subtitleAi": { "enabled": false };
//   * the ★: a translated track has it only where it is its language's only
//     full track.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");

let base, S, scanner, subai, subsync, config, movies;

const call = async (method, url, body) => {
  const r = await fetch(base + url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json, text, headers: r.headers };
};

// English dialogue: plain lines, a two-speaker cue, italics, a position tag,
// a song line with nothing to translate, a name alone
const englishCues = (n) => Array.from({ length: n }, (_, i) => {
  const start = 10 + i * 3.137;
  const text = i % 10 === 3 ? "- Who's there?\n- It's me, open up."
    : i % 10 === 5 ? "<i>I never wanted this.</i>"
      : i % 10 === 7 ? "{\\an8}Look up there!"
        : i % 10 === 8 ? "♪"
          : i % 10 === 9 ? "Sarah!"
            : `This is line number ${i} and it says something.`;
  return { start: Math.round(start * 1000) / 1000, end: Math.round((start + 2.411) * 1000) / 1000, text };
});

// the fake model: every Latin word becomes a Hebrew one, tags and dashes stay
const calls = [];
let drop = new Set(); // ids it "forgets" (once each, unless sticky)
let stickyDrop = false;
// (the messages as lib/llm.js would send them: the cached pieces carry their
// text in parts; the request is the last part)
const textOf = (c) => (Array.isArray(c) ? c.map((p) => p.text).join(" ") : c);
const fakeModel = async (messages, prompt) => {
  const last = messages[messages.length - 1].content;
  const body = JSON.parse(Array.isArray(last) ? last[last.length - 1].text : last);
  calls.push({ ids: Object.keys(body.lines).map(Number), before: body.before || [], system: textOf(messages[0].content), stable: prompt && prompt.stable, messages });
  const out = {};
  for (const [id, text] of Object.entries(body.lines)) {
    if (drop.has(Number(id))) { if (!stickyDrop) drop.delete(Number(id)); continue; }
    out[id] = text.replace(/(<[^>]*>)|([A-Za-z']+)/g, (m, tag) => tag || "מילה");
  }
  return { text: "```json\n" + JSON.stringify(out) + "\n```", usage: { in: 900, out: 1200, usd: 0.001 } };
};

const mkFilm = (name, files) => {
  const dir = path.join(movies, name);
  fs.mkdirSync(dir, { recursive: true });
  const film = path.join(dir, `${name}.mkv`);
  fs.writeFileSync(film, Buffer.alloc(40000, 1));
  for (const [suffix, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, `${name}.${suffix}.srt`), text);
  return film;
};
const idOf = (film) => scanner.idForPath(film);
const itemOf = (film) => scanner.findById(idOf(film));
const ready = () => new Promise((r) => subai.events.once("ready", r));
const idle = async () => { for (let i = 0; i < 400 && !subai.idle(); i++) await new Promise((r) => setTimeout(r, 25)); };

let films;
const providerCalls = [];
before(async () => {
  const H = home({ openrouterApiKey: "sk-test-not-a-key", subtitleAi: { batch: 25, batchChars: 1500 } });
  movies = H.movies;
  S = H.S;
  config = S("config");
  const srt = (cues) => S("media/subsync").toSrt(cues);
  films = {
    en: mkFilm("English Only (2031)", { English: srt(englishCues(120)) }),
    he: mkFilm("Has Hebrew (2032)", { English: srt(englishCues(60)), Hebrew: srt(englishCues(60).map((c) => ({ ...c, text: "שורה בעברית" }))) }),
    asked: mkFilm("Asked For (2033)", { English: srt(englishCues(40)) }),
    holes: mkFilm("Holes (2034)", { English: srt(englishCues(60)) }),
    long: mkFilm("Very Long (2035)", { English: srt(englishCues(400)) }),
    none: mkFilm("Nothing To Translate (2036)", {}),
  };
  scanner = S("media/scanner");
  subai = S("media/subai");
  subsync = S("media/subsync");
  const D = subai._internals.deps;
  D.model = fakeModel;
  D.wait = async () => {};
  D.providerFetch = async (id, lang) => { providerCalls.push({ id, lang }); return { tracks: [] }; };
  D.profiles = () => [
    { id: "p-he", prefs: { subLang: "he" } },
    { id: "p-pick-he", prefs: { subLang: "any", subPick: "he" } },
    { id: "p-pick-en", prefs: { subLang: "he", subPick: "en" } },
    { id: "p-off", prefs: { subLang: "he", subPick: "off" } },
    { id: "p-en", prefs: { subLang: "en" } },
    { id: "p-none" },
  ];
  scanner.scan();
  // (server.js does this on "ready": the library lists the new file)
  subai.events.on("ready", () => scanner.scan());

  base = await H.listen("routes/subtitles", "routes/stream");
});

test("who wants Hebrew: Settings, or Hebrew as the last pick by hand — a pick of another language wins over Settings", () => {
  assert.equal(subai.wantsHebrew("p-he"), true);
  assert.equal(subai.wantsHebrew("p-pick-he"), true);
  assert.equal(subai.wantsHebrew("p-off"), true); // subtitles off for now, Hebrew when on
  assert.equal(subai.wantsHebrew("p-pick-en"), false);
  assert.equal(subai.wantsHebrew("p-en"), false);
  assert.equal(subai.wantsHebrew("p-none"), false);
  assert.equal(subai.wantsHebrew("nobody"), false);
  assert.equal(subai.wantsHebrew(null), false);
});

test("a title with English only: translated in batches, written beside the video, listed as עברית (AI) with every cue's timing exact", async () => {
  calls.length = 0;
  // nobody who wants English is a reason
  assert.equal(subai.played("p-en", idOf(films.en)), null);
  assert.equal(subai.landed(films.en, ["p-en", "p-none"]), null);
  const done = ready();
  assert.ok(["queued", "translating"].includes(subai.played("p-he", idOf(films.en))));
  // asked again while it runs: the same job
  assert.ok(["queued", "translating"].includes(subai.played("p-pick-he", idOf(films.en))));
  const ev = await done;
  const file = path.join(path.dirname(films.en), "English Only (2031).Hebrew (AI).srt");
  assert.equal(ev.file, file);
  assert.ok(fs.existsSync(file));
  // the providers were asked for Hebrew first (a person's translation wins)
  assert.deepEqual(providerCalls.filter((c) => c.id === idOf(films.en)).map((c) => c.lang), ["he"]);
  // batches of at most 25 lines, each with up to three lines before it as
  // context; the song line ("♪") was never sent
  assert.ok(calls.length >= 4, `${calls.length} calls`);
  for (const c of calls) assert.ok(c.ids.length <= 25);
  assert.deepEqual(calls[1].before.length, 3);
  const sent = calls.flatMap((c) => c.ids);
  assert.equal(new Set(sent).size, sent.length, "every line once");
  assert.equal(sent.includes(9), false, "♪ is not sent");
  assert.match(calls[0].system, /from English into Hebrew/);
  // the cached prefix — the instructions, then this film (its title and
  // whole track) — is the same bytes for every batch of the film
  const prefixOf = (c) => JSON.stringify(c.stable);
  for (const c of calls) assert.equal(prefixOf(c), prefixOf(calls[0]));
  assert.equal(calls[0].stable.length, 2);
  assert.match(calls[0].stable[1], /^THIS FILM\nTitle: English Only \(2031\)\n/);
  assert.match(calls[0].stable[1], /\n1: This is line number 0 and it says something\.\n2: /, "the whole track, numbered as the requests number it");
  assert.match(calls[0].stable[1], /\n4: - Who's there\? \/ - It's me, open up\.\n/, "a two-line cue on one line");
  // the breakpoints: after the instructions, after the film; the lines last, uncached
  const m0 = calls[0].messages;
  assert.deepEqual(m0[0].content[0].cache_control, { type: "ephemeral" });
  const parts = m0[1].content;
  assert.deepEqual(parts[0].cache_control, { type: "ephemeral" });
  assert.equal("cache_control" in parts[parts.length - 1], false);
  assert.deepEqual(Object.keys(JSON.parse(parts[parts.length - 1].text).lines).map(Number), calls[0].ids);

  const src = subsync.parse(fs.readFileSync(path.join(path.dirname(films.en), "English Only (2031).English.srt"), "utf8"));
  const out = subsync.parse(fs.readFileSync(file, "utf8"));
  assert.equal(out.length, src.length);
  out.forEach((c, i) => {
    assert.equal(c.start, src[i].start, `cue ${i + 1} start`);
    assert.equal(c.end, src[i].end, `cue ${i + 1} end`);
  });
  // the cues: Hebrew, two lines at most, the dialogue one line per speaker,
  // the italic cue italic, no "{\an8}" left to print, "♪" as it was
  assert.match(out[0].text, /^[֐-׿\s\d]+\.$/);
  assert.equal(out[3].text, "- מילה מילה?\n- מילה מילה, מילה מילה.");
  assert.match(out[5].text, /^<i>.*<\/i>$/);
  assert.match(out[7].text, /^מילה/);
  assert.equal(out[8].text, "♪");
  for (const c of out) assert.ok(c.text.split("\n").length <= 2);

  // the library: "עברית (AI)", lang he, marked ai, after the people's sidecars
  const subs = itemOf(films.en).subtitles;
  const ai = subs.find((t) => t.ai);
  assert.equal(ai.label, "עברית (AI)");
  assert.equal(ai.lang, "he");
  assert.match(ai.url, /^\/stream\/subtitle\//);
  assert.equal(subs.indexOf(ai), subs.length - 1);
  // served like any sidecar (WebVTT), the same cues
  const r = await fetch(`${base}${ai.url}`);
  assert.equal(r.status, 200);
  const vtt = await r.text();
  assert.match(vtt, /^WEBVTT/);
  assert.equal(subsync.parse(vtt).length, out.length);
  // the store: where it came from, what it cost
  const rec = subai._internals.store.data.files[file];
  assert.equal(rec.from.lang, "en");
  assert.equal(rec.calls, calls.length);
  assert.ok(rec.usd > 0);
  // and it now HAS Hebrew: never again
  calls.length = 0;
  assert.equal(subai.played("p-he", idOf(films.en)), null);
  assert.equal(subai.ensure(idOf(films.en)), null);
  await idle();
  assert.equal(calls.length, 0);
});

test("a title that already has Hebrew is never translated", async () => {
  calls.length = 0;
  assert.equal(subai.hasHebrew(itemOf(films.he).subtitles), true);
  assert.equal(subai.played("p-he", idOf(films.he)), null);
  assert.equal(subai.landed(films.he, ["p-he"]), null);
  const r = await call("POST", "/api/subtitles/fetch", { id: idOf(films.he), lang: "he" });
  assert.equal(r.body && r.body.ai, undefined);
  await idle();
  assert.equal(calls.length, 0);
  assert.equal(fs.existsSync(path.join(path.dirname(films.he), "Has Hebrew (2032).Hebrew (AI).srt")), false);
});

test("the player's own ask: no Hebrew from the providers — the answer says one is being translated, and it lands", async () => {
  providerCalls.length = 0;
  const done = ready();
  const r = await call("POST", "/api/subtitles/fetch", { id: idOf(films.asked), lang: "he" });
  // (no IMDb id in this library: the providers answer "no match" — the
  // translation does not need one)
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.body.tracks, []);
  assert.ok(["queued", "translating"].includes(r.body.ai), JSON.stringify(r.body));
  await done;
  // the route had asked the providers already: the job does not ask again
  assert.equal(providerCalls.filter((c) => c.lang === "he").length, 0);
  assert.ok(itemOf(films.asked).subtitles.some((t) => t.ai && t.label === "עברית (AI)"));
  // English is not translated into anything
  const en = await call("POST", "/api/subtitles/fetch", { id: idOf(films.none), lang: "en" });
  assert.equal(en.body && en.body.ai, undefined);
});

test("a virus scanner still reads the finished file when it is to get its name (Windows): what was paid for is kept", async (t) => {
  const film = mkFilm("Scanned (2041)", { English: subsync.toSrt(englishCues(40)) });
  scanner.scan();
  const rename = fs.promises.rename;
  t.after(() => { fs.promises.rename = rename; });
  let refused = 0;
  fs.promises.rename = async (from, to) => {
    if (/Scanned.+Hebrew \(AI\)\.srt$/.test(to) && refused < 2) { refused++; throw Object.assign(new Error("EBUSY: resource busy or locked, rename"), { code: "EBUSY" }); }
    return rename(from, to);
  };
  subai.ensure(idOf(film), { why: "test" });
  await idle();
  assert.equal(refused, 2);
  assert.equal(subai._internals.store.data.tried[film], undefined);
  assert.ok(itemOf(film).subtitles.some((s) => s.ai));
  assert.deepEqual(fs.readdirSync(path.dirname(film)).filter((n) => /\.part$/.test(n)), []);
});

test("a line the model left out is asked for again, alone; too many holes and nothing is written", async () => {
  calls.length = 0;
  drop = new Set([2, 17]);
  stickyDrop = false;
  const done = ready();
  subai.ensure(idOf(films.holes), { why: "test" });
  await done;
  await idle();
  const retry = calls[calls.length - 1];
  assert.deepEqual(retry.ids, [2, 17]);
  const out = subsync.parse(fs.readFileSync(path.join(path.dirname(films.holes), "Holes (2034).Hebrew (AI).srt"), "utf8"));
  assert.match(out[1].text, /[֐-׿]/);
  assert.match(out[16].text, /[֐-׿]/);

  // a model that keeps leaving lines out: thrown away, and not tried again for a while
  fs.unlinkSync(path.join(path.dirname(films.holes), "Holes (2034).Hebrew (AI).srt"));
  scanner.scan();
  drop = new Set(Array.from({ length: 10 }, (_, i) => i * 3 + 1));
  stickyDrop = true;
  delete subai._internals.store.data.tried[films.holes];
  subai.ensure(idOf(films.holes), { why: "test" });
  await idle();
  stickyDrop = false;
  drop = new Set();
  assert.equal(fs.existsSync(path.join(path.dirname(films.holes), "Holes (2034).Hebrew (AI).srt")), false);
  assert.match(subai._internals.store.data.tried[films.holes].why, /did not come back translated/);
  assert.equal(subai.ensure(idOf(films.holes)), null, "not again this week");
});

test("budgets: too many lines, too dear, the day's titles — refused before any call; nothing to translate from", async () => {
  const o = config.SUB_AI;
  const keep = { ...o };
  try {
    calls.length = 0;
    o.maxCues = 300;
    subai.ensure(idOf(films.long));
    await idle();
    assert.equal(calls.length, 0);
    assert.match(subai._internals.store.data.tried[films.long].why, /too long \(400 lines\)/);
    delete subai._internals.store.data.tried[films.long];

    o.maxCues = 3000;
    o.maxUsd = 0.001;
    subai.ensure(idOf(films.long));
    await idle();
    assert.equal(calls.length, 0);
    assert.match(subai._internals.store.data.tried[films.long].why, /over the title's budget/);
    delete subai._internals.store.data.tried[films.long];

    o.maxUsd = 0.5;
    o.dailyTitles = subai._internals.dayUse().titles; // used up
    subai.ensure(idOf(films.long));
    await idle();
    assert.equal(calls.length, 0);
    const t = subai._internals.store.data.tried[films.long];
    assert.match(t.why, /day's budget/);
    assert.ok(t.until - Date.now() <= 864e5, "tried again tomorrow");
    delete subai._internals.store.data.tried[films.long];

    // no subtitle at all: the providers are asked for English too, then it stops
    providerCalls.length = 0;
    subai.ensure(idOf(films.none));
    await idle();
    assert.deepEqual(providerCalls.map((c) => c.lang), ["he", "en"]);
    assert.match(subai._internals.store.data.tried[films.none].why, /no subtitle to translate from/);
    assert.equal(calls.length, 0);
  } finally {
    for (const k of Object.keys(o)) delete o[k];
    Object.assign(o, keep);
  }
});

test("a film that had nothing to translate from is translated once it has: not a week later", async () => {
  const video = films.none;
  const tried = subai._internals.store.data.tried;
  tried[video] = { at: new Date().toISOString(), why: "no subtitle to translate from", until: Date.now() + 6 * 864e5 };
  assert.equal(subai.ensure(idOf(video)), null, "still nothing: not tried again and again");
  // somebody gets an English one ("Get subtitles"), or a track of its own is named from its text
  const sub = video.replace(/\.mkv$/, ".English.srt");
  fs.writeFileSync(sub, subsync.toSrt(englishCues(30)));
  scanner.scan();
  const done = ready();
  assert.equal(subai.played("p-he", idOf(video)), "translating");
  assert.equal((await done).video, video);
  await idle();
  assert.ok(subai.hasHebrew(itemOf(video).subtitles));
  assert.equal(tried[video], undefined);
});

test("off: \"subtitleAi\": { \"enabled\": false } (or no key) — nothing is queued and the players are told nothing", async () => {
  config.SUB_AI.enabled = false;
  try {
    assert.equal(subai.enabled(), false);
    assert.equal(subai.ensure(idOf(films.long)), null);
    assert.equal(subai.played("p-he", idOf(films.long)), null);
    const r = await call("POST", "/api/subtitles/fetch", { id: idOf(films.long), lang: "he" });
    assert.equal(r.body && r.body.ai, undefined);
  } finally {
    delete config.SUB_AI.enabled;
  }
  const key = config.OPENROUTER_KEY;
  config.OPENROUTER_KEY = null;
  try { assert.equal(subai.enabled(), false); } finally { config.OPENROUTER_KEY = key; }
  assert.equal(subai.enabled(), true);
});

test("the source: English first, the ★ or the file's own, never a forced track or one that matched nothing", () => {
  const pick = (subs) => (subai.pickSource(subs) || {}).label || null;
  assert.equal(pick([
    { label: "French", lang: "fr", url: "/stream/subtitle/a", star: true },
    { label: "English", lang: "en", url: "/stream/subtitle/b", timing: { verdict: "unmatched" } },
    { label: "English 2", lang: "en", url: "/stream/subtitle/c" },
    { label: "English (Forced)", lang: "en", url: "/stream/embedded/v/2", embedded: true, forced: true },
  ]), "English 2");
  assert.equal(pick([
    { label: "English", lang: "en", url: "/stream/subtitle/b" },
    { label: "English 2", lang: "en", url: "/stream/embedded/v/0", embedded: true },
  ]), "English 2");
  assert.equal(pick([
    { label: "English (SDH)", lang: "en", url: "/stream/subtitle/b", sdh: true },
    { label: "English", lang: "en", url: "/stream/subtitle/c", star: true },
  ]), "English");
  assert.equal(pick([{ label: "Russian", lang: "ru", url: "/stream/subtitle/r" }]), "Russian");
  assert.equal(pick([{ label: "עברית (AI)", lang: "he", url: "/stream/subtitle/x", ai: true }]), null);
  assert.equal(pick([{ label: "Unknown (track 1)", url: "/stream/embedded/v/0", embedded: true }]), null);
  // Hebrew that is only forced (signs) is not Hebrew subtitles
  assert.equal(subai.hasHebrew([{ label: "Hebrew (Forced)", lang: "he", forced: true }]), false);
  assert.equal(subai.hasHebrew([{ label: "Hebrew", lang: "he" }]), true);
});

test("a forced track nobody marked as one (a few lines in a whole film) is not what is translated, when there is more", async () => {
  // ("English 2" is listed first; its lines reach as far as the film does)
  const few = (n) => Array.from({ length: n }, (_, i) => ({ start: 60 + i * 300, end: 62 + i * 300, text: "We have them surrounded." }));
  for (const n of [3, 20]) {
    const film = mkFilm(`Unmarked ${n} (2039)`, { "English 2": subsync.toSrt(few(n)), English: subsync.toSrt(englishCues(120)) });
    scanner.scan();
    assert.equal(subai.pickSource(itemOf(film).subtitles).label, "English 2");
    subai.ensure(idOf(film));
    await idle();
    assert.equal(subsync.parse(fs.readFileSync(film.replace(/\.mkv$/, ".Hebrew (AI).srt"), "utf8")).length, 120);
  }
  // …and when it is all there is, it is
  const film = mkFilm("Few Words (2039)", { English: subsync.toSrt(few(20)) });
  scanner.scan();
  subai.ensure(idOf(film));
  await idle();
  assert.equal(subsync.parse(fs.readFileSync(film.replace(/\.mkv$/, ".Hebrew (AI).srt"), "utf8")).length, 20);
});

test("the ★: the translated track has it only where it is its language's one full track", () => {
  const { starBest } = scanner;
  const starred = (tracks) => starBest(tracks.map((t) => ({ ...t }))).filter((t) => t.star).map((t) => t.label);
  assert.deepEqual(starred([
    { label: "English", lang: "en", embedded: true },
    { label: "עברית (AI)", lang: "he", ai: true, timing: { verdict: "in-time", by: "audio", r: 0.6 } },
  ]), ["English", "עברית (AI)"]);
  // a person's Hebrew file beside it: the AI track never takes the ★, even
  // when only it is known to be in time
  assert.deepEqual(starred([
    { label: "Hebrew", lang: "he", timing: { verdict: "moved", by: "audio", r: 0.4 } },
    { label: "עברית (AI)", lang: "he", ai: true, timing: { verdict: "in-time", by: "audio", r: 0.6 } },
  ]), ["Hebrew"]);
  assert.deepEqual(starred([
    { label: "Hebrew" , lang: "he" },
    { label: "עברית (AI)", lang: "he", ai: true, timing: { verdict: "in-time", by: "audio", r: 0.6 } },
  ]), []);
});

test("the real call (lib/llm.js, stand-in fetch): Haiku's shape — no temperature, no thinking, the strict lines schema, two breakpoints", async () => {
  const llm = S("lib/llm");
  const D = subai._internals.deps;
  const seen = [];
  const realFetch2 = llm._internals.deps.fetch;
  const model = D.model;
  llm._internals.deps.fetch = async (url, init) => {
    seen.push({ url, body: JSON.parse(init.body) });
    return {
      ok: true,
      json: async () => ({
        model: "anthropic/claude-haiku-5.5",
        choices: [{ message: { content: JSON.stringify({ lines: [{ id: 1, text: "שלום" }, { id: 2, text: "כן" }] }) }, finish_reason: "stop" }],
        usage: { prompt_tokens: 5000, completion_tokens: 80, prompt_tokens_details: { cached_tokens: 4200, cache_write_tokens: 0 } },
      }),
    };
  };
  D.model = null;
  try {
    const T = S("media/subtrans");
    const film = T.filmContext({ title: "Some Film (2020)", names: [{ name: "Walter", hebrew: "וולטר" }], items: [{ id: 1, send: "Hello." }, { id: 2, send: "Yes." }] });
    const r = await subai._internals.callModel(T.promptFor({ items: [{ id: 1, send: "Hello." }, { id: 2, send: "Yes." }] }, "en", film), 9);
    assert.equal(seen.length, 1);
    const body = seen[0].body;
    for (const k of ["temperature", "top_p", "top_k"]) assert.ok(!(k in body), `no ${k}`);
    assert.deepEqual(body.reasoning, { effort: "none", exclude: true });
    assert.match(body.session_id, /^aurora-[0-9a-f]{32}$/, "the sticky key: every batch of the film on one host and its cache");
    assert.equal(body.response_format.json_schema.name, "subtitle_lines");
    assert.equal(body.response_format.json_schema.strict, true);
    assert.deepEqual(body.messages[0].content[0].cache_control, { type: "ephemeral" });
    assert.match(body.messages[1].content[0].text, /^THIS FILM\nTitle: Some Film \(2020\)\nNames, and how to write them in Hebrew — use exactly these, every time: Walter = וולטר\n/);
    assert.deepEqual(body.messages[1].content[0].cache_control, { type: "ephemeral" });
    assert.deepEqual(JSON.parse(body.messages[1].content[1].text), { lines: { 1: "Hello.", 2: "Yes." } });
    assert.ok(body.max_tokens >= 2500, "room for the thinking");
    // the answer, and its cost with the cached tokens counted at a tenth
    assert.deepEqual(T.parseReply(r.text), { 1: "שלום", 2: "כן" });
    assert.equal(r.usage.cachedIn, 4200);
    assert.ok(Math.abs(r.usage.usd - (800 * 0.1 + 4200 * 0.01 + 80 * 0.5) / 1e6) < 1e-12, `usd ${r.usage.usd}`);
    // a refusal is an error the batch retries, never an empty translation
    llm._internals.deps.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "" }, finish_reason: "stop", native_finish_reason: "refusal" }] }) });
    await assert.rejects(subai._internals.callModel(T.promptFor({ items: [{ id: 1, send: "x" }] }, "en"), 1), /refused/);
  } finally {
    llm._internals.deps.fetch = realFetch2;
    D.model = model;
  }
});

test("the glossary: the film's names spelled once in Hebrew; only names it was given, only Hebrew; a failure is no glossary", async () => {
  const D = subai._internals.deps;
  const g = subai._internals.glossaryFor;
  const asked = [];
  D.ask = async (o) => {
    asked.push(o);
    return { json: { names: [{ name: "Walter", hebrew: "וולטר" }, { name: "Jesse", hebrew: "ג'סי" }, { name: "Invented", hebrew: "בדוי" }, { name: "Saul", hebrew: "Saul" }] }, usd: 0.0001 };
  };
  try {
    const r = await g(["Jesse", "Saul", "Walter"], "en", { title: "Some Film (2020)" });
    assert.deepEqual(r.names, [{ name: "Jesse", hebrew: "ג'סי" }, { name: "Walter", hebrew: "וולטר" }]);
    assert.equal(asked[0].schema.name, "names");
    assert.equal(asked[0].cache, false);
    assert.equal(asked[0].effort, "none");
    assert.deepEqual(JSON.parse(asked[0].variable), { film: "Some Film (2020)", names: ["Jesse", "Saul", "Walter"] });
    assert.deepEqual((await g([], "en")).names, [], "no names: no call");
    assert.equal(asked.length, 1);
    D.ask = async () => { throw new Error("OpenRouter 503 after 1.0s: down"); };
    assert.deepEqual((await g(["Walter"], "en")).names, []);
  } finally {
    D.ask = null;
  }
});

// ---------- side by side, who waits first, and what is nobody's fault ----------
let more = 0;
const newFilm = (lines = 30) => {
  const film = mkFilm(`More ${++more} (2040)`, { English: subsync.toSrt(englishCues(lines)) });
  scanner.scan();
  return film;
};
const tried = (film) => subai._internals.store.data.tried[film];
const aiFile = (film) => film.replace(/\.mkv$/, ".Hebrew (AI).srt");
const swap = (t, o) => { const D = subai._internals.deps; const keep = { ...D }; Object.assign(D, o); t.after(() => Object.assign(D, keep)); };

test("a long film: the first batch alone (it fills the cache), then four at a time, and every line in its place", async (t) => {
  const film = newFilm(400);
  let now = 0;
  const atOnce = [];
  swap(t, { model: async (...a) => {
    atOnce.push(++now);
    await new Promise((r) => setTimeout(r, 5));
    now--;
    return fakeModel(...a);
  } });
  calls.length = 0;
  subai.ensure(idOf(film));
  await idle();
  assert.equal(calls.length, 15);
  assert.deepEqual(atOnce.slice(0, 2), [1, 1], "the second waits for the first");
  assert.equal(Math.max(...atOnce), 4);
  const cues = subsync.parse(fs.readFileSync(aiFile(film), "utf8"));
  assert.equal(cues.length, 400);
  assert.ok(cues.every((c, i) => c.text === "♪" ? i % 10 === 8 : /[א-ת]/.test(c.text)));
});

test("a batch that fails stops the ones not begun, and what was spent is counted", async (t) => {
  const film = newFilm(400);
  let n = 0;
  swap(t, { model: async (...a) => {
    if (++n >= 3) throw Object.assign(new Error("OpenRouter 402: no credit"), { status: 402 });
    return fakeModel(...a);
  } });
  const spent = subai._internals.dayUse().usd;
  subai.ensure(idOf(film));
  await idle();
  assert.ok(n <= 6, `${n} calls`);
  assert.equal(fs.existsSync(aiFile(film)), false);
  assert.ok(Math.abs(subai._internals.dayUse().usd - spent - 0.002) < 1e-9);
});

test("the model's service away for a moment in the middle of a film: it is left alone for half a minute, and the rest is translated", async (t) => {
  // four at once are soon the failures in a row after which lib/upstream.js asks nobody for 30 s
  const film = newFilm(400);
  let n = 0;
  const waits = [];
  swap(t, {
    model: async (...a) => {
      if (++n >= 4 && !waits.some((ms) => ms > 30e3)) throw Object.assign(new Error("openrouter.ai is not answering — not asked again for 30 s"), { status: 503 });
      return fakeModel(...a);
    },
    wait: async (ms) => { waits.push(ms); },
  });
  calls.length = 0;
  subai.ensure(idOf(film));
  await idle();
  assert.equal(subsync.parse(fs.readFileSync(aiFile(film), "utf8")).length, 400);
  assert.equal(calls.length, 15, "what was translated before is not paid for again");
  assert.equal(waits.filter((ms) => ms > 30e3).length, 1);
});

test("the model's service away: not this title's fault, so an hour and not a week, and a player that asks gets it at once", async (t) => {
  const film = newFilm();
  let down = true;
  swap(t, { model: async (...a) => {
    if (down) throw Object.assign(new Error("OpenRouter 503 after 1.0s: overloaded"), { status: 503 });
    return fakeModel(...a);
  } });
  assert.ok(subai.landed(film, ["p-he"]));
  await idle();
  assert.match(tried(film).why, /503/);
  const hours = (tried(film).until - Date.now()) / 36e5;
  assert.ok(hours > 0.9 && hours <= 1, `${hours} h`);
  assert.equal(subai.played("p-he", idOf(film)), null, "not on every progress save meanwhile");
  down = false;
  assert.ok(subai.asked(idOf(film)));
  await idle();
  assert.ok(fs.existsSync(aiFile(film)));
  assert.equal(tried(film), undefined);
});

test("a refusal is this title's own: a week, asked for or not", async (t) => {
  const film = newFilm();
  swap(t, { model: async () => { throw Object.assign(new Error("the model refused the batch"), { refused: true }); } });
  subai.ensure(idOf(film));
  await idle();
  assert.ok(tried(film).until - Date.now() > 6 * 864e5);
  assert.equal(subai.asked(idOf(film)), null);
});

test("a season that landed waits while somebody watches: what a player asks for goes first, then what was opened", async (t) => {
  const season = Array.from({ length: 5 }, () => newFilm());
  const done = [];
  const note = ({ video }) => done.push(season.indexOf(video));
  subai.events.on("ready", note);
  t.after(() => subai.events.off("ready", note));
  for (const film of season) subai.landed(film, ["p-he"]);
  assert.ok(subai.played("p-he", idOf(season[3])));
  assert.ok(subai.asked(idOf(season[4])));
  await idle();
  assert.deepEqual(done, [0, 4, 3, 1, 2]);
});

test("a provider that did not answer when a title landed is asked again in an hour, before a model is", async (t) => {
  const film = newFilm();
  let hour;
  const answers = [{ tracks: [], unanswered: true }, { tracks: [{ lang: "he" }] }];
  const asks = [];
  swap(t, {
    wait: (ms) => (ms > 36e5 ? new Promise((r) => { hour = r; }) : Promise.resolve()),
    providerFetch: async (id, lang) => { asks.push(lang); return answers.shift(); },
  });
  calls.length = 0;
  subai.landed(film, ["p-he"]);
  await idle();
  assert.equal(calls.length, 0, "no model yet");
  tried(film).until = Date.now(); // (an hour later)
  const told = ready();
  hour();
  assert.equal((await told).video, film, "whoever is watching gets the person's translation");
  await idle();
  assert.deepEqual(asks, ["he", "he"]);
  assert.equal(calls.length, 0);
});

test("still no answer an hour later: then it is translated", async (t) => {
  const film = newFilm();
  let hour;
  swap(t, {
    wait: (ms) => (ms > 36e5 ? new Promise((r) => { hour = r; }) : Promise.resolve()),
    providerFetch: async () => ({ tracks: [], unanswered: true }),
  });
  subai.landed(film, ["p-he"]);
  await idle();
  tried(film).until = Date.now();
  hour();
  await new Promise((r) => setImmediate(r));
  await idle();
  assert.ok(fs.existsSync(aiFile(film)));
});

// ---------- the route, over providers that are stand-ins (lib/upstream.js) ----------
const provider = (t, { search, file }) => {
  const upstream = S("lib/upstream");
  t.mock.method(S("media/imdb"), "resolve", async () => "tt1234567");
  t.mock.method(upstream, "json", async (url) => (/wizdom/.test(url) ? [] : search(url)));
  t.mock.method(upstream, "fetch", async (url) => file(url));
};
const osList = (n) => ({ subtitles: Array.from({ length: n }, (_, i) => ({ lang: "heb", url: `https://subs5.strem.io/he/${i + 1}` })) });
const hebrewSrt = () => subsync.toSrt(englishCues(20).map((c, i) => ({ ...c, text: `שורה מספר ${i} של הסרט הזה` })));

test("the first two files a provider lists are no Hebrew: the next ones are looked at", async (t) => {
  const film = newFilm();
  provider(t, { search: () => osList(4), file: async (url) => new Response(/\/[12]$/.test(url) ? "<html>gone</html>" : hebrewSrt()) });
  const r = await call("POST", "/api/subtitles/fetch", { id: idOf(film), lang: "he" });
  assert.equal(r.body.tracks.length, 1, r.text);
  assert.equal(r.body.tracks[0].lang, "he");
});

// a provider that takes its time: only who has time gets its answer
const slow = (t) => {
  const { UpstreamError } = S("lib/upstream");
  const patient = S("routes/subtitles").fetchFor;
  let answer;
  const asked = [];
  const answered = new Promise((r) => { answer = () => r(osList(1)); });
  const upstream = S("lib/upstream");
  provider(t, { search: null, file: async () => new Response(hebrewSrt()) });
  t.mock.method(upstream, "json", async (url, { deadlineMs }) => {
    if (/wizdom/.test(url)) return [];
    asked.push(deadlineMs);
    if (!deadlineMs) return answered;
    await new Promise((r) => setTimeout(r, 30));
    throw new UpstreamError("deadline", "opensubtitles-v3.strem.io", "slow", 504);
  });
  swap(t, { providerFetch: patient });
  const websubs = S("media/websubs");
  const wait = websubs.SEARCH_WAIT_MS;
  websubs.SEARCH_WAIT_MS = 50;
  t.after(() => { websubs.SEARCH_WAIT_MS = wait; });
  return { asked, answer };
};

test("a player that asks while the background is asking waits no longer than on its own, and gets what comes", async (t) => {
  const film = newFilm();
  const { asked, answer } = slow(t);
  calls.length = 0;
  subai.landed(film, ["p-he"]);
  while (!asked.length) await new Promise((r) => setTimeout(r, 2));
  const r = await call("POST", "/api/subtitles/fetch", { id: idOf(film), lang: "he" });
  assert.deepEqual(r.body, { tracks: [], ai: "translating" });
  assert.deepEqual(asked, [undefined]);
  const told = ready();
  answer();
  assert.equal((await told).video, film);
  await idle();
  assert.ok(itemOf(film).subtitles.some((s) => s.lang === "he" && !s.ai));
  assert.equal(calls.length, 0);
});

test("a background ask that meets a player's own is made again with time", async (t) => {
  const film = newFilm();
  const { asked, answer } = slow(t);
  calls.length = 0;
  const press = call("POST", "/api/subtitles/fetch", { id: idOf(film), lang: "he" });
  while (!asked.length) await new Promise((r) => setTimeout(r, 2));
  assert.ok(subai.played("p-he", idOf(film)));
  const told = ready();
  assert.ok((await press).body.ai);
  while (asked.length < 2) await new Promise((r) => setTimeout(r, 2));
  answer();
  assert.equal((await told).file, undefined, "the provider's file, not a model's");
  await idle();
  assert.deepEqual([asked, calls.length], [[4000, undefined], 0]);
});

test("a title that landed is asked for by a player while its providers are silent: it is translated now, not in an hour", async (t) => {
  const film = newFilm();
  let silent;
  swap(t, { providerFetch: () => new Promise((r) => { silent = () => r({ tracks: [], unanswered: true }); }) });
  subai.landed(film, ["p-he"]);
  await new Promise((r) => setImmediate(r));
  assert.equal(subai.asked(idOf(film)), "translating");
  silent();
  await idle();
  assert.ok(fs.existsSync(aiFile(film)));
});

test("a provider slower than a player waits is asked again, with time, before a model is", async (t) => {
  const film = newFilm();
  const { UpstreamError } = S("lib/upstream");
  provider(t, { search: () => { throw new UpstreamError("deadline", "opensubtitles-v3.strem.io", "slow", 504); }, file: async () => new Response("") });
  providerCalls.length = 0;
  const r = await call("POST", "/api/subtitles/fetch", { id: idOf(film), lang: "he" });
  assert.ok(r.body.ai, r.text);
  await idle();
  assert.deepEqual(providerCalls.map((c) => c.lang), ["he"]);
});
