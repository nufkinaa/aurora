// Skipping an intro by itself: when it may, and when to offer that for a whole show. The website's
// rules (public/js/player/skips.js).
const ASK_AFTER = 2;
const WEEK_MS = 7 * 24 * 3600 * 1000;

/** The first episode's intro is always there to be seen; one put back with "Watch it" stays; together
 *  nobody is moved alone; a recap goes only when what it repeats was seen this week. */
export const skipsAlone = (o: {
  kind: 'intro' | 'recap';
  wanted: boolean; // for this show, or for all
  episode: number | null;
  together: boolean;
  done: boolean; // once already in this visit
  beforeSeenAt: number; // when the episode before this one was watched (0: never)
  now: number;
}): boolean => {
  if (!o.wanted || o.done || o.together || o.episode === 1) return false;
  return o.kind === 'intro' || (o.beforeSeenAt > 0 && o.now - o.beforeSeenAt < WEEK_MS);
};

export type SkipRun = {show: string; last: string; n: number; asked: string[]};
/** After a press on Skip intro: what is remembered, and whether to ask "Always skip for this show?"
 *  now (after two episodes in a row, once per show, ever). */
export const afterSkip = (was: Partial<SkipRun> | null, show: string, episode: string): {run: SkipRun; ask: boolean} => {
  const asked = Array.isArray(was?.asked) ? was!.asked! : [];
  const same = was?.show === show;
  const n = !same ? 1 : was!.last === episode ? was!.n || 1 : (was!.n || 0) + 1;
  const ask = n >= ASK_AFTER && !asked.includes(show);
  return {run: {show, last: episode, n, asked: ask ? [show, ...asked].slice(0, 200) : asked}, ask};
};

/** The list of shows whose intro is skipped, with one more. */
export const withShow = (list: string[] | undefined, show: string): string[] => [show, ...(list || []).filter(x => x !== show)].slice(0, 200);
export const withoutShow = (list: string[] | undefined, show: string): string[] => (list || []).filter(x => x !== show);
