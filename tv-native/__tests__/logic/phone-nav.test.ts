// The phone's five places, and what lights the ring round your face.
import type {MyDownload} from '../../src/api';
import {shareOnTheWay} from '../../src/phone/arrivals';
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
  // what people recommend: from Home's row, and from You, Watching
  expect(placeOf('home', ['Home', 'Household'])).toBe('home');
  expect(placeOf('you', ['Home', 'Settings', 'Household'])).toBe('you');
});

describe('what is on its way to you', () => {
  const job = (o: Partial<MyDownload>) => ({id: '1', mine: true, status: 'downloading', progress: 0, ...o}) as MyDownload;
  test('the ring is how far all you asked for is; nobody else’s, and not the next episode fetched ahead', () => {
    expect(shareOnTheWay([])).toBeNull();
    expect(shareOnTheWay([job({progress: 0.5}), job({progress: 0.1})])).toBeCloseTo(0.3);
    expect(shareOnTheWay([job({mine: false}), job({smart: true} as never), job({status: 'done'})])).toBeNull();
  });
});
