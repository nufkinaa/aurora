// The phone's five places, the title Home opens on, and what lights the ring round your face.
import type {Home, MyDownload} from '../../src/api';
import {landed, shareOnTheWay} from '../../src/phone/arrivals';
import {CONTINUE, openOn} from '../../src/phone/homeLead';
import {backOnTab, placeOf, TABS} from '../../src/phone/tabs';
import {itemKey} from '../../src/homeMerge';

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

const film = (id: string) => ({id, title: id, type: 'movie', source: 'downloaded'}) as never;
const home = (watching: string[], picks: string[] = [], other: string[] = ['x']) =>
  ({hero: picks.map(film), rows: [{id: CONTINUE, title: 'Continue', items: watching.map(film)}, {id: 'new', title: 'New', items: other.map(film)}]}) as unknown as Home;

describe('the title Home opens on', () => {
  test('the newest thing you are watching, and the row below is the rest of them', () => {
    const o = openOn(home(['a', 'b'], ['p']));
    expect(o.lead?.id).toBe('a');
    expect(o.pick).toBeNull();
    expect(o.rows[0].items.map(i => i.id)).toEqual(['b']);
  });
  test('one thing only: no empty row for the others', () => {
    expect(openOn(home(['a'])).rows.map(r => r.id)).toEqual(['new']);
  });
  test('watching nothing: the first pick; nothing at all: neither', () => {
    expect(openOn(home([], ['p', 'q'])).pick?.id).toBe('p');
    expect(openOn(home([]))).toMatchObject({lead: null, pick: null});
  });
  test('the one on show stays while it is still there', () => {
    const b = itemKey(film('b'));
    expect(openOn(home(['a', 'b']), b).lead?.id).toBe('b');
    expect(openOn(home(['a']), b).lead?.id).toBe('a');
  });
  test('it has gone on to a pick: the row below holds everything you are watching', () => {
    const o = openOn(home(['a', 'b'], ['p', 'q']), null, {to: itemKey(film('q'))});
    expect(o).toMatchObject({lead: null, pick: {id: 'q'}, own: {id: 'a'}});
    expect(o.rows[0]).toMatchObject({title: 'Continue', items: [{id: 'a'}, {id: 'b'}]});
    // and back; or the pick is not offered any more
    for (const to of [null, 'gone']) expect(openOn(home(['a', 'b'], ['p', 'q']), null, {to})).toMatchObject({lead: {id: 'a'}, pick: null});
  });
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
