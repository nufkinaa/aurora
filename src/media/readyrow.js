// "Ready to watch" on Home: what somebody asked Aurora to get and that has come since, until
// they go on with it. This is the one place that says it: the Downloads page is about what is
// on the device in your hand, and a film that is here on the server is not that.
//
// A title leaves by itself: once Continue Watching holds it (that row carries it from there),
// once what came of it is watched, when its file is gone, after a month, or when it is taken
// off (its menu; also a title put off Continue Watching after it came).
"use strict";

const FOR = 30 * 86400000;
const MAX = 20;
const ms = (iso) => Date.parse(iso) || 0;

// PURE.  jobs   [{ id, libraryId, imdbId, doneAt }] finished downloads this person asked for
//        cw     the Continue Watching cards they have
//        find   library id -> item (a film, an episode with showId, a show)
//        done   library id -> watched to the end, as Continue Watching has it?
//        letGo  (title) -> when they took it off Continue Watching (0: never)
// -> the cards, the newest first: a film, or the show an episode is of
const pick = (jobs, { cw = [], find, done, letGo = () => 0, now = Date.now() }) => {
  const going = new Set(cw.flatMap((i) => [i.id, i.showId, i.imdbId]).filter(Boolean));
  const cards = new Map(); // title id -> { item, at }
  for (const j of jobs) {
    const at = ms(j.doneAt);
    const file = j.libraryId && now - at < FOR ? find(j.libraryId) : null;
    const title = file && (file.showId ? find(file.showId) : file);
    if (!title || done(file.id)) continue;
    const imdbId = title.imdbId || j.imdbId || null;
    const id = title.copyOf || title.id; // (asked for once more in another quality: one film, the newest file of it)
    if ([title.id, id, imdbId].some((k) => k && going.has(k)) || letGo({ id, imdbId }) > at) continue;
    const have = cards.get(id);
    if (!have || have.at < at) cards.set(id, { item: title, at });
  }
  return [...cards.values()].sort((a, b) => b.at - a.at).slice(0, MAX).map((c) => c.item);
};

// The row for one person's Home, or null.
const rowFor = (profileId, { cw = [], progress = {} } = {}) => {
  const profiles = require("../profiles");
  const scanner = require("./scanner");
  const p = profiles.list().find((x) => x.id === profileId);
  const jobs = p ? require("./downloads").askedAndDone({ id: p.id, name: p.name }) : [];
  if (!jobs.length) return null;
  const items = pick(jobs, {
    cw,
    find: (id) => scanner.findById(id),
    done: (id) => profiles.seenThrough(id, progress[id]),
    letGo: (title) => profiles.letGoAt(profileId, title),
  });
  // (`live`: a person's own state, taken as it comes and never mixed with an older answer)
  return items.length ? { id: "ready", title: "Ready to watch", live: true, items } : null;
};

module.exports = { rowFor, pick, FOR };
