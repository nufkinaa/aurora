// What the large picture at the top of Home shows: five titles Aurora suggests to
// this person today, best first. Never one they have begun, finished, rated, put
// away or said "Not for me" to, and never what stands in Continue Watching.
//
// Where they come from: the recommender (recs/rank.js, leadSteps) as soon as it knows
// the person, else the pool of the day (hero.js). Each carries
//   why    one short true line: of their taste (recs/reason.js), else about the title
//          (recs/fact.js), or none
//   ready  true: Play starts at once, its file is here
//
// The five stay the same all day (watching something changes the taste model, and
// must not change the picture somebody is about to press): what was chosen is held
// in memory, a title that has gone is replaced. Tomorrow's are others: a title comes
// back after two weeks at the earliest while there are enough (TURN_DAYS).
"use strict";
const lazy = require("../lib/lazy");
const { TURN_DAYS, turnOf } = require("./recs/rank");
const { pickOf, arrivalOf } = require("./recs/fact");
const heroOf = lazy(require, "./hero");
const scannerOf = lazy(require, "./scanner");
const drivesOf = lazy(require, "../lib/drives");

const COUNT = 5;
const PEOPLE = 500;

const keyOf = (card) => card.imdbId || card.id || null;

// A library title whose file can be read now (a show: its first episode).
const canStart = (card) => {
  if (!card || !card.id || card.source === "stream") return false;
  try {
    const first = card.seasons ? card.seasons.flatMap((s) => s.episodes || [])[0] : card;
    const file = first && scannerOf().resolve(first.id);
    return !!file && !drivesOf().unavailableFor(file.path);
  } catch { return false; }
};

// The titles of the day for somebody the recommender knows nothing about, in the order
// given; those of the other days follow, the ones furthest from their own day first.
const inTurn = (who, day, cards) => {
  const away = (c) => {
    const d = (((turnOf(who, keyOf(c)) - day) % TURN_DAYS) + TURN_DAYS) % TURN_DAYS;
    return d === 0 ? -1 : Math.abs(TURN_DAYS / 2 - d);
  };
  return cards.filter(keyOf).map((c, i) => ({ c, i, away: away(c) })).sort((a, b) => a.away - b.away || a.i - b.i).map((x) => x.c);
};

// a, b, a, b, …, then what is left of the longer one.
const everyOther = (a, b) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter(Boolean);

// Why a title of the day's pool, when there is something true to say.
const plainWhy = (card, { popular, now, fact = () => null }, said = []) => {
  const line = fact(card, said);
  if (line) return line;
  // (one the index does not know, or not yet)
  return pickOf(said, [card.source !== "stream" && arrivalOf(card, now), popular.has(card.imdbId) && "Popular right now"].filter(Boolean));
};

const today = new Map(); // whose (and for which audience) -> { day, list: [{ key, why, plain }] }

// The ones chosen earlier today that still stand.
//   gone(card)  begun, finished, rated, put away, or not for this audience
//   cardFor(key) the card as it is now, or null
const held = (who, day, { gone, cardFor, plainToo }) => {
  const kept = today.get(who);
  if (!kept || kept.day !== day) return [];
  return kept.list
    .filter((x) => plainToo || !x.plain)
    .map((x) => ({ ...x, card: cardFor(x.key) }))
    .filter((x) => x.card && !gone(x.card));
};
const keep = (who, day, list) => {
  today.delete(who);
  today.set(who, { day, list: list.map(({ key, why, plain }) => ({ key, why, plain: !!plain })) });
  if (today.size > PEOPLE) today.delete(today.keys().next().value);
};

// Nobody the recommender knows (yet), or too little of it: the day's pool (hero.js),
// something that is here and something that is not by turns.
//   about   the person, as hero.select takes them
//   listed  keys on their list: they know those already
//   below   keys the rows below carry: only when there is nothing else
//   popular ids that are popular right now; fact(card, said): a line about the title itself
const fill = (list, { who, day, gone, cardFor, listed = [], below = null, local, streamAll, random, about, popular = new Set(), fact, now = Date.now() }) => {
  const out = [...list];
  const has = new Set([...listed, ...list.flatMap((x) => [x.key, x.card.id])].filter(Boolean));
  const allow = (c) => !gone(c) && !has.has(c.id) && !has.has(c.imdbId);
  const of = (sources) => inTurn(who, day, heroOf().select({ ...about, ...sources, allow, random, now, count: 40 }));
  const more = list.length ? [] : held(who, day, { gone, cardFor, plainToo: true });
  if (more.length < COUNT) {
    more.push(...everyOther(of({ local, pool: [] }).filter(canStart), of({ streamAll }))
      .map((card) => ({ key: keyOf(card), card, plain: true })));
  }
  const twice = (x) => !!below && below.has(x.key);
  for (const x of [...more.filter((x) => !twice(x)), ...more.filter(twice)]) {
    if (out.length >= COUNT) break;
    if (out.some((y) => y.key === x.key || y.card.title === x.card.title)) continue;
    out.push(x.why == null ? { ...x, why: plainWhy(x.card, { popular, now, fact }, out.map((y) => y.why)) } : x);
  }
  return out;
};

const cardsOf = (list, lengthOf = () => 0) => list.map(({ card, why }) => {
  const { why: _, ...rest } = card;
  const long = card.type === "movie" && !card.duration && lengthOf(card.imdbId);
  return { ...rest, ...(long ? { duration: long } : {}), ...(why ? { why } : {}), ...(canStart(card) ? { ready: true } : {}) };
});

module.exports = { COUNT, keyOf, canStart, held, fill, keep, cardsOf, _internals: { today, inTurn, everyOther, plainWhy } };
