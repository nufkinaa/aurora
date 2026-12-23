// My List, as every screen of the TV app asks and changes it. An episode stands for its show.
import {api, HeroItem, StreamRef} from './api';

type Listed = Pick<HeroItem, 'id' | 'type' | 'title'> & Partial<HeroItem>;
const isEpisode = (i: Listed) => !!i.showId && i.type !== 'show';
const here = (i: Listed) => !!i.id && i.source !== 'stream' && !/^(torrent\||tt\d)/.test(String(i.id));

/** Something My List can hold. */
export const listable = (i: Listed) => !i.cta && (here(i) || /^tt\d/.test(String(i.imdbId || i.id || '')));

const holds = (items: Listed[], i: Listed) => {
  const id = isEpisode(i) ? i.showId : i.id;
  const imdb = i.imdbId || (/^tt\d/.test(String(i.id)) ? i.id : null);
  return items.some(x => (!!x.id && x.id === id) || (!!imdb && x.imdbId === imdb));
};
let kept: {who: string; items: Listed[]} | null = null;
export const onMyList = async (profileId: string, i: Listed): Promise<boolean> => {
  const items = (await api.watchlist(profileId)).items || [];
  kept = {who: profileId, items};
  return holds(items, i);
};
/** The same by what was read last, without asking (null: not read yet). */
export const onMyListKept = (profileId: string, i: Listed): boolean | null => (kept?.who === profileId ? holds(kept.items, i) : null);

// Who shows the list hears of a change made anywhere (the hold menu over it).
type Changed = (i: Listed, on: boolean) => void;
const changedFns = new Set<Changed>();
export const onListChanged = (fn: Changed) => {
  changedFns.add(fn);
  return () => {
    changedFns.delete(fn);
  };
};
export const sameTitle = (a: Listed, b: Listed) => (!!a.id && a.id === b.id) || (!!a.imdbId && a.imdbId === b.imdbId);

export const setMyList = async (profileId: string, i: Listed, on: boolean) => {
  const r = await send(profileId, i, on);
  if (kept?.who === profileId) kept.items = [...kept.items.filter(x => !holds([x], i)), ...(on ? [isEpisode(i) ? {...i, id: i.showId!, type: 'show' as const} : i] : [])];
  for (const fn of [...changedFns]) fn(i, on);
  return r;
};
const send = (profileId: string, i: Listed, on: boolean) => {
  if (isEpisode(i)) return api.toggleWatchlist(profileId, i.showId!, on);
  if (here(i)) return api.toggleWatchlist(profileId, i.id, on);
  const ref: StreamRef = {
    imdbId: i.imdbId || i.id,
    type: i.type || 'movie',
    title: i.title,
    poster: i.cover || i.poster || undefined,
    year: i.year,
    genres: i.genres,
    rating: i.rating ?? undefined,
  };
  return api.toggleWatchlist(profileId, ref, on);
};
