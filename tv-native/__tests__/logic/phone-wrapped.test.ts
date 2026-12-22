// The phone's Wrapped: what stands on the page of numbers and on the picture, for a full year and a small one.
import {phoneLook, tvLook, edgeAt, boxOf} from '../../src/play/wrapped/look';
import {cardOf, partsOf} from '../../src/phone/play/yearWords';
import type {WrappedStats} from '../../src/play/wrappedRules';

const small = {since: '2026-12-01T20:00:00Z', totalSec: 1500, plays: 1, activeDays: 1, topTitles: [{name: 'Arrival', poster: null, sec: 1500}], topGenres: [], byHour: Array(24).fill(0).map((_, h) => (h === 21 ? 1500 : 0)), byWeekday: [0, 0, 1500, 0, 0, 0, 0]} as unknown as WrappedStats;
const full = {
  ...small, totalSec: 90 * 3600, plays: 80, activeDays: 40, bestStreak: 5, streak: {from: '2026-11-01', to: '2026-11-05'}, lateNightSessions: 1,
  rank: {rank: 1, of: 4, aheadSec: 3600, behindSec: null},
  byDevice: [{name: 'TV', sec: 300}, {name: 'Mobile', sec: 100}], topGenres: [{name: 'Drama', sec: 10}, {name: 'Comedy', sec: 5}],
} as unknown as WrappedStats;

test('one sitting is a year too: no empty part, nothing about places or streaks', () => {
  const parts = partsOf({w: small, name: '', kids: false});
  expect(parts.map(p => p.id)).toEqual(['time', 'most', 'when', 'you', 'said']);
  expect(parts[0].facts!.map(f => f.label)).toEqual(['Watched', 'Sittings', 'Nights']);
  const card = cardOf({w: small, name: '', kids: false}, 2026);
  expect(card).toMatchObject({who: 'My 2026', value: '25', unit: 'minutes watched', top: {name: 'Arrival', line: '25 minutes'}});
});

test('the devices add up, and one night after midnight is one time', () => {
  const when = partsOf({w: full, name: 'Dana', kids: false}).find(p => p.id === 'when')!.facts!;
  expect(when).toEqual(expect.arrayContaining([{label: 'On a TV', value: '75%'}, {label: 'On a phone', value: '25%'}, {label: 'Started after midnight', value: '1 time'}]));
});

test('a child gets stars, not awards, and no place on the board', () => {
  expect(cardOf({w: full, name: 'Dana', kids: false}, 2026).top!.line).toBe('25 minutes · 1st of 4 on this Aurora');
  expect(cardOf({w: full, name: 'Dana', kids: true}, 2026).top!.line).toBe('25 minutes');
  const parts = partsOf({w: full, name: 'Dana', kids: true});
  expect(parts.find(p => p.id === 'said')!.title).toBe('Well done');
  expect(parts[0].facts!.some(f => f.label === 'On this Aurora')).toBe(false);
});

test('on every screen the words stay above the planet and the posters fit', () => {
  const looks = [tvLook(960, 540), phoneLook(390, 844, 47, 24), phoneLook(360, 640, 24, 0), phoneLook(844, 390, 24, 24), phoneLook(640, 360, 0, 0), phoneLook(800, 1280, 24, 24)];
  for (const l of looks) {
    for (const id of ['opening', 'top', 'podium']) {
      const b = boxOf(l, id);
      expect(b.height).toBeGreaterThan(60);
      expect(b.top + b.height).toBeLessThanOrEqual(l.crest);
      expect(b.left + b.right).toBeLessThan(l.width - 180);
    }
    expect(l.stand.top * 1.5).toBeLessThan(l.crest);
    expect(l.stand.x - l.stand.off - l.stand.side / 2).toBeGreaterThanOrEqual(0);
    expect(edgeAt(l, l.width / 2)).toBe(l.crest);
  }
});
