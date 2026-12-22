// What My List shows and in which order (src/listOrder.ts).
import type {HeroItem, ProfileState} from '../../src/api';
import type {Calendar} from '../../src/calendar';
import {finishedOf, freshShows, ordered, soonDays, soonWhat} from '../../src/listOrder';

const done = {position: 9, duration: 9, finished: true};
const film = (id: string, more: Partial<HeroItem> = {}): HeroItem => ({id, type: 'movie', title: id, imdbId: `tt-${id}`, ...more});
const show = (id: string, episodes: number, more: Partial<HeroItem> = {}) =>
  ({id, type: 'show', title: id, imdbId: `tt-${id}`, seasons: [{number: 1, episodes: Array.from({length: episodes}, (_, i) => ({id: `${id}.${i + 1}`, episode: i + 1}))}], ...more}) as HeroItem;
const state = (s: Partial<ProfileState>) => ({progress: {}, episodeProgress: {}, streamProgress: {}, ...s}) as ProfileState;
const names = (l: HeroItem[]) => l.map(i => i.title);
const added = {sort: 'added', kind: null};

test('finished: a film however it was watched, a show only when every episode here was', () => {
  const f = finishedOf(state({progress: {a: done, 's.1': done}, streamProgress: {'tt-b': done}, episodeProgress: {'tt-s:1:2': done}}));
  expect([film('a'), film('b'), film('c'), show('s', 2), show('s', 3), show('t', 1), film('n', {type: 'show'})].map(f)).toEqual([true, true, false, true, false, false, false]);
});

const entry = (id: string, more = {}) => ({key: id, kind: 'episode', type: 'show', imdbId: `tt-${id}`, title: id, out: true, what: 'New episode', detail: 'S1 E2 · Name', season: 1, episode: 2, item: film(id), ...more});
const cal = (recent: unknown[], upcoming: unknown[] = []) => ({today: '2026-12-22', recent, upcoming}) as unknown as Calendar;

test('a show with a new episode leads, the newest first; the finished ones stand at the end', () => {
  const c = cal([{day: '2026-12-10', items: [entry('old'), entry('seen')]}], [{day: '2026-12-22', items: [entry('today')]}, {day: '2026-12-24', items: [entry('later', {out: false})]}]);
  const s = state({progress: {x: done}, episodeProgress: {'tt-seen:1:2': done}});
  const fresh = freshShows(c, s);
  expect([...fresh]).toEqual([['tt-old', {day: '2026-12-10', count: 1}], ['tt-today', {day: '2026-12-22', count: 1}]]);
  const items = [film('x'), film('y'), show('seen', 9), show('old', 9), show('today', 9), film('a')];
  const r = ordered(items, added, fresh, finishedOf(s));
  expect(names(r.next)).toEqual(['today', 'old', 'y', 'seen', 'a']);
  expect(names(r.seen)).toEqual(['x']);
  expect(names(ordered(items, {sort: 'title', kind: 'movie'}, fresh, finishedOf(s)).next)).toEqual(['a', 'y']);
});

test('every new episode counts, but for the watched ones', () => {
  const episodes = [1, 2, 3].map(episode => ({season: 1, episode}));
  const c = cal([{day: '2026-12-10', items: [entry('s', {episodes})]}, {day: '2026-12-17', items: [entry('s', {episode: 4})]}]);
  expect(freshShows(c, state({episodeProgress: {'tt-s:1:1': done}})).get('tt-s')).toEqual({day: '2026-12-17', count: 3});
});

test('coming up: sixteen titles at most, in few words', () => {
  const days = soonDays(cal([], [{day: '1', label: 'Today', items: Array.from({length: 10}, (_, i) => entry(`a${i}`))}, {day: '2', label: 'Tomorrow', items: Array.from({length: 10}, (_, i) => entry(`b${i}`))}, {day: '3', label: 'Fri', items: [entry('c')]}]));
  expect(days.map(d => [d.label, d.items.length])).toEqual([['Today', 10], ['Tomorrow', 6]]);
  expect(soonWhat(days[0].items[0])).toBe('S1 E2');
  expect(soonDays(null)).toEqual([]);
});
