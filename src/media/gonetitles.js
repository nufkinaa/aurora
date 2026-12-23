// What a library id was, after its file has gone: deleted by the admin, by hand, by the
// tidy-up, or filed under another name. A page that still holds the id (a tab from
// yesterday, a notification, a link) can then say WHICH title is gone and offer to get it
// again, or go to the file that has taken its place.
//
//   { "<library id>": { imdbId, type, title, season?, episode?, at } }
//
// Written when a scan's new listing no longer holds an id the last one did. (A drive that is
// away keeps its titles listed, scanner.js keepUnread: nothing of it lands here.)
"use strict";
const fs = require("fs");
const path = require("path");
const config = require("../config");
const { JsonStore } = require("../lib/jsonstore");
const lazy = require("../lib/lazy");
const { inTime } = require("../lib/playprep");
const scanner = require("./scanner");
const identityLib = lazy(require, "./identity");

const KEEP = 400; // films and shows, and as many episodes
const store = new JsonStore(path.join(config.DATA_DIR, "gone-titles.json"), {});

function* playable({ movies, shows }) {
  for (const m of movies || []) for (const id of [m.id, ...(m.copies || [])]) yield [id, m, null]; // (each version of it)
  for (const s of shows || []) {
    yield [s.id, s, null];
    for (const se of s.seasons || []) for (const e of se.episodes || []) yield [e.id, s, e];
  }
}
const recordOf = (title, ep, at) => {
  let imdbId = title.imdbId || null;
  try { imdbId = imdbId || identityLib().imdbIdFor(title) || null; } catch {}
  return { imdbId, type: title.type === "show" ? "show" : "movie", title: title.title, ...(ep ? { season: ep.season, episode: ep.episode } : {}), at };
};
const note = (before, after, now = Date.now()) => {
  const have = new Set();
  for (const [id] of playable(after)) have.add(id);
  const data = { ...store.data };
  let n = 0;
  for (const [id, title, ep] of playable(before)) if (!have.has(id)) { data[id] = recordOf(title, ep, now); n++; }
  if (!n) return 0;
  // (counted apart: a show of 500 episodes that goes would push out its own page, and every film)
  for (const one of [true, false]) {
    const ids = Object.keys(data).filter((id) => (data[id].season == null) === one);
    if (ids.length > KEEP) for (const id of ids.sort((a, b) => data[a].at - data[b].at).slice(0, ids.length - KEEP)) delete data[id];
  }
  store.data = data;
  store.save();
  return n;
};
scanner.events.on("swapped", (before, after) => { try { note(before, after); } catch (e) { console.warn("[gone] not noted:", e && e.message); } });

// -> { was, now }: what it was (null: nobody knows), and the library id of that same title
// when there is a file of it under another id (else null).
const lookup = (id) => {
  const was = (store.data && store.data[id]) || null;
  if (!was) return { was: null, now: null };
  const { at, ...rest } = was;
  let now = null;
  try {
    // (a show's own id: its page, when the show is here under another)
    const want = { imdbId: was.imdbId, type: was.type, title: was.title, season: was.season ?? null, episode: was.episode ?? null };
    const it = was.type === "show" && was.season == null ? identityLib().findLibraryFor(want) : identityLib().findLibraryPlayable(want);
    now = it && it.id !== id ? it.id : null;
  } catch {}
  return { was: rest, now };
};
// Is this file gone from under a listing that still holds it? (never "its drive is away", and
// not on a disk that is still waking up: nobody else waits for that look, lib/playprep.js)
const fileGone = async (abs) => {
  const gone = fs.promises.access(abs).then(() => false, () => true);
  try { return !!(await inTime(gone)) && !require("../lib/libroots").under(abs); } catch { return false; }
};

module.exports = { lookup, note, fileGone, _internals: { store, KEEP } };
