// The posters of Movies and Shows as they come: the catalogue page by page, what is here woven in
// (browse.ts). The list only ever grows at its end, so nothing under the focus moves; another genre or
// order replaces it once its first page is here.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, HeroItem, ProfileState} from './api';
import {arrived, catalogueOf, genreOf, hereOnly, Kind, PLAIN, sameView, seenBy, Shelf, shelfFor, tasteOf, View} from './browse';
import {useIsLive} from './focus';
import {onHouseholdChanged} from './householdLive';
import {defer} from './motion';
import {registerProfileCache} from './profileScope';
import {onMessage} from './realtime';

// A failed read is asked again by itself after these waits; then it waits for "Try again".
const BACKOFF = [3000, 8000, 20000];
// The first posters wait this long for what is here; after that it is woven in from the next page on.
const LIBRARY_WAIT = 700;
// The catalogue has not answered after this long: the page begins with what is here, and goes on with its
// posters when they come. (Its server reads it from far away the first time: 15 s of empty tiles, measured.)
const CATALOGUE_WAIT = 1000;
const FIRST_HERE = 18;
const KEPT_FOR = 60 * 60 * 1000;
// Two rows of posters. When less of a page fits (Children mode, "Not watched yet"), the next one is read too.
const ENOUGH = 14;
// This many pages in a row with nothing new are the end (Children mode can take all of a page out).
const EMPTY = 4;

// `met`: what the catalogue has sent of it; `empty`: pages in a row that brought nothing new
type Run = {view: View; shelf: Shelf | null; items: HeroItem[]; page: number; over: boolean; at: number; met: Set<string>; empty: number};
const startOf = (view: View): Run => ({view, shelf: null, items: [], page: -1, over: false, at: Date.now(), met: new Set(), empty: 0});
export type Shown = {
  view: View;
  items: HeroItem[];
  // 'first': nothing of this view is here yet (`items` are the last view's, or none)
  state: 'first' | 'ready' | 'more' | 'failed';
};

// Where you were, for this visit: another page and back lands on the same genre and order.
const kept = new Map<Kind, Run>();
let turnOf = 0; // counts the profiles that were here
registerProfileCache('useBrowse', () => {
  kept.clear();
  turnOf++;
});
const still = (kind: Kind) => {
  const last = kept.get(kind);
  return last && Date.now() - last.at < KEPT_FOR ? last : null;
};

type Mine = () => Promise<ProfileState | null>;
const shelfOf = async (view: View, l: HeroItem[], mine: Mine) => {
  const s = view.unseen || view.order === 'foryou' ? await mine() : null;
  return shelfFor(view, l, seenBy(s), tasteOf(s?.likedGenres, l));
};
// The next posters of a run, woven in. (An answer is `null` when the run was left meanwhile.)
async function readOn(r: Run, kind: Kind, mine: Mine, left: () => boolean, begun?: () => void): Promise<boolean | null> {
  const {view} = r;
  const library = api.shelf(kind);
  const shelf = (l: HeroItem[]) => shelfOf(view, l, mine);
  try {
    if (hereOnly(view)) {
      const {local} = await shelf(await library);
      if (left()) return null;
      r.items = local;
      r.over = true;
    } else {
      const asked = api.catalog({type: kind, category: catalogueOf(view), genre: genreOf(view) || null, page: r.page + 1});
      const slow = nothing(CATALOGUE_WAIT);
      if (begun && r.page < 0 && !r.shelf && !(await Promise.race([asked, slow]))) {
        const l = await Promise.race([library.catch(() => null), asked.then(() => null)]);
        const on = l && (await shelf(l));
        if (left()) return null;
        const here = on ? on.begin(FIRST_HERE) : [];
        if (on && here.length) {
          r.shelf = on;
          r.items = here;
          begun();
        }
      }
      const page = await asked;
      if (page.failed) throw new Error('not given');
      let on = r.shelf;
      if (!on) {
        const all = library.catch(() => null);
        const l = await (page.items?.length ? Promise.race([all, nothing(LIBRARY_WAIT)]) : all);
        on = await shelf(l || []);
        if (l) r.shelf = on;
      }
      if (left()) return null;
      const fresh = (page.items || []).filter(i => i.imdbId && !r.met.has(i.imdbId) && r.met.add(i.imdbId));
      r.empty = fresh.length ? 0 : r.empty + 1;
      // (and not before what is here has come in too)
      r.over = (!page.hasMore && !!r.shelf) || r.empty >= EMPTY;
      r.items = append(r.items, on.add(fresh, r.over));
    }
    r.page++;
    kept.set(kind, r);
    return true;
  } catch {
    // the catalogue is out of reach: what is here can be seen all the same
    if (!hereOnly(view) && (r.page < 0 || !r.items.length)) {
      const l = r.shelf ? null : await library.catch(() => null);
      if (l) r.shelf = await shelf(l);
      if (r.shelf) r.items = append(r.items, r.shelf.add([], true));
    }
    return left() ? null : false;
  }
}

const nothing = (ms: number) => new Promise<null>(r => setTimeout(() => r(null), ms));
/** The page's first posters before it is opened, for a remote that is about to: what it shows then, or null. */
export async function warmBrowse(kind: Kind): Promise<HeroItem[] | null> {
  const last = still(kind);
  if (last) return last.items;
  const who = turnOf;
  const r = startOf(PLAIN);
  return (await readOn(r, kind, async () => null, () => who !== turnOf || !!still(kind))) ? r.items : still(kind)?.items || null;
}
const append = (have: HeroItem[], more: HeroItem[]) => {
  const ids = new Set(have.map(i => i.imdbId || i.id));
  return [...have, ...more.filter(i => !ids.has(i.imdbId || i.id))];
};

export function useBrowse(kind: Kind, profileId: string) {
  const [back] = useState(() => still(kind));
  const run = useRef<Run>(back || startOf(PLAIN));
  const [shown, setShown] = useState<Shown>({view: run.current.view, items: run.current.items, state: back && (back.items.length || back.over) ? 'ready' : 'first'});
  const live = useIsLive();
  const liveRef = useRef(live);
  liveRef.current = live;
  const turn = useRef(0);
  const busy = useRef(false);
  const fails = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const mine = useRef<Promise<ProfileState | null> | null>(null);
  const history = useCallback(() => (mine.current ??= api.state(profileId).catch(() => (mine.current = null))), [profileId]);
  // (under another screen a film may be watched, and one is marked as watched from the menu over this one)
  useEffect(() => {
    if (!live) mine.current = null;
  }, [live]);
  useEffect(() => onHouseholdChanged(() => (mine.current = null)), []);

  const next = useCallback(async () => {
    const r = run.current;
    if (busy.current || r.over) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    busy.current = true;
    const my = turn.current;
    const who = turnOf;
    const old = () => my !== turn.current || who !== turnOf;
    const {view} = r;
    const enough = r.items.length + ENOUGH;
    for (let more = true; more; ) {
      const first = r.page < 0 || !r.items.length;
      if (!first) defer(() => setShown(s => (s.state === 'more' ? s : {...s, state: 'more'})));
      const well = await readOn(r, kind, history, old, () => setShown({view, items: r.items, state: 'more'}));
      if (well === null) return;
      if (!well) break;
      fails.current = 0;
      more = !r.over && r.items.length < enough;
      busy.current = more;
      const now: Shown = {view, items: r.items, state: more ? 'more' : 'ready'};
      if (!first) defer(() => setShown(now));
      else if (r.items.length || !more) setShown(now);
      if (!more) return;
    }
    busy.current = false;
    setShown({view, items: r.items, state: 'failed'});
    const after = BACKOFF[fails.current++];
    const again = () => {
      if (liveRef.current) nextRef.current();
      else timer.current = setTimeout(again, 2000);
    };
    if (after) timer.current = setTimeout(again, after);
  }, [kind, history]);
  const nextRef = useRef(next);
  nextRef.current = next;

  const open = useCallback(
    (view: View) => {
      const r = run.current;
      if (sameView(view, r.view) && !(r.over && !r.items.length)) return; // (nothing there: "Look again")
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
    if (run.current.items.length < ENOUGH) next();
    return () => {
      turn.current++;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [next]);

  // Something arrived: it changes where it is, and nothing moves. Never under another screen. Only for
  // somebody who comes back to the page is the wall itself put right (`anew`): "Recently added" and "On this
  // server" are what is here now, and "Not watched yet" is without what was watched since.
  const stale = useRef(false);
  const reread = useCallback(
    async (anew = false) => {
      stale.current = false;
      const r = run.current;
      const {view} = r;
      try {
        const l = await api.shelf(kind);
        const own = anew && hereOnly(view) ? (await shelfOf(view, l, history)).local : null;
        const seen = anew && !own && view.unseen ? seenBy(await history()) : null;
        if (r !== run.current || r.page < 0) return;
        const items = own || arrived(seen ? r.items.filter(i => !seen(i)) : r.items, l);
        if (items.length === r.items.length && items.every((x, n) => x.id === r.items[n].id)) return;
        r.items = items;
        defer(() => setShown(s => ({...s, items})));
      } catch {}
    },
    [kind, history],
  );
  useEffect(() => {
    if (back) reread(true);
  }, [back, reread]);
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
