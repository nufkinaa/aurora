// The posters of Movies and Shows as they come: the catalogue page by page, what is here woven in
// (browse.ts). The list only ever grows at its end, so nothing under the focus moves; another genre or
// order replaces it once its first page is here.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, HeroItem, ProfileState} from './api';
import {arrived, catalogueOf, genreOf, hereOnly, Kind, PLAIN, sameView, seenBy, Shelf, shelfFor, tasteOf, View} from './browse';
import {useIsLive} from './focus';
import {defer} from './motion';
import {registerProfileCache} from './profileScope';
import {onMessage} from './realtime';

// A failed read is asked again by itself after these waits; then it waits for "Try again".
const BACKOFF = [3000, 8000, 20000];
// The first posters wait this long for what is here; after that it is woven in from the next page on.
const LIBRARY_WAIT = 700;
const KEPT_FOR = 60 * 60 * 1000;

type Run = {view: View; shelf: Shelf | null; items: HeroItem[]; page: number; over: boolean; at: number};
const startOf = (view: View): Run => ({view, shelf: null, items: [], page: -1, over: false, at: Date.now()});
export type Shown = {
  view: View;
  items: HeroItem[];
  // 'first': nothing of this view is here yet (`items` are the last view's, or none)
  state: 'first' | 'ready' | 'more' | 'failed';
};

// Where you were, for this visit: another page and back lands on the same genre and order.
const kept = new Map<Kind, Run>();
registerProfileCache('useBrowse', () => kept.clear());

const nothing = (ms: number) => new Promise<null>(r => setTimeout(() => r(null), ms));
const append = (have: HeroItem[], more: HeroItem[]) => {
  const ids = new Set(have.map(i => i.imdbId || i.id));
  return [...have, ...more.filter(i => !ids.has(i.imdbId || i.id))];
};

export function useBrowse(kind: Kind, profileId: string) {
  const last = kept.get(kind);
  const back = last && Date.now() - last.at < KEPT_FOR ? last : null;
  const run = useRef<Run>(back || startOf(PLAIN));
  const [shown, setShown] = useState<Shown>({view: run.current.view, items: run.current.items, state: back ? 'ready' : 'first'});
  const live = useIsLive();
  const liveRef = useRef(live);
  liveRef.current = live;
  const turn = useRef(0);
  const busy = useRef(false);
  const fails = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const mine = useRef<Promise<ProfileState | null> | null>(null);
  const history = useCallback(() => (mine.current ??= api.state(profileId).catch(() => null)), [profileId]);

  const next = useCallback(async () => {
    const r = run.current;
    if (busy.current || r.over) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    busy.current = true;
    const my = turn.current;
    const old = () => my !== turn.current;
    const first = r.page < 0;
    const {view} = r;
    if (!first) defer(() => setShown(s => ({...s, state: 'more'})));
    const library = api.shelf(kind);
    const shelf = async (l: HeroItem[]) => {
      const s = view.unseen || view.order === 'foryou' ? await history() : null;
      return shelfFor(view, l, seenBy(s), tasteOf(s?.likedGenres, l));
    };
    try {
      if (hereOnly(view)) {
        const {local} = await shelf(await library);
        if (old()) return;
        r.items = local;
        r.over = true;
      } else {
        const page = await api.catalog({type: kind, category: catalogueOf(view), genre: genreOf(view) || null, page: r.page + 1});
        let on = r.shelf;
        if (!on) {
          const l = await Promise.race([library.catch(() => null), nothing(LIBRARY_WAIT)]);
          on = await shelf(l || []);
          if (l) r.shelf = on;
        }
        if (old()) return;
        r.items = append(r.items, on.add(page.items || [], !page.hasMore));
        r.over = !page.hasMore;
      }
      r.page++;
      fails.current = 0;
      kept.set(kind, r);
      const now: Shown = {view, items: r.items, state: 'ready'};
      if (first) setShown(now);
      else defer(() => setShown(now));
    } catch {
      // the catalogue is out of reach: what is here can be seen all the same
      if (first && !hereOnly(view) && !r.items.length) {
        const l = await library.catch(() => null);
        if (l) {
          r.shelf = await shelf(l);
          r.items = r.shelf.add([], true);
        }
      }
      if (old()) return;
      setShown({view, items: r.items, state: 'failed'});
      const after = BACKOFF[fails.current++];
      const again = () => {
        if (liveRef.current) nextRef.current();
        else timer.current = setTimeout(again, 2000);
      };
      if (after) timer.current = setTimeout(again, after);
    } finally {
      if (!old()) busy.current = false;
    }
  }, [kind, history]);
  const nextRef = useRef(next);
  nextRef.current = next;

  const open = useCallback(
    (view: View) => {
      if (sameView(view, run.current.view)) return;
      turn.current++;
      busy.current = false;
      fails.current = 0;
      run.current = startOf(view);
      setShown(s => ({...s, view, state: 'first'}));
      next();
    },
    [next],
  );

  useEffect(() => {
    if (run.current.page < 0) next();
    return () => {
      turn.current++;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [next]);

  // Something arrived: its poster gets its tick where it is, and nothing moves. Never under another screen.
  const stale = useRef(!!back);
  const reread = useCallback(() => {
    stale.current = false;
    api.shelf(kind).then(
      l => {
        const r = run.current;
        const items = arrived(r.items, l);
        if (r.page < 0 || items === r.items) return;
        r.items = items;
        defer(() => setShown(s => ({...s, items})));
      },
      () => {},
    );
  }, [kind]);
  useEffect(
    () =>
      onMessage('library_updated', () => {
        if (liveRef.current) reread();
        else stale.current = true;
      }),
    [reread],
  );
  useEffect(() => {
    if (live && stale.current) reread();
  }, [live, reread]);

  return {shown, open, next};
}
