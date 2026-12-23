// What Movies and Shows show, and in which order (the website's screens/browse.js): what is popular
// leads, and titles that are here are woven in among it, so there is always something that plays at
// once. Made for a library of ten thousand titles: what is here is put in order once, and a page of the
// catalogue then costs only itself. Pure.
import type {HeroItem, ProfileState} from './api';

export type Kind = 'movie' | 'show';
// 'added': what came here last, of one genre (without a genre that is the word ADDED).
export type Order = 'popular' | 'foryou' | 'added' | 'new' | 'top';
export type View = {
  // one of the words over the page: a genre, ADDED, or '' for all
  word: string;
  order: Order;
  unseen: boolean;
  here: boolean;
};
export const PLAIN: View = {word: '', order: 'popular', unseen: false, here: false};
// "Recently added", a word beside the genres: what came here last.
export const ADDED = '+added';
export const ORDERS: {id: Order; label: string}[] = [
  {id: 'popular', label: 'Popular'},
  {id: 'foryou', label: 'For you'},
  {id: 'new', label: 'Newest'},
  {id: 'top', label: 'Top rated'},
];
export const sameView = (a: View, b: View) => a.word === b.word && a.order === b.order && a.unseen === b.unseen && a.here === b.here;
export const genreOf = (v: View) => (v.word === ADDED ? '' : v.word);
export const byAdded = (v: View) => v.word === ADDED || v.order === 'added';
// Only what is here: nothing to ask the catalogue for.
export const hereOnly = (v: View) => v.here || byAdded(v);
export const catalogueOf = (v: View) => (v.order === 'new' || v.order === 'top' ? v.order : 'trending');
/** What the panel has set, in words. */
export const saysOf = (v: View) =>
  [v.word !== ADDED && v.order !== 'popular' && (v.order === 'added' ? 'Recently added' : ORDERS.find(o => o.id === v.order)!.label), v.unseen && 'Not watched yet', v.here && 'On this server'].filter(Boolean).join(', ');

type Wanted = (i: HeroItem) => boolean;
/** Has this person seen it? A film watched to the end; a show, once an episode of it was. */
export function seenBy(s: ProfileState | null): Wanted {
  const films = new Set<string>();
  const shows = new Set<string>();
  for (const [id, p] of Object.entries(s?.progress || {})) if (p.finished) films.add(id.replace(/^stream\|/, ''));
  for (const [id, p] of Object.entries(s?.streamProgress || {})) if (p.finished) films.add(id);
  for (const [key, p] of Object.entries(s?.episodeProgress || {})) if (p.finished) shows.add(key.slice(0, key.indexOf(':')));
  return i => (i.type === 'show' ? shows.has(i.imdbId!) : films.has(i.id) || films.has(i.imdbId!));
}

/** The genres "For you" leans on: the ones this person chose, else the ones the library has most of. */
export function tasteOf(liked: string[] | undefined, here: HeroItem[]): Set<string> {
  if (liked?.length) return new Set(liked);
  const n = new Map<string, number>();
  for (const i of here) for (const g of i.genres || []) n.set(g, (n.get(g) || 0) + 1);
  return new Set([...n].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([g]) => g));
}

const latest = (a: HeroItem, b: HeroItem) => (b.addedAt || 0) - (a.addedAt || 0);
const LOCAL: Record<Order, (a: HeroItem, b: HeroItem) => number> = {
  popular: latest,
  foryou: latest,
  added: latest,
  new: (a, b) => (b.year || 0) - (a.year || 0) || latest(a, b),
  top: (a, b) => (b.rating || 0) - (a.rating || 0),
};
// After this many popular titles, one that is here.
const WEAVE = 5;
const keyOf = (i: HeroItem) => (i.source === 'stream' ? i.imdbId! : i.id);

export type Shelf = {
  /** Everything here that fits, in order. */
  local: HeroItem[];
  /** The next page of the catalogue, as the posters to add. `last`: there is no other page. */
  add: (page: HeroItem[], last: boolean) => HeroItem[];
  /** The first `n` of what is here, before the catalogue has said anything: its pages go on from there.
   *  (Newest and Top rated keep the catalogue's order: nothing of ours can stand before it.) */
  begin: (n: number) => HeroItem[];
};

export function shelfFor(view: View, here: HeroItem[], seen: Wanted, taste: Set<string>): Shelf {
  const genre = genreOf(view);
  const liked: Wanted = i => (i.genres || []).some(g => taste.has(g));
  const byId = new Map<string, HeroItem>();
  const byImdb = new Map<string, HeroItem>();
  for (const i of here) {
    byId.set(i.id, i);
    if (i.imdbId) byImdb.set(i.imdbId, i);
  }
  let local = here.filter(i => (!genre || (i.genres || []).includes(genre)) && (!view.unseen || !seen(i))).sort(view.word === ADDED ? latest : LOCAL[view.order]);
  if (view.order === 'foryou' && view.word !== ADDED) local = [...local.filter(liked), ...local.filter(i => !liked(i))];

  const taken = new Set<string>();
  let since = 0;
  let next = 0;
  const weave = view.order === 'popular' || view.order === 'foryou';
  const own = (m: HeroItem) => (m.inLibrary && byId.get(String(m.inLibrary))) || byImdb.get(m.imdbId!) || null;
  const into = (out: HeroItem[]) => (i: HeroItem) => {
    const k = keyOf(i);
    if (taken.has(k)) return false;
    taken.add(k);
    out.push(i);
    return true;
  };
  return {
    local,
    begin: n => {
      const out: HeroItem[] = [];
      if (weave) for (const push = into(out); next < local.length && out.length < n; next++) push(local[next]);
      return out;
    },
    add: (page, last) => {
      const out: HeroItem[] = [];
      const push = into(out);
      let found = page.filter(m => m.imdbId).map(m => own(m) || ({...m, source: 'stream'} as HeroItem));
      if (view.unseen) found = found.filter(i => !seen(i));
      if (view.order === 'foryou') found = [...found.filter(liked), ...found.filter(i => !liked(i))];
      for (const i of found) {
        if (push(i)) since++;
        if (weave && since >= WEAVE) {
          since = 0;
          while (next < local.length && !push(local[next++]));
        }
      }
      // (the catalogue is over: whatever is here and has not come up)
      if (last) for (; next < local.length; next++) push(local[next]);
      return out;
    },
  };
}

/** The library changed while its posters are on screen: what arrived gets its own copy where it stands. */
export function arrived(shown: HeroItem[], here: HeroItem[]): HeroItem[] {
  const byImdb = new Map<string, HeroItem>();
  for (const i of here) if (i.imdbId) byImdb.set(i.imdbId, i);
  let n = 0;
  const out = shown.map(i => {
    const own = i.source === 'stream' ? byImdb.get(i.imdbId!) : null;
    if (own) n++;
    return own || i;
  });
  return n ? out : shown;
}
