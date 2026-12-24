// What a title says of itself where it stands large on Home, and in Continue Watching (src/leadWords.ts).
import {copyOf, goingWords, imdbOf, pickWords, playsAtOnce} from '../../src/leadWords';
import type {HeroItem} from '../../src/api';

const at = (position: number, duration: number) => ({position, duration, updatedAt: 1}) as HeroItem['progress'];
const item = (i: Partial<HeroItem>) => i as HeroItem;

test('a suggestion: why, what it is, what it is about', () => {
  const film = {id: 'm1', type: 'movie' as const, title: 'Arrival', year: 2016, rating: 7.9, duration: 6960, genres: ['Drama', 'Mystery'], synopsis: 'Ships.', why: 'You keep coming back to first contact'};
  expect(pickWords(item(film))).toEqual({name: 'Arrival', why: 'You keep coming back to first contact', score: '7.9', facts: ['2016', '1h 56m', 'Drama'], story: 'Ships.'});
  expect(pickWords(item({id: 's1', type: 'show', title: 'Dark', duration: 3000, genres: ['Crime']})).facts).toEqual(['Show', 'Crime']);
});
test('what it is about, as a browser shows it: one space, and no signs of HTML', () => {
  const about = (synopsis: string) => pickWords(item({id: 's3', type: 'show', title: 'Vincenzo', synopsis})).story;
  expect(about('its own medicine  with a side of justice.')).toBe('its own medicine with a side of justice.');
  expect(about('Josh O&apos;Connor')).toBe("Josh O'Connor");
  expect(about('שלום  עולם')).toBe('שלום עולם');
});
test('an older server gives no reason: nothing is said in its place', () => {
  expect(pickWords(item({id: 'm2', type: 'movie', title: 'Dune'}))).toEqual({name: 'Dune', why: null, score: null, facts: [], story: null});
});
test('Play: a film that is here starts; the rest open their page', () => {
  expect(copyOf(item({id: 'm1', type: 'movie', source: 'downloaded'}))).toBe('m1');
  expect(copyOf(item({id: 'tt2', type: 'movie', source: 'stream', inLibrary: 'm9'}))).toBe('m9');
  for (const i of [{id: 'tt2', type: 'movie', source: 'stream'}, {id: 's2', type: 'show', source: 'downloaded'}, {id: 'torrent|a|1', type: 'movie'}] as Partial<HeroItem>[]) expect(copyOf(item(i))).toBeNull();
  expect([{id: 's2', type: 'show'}, {id: 'stream|tt1|2|1', source: 'stream', type: 'show', season: 2, episode: 1}, {id: 'e5', showId: 's1', season: 3, episode: 5}, {id: 'torrent|a|1', source: 'stream', type: 'movie'}].map(i => playsAtOnce(item(i as Partial<HeroItem>)))).toEqual([false, false, true, true]);
});
test('an episode in the middle: which one, its name, how long is left', () => {
  const e = item({id: 'e5', showId: 's1', showTitle: 'Severance', title: 'Memory', season: 3, episode: 5, seriesKey: 's:tt11280740', progress: at(1200, 3600)});
  expect(goingWords(e)).toEqual({number: 'S3 E5', called: 'Memory', much: '40 min left', left: 2400, share: 1 / 3});
  expect(imdbOf(e)).toBe('tt11280740');
});
test('the next episode; one without a name of its own is only its number; ten seconds in is not begun', () => {
  expect(goingWords(item({id: 'e6', showId: 's1', showTitle: 'Dark', title: 'Dark', season: 1, episode: 6, upNext: true, duration: 3000, progress: at(100, 3000)}))).toEqual({number: 'S1 E6', called: null, much: 'Up next', left: 3000, share: null});
  expect(goingWords(item({id: 'm1', type: 'movie', title: 'Arrival', progress: at(5, 6960)}))).toEqual({number: null, called: null, much: null, left: 0, share: null});
});
