// What Home's first screen says (src/leadWords.ts), for every kind of title that can lead.
import {leadWords} from '../../src/leadWords';
import type {HeroItem} from '../../src/api';

const at = (position: number, duration: number) => ({position, duration, updatedAt: 1}) as HeroItem['progress'];
const say = (i: Partial<HeroItem>) => leadWords(i as HeroItem);

test('an episode in the middle: which one, how long is left, Resume, and its show behind it', () => {
  expect(say({id: 'e5', showId: 's1', showTitle: 'Severance', title: 'Memory', season: 3, episode: 5, seriesKey: 's:tt11280740', progress: at(1200, 3600)})).toEqual({
    name: 'Severance', imdb: 'tt11280740', score: null, small: 'S3 E5 \u00b7 Memory', big: '40 min left', left: 2400, share: 1 / 3, act: 'Resume', opens: false, page: 'Episodes',
  });
});
test('the next episode: Play, no sun; one without a name of its own is only its number', () => {
  const w = say({id: 'e6', showId: 's1', showTitle: 'Dark', title: 'Dark', season: 1, episode: 6, upNext: true, duration: 3000, progress: at(100, 3000)});
  expect([w.small, w.big, w.share, w.act]).toEqual(['Up next \u00b7 S1 E6', '50 min', 0, 'Play']);
});
test('the next episode that is not here yet: the button leads to the title', () => {
  const w = say({id: 'stream|tt1|2|1', source: 'stream', type: 'show', imdbId: 'tt1', seriesKey: 's:tt1', title: 'Silo', season: 2, episode: 1, upNext: true});
  expect([w.act, w.opens, w.page]).toEqual(['Play', true, null]);
});
test('a film: its facts, hours and minutes; ten seconds in is not a resume', () => {
  const w = say({id: 'm1', type: 'movie', title: 'Arrival', year: 2016, rating: 7.9, genres: ['Drama', 'Mystery', 'Sci-Fi'], progress: at(5, 6960)});
  expect([w.score, w.small, w.big, w.act, w.page]).toEqual(['7.9', '2016 \u00b7 Drama \u00b7 Mystery', '1h 56m left', 'Play', 'Details']);
});
test('a suggestion that is not here, or a show: a look at its page, one button', () => {
  for (const i of [{id: 'tt2', source: 'stream' as const, type: 'movie' as const, title: 'Dune'}, {id: 's2', type: 'show' as const, title: 'Dark'}]) {
    const w = say(i);
    expect([w.act, w.page, w.big]).toEqual(['Have a look', null, '']);
  }
  // …but a film the server has a copy of plays
  expect(say({id: 'tt2', source: 'stream', inLibrary: 'm9', type: 'movie', title: 'Dune'}).act).toBe('Play');
});
