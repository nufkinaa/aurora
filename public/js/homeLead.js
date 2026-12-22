// Which title Home's first screen carries. Pure; the apps' twins are tv-native/src/turns.ts and
// tv-native/src/phone/homeLead.ts.
//
// The page opens on ONE title: the newest thing you are in the middle of, else the first of the
// server's picks. It is taken out of "Continue Watching" (the row below is what ELSE you are
// watching), and put back before an answer is kept, so what is kept is always the server's own shape.
// While nobody touches the page it goes on to a few titles picked for you (`turned`); from then on the
// row holds everything you are watching (`full`), so what you were in the middle of is never lost.
import { itemKey } from "./homeMerge.js";

export const CW = "continue";
const PICKS = 5;
export const cwOf = (home) => ((home.rows || []).find((r) => r.id === CW) || {}).items || [];
const names = (x) => [itemKey(x), x.id, x.imdbId, x.showId].filter(Boolean);

// The titles picked for this person, none of them something they are in the middle of. (A server's own answer.)
export const picksOf = (home) => {
  const mine = new Set(cwOf(home).flatMap(names));
  return (home.hero || []).filter((x) => !names(x).some((k) => mine.has(k))).slice(0, PICKS);
};

// `on`: the pick on show, by its item. A new answer draws its picks anew and may leave it out: it stays,
// under the finger of somebody who is reading it, unless they have begun to watch it.
export const openOn = (home, { keep = null, turned = null, on = null, full = false } = {}) => {
  const items = cwOf(home);
  const picks = picksOf(home);
  const stays = on && turned && itemKey(on) === turned && !items.some((x) => names(x).some((k) => names(on).includes(k)));
  const to = (turned && picks.find((x) => itemKey(x) === turned)) || (stays ? on : null);
  const lead = to ? null : (keep && items.find((x) => itemKey(x) === keep)) || items[0] || null;
  return {
    ...home, lead, pick: lead ? null : to || picks[0] || null, turned: to && turned, full, hero: [], heroKept: home.hero,
    rows: full ? home.rows : home.rows.map((r) => (r.id === CW ? { ...r, title: "Also watching", items: r.items.filter((x) => x !== lead) } : r)),
  };
};
export const whole = ({ lead, pick, turned, full, heroKept, ...home }) => ({
  ...home, hero: heroKept || [],
  rows: full ? home.rows : home.rows.map((r) => (r.id === CW ? { ...r, title: "Continue Watching", items: lead ? [lead, ...r.items] : r.items } : r)),
});

// What comes after the one on show: a pick, null for the page's own title, undefined when there is only one.
export const nextOf = (shown) => {
  const home = whole(shown);
  const own = itemKey(cwOf(home)[0] || picksOf(home)[0]);
  const ring = [null, ...picksOf(home).filter((x) => itemKey(x) !== own)];
  if (ring.length < 2) return undefined;
  return ring[(ring.findIndex((x) => (x && itemKey(x)) === shown.turned) + 1) % ring.length];
};
