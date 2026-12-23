// Which title Home's large picture suggests. Pure; the apps' twins are tv-native/src/turns.ts and
// tv-native/src/phone/homeLead.ts.
//
// Always something the server suggests (/api/home `hero`, src/media/suggest.js: five a day, never what this
// person knows), never what they are watching: that is Continue Watching, the first row under it. A visit
// opens on the one after the one that led last; left alone the page goes on through them.
import { itemKey } from "./homeMerge.js";

export const CW = "continue";
const PICKS = 5;
export const cwOf = (home) => ((home.rows || []).find((r) => r.id === CW) || {}).items || [];
const names = (x) => [itemKey(x), x.id, x.imdbId, x.showId].filter(Boolean);

// The suggestions in an answer. (One kept since yesterday, or an older server's, may hold what has been begun since.)
export const picksOf = (home, begun = () => false) => {
  const mine = new Set(cwOf(home).flatMap(names));
  return (home.hero || []).filter((x) => !names(x).some((k) => mine.has(k)) && !begun(x)).slice(0, PICKS);
};

const after = (picks, key, by) => {
  const at = key ? picks.findIndex((x) => itemKey(x) === key) : -1;
  return at < 0 ? null : picks[(at + by + picks.length) % picks.length];
};
// led: the keys of the one that led last, and of the one after it once its picture is on this device. (On a
// slow line it never came: the same one again, at once, and not another one late.)
export const opensOn = (picks, led) => {
  const [last, next] = led || [];
  return after(picks, next, 0) || after(picks, last, 0) || picks[0] || null;
};
// The one after the one on show, or before it (`by` -1); null when there is no other.
export const nextOf = (picks, on, by = 1) => {
  const to = on && (after(picks, itemKey(on), by) || picks[0]);
  return to && itemKey(to) !== itemKey(on) ? to : null;
};
// A new answer has come: the one somebody looks at stays, drawn from the new answer when that has it, for as
// long as it is not begun. (Tomorrow's five are others.)
export const staysOn = (home, on, begun = () => false) => {
  if (!on) return null;
  const key = itemKey(on);
  return picksOf(home, begun).find((x) => itemKey(x) === key) || picksOf({ ...home, hero: [on] }, begun)[0] || null;
};
