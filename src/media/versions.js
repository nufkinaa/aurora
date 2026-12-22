// THE VERSIONS OF ONE TITLE: the files the library holds of one film or one
// episode, and which of them a person chose.
//
// elia: "when there are more than two copies, it always loads the 'best' copy
// and not the one we choose". A film's second file had no id at all, an
// episode's was one of several with nothing to tell which — so whatever was
// pressed, one and the same file played. Now every file can be named, and the
// one a person chose is kept with the title: Play, Resume and the next
// episode open it on every device (GET /api/item/:id answers with it).
const lazy = require("../lib/lazy");
const scannerLib = lazy(require, "./scanner");
const identityLib = lazy(require, "./identity");

// title key -> [library ids], for the map identity.js answers with
let keyed = null;
let keyedOf = null;
const byKey = () => {
  const keys = identityLib().ensureStamped();
  if (keyedOf !== keys) {
    keyed = new Map();
    for (const [id, key] of keys) {
      const list = keyed.get(key);
      if (list) list.push(id);
      else keyed.set(key, [id]);
    }
    keyedOf = keys;
  }
  return { keys, keyed };
};

// Every version of what this id names, the one that plays by itself first.
// -> { key, ids } or null (not a film or an episode of the library)
const group = (itemId) => {
  const scanner = scannerLib();
  const item = scanner.findById(itemId);
  if (!item || !item.videoUrl) return null;
  const { keys, keyed: map } = byKey();
  const key = keys.get(item.id);
  if (key) return { key, ids: map.get(key) };
  // a title whose IMDb id nobody knows: its folder says what belongs together
  if (item.showId) {
    const show = scanner.findById(item.showId);
    const ids = ((show && show.seasons) || [])
      .flatMap((s) => s.episodes || [])
      .filter((e) => Number(e.season) === Number(item.season) && Number(e.episode) === Number(item.episode))
      .map((e) => e.id);
    return { key: `lib:${item.showId}:${Number(item.season)}:${Number(item.episode)}`, ids: ids.length ? ids : [item.id] };
  }
  const film = item.copyOf || item.id;
  return { key: `lib:${film}`, ids: [film, ...scanner.filmCopiesOf(film).map((c) => c.id)] };
};

// What a person is told about one file: enough to tell two apart.
const brief = (id) => {
  const it = scannerLib().findById(id);
  if (!it) return null;
  const entry = scannerLib().resolve(id);
  return {
    id,
    width: it.width || 0,
    height: it.height || 0,
    video: it.video || null,
    audio: it.audio || null,
    audioTracks: it.audioTracks || null,
    duration: it.duration || 0,
    sizeBytes: it.sizeBytes || 0,
    addedAt: it.addedAt || 0,
    fileName: entry && entry.path ? require("path").basename(entry.path) : null,
  };
};

// The versions of an item for one person, or null when there is only one.
const forItem = (itemId, profileId = null) => {
  const g = group(itemId);
  if (!g || g.ids.length < 2) return null;
  const chosen = require("../profiles").versionFor(profileId, g.key);
  return { key: g.key, ids: g.ids, chosen: chosen && g.ids.includes(chosen) ? chosen : null };
};

// "Play this one from now on."
const choose = (profileId, itemId) => {
  const g = group(itemId);
  if (!g) return false;
  // (the only file there is needs no choice — and an old one is forgotten)
  require("../profiles").setVersion(profileId, g.key, g.ids.length > 1 ? itemId : null);
  return true;
};

// The ids a person chose among the episodes of one show.
const chosenIn = (show, profileId) => {
  const seen = new Set();
  const twice = new Map(); // one id per episode there are several files of
  for (const ep of (show.seasons || []).flatMap((s) => s.episodes || [])) {
    const k = `${ep.season}:${ep.episode}`;
    if (seen.has(k)) twice.set(k, ep.id);
    seen.add(k);
  }
  return [...twice.values()].map((id) => forItem(id, profileId)).filter((v) => v && v.chosen).map((v) => v.chosen);
};

module.exports = { group, brief, forItem, choose, chosenIn };
