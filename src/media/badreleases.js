// Releases a person said were BAD here (burned-in subtitles, a bad picture, the
// wrong dub), remembered per title so nothing automatic picks one again. A person
// choosing by hand still sees them, at the foot of the list, marked "Reported here".
//
//   data/badreleases.json
//   { "<imdbId>[:<season>:<episode>]": [
//       { h: "<infoHash>"|null, r: "<release name>"|null, why: "burned", at, by, byName, rid,
//         was: [entries this one took the place of] } ] }
//
// Written by "Get another version" (media/replace.js) when the request is made; a
// CANCELLED replacement takes its entry back out, a failed one keeps it. The server
// files copies too (`auto: true`, AUTO_REASONS). A person's entries do not expire.
"use strict";
const path = require("path");
const config = require("../config");
const { JsonStore } = require("../lib/jsonstore");

const store = new JsonStore(path.join(config.DATA_DIR, "badreleases.json"), {});
const PER_TITLE = 20;
const MAX_TITLES = 3000;

// One reason vocabulary for the server, the website and the TV app.
const REASONS = [
  { id: "burned", label: "Burned-in subtitles" },
  { id: "picture", label: "Bad picture" },
  { id: "sound", label: "Bad sound" },
  { id: "language", label: "Wrong language" },
  { id: "other", label: "Other" },
];
// What the SERVER files by itself when a copy will not download (media/downloads.js,
// media/dlfallback.js), never offered to a person as a reason. A dead swarm can come
// back, so "dead" expires (DEAD_DAYS), and so does what only did not work this time
// (`passing`); a fake or broken file does not get better.
const AUTO_REASONS = [
  { id: "dead", label: "No one was sharing it" },
  { id: "fake", label: "Fake or broken file" },
];
const DEAD_DAYS = 3;
const reasonLabel = (id) => ([...REASONS, ...AUTO_REASONS].find((r) => r.id === id) || REASONS[REASONS.length - 1]).label;
const validReason = (id) => REASONS.some((r) => r.id === id);
const validAutoReason = (id) => AUTO_REASONS.some((r) => r.id === id);

const lc = (s) => String(s || "").toLowerCase();
// Release names compare without case, dots, dashes or spaces: providers list the
// same release as "Film.2020.1080p.WEB" and "Film 2020 1080p WEB". The letters of every
// alphabet count: of a Russian or Hebrew name nothing but "1080p" would be left.
const relKey = (s) => lc(s).replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
const data = () => (store.data && typeof store.data === "object" && !Array.isArray(store.data) ? store.data : (store.data = {}));

// (an entry with `exp` in the past is as good as gone)
const live = (e, now = Date.now()) => !!e && !(e.exp && e.exp <= now);
const forTitle = (key, now = Date.now()) => (key && Array.isArray(data()[lc(key)]) ? data()[lc(key)].filter((e) => live(e, now)) : []);

// What the server found wrong with one torrent (nobody shares it, its bytes are a fake) says
// nothing about another torrent of the same release: only what a person said about the
// release, or its language, goes by the name.
const sameCopy = (e, h, r) => (!!h && e.h === h) || (!!r && e.r === r && !(e.auto && validAutoReason(e.why)));

// The entry that marks this source bad for the title, or null.
const match = (key, src) => {
  const list = forTitle(key);
  if (!list.length || !src) return null;
  const h = lc(src.infoHash);
  const r = relKey(src.release);
  return list.find((e) => sameCopy(e, h, r)) || null;
};

// `auto`: the server filing a copy that would not download ("dead", "fake").
const record = (key, { infoHash, release, reason, by, byName, rid, auto = false, passing = false } = {}, now = Date.now()) => {
  if (!key || (!infoHash && !release)) return false;
  const why = auto && validAutoReason(reason) ? reason : validReason(reason) ? reason : "other";
  const k = lc(key);
  const d = data();
  const list = Array.isArray(d[k]) ? d[k] : [];
  const h = infoHash ? lc(infoHash) : null;
  const r = release ? relKey(release) : null;
  const passes = auto && (why === "dead" || passing);
  // A person's report is never overwritten by the server's own "dead" mark: theirs does not
  // expire. Nor is what the server knows for good (a fake) by a mark that passes.
  const prev = list.filter((e) => live(e, now) && sameCopy(e, h, r));
  if (auto && prev.some((e) => !e.auto || (passes && !e.exp))) return false;
  const rest = list.filter((e) => !prev.includes(e) && live(e, now));
  rest.unshift({
    h, r, rel: release ? String(release).slice(0, 200) : null, why, at: now, by: by || null, byName: byName || null, rid: rid || null,
    ...(auto ? { auto: true } : {}),
    ...(passes ? { exp: now + DEAD_DAYS * 86400e3 } : {}),
    // (a request that is cancelled gives back what was said about the copy before it)
    ...(rid && prev.length ? { was: prev.map(({ was, ...e }) => e) } : {}),
  });
  // too many: the server's own marks make room before anybody's word does (none: -1, the last)
  while (rest.length > PER_TITLE) rest.splice(rest.findLastIndex((e) => e.auto), 1);
  d[k] = rest;
  const keys = Object.keys(d);
  if (keys.length > MAX_TITLES) {
    // the titles only the server said something about go first, then those touched longest ago
    const said = (x) => (d[x].some((e) => !e.auto) ? 1 : 0);
    keys.sort((a, b) => said(a) - said(b) || ((d[a][0] && d[a][0].at) || 0) - ((d[b][0] && d[b][0].at) || 0));
    for (const old of keys.slice(0, keys.length - MAX_TITLES)) delete d[old];
  }
  store.save();
  return true;
};

// A cancelled replacement takes back the mark it made (and only that one).
const unrecord = (key, rid) => {
  if (!key || !rid) return false;
  const k = lc(key);
  const d = data();
  const list = Array.isArray(d[k]) ? d[k] : [];
  if (!list.some((e) => e.rid === rid)) return false;
  const next = list.flatMap((e) => (e.rid === rid ? (e.was || []).filter((w) => live(w)) : [e]));
  if (next.length) d[k] = next;
  else delete d[k];
  store.save();
  return true;
};

// A ranked source list with this title's bad releases marked (`badHere`) and moved
// below the others, below burned-in subtitles too; pre-release copies still last of
// all. The ★ pick moves to the first source that may be picked for someone
// (releasekind.pickable) and is not bad here, a clean one before one with burned-in
// subtitles: the same rule as torrent.js markBest. A list with no bad release in it
// comes back as given: same array, same order.
const apply = (key, streams) => {
  if (!Array.isArray(streams) || !streams.length || !forTitle(key).length) return streams;
  const marks = streams.map((s) => match(key, s));
  if (!marks.some(Boolean)) return streams;
  const releasekind = require("./releasekind");
  // 0 clean, 1 burned-in subtitles, 2 reported bad here, 3 pre-release
  const rank = (s, m) => { const t = releasekind.tierOf(s); return t === 2 ? 3 : m ? 2 : t; };
  const out = streams
    .map((s, i) => ({ s, m: marks[i], i }))
    .sort((a, b) => rank(a.s, a.m) - rank(b.s, b.m) || a.i - b.i)
    .map(({ s, m }) => {
      const c = { ...s };
      delete c.recommended;
      if (m) c.badHere = { reason: m.why, label: reasonLabel(m.why), at: m.at };
      return c;
    });
  const ok = (s) => releasekind.pickable(s) && !s.badHere;
  const best = out.find((s) => ok(s) && !s.hardsub) || out.find(ok);
  if (best) best.recommended = true;
  return out;
};

module.exports = { REASONS, reasonLabel, validReason, forTitle, match, record, unrecord, apply, _internals: { store, relKey } };
