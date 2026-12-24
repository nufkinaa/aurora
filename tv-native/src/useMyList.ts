// My List as its page shows it: what was saved, how far each is, and the days of "Coming up". Kept for
// this visit, so the page is there at once and read again behind it.
import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {api, HeroItem, ProfileState} from './api';
import {Calendar, loadComingUp} from './calendar';
import {sameItem} from './homeMerge';
import {onHouseholdChanged} from './householdLive';
import {finishedOf, freshShows, ListView, ordered} from './listOrder';
import {onListChanged, sameTitle, setMyList} from './myList';
import {registerProfileCache} from './profileScope';

// The first look waits this long for the days; later ones are there the next time.
const CALENDAR_WAIT = 2000;
const CALENDAR_KEPT = 10 * 60 * 1000;

export type MyListData = {items: HeroItem[]; state: ProfileState | null; cal: Calendar | null; calAt: number};
const PLAIN: ListView = {sort: 'added', kind: null};
let kept: MyListData | null = null;
let view = PLAIN;
// Taken off a moment ago, and where each stood: an Undo puts it back there.
let lost: {item: HeroItem; at: number}[] = [];
let turnOf = 0; // counts the profiles that were here
const pages = new Set<(d: MyListData) => void>(); // that show it
let looked = 0; // …and are looked at: they read it themselves
let presses = 0; // that put something on it or took something off
let changes = 0; // of the list, that the server knows of
let readAs = {changes: 0, at: 0}; // what is kept was read then
registerProfileCache('useMyList', () => {
  turnOf++;
  kept = null;
  view = PLAIN;
  lost = [];
});
// (the days are made of the list: the ones from before a change are not its days)
onListChanged(() => {
  changes++;
  if (kept) kept = {...kept, calAt: 0};
});

const ROWS = ['progress', 'episodeProgress', 'streamProgress'] as const;
/** Nothing was watched in between. (Row by row: as text it is 300 KB for somebody who watches a lot.) */
const sameState = (a: ProfileState | null | undefined, b: ProfileState | null) =>
  a === b ||
  ROWS.every(k => {
    const was = a?.[k] || {};
    const now = b?.[k] || {};
    const ids = Object.keys(now);
    return ids.length === Object.keys(was).length && ids.every(i => was[i] && was[i].position === now[i].position && was[i].duration === now[i].duration && was[i].finished === now[i].finished);
  });
const dayOf = (at: number) => new Date(at).toDateString();
/** What the page shows, read. The days are waited for when there are none, or those there are are wrong: of
 *  another day, or of the list before it changed. (Late ones are kept for the next look; nothing on screen moves.) */
async function readList(profileId: string): Promise<MyListData> {
  const who = turnOf;
  const before = changes;
  const wrong = !kept || (!!kept.cal && dayOf(kept.calAt) !== dayOf(Date.now()));
  const old = kept && !wrong && Date.now() - kept.calAt < CALENDAR_KEPT ? kept.cal : null;
  const days = old ? Promise.resolve(old) : loadComingUp(profileId).catch(() => null);
  const late: {cal: Calendar | null} = {cal: null};
  if (!old)
    days.then(cal => {
      if (!cal || who !== turnOf || before !== changes) return;
      late.cal = cal;
      if (kept) kept = {...kept, cal, calAt: Date.now()};
    });
  const [list, state] = await Promise.all([
    api.myList(profileId),
    api.state(profileId).catch(() => kept?.state ?? null),
    wrong ? Promise.race([days, new Promise<null>(r => setTimeout(() => r(null), CALENDAR_WAIT))]) : null,
  ]);
  if (before === changes) readAs = {changes, at: Date.now()};
  const was = kept || {cal: late.cal, calAt: late.cal ? Date.now() : 0};
  return {items: asBefore(kept?.items, list.items || []), state: kept?.state && sameState(kept.state, state) ? kept.state : state, cal: was.cal, calAt: was.calAt};
}
/** What did not change is the same object still: its card is not made again. */
const asBefore = (old: HeroItem[] | undefined, now: HeroItem[]) => {
  if (!old) return now;
  const by = new Map(old.map(i => [i.id, i]));
  const items = now.map(i => {
    const was = by.get(i.id);
    return was && sameItem(was, i) ? was : i;
  });
  return items.length === old.length && items.every((x, n) => x === old[n]) ? old : items;
};
/** What was read, for every page that shows it: the one that is looked at, and the one made ahead. */
const put = (d: MyListData) => {
  if (kept && d.items === kept.items && d.state === kept.state && d.cal === kept.cal) d = kept;
  kept = d;
  pages.forEach(page => page(d));
};
/** The page, read before it is opened: the first of what it shows then. */
export async function warmMyList(profileId: string): Promise<HeroItem[]> {
  const who = turnOf;
  const at = presses;
  if (!looked) {
    const d = await readList(profileId);
    if (who !== turnOf) return [];
    if (!looked && at === presses) put(d);
  }
  return kept ? lotsOf(kept, view).next : [];
}
/** What is kept is today's, and the list has not changed since: a page can be made of it before the server answers. */
export const listReady = () => !!kept?.items.length && readAs.changes === changes && dayOf(readAs.at) === dayOf(Date.now());

/** What is on it, by what was read last (null: nothing yet). */
export const listThere = () => kept && kept.items;

/** `live`: somebody looks at it. */
export function useMyList(profileId: string, live: boolean) {
  const [data, setData] = useState(kept);
  const [failed, setFailed] = useState(false);
  const [pick, setPick] = useState(view);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    pages.add(setData);
    return () => {
      alive.current = false;
      pages.delete(setData);
    };
  }, []);
  const read = useCallback(async () => {
    const who = turnOf;
    setFailed(false);
    try {
      let d: MyListData;
      let at: number;
      do {
        at = presses;
        d = await readList(profileId);
        if (who !== turnOf) return;
      } while (at !== presses); // (what was read may be from before it)
      put(d);
    } catch {
      if (alive.current && !kept) setFailed(true);
    }
  }, [profileId]);
  useEffect(() => {
    if (!live) return;
    looked++;
    return () => void looked--;
  }, [live]);
  // on every return: a title's page may have changed the list, or watched some of it
  useEffect(() => {
    if (!live) return;
    read();
    // (the app was put away with it open: it may have been watched on a phone meanwhile, and a day gone by)
    const sub = AppState.addEventListener('change', s => s === 'active' && read());
    return () => sub.remove();
  }, [live, read]);
  // (nothing is read for it under another page, or under a film)
  useEffect(() => (live ? onHouseholdChanged(read) : undefined), [live, read]);

  const drop = useCallback(
    (gone: HeroItem[]) => {
      presses++;
      if (!kept) return;
      const is = (x: HeroItem) => gone.some(i => sameTitle(x, i));
      const out = kept.items.flatMap((item, at) => (is(item) ? [{item, at}] : []));
      if (!out.length) return;
      lost.push(...out);
      put({...kept, items: kept.items.filter(x => !is(x))});
    },
    [],
  );
  const back = useCallback(
    (i: HeroItem) => {
      presses++;
      if (!kept || kept.items.some(x => sameTitle(x, i))) return true;
      const n = lost.findIndex(l => sameTitle(l.item, i));
      if (n < 0) return false;
      const [l] = lost.splice(n, 1);
      const items = [...kept.items];
      items.splice(l.at, 0, l.item);
      put({...kept, items});
      return true;
    },
    [],
  );
  useEffect(() => onListChanged((i, on) => (on ? back(i as HeroItem) || read() : drop([i as HeroItem]))), [read, drop, back]);

  /** Several at once, gone from the page before the server has answered. */
  const takeOff = useCallback(
    async (items: HeroItem[]) => {
      drop(items);
      const done = await Promise.all(items.map(i => setMyList(profileId, i, false).then(() => true, () => false)));
      const failedOnes = items.filter((_, n) => !done[n]);
      failedOnes.forEach(back);
      return !failedOnes.length;
    },
    [profileId, drop, back],
  );
  // (the first of them stood first: back in that order, each finds its place)
  const putBack = useCallback(
    async (items: HeroItem[]) => {
      const sorted = [...items].sort((a, b) => place(a) - place(b));
      sorted.forEach(back);
      // (the server puts what is added on top: the last goes first)
      for (const i of sorted.reverse()) await setMyList(profileId, i, true);
    },
    [profileId, back],
  );
  const setView = useCallback((patch: Partial<ListView>) => setPick((view = {...view, ...patch})), []);
  return {data, failed, read, view: pick, setView, takeOff, putBack};
}
const place = (i: HeroItem) => lost.find(l => sameTitle(l.item, i))?.at ?? 0;

type Seen = HeroItem & {newEpisode?: boolean; newEpisodeCount?: number};
/** The two lots of the page: what there is to watch, and what is watched. A film says how far it is, a
 *  show how many episodes are new. */
export function lotsOf(d: MyListData, by: ListView) {
  const fresh = freshShows(d.cal, d.state);
  const {next, seen} = ordered(d.items, by, fresh, finishedOf(d.state));
  const {progress = {}, streamProgress = {}} = d.state || {};
  const said = (i: HeroItem): Seen => {
    const news = i.type === 'show' && i.imdbId ? fresh.get(i.imdbId) : null;
    if (news) return {...i, newEpisode: true, newEpisodeCount: news.count};
    // (a film that is not here is known by its title)
    const p = i.type !== 'show' && (progress[i.id] || streamProgress[i.imdbId || '']);
    return p && !p.finished ? {...i, progress: p} : i;
  };
  return {next: next.map(said), seen};
}
