// The page of what is on this phone (src/phone/offline/pageRules.ts): what is kept of a title beside its
// copies, when it is asked for again, and what that makes with no server.
import type {DiscoverMeta, Item} from '../../src/api';
import {againAfter, cardsHere, copyHere, Kept, placeHere, stateHere, stillsOf, titleHere, titlesOf, wantsPage, wordsOf} from '../../src/phone/offline/pageRules';
import type {Saved} from '../../src/phone/offline/store';

const copy = (over: Partial<Saved>): Saved => ({id: 'f1', profileId: 'p1', title: 'Arrival', duration: 6000, quality: '720', sizeBytes: 1e9, file: '/x/f1.mp4', subs: [], state: 'done', pct: 1, at: 1, ...over});
const ep = (episode: number, over: Partial<Saved> = {}) => copy({id: `s1e${episode}`, title: `Episode ${episode}`, showId: 'silo', showTitle: 'Silo', season: 1, episode, duration: 3000, ...over});
const meta: DiscoverMeta = {
  id: 'tt1', type: 'show', title: 'Silo', synopsis: 'Deep down.', genres: ['Drama'], poster: 'https://x/poster', backdrop: 'https://x/back', trailers: ['abc'], cast: ['Somebody'],
  seasons: [
    {number: 1, episodes: [1, 2, 3].map(episode => ({season: 1, episode, title: `Part ${episode}`, overview: 'x'.repeat(900), thumbnail: `https://x/1x${episode}`, released: '2023-05-05T00:00:00Z'}))},
    {number: 2, episodes: [{season: 2, episode: 1, title: 'Later', overview: 'y', thumbnail: 'https://x/2x1', released: '2024-05-05T00:00:00Z'}]},
  ],
};
const lib = {id: 'silo', type: 'show', title: 'Silo', year: 2023, rating: 8.1, videoUrl: '/v', seasons: [], cover: '/img/c'} as unknown as Item;
const people = [{name: 'Rebecca', role: 'Juliette', photo: 'https://x/r', id: 'tmdb:1'}, {name: 'Tim', photo: null}];
const kept = (copies: Saved[], pics: Record<string, string> = {}): Kept => ({...wordsOf(lib, meta, 'tt1', people, copies), pics});
const here = (copies: Saved[], k: Kept | null, want: {season: number; episode: number} | null = null) => {
  const {t} = titleHere(copies, k);
  const state = stateHere(copies, null);
  const place = placeHere(t, state, want);
  return {t, state, place, cards: (n: number) => cardsHere(t, state, t.seasons.find(s => s.number === n)!, place, copies).map(c => [c.ep.episode, c.sub, c.away])};
};

test('when a page is asked for: none yet, one that lacks something, a new copy, two weeks later; not for one that did not come', () => {
  const now = 1e12;
  const whole = {whole: now - 1000, has: ['f1']};
  expect(wantsPage(undefined, [copy({state: 'saving'})], now)).toBe(true);
  expect(wantsPage({has: ['f1']}, [copy({})], now)).toBe(true);
  expect(wantsPage(whole, [copy({})], now)).toBe(false);
  expect(wantsPage(whole, [copy({}), copy({id: 'f2'})], now)).toBe(true);
  expect(wantsPage({...whole, whole: now - 15 * 86400e3}, [copy({})], now)).toBe(true);
  expect(wantsPage(undefined, [copy({state: 'failed'})], now)).toBe(false);
  expect([1, 2, 3, 4, 9].map(againAfter)).toEqual([15e3, 60e3, 600e3, 3600e3, 3600e3]);
  expect([...titlesOf([copy({}), ep(1), ep(2)]).keys()]).toEqual(['f1', 'silo']);
});

test('only what the page uses is written down: no trailer, a story as long as a menu shows, stories and pictures of the seasons that are here', () => {
  const w = wordsOf(lib, meta, 'tt1', people, [ep(2)]);
  expect(w.lib).toEqual({title: 'Silo', year: 2023, rating: 8.1});
  expect(w.meta).not.toHaveProperty('trailers');
  expect(w.meta).not.toHaveProperty('poster');
  expect(w.meta!.seasons![0].episodes[0].overview!.length).toBeLessThan(410);
  expect(w.meta!.seasons![1].episodes[0]).toEqual({season: 2, episode: 1, title: 'Later', released: '2024-05-05T00:00:00Z'});
  expect(w.people).toEqual([{name: 'Rebecca', role: 'Juliette', photo: 'https://x/r'}, {name: 'Tim'}]);
  // (one with thousands of episodes: only the seasons that are here, or the phone could not read it back)
  const many = {...meta, seasons: [...meta.seasons!, {number: 3, episodes: Array.from({length: 9000}, (_, i) => ({season: 3, episode: i + 1, title: `Number ${i} of a very long show, with a name`, released: '2024-05-05T00:00:00Z'}))}]};
  expect(wordsOf(lib, many, 'tt1', [], [ep(2)]).meta!.seasons!.map(s => s.number)).toEqual([1]);
});

test("the episodes' pictures: the copies' first, with a frame of the file when the catalogue has none; then the others of those seasons", () => {
  const all = stillsOf(kept([ep(2), ep(9)]), [ep(9), ep(2)]);
  expect(all.map(x => x.of)).toEqual(['1x2', '1x9', '1x1', '1x3']);
  expect(all[0].from).toEqual(['https://x/1x2', '/img/frame/s1e2?t=360']);
  expect(all[1].from).toEqual(['/img/frame/s1e9?t=360']);
});

test('a film: its story, its people, its pictures from the phone; begun, it goes on', () => {
  const film: DiscoverMeta = {id: 'tt2', type: 'movie', title: 'Arrival', synopsis: 'They come.', genres: ['Drama'], runtime: '116 min'};
  const c = copy({position: 1200, positionAt: 5, coverFile: '/x/c.jpg'});
  const k: Kept = {...wordsOf(null, film, 'tt2', people, [c]), pics: {large: '/x/l.jpg', 'https://x/r': '/x/r.jpg'}};
  const {t, people: who, name} = titleHere([c], k);
  expect(t).toMatchObject({name: 'Arrival', story: 'They come.', isShow: false, backdrop: 'file:///x/l.jpg', poster: 'file:///x/c.jpg', length: 6000, imdbId: 'tt2'});
  expect(who[0].photo).toBe('file:///x/r.jpg');
  expect(name).toBeNull(); // (its large picture came and this did not: it has none, and is typed at once)
  const {place} = here([c], k);
  expect(place).toMatchObject({resume: true, minutes: 80, share: 0.2});
  expect(copyHere([c], null)).toBe(c);
  // still coming in: a page, and nothing to play
  expect(titleHere([copy({state: 'saving', pct: 0.4})], k).t).toMatchObject({lib: null, name: 'Arrival', story: 'They come.'});
  expect(copyHere([copy({state: 'saving'})], null)).toBeNull();
});

test('a show: every season as it is, and only what is here plays', () => {
  const copies = [ep(3), ep(1, {position: 2990, finishedAt: 5}), ep(2, {state: 'saving', pct: 0.4, file: null})];
  const h = here(copies, kept(copies, {'1x3': '/x/3.jpg'}));
  expect(h.t.seasons.map(s => s.episodes.length)).toEqual([3, 1]);
  expect(h.t.seasons[0].episodes[2].still).toBe('file:///x/3.jpg');
  expect(h.cards(1)).toEqual([[1, 'Watched, on this device', false], [2, 'Downloading, 40%', true], [3, '50 min, on this device', false]]);
  expect(h.cards(2)).toEqual([[1, 'Not on this device', true]]);
  expect(h.place.ep).toMatchObject({season: 1, episode: 3}); // (the one after the last one seen is not here: the next that is)
});

test('the episode its poster stood for is what Play means, until it is seen', () => {
  const two = [ep(1), ep(3)];
  expect(here(two, kept(two), {season: 1, episode: 3}).place.ep!.episode).toBe(3);
  const seen = [ep(1), ep(3, {finishedAt: 5})];
  expect(here(seen, kept(seen), {season: 1, episode: 3}).place.ep!.episode).toBe(1);
});

test('nothing kept yet: the best page there is from the copies; an episode the catalogue does not know has its place', () => {
  const h = here([ep(1), ep(2, {title: 'Holston'})], null);
  expect(h.t).toMatchObject({name: 'Silo', isShow: true, story: '', backdrop: null});
  expect(h.t.seasons[0].episodes.map(e => [e.name, !!e.local])).toEqual([[null, true], ['Holston', true]]);
  const c = [ep(9)];
  const with9 = titleHere(c, kept(c, {'1x9': '/x/9.jpg'})).t.seasons[0].episodes;
  expect(with9.map(e => e.episode)).toEqual([1, 2, 3, 9]);
  expect(with9[3].still).toBe('file:///x/9.jpg');
});
