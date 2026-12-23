// What Home shows, and in which order: at most eight rows, and no title twice (the
// first row that shows a title keeps it). The rows about YOU first, then what is
// new, then what everybody watches, then two shelves of your taste.
//
// compose() is pure. It takes the candidate rows in reading order, each a row, null,
// or a function that builds one, called only while there is still room.
// (it is told how many rows there are so far)
//   row.min   fewer titles than this left after the repeats are gone: no row (4)
//   row.live  the person's own playing state: shown exactly as it came
"use strict";

const MAX_ROWS = 8;
const MAX_ITEMS = 24;
const MIN_ITEMS = 4;

// Every name one title goes by. A resume card of an episode stands for its show.
const keysOf = (i) => {
  const show = !!i.showTitle;
  const title = String(show ? i.showTitle : i.title || "").toLowerCase().trim();
  return [i.imdbId, i.showId, show ? null : i.id, title && `${show || i.type === "show" ? "show" : "movie"}|${title}`].filter(Boolean);
};

const compose = (candidates, { max = MAX_ROWS, cap = MAX_ITEMS } = {}) => {
  const shown = new Set();
  const out = [];
  for (const candidate of candidates) {
    if (out.length >= max) break;
    const row = typeof candidate === "function" ? candidate(out.length) : candidate;
    if (!row || !row.items || !row.items.length) continue;
    const { min = MIN_ITEMS, ...rest } = row;
    const mine = new Set();
    const items = row.live ? row.items : [];
    if (!row.live) {
      for (const i of row.items) {
        const keys = keysOf(i);
        if (keys.some((k) => shown.has(k) || mine.has(k))) continue;
        for (const k of keys) mine.add(k);
        items.push(i);
        if (items.length >= cap) break;
      }
      if (items.length < min) continue;
    }
    for (const i of items) for (const k of keysOf(i)) shown.add(k);
    out.push({ ...rest, items });
  }
  // The TV takes its lead picture from the first card of the first row, and a
  // film nobody can play yet must never be that.
  return out.length && out[0].id === "upcoming" ? out.slice(1) : out;
};

// The recommender's rows (media/recs/rank.js) in the places Home has for them: the
// main one, one with a reason, two shelves by theme. The reason changes with the
// day: what you just finished, another you liked, a maker you keep returning to,
// something outside your usual.
const placesFor = (rows, day) => {
  const why = rows.filter((r) => /^(because-|person-|stretch$)/.test(r.id));
  const [first, ...others] = why;
  return {
    picked: rows.find((r) => r.id === "recommended") || null,
    why: first || null,
    other: others.length ? others[day % others.length] : null,
    themes: rows.filter((r) => r.id.startsWith("theme-")),
  };
};

// Two shelves of taste: the themes a person keeps coming back to, then the
// genres they picked, then the biggest ones of the catalogue.
const genreShelves = (pool, liked, { scoreOf = null, count = 4 } = {}) => {
  const by = new Map();
  for (const i of pool) for (const g of i.genres || []) (by.get(g) || by.set(g, []).get(g)).push(i);
  const names = [...new Set([...liked.filter((g) => by.has(g)), ...[...by.keys()].sort((a, b) => by.get(b).length - by.get(a).length)])];
  return names.slice(0, count).map((g) => () => ({
    id: `genre-${g}`,
    title: g,
    items: [...by.get(g)].sort((a, b) => (scoreOf ? scoreOf(b) - scoreOf(a) : 0) || (b.rating || 0) - (a.rating || 0)),
  }));
};

module.exports = { compose, placesFor, genreShelves, MAX_ROWS };
