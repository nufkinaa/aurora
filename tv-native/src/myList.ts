// My List, as every screen of the TV app asks and changes it. An episode stands for its show.
import {api, HeroItem, StreamRef} from './api';
import {registerProfileCache} from './profileScope';

type Listed = Pick<HeroItem, 'id' | 'type' | 'title'> & Partial<HeroItem>;
const isEpisode = (i: Listed) => !!i.showId && i.type !== 'show';
const here = (i: Listed) => !!i.id && i.source !== 'stream' && !/^(torrent\||tt\d)/.test(String(i.id));

/** Something My List can hold. */
export const listable = (i: Listed) => !i.cta && (here(i) || /^tt\d/.test(String(i.imdbId || i.id || '')));

export const onMyList = async (profileId: string, i: Listed): Promise<boolean> => {
  const id = (isEpisode(i) ? i.showId : i.id) || '';
  const imdb = i.imdbId || (/^tt\d/.test(String(i.id)) ? i.id : '');
  const w = await api.onMyList(profileId, id, imdb);
  return w.on ?? (w.items || []).some(x => (!!x.id && x.id === id) || (!!imdb && x.imdbId === imdb));
};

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

const pressed = new Map<string, boolean>(); // put there or taken off on this device, by title
registerProfileCache('myList', () => pressed.clear());
const titleOf = (i: Listed) => {
  const id = isEpisode(i) ? i.showId! : i.id;
  return {...i, id, imdbId: i.imdbId || id};
};
/** Is it there, without asking: by what was pressed here, else by the list read last (null: none was). */
export const onMyListKept = (i: Listed, list: Listed[] | null): boolean | null =>
  pressed.get(titleOf(i).imdbId) ?? (list ? list.some(x => sameTitle(x, titleOf(i))) : null);

export const setMyList = async (profileId: string, i: Listed, on: boolean) => {
  const r = await send(profileId, i, on);
  pressed.set(titleOf(i).imdbId, on);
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
