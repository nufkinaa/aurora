// FRANCHISE ORDER: the rules, and nothing else (pure; service.js gathers what they need).
// A franchise: { id, name, the, orders: { release: [entry…], story?: [entry…] } }
// An entry: { imdbId, type, title, year, date, optional }
//   · An order the franchise does not have is its release order.
//   · Only MAIN entries are counted ("12 of 34"); an optional one has no number.
//   · Next in order (the end card): the first MAIN entry after this one. Not out
//     yet, or in cinemas only → nothing. Not on the server → still the answer (shown,
//     never started).
//   · Home's "Next for you": the first unwatched main entry after the furthest
//     watched one (gaps the person skipped are theirs to keep). Not for a
//     franchise already in Continue Watching, or whose next film was taken off it
//     with ✕; the most recently watched first.
//     One the person has rated or answered about ("Not for me") is stepped over.
"use strict";

const ORDER_LABELS = { release: "Release order", story: "Story order" };

const orderName = (fr, want) => (want && fr && fr.orders && Array.isArray(fr.orders[want]) ? want : "release");
const listOf = (fr, order) => (fr && fr.orders && fr.orders[orderName(fr, order)]) || [];
const mainOf = (list) => list.filter((e) => !e.optional);
const isOut = (e, now) => !e.date || Date.parse(e.date) <= now;

// "the Marvel Cinematic Universe" / "Star Wars"
const nameIn = (fr) => `${fr.the ? "the " : ""}${fr.name}`;

const ordersOf = (fr) =>
  Object.keys(ORDER_LABELS)
    .filter((k) => fr && fr.orders && Array.isArray(fr.orders[k]))
    .map((k) => ({ id: k, label: ORDER_LABELS[k] }));

// Where a title sits: { position (1-based, null for an optional entry), total
// (main entries), optional } — or null when it is not in this franchise.
const placeOf = (fr, imdbId, order) => {
  const list = listOf(fr, order);
  const e = list.find((x) => x.imdbId === imdbId);
  if (!e) return null;
  const main = mainOf(list);
  const i = main.findIndex((x) => x.imdbId === imdbId);
  return { position: i >= 0 ? i + 1 : null, total: main.length, optional: !!e.optional };
};

// The title page's line: "Part of the Marvel Cinematic Universe · 12 of 34".
const lineFor = (fr, imdbId, order) => {
  const p = placeOf(fr, imdbId, order);
  if (!p) return null;
  return {
    id: fr.id,
    name: fr.name,
    the: !!fr.the,
    order: orderName(fr, order),
    position: p.position,
    total: p.total,
    optional: p.optional,
    line: `Part of ${nameIn(fr)}${p.position ? ` · ${p.position} of ${p.total}` : ""}`,
    action: "Watch in order",
  };
};

// The entry after this one: { entry, position, total } | null (rules above).
const nextAfter = (fr, imdbId, order, now = Date.now()) => {
  const list = listOf(fr, order);
  const i = list.findIndex((x) => x.imdbId === imdbId);
  if (i < 0) return null;
  const main = mainOf(list);
  for (let j = i + 1; j < list.length; j++) {
    const e = list[j];
    if (e.optional) continue;
    if (!isOut(e, now)) return null;
    return { entry: e, position: main.indexOf(e) + 1, total: main.length };
  }
  return null;
};

// The end card's heading: "Next in the Marvel Cinematic Universe".
const nextKicker = (fr) => `Next in ${nameIn(fr)}`;

// stateOf(entry) → "watched" | "started" | null; lastAt(entry) → ms or 0.
// seen(entry): somebody who rated it has seen it, wherever; athome(entry): it can be
// watched at home by now. → { entry, position, total, at } | null
const continueFor = (fr, order, { stateOf, lastAt = () => 0, seen = () => false, athome = () => true, now = Date.now() }) => {
  const list = listOf(fr, order);
  const main = mainOf(list);
  let far = -1;
  let at = 0;
  main.forEach((e, i) => {
    if (stateOf(e) === "watched") {
      far = i;
      at = Math.max(at, lastAt(e) || 0);
    }
  });
  if (far < 0) return null;
  for (let j = far + 1; j < main.length; j++) {
    const e = main[j];
    if (stateOf(e) === "started") return null; // it is in Continue Watching already
    if (seen(e)) continue;
    if (!isOut(e, now) || !athome(e)) return null;
    return { entry: e, position: j + 1, total: main.length, at };
  }
  return null;
};

// "34 films · 9 on the server · 12 watched" — the franchise page's summary,
// counted over the MAIN entries of the franchise.
const summaryOf = (fr, { onServer, stateOf }) => {
  const main = mainOf(listOf(fr, "release"));
  const films = main.every((e) => e.type === "movie");
  const kind = films ? (main.length === 1 ? "movie" : "movies") : main.length === 1 ? "title" : "titles";
  const have = main.filter((e) => onServer(e)).length;
  const seen = main.filter((e) => stateOf(e) === "watched").length;
  const optional = listOf(fr, "release").length - main.length;
  return [
    `${main.length} ${kind}`,
    optional ? `${optional} optional` : null,
    `${have} on the server`,
    seen ? `${seen} watched` : null,
  ].filter(Boolean).join(" · ");
};

module.exports = { ORDER_LABELS, orderName, listOf, mainOf, ordersOf, placeOf, lineFor, nextAfter, nextKicker, continueFor, summaryOf };
