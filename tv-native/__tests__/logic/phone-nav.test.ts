// The phone's five places, and what lights the ring round your face.
import type {MyDownload} from '../../src/api';
import {landed, shareOnTheWay} from '../../src/phone/arrivals';
import {backOnTab, placeOf, TABS} from '../../src/phone/tabs';

jest.mock('../../src/navSection', () => ({useNewUnseen: () => false}));
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}}));
jest.mock('../../src/api', () => ({api: {}}));
jest.mock('../../src/profileScope', () => ({registerProfileCache: () => {}}));

test('Back on a place goes Home first; only Home leaves the app', () => {
  for (const t of TABS) expect(backOnTab(t)).toBe(t === 'home' ? 'leave' : 'home');
});

test('the lit place: a page that belongs somewhere lights it, a title keeps the place it was opened from', () => {
  expect(placeOf('home', ['Home'])).toBe('home');
  expect(placeOf('list', ['Home', 'Detail', 'Player'])).toBe('list');
  expect(placeOf('home', ['Home', 'Browse', 'Detail'])).toBe('browse');
  expect(placeOf('browse', ['Home', 'Calendar', 'Detail'])).toBe('list');
  expect(placeOf('home', ['Home', 'Settings', 'WhatsNew'])).toBe('you');
});

describe('what is on its way to you', () => {
  const job = (o: Partial<MyDownload>) => ({id: '1', mine: true, status: 'downloading', progress: 0, ...o}) as MyDownload;
  test('the ring is how far all you asked for is; nobody else’s, and not the next episode fetched ahead', () => {
    expect(shareOnTheWay([])).toBeNull();
    expect(shareOnTheWay([job({progress: 0.5}), job({progress: 0.1})])).toBeCloseTo(0.3);
    expect(shareOnTheWay([job({mine: false}), job({smart: true} as never), job({status: 'done'})])).toBeNull();
  });
  test('the dot: something landed since Downloads was looked at', () => {
    const now = Date.parse('2026-12-20T12:00:00Z');
    const done = job({status: 'done', libraryId: 'l', doneAt: '2026-12-20T10:00:00Z'} as never);
    expect(landed([done], 0, now)).toBe(true);
    expect(landed([done], Date.parse('2026-12-20T11:00:00Z'), now)).toBe(false);
    expect(landed([{...done, seenAt: '2026-12-20T10:30:00Z'} as never], 0, now)).toBe(false);
    expect(landed([done], 0, now + 30 * 24 * 3600e3)).toBe(false);
  });
});
