// Two years for the tests of Wrapped.
import type {WrappedStats} from '../../src/play/wrappedRules';

// a full one: every chapter is there
export const YEAR: WrappedStats = {
  since: '2026-01-04',
  totalSec: 136 * 3600,
  plays: 240,
  activeDays: 88,
  distinctTitles: 41,
  started: 30,
  finished: 12,
  bestStreak: 13,
  streak: {from: '2026-03-02', to: '2026-03-14'},
  nightsFrom: '2026-01-04',
  nights: Array.from({length: 88}, (_, i) => [i * 3 < 57 || i * 3 > 69 ? i * 3 : 57 + (i % 13), 30 + ((i * 37) % 200)] as [number, number]).sort((a, b) => a[0] - b[0]),
  byHour: [3, 2, 1, 0, 0, 0, 0, 1, 2, 2, 3, 4, 5, 6, 6, 8, 10, 14, 22, 30, 41, 38, 20, 9].map(v => v * 1800),
  byWeekday: [40, 12, 10, 11, 14, 30, 44].map(v => v * 3000),
  topTitles: [
    {name: 'Northern Static', sec: 45 * 3600, poster: '/art/northern.jpg'},
    {name: 'The Long Winter', sec: 22 * 3600},
    {name: 'כאן גרים בכיף', sec: 12 * 3600},
    {name: 'Paper Planets', sec: 9 * 3600},
    {name: 'A Very Long Title That Goes On And On And On Until It Wraps', sec: 6 * 3600},
  ],
  topGenres: [{name: 'Drama', sec: 60 * 3600}, {name: 'Sci-Fi', sec: 40 * 3600}, {name: 'Comedy', sec: 22 * 3600}, {name: 'Family', sec: 9 * 3600}],
  biggestDay: {day: '2026-03-08', sec: 7.5 * 3600},
  longestSession: {watchedSec: 3 * 3600 + 41 * 60, title: 'Northern Static'},
  lateNightSessions: 9,
  latestFinish: {title: 'Northern Static', hour: 3},
  rank: {rank: 3, of: 9, behindSec: 14 * 3600, aheadSec: 6 * 3600},
  binge: {title: 'Northern Static', day: '2026-03-08', episodes: 6},
  abandoned: {title: 'The Glass Orchard', watchedSec: 840, pct: 12},
};
// a first week: only the chapters that have something to say
export const TINY: WrappedStats = {totalSec: 2400, plays: 1, activeDays: 1, distinctTitles: 1, started: 1, finished: 0, bestStreak: 1, topTitles: [{name: 'Pilot', sec: 2400}], topGenres: [{name: 'Comedy', sec: 2400}]};
