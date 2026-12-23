// What one person has watched, one line per film or show, for Settings (Watching, "What you've
// watched"): which stored rows a line stands for, and what to call it. PURE over the state and
// the lookups it is handed (profiles.js), so test/watch-history-list.test.js runs it as it is.

const { isDone } = require("./continuerow");

// The line a stored row belongs to: the title's IMDb id (an episode's is its show's), else the
// library's own id for it, else the row itself.
const lineOf = (itemId, meta, d) => {
  const t = d.titleKey(itemId, meta);
  if (t) return String(t).split(":")[0];
  const lib = d.libraryItem(itemId);
  if (lib) return lib.showId || lib.id;
  return String(itemId);
};
// An episode whose file was tidied away has no library entry any more, but its title's row still
// names the copy it was last played from: with that it stays with its show.
const withGone = (state, d) => {
  const by = new Map();
  for (const [key, row] of Object.entries(state.titles || {})) if (row && row.itemId) by.set(String(row.itemId), key);
  return { ...d, titleKey: (id, meta) => d.titleKey(id, meta) || (d.libraryItem(id) ? null : by.get(String(id)) || null) };
};
// (a stream's row is called "Silo · S1 E2")
const bare = (t) => String(t || "").replace(/\s·\sS\d+.*$/, "") || null;
const counts = (r) => !!r && (r.finished || r.position > 0);
// (over by the rule of Continue Watching: a film stopped in its end credits is not "Not finished")
const over = (r) => isDone(r, { episode: false });

// -> [{ key, type, title, year, cover, libraryId, imdbId, episodes, finished, at }], newest first
const list = (state, deps) => {
  const d = withGone(state, deps);
  const lines = new Map();
  const put = (key, row, one, meta) => {
    let l = lines.get(key);
    if (!l) lines.set(key, (l = { key, ones: new Map(), at: 0, isShow: false, meta: null }));
    // (one film played from two copies has a row for each: the last played says how it stands)
    const known = l.ones.get(one);
    if (!known || (row.updatedAt || 0) >= (known.updatedAt || 0)) l.ones.set(one, row);
    if ((row.updatedAt || 0) > l.at) l.at = row.updatedAt;
    if (meta && !l.meta) l.meta = meta;
    return l;
  };
  for (const [itemId, row] of Object.entries(state.progress || {})) {
    if (!counts(row)) continue;
    const meta = (state.streamItems && state.streamItems[itemId]) || null;
    const lib = d.libraryItem(itemId);
    const l = put(lineOf(itemId, meta, d), row, d.titleKey(itemId, meta) || itemId, meta);
    if ((lib && lib.showId) || (meta && meta.season != null && meta.season !== "")) l.isShow = true;
    if (lib && !l.libraryId) l.libraryId = lib.showId || lib.id;
  }
  for (const [key, row] of Object.entries(state.titles || {})) {
    if (!counts(row)) continue;
    const l = put(key.split(":")[0], row, key, (state.streamItems && state.streamItems[row.itemId]) || null);
    if (key.includes(":")) l.isShow = true;
  }
  const out = [];
  for (const l of lines.values()) {
    const imdbId = /^tt\d+$/.test(l.key) ? l.key : null;
    const type = l.isShow ? "show" : "movie";
    const lib = (l.libraryId && d.libraryItem(l.libraryId)) || (imdbId && d.byImdb(imdbId)) || null;
    const m = l.meta || {};
    const known = lib || !imdbId ? null : d.catalogue(type, imdbId);
    out.push({
      key: l.key,
      type,
      title: (lib && lib.title) || (type === "show" ? m.showTitle || bare(m.title) : m.title) || (known && (known.title || known.name)) || null,
      year: (lib && lib.year) || m.year || (known && known.year) || null,
      cover: (lib && lib.cover) || m.poster || m.cover || (known && known.poster) || null,
      libraryId: lib ? lib.id : null,
      imdbId,
      episodes: type === "show" ? l.ones.size : 0,
      finished: [...l.ones.values()].every(over),
      at: l.at,
    });
  }
  // (one that nothing can name any more says nothing to anybody; "Clear everything" takes it too)
  return out.filter((l) => l.title).sort((a, b) => b.at - a.at);
};

// Every stored row one line stands for, gone. Not a verdict on the title: nothing is noted for
// the recommender, and what was noted before goes too. -> how many rows went
const forget = (state, key, deps) => {
  const d = withGone(state, deps);
  let n = 0;
  for (const itemId of Object.keys(state.progress || {})) {
    if (lineOf(itemId, state.streamItems && state.streamItems[itemId], d) !== key) continue;
    delete state.progress[itemId];
    if (state.streamItems) delete state.streamItems[itemId];
    n++;
  }
  for (const k of Object.keys(state.titles || {})) if (k.split(":")[0] === key) { delete state.titles[k]; n++; }
  for (const map of [state.dismissed, state.cwHidden]) if (map) delete map[key];
  // (and a next episode taken off Home, noted under the library's id of its show: seen from the
  // start again, the show offers it)
  const lib = d.byImdb(key);
  if (state.upNextDismissed) for (const id of [key, lib && lib.id]) delete state.upNextDismissed[id];
  return n;
};
const forgetAll = (state) => {
  const n = Object.keys(state.titles || {}).length + Object.keys(state.progress || {}).length;
  for (const k of ["progress", "titles", "streamItems", "dismissed", "cwHidden", "upNextDismissed", "upNextAt"]) state[k] = {};
  return n;
};

module.exports = { list, forget, forgetAll, lineOf };
