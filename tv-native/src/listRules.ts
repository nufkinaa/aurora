// What Browse and My List offer, on both apps: the categories, the sorts and the filters.
import type {HeroItem} from './api';
import type {Marks} from './watchState';

// One collator for the whole app: Hermes builds a new one inside every localeCompare, which made a
// sort of a big library take seconds on a weak TV.
let collator: Intl.Collator | undefined;
export const byTitle = (a: HeroItem, b: HeroItem) =>
  (collator ??= new Intl.Collator()).compare(a.title || '', b.title || '');

/** A title as two sources agree on it. */
export const norm = (s?: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export type Category = {
  id: string;
  label: string;
  /** The catalogue behind it. */
  catalog?: string;
  /** The downloaded library first, then the catalogue. */
  withLocal?: boolean;
  /** The downloaded library alone. */
  local?: boolean;
  /** The genres this person likes first. */
  taste?: boolean;
};
export const CATEGORIES: Category[] = [
  {id: 'all', label: 'All', catalog: 'trending', withLocal: true},
  {id: 'trending', label: 'Trending', catalog: 'trending'},
  {id: 'new', label: 'New', catalog: 'new'},
  {id: 'top', label: 'Top rated', catalog: 'top'},
  {id: 'recommended', label: 'For you', catalog: 'trending', taste: true},
  {id: 'downloaded', label: 'Downloaded', local: true},
];

// No `cmp`: the server's own order, newest addition first.
export type Sort = {id: string; label: string; cmp?: (m: (i: HeroItem) => Marks) => (a: HeroItem, b: HeroItem) => number};
export const SORTS: Sort[] = [
  {id: 'listed', label: 'Recently listed'},
  {id: 'title', label: 'A – Z', cmp: () => byTitle},
  {id: 'watched', label: 'Last watched', cmp: m => (a, b) => m(b).at - m(a).at},
  {id: 'added', label: 'Added to server', cmp: () => (a, b) => (b.addedAt || 0) - (a.addedAt || 0)},
  {id: 'year', label: 'Newest', cmp: () => (a, b) => (b.year || 0) - (a.year || 0)},
  {id: 'rating', label: 'Top rated', cmp: () => (a, b) => (b.rating || 0) - (a.rating || 0)},
  {id: 'duration', label: 'Longest', cmp: () => (a, b) => (b.duration || 0) - (a.duration || 0)},
];

// One at a time within a group; pressing the lit one clears it.
export type Filter = {group: string; id: string; label: string; keep: (i: HeroItem, m: Marks) => boolean};
export const FILTERS: Filter[] = [
  {group: 'status', id: 'unwatched', label: 'Unwatched', keep: (_i, m) => !m.started},
  {group: 'status', id: 'started', label: 'In progress', keep: (_i, m) => m.started && !m.finished},
  {group: 'status', id: 'watched', label: 'Watched', keep: (_i, m) => m.finished},
  {group: 'kind', id: 'movie', label: 'Films', keep: i => i.type !== 'show'},
  {group: 'kind', id: 'show', label: 'Series', keep: i => i.type === 'show'},
  {group: 'where', id: 'owned', label: 'Downloaded', keep: i => i.source !== 'stream'},
  {group: 'where', id: 'stream', label: 'Streamable', keep: i => i.source === 'stream'},
];
