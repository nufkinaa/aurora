// My List as its page reads it (src/useMyList.ts), for the TV and the phone; and "is it on My List?".
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Any = Record<string, unknown>;
const mockList = jest.fn();
const mockHas = jest.fn();
const mockState = jest.fn();
const mockDays = jest.fn();
const mockApp: {say: (s: string) => void} = {say: () => {}};
jest.mock('react-native', () => ({
  AppState: {
    addEventListener: (_: string, fn: (s: string) => void) => {
      mockApp.say = fn;
      return {remove: () => (mockApp.say = () => {})};
    },
  },
}));
jest.mock('../../src/api', () => ({
  LIST_ADDED: 'Added',
  api: {
    myList: (...a: unknown[]) => mockList(...a),
    watchlist: (...a: unknown[]) => mockList(...a),
    onMyList: (...a: unknown[]) => mockHas(...a),
    state: (...a: unknown[]) => mockState(...a),
    toggleWatchlist: async () => ({}),
  },
}));
jest.mock('../../src/calendar', () => ({loadComingUp: (...a: unknown[]) => mockDays(...a)}));
jest.mock('../../src/householdLive', () => ({onHouseholdChanged: () => () => {}}));
jest.mock('../../src/toast', () => ({showToast: () => {}}));

import type {HeroItem} from '../../src/api';
import {onMyList, setMyList} from '../../src/myList';
import {clearProfileCaches} from '../../src/profileScope';
import {useListed} from '../../src/useListed';
import {lotsOf, useMyList, warmMyList} from '../../src/useMyList';

const film = (id: string, over: Any = {}) => ({id, type: 'movie', title: id, imdbId: `tt${id.length}${id.charCodeAt(0)}`, ...over}) as unknown as HeroItem;
const later = <T,>(ms: number, v: T) => new Promise<T>(ok => setTimeout(() => ok(v), ms));
const days = (name: string) => ({name, today: '2026-01-01', recent: [], upcoming: []});

type Hook = ReturnType<typeof useMyList>;
let l: Hook;
let r: TestRenderer.ReactTestRenderer | null = null;
const Probe = ({who}: {who: string}) => {
  l = useMyList(who, true);
  return null;
};
const pass = (t: number) => act(async () => void (await jest.advanceTimersByTimeAsync(t)));
const enter = async (who = 'ann') => {
  await act(async () => {
    r = TestRenderer.create(<Probe who={who} />);
  });
  await pass(10);
};
const leave = async () => {
  await act(async () => r?.unmount());
  r = null;
};
const names = () => l.data && l.data.items.map(i => i.id);

beforeEach(() => {
  jest.useFakeTimers();
  mockList.mockReset().mockResolvedValue({items: [film('a'), film('b')]});
  mockHas.mockReset().mockResolvedValue({on: false});
  mockState.mockReset().mockResolvedValue({progress: {}});
  mockDays.mockReset().mockResolvedValue(null);
  clearProfileCaches();
});
afterEach(async () => {
  await leave();
  jest.useRealTimers();
});

test('what was read for the last person is not shown to the next one', async () => {
  mockList.mockReturnValue(later(1000, {items: [film('a')]}));
  await enter('ann');
  clearProfileCaches(); // another person is chosen
  await pass(1500);
  await leave();
  mockList.mockReturnValue(later(1000, {items: [film('z')]}));
  await enter('bob');
  expect(names()).toBe(null);
  await pass(1500);
  expect(names()).toEqual(['z']);
});

test('nor are their days of "Coming up"', async () => {
  mockDays.mockReturnValue(later(5000, days('ann')));
  await enter('ann');
  await pass(2500);
  await leave();
  clearProfileCaches();
  mockDays.mockReturnValue(later(9000, days('bob')));
  await enter('bob');
  await pass(4000); // ann's come in
  await act(async () => void (await l.read()));
  expect(l.data!.cal).toBe(null);
  await pass(9000);
  await act(async () => void (await l.read()));
  expect((l.data!.cal as unknown as Any).name).toBe('bob');
});

test('what was taken off while the list was being read stays off', async () => {
  await enter();
  mockList.mockReturnValue(later(1000, {items: [film('a'), film('b')]}));
  await act(async () => void l.read());
  await pass(300);
  mockList.mockReturnValue(later(200, {items: [film('b')]}));
  await act(async () => void (await setMyList('ann', film('a'), false)));
  expect(names()).toEqual(['b']);
  await pass(800); // the read from before it answers
  expect(names()).toEqual(['b']);
  await pass(1000);
  expect(names()).toEqual(['b']);
});

test('a watched film stays with the watched when how far each is cannot be read', async () => {
  mockState.mockResolvedValue({progress: {a: {position: 90, duration: 100, finished: true}, b: {position: 50, duration: 100}}});
  await enter();
  const lots = () => {
    const {next, seen} = lotsOf(l.data!, l.view);
    return [next.map(i => [i.id, i.progress?.position]), seen.map(i => i.id)];
  };
  expect(lots()).toEqual([[['b', 50]], ['a']]);
  mockState.mockRejectedValue(new Error('no line'));
  await act(async () => void (await l.read()));
  expect(lots()).toEqual([[['b', 50]], ['a']]);
});

test('a film that was begun and is not here any more says how far it is', async () => {
  const gone = film('disc:tt77', {imdbId: 'tt77', source: 'stream'});
  mockList.mockResolvedValue({items: [gone, film('b')]});
  mockState.mockResolvedValue({progress: {b: {position: 50, duration: 100}}, streamProgress: {tt77: {position: 30, duration: 100}}});
  await enter();
  expect(lotsOf(l.data!, l.view).next.map(i => i.progress?.position)).toEqual([30, 50]);
});

test('the days of "Coming up" that came before a slow list are shown with it', async () => {
  mockDays.mockReturnValue(later(2500, days('ann')));
  mockList.mockReturnValue(later(3000, {items: [film('a')]}));
  await enter();
  await pass(3100);
  expect(l.data!.cal).not.toBe(null);
});

test('back with nothing watched since, the page is the same; with something, it is not', async () => {
  const state = () => ({progress: {b: {position: 50, duration: 100, updatedAt: 1}}, episodeProgress: {}, streamProgress: {}, ratings: {}});
  mockList.mockImplementation(async () => ({items: [film('a'), film('b')]}));
  mockState.mockImplementation(async () => state());
  await enter();
  const {data} = l;
  await act(async () => void (await l.read()));
  expect(l.data).toBe(data);
  mockState.mockImplementation(async () => ({...state(), progress: {b: {position: 60, duration: 100, updatedAt: 2}}}));
  await act(async () => void (await l.read()));
  expect(l.data).not.toBe(data);
});

test('is it on the list: the server says yes or no; an older one sends the list', async () => {
  mockHas.mockResolvedValue({on: true});
  expect(await onMyList('ann', film('a'))).toBe(true);
  expect(mockHas.mock.calls[0]).toEqual(['ann', 'a', film('a').imdbId]);
  await onMyList('ann', {id: 'e1', showId: 's1', type: 'movie', title: 'x'});
  expect(mockHas.mock.calls[1]).toEqual(['ann', 's1', '']);
  mockHas.mockResolvedValue({items: [film('b')]});
  expect([await onMyList('ann', film('a')), await onMyList('ann', film('b')), await onMyList('ann', film('other', {imdbId: film('b').imdbId}))]).toEqual([false, true, true]);
});

test('the best match of a search, pressed before it is known whether it is on the list', async () => {
  let s!: ReturnType<typeof useListed>;
  const lead = film('a');
  const Lead = () => {
    s = useListed('ann', lead);
    return null;
  };
  mockHas.mockReturnValue(later(2000, {on: false}));
  mockList.mockReturnValue(later(2000, {items: []}));
  await act(async () => {
    r = TestRenderer.create(<Lead />);
  });
  await act(async () => void (await s.toggle()));
  expect(s.listed).toBe(true);
  await pass(3000); // the answer from before the press
  expect(s.listed).toBe(true);
});

test('a show put on the list, or taken off it, comes into "Coming up" or leaves it with the next look', async () => {
  const cal = () => (l.data!.cal as unknown as Any)?.name;
  mockDays.mockImplementation(() => later(500, days('without')));
  await enter();
  await pass(600);
  expect(cal()).toBe('without');
  await leave();
  mockDays.mockImplementation(() => later(500, days('with')));
  await setMyList('ann', film('new'), true); // from its own page
  await enter();
  await pass(600);
  expect(cal()).toBe('with');
  const asked = mockDays.mock.calls.length;
  await act(async () => void (await l.read())); // nothing changed since: the days stand
  expect(mockDays.mock.calls.length).toBe(asked);
});

test('days that were on their way when the list changed are not kept', async () => {
  mockDays.mockImplementation(() => later(5000, days('without')));
  await enter();
  await pass(3000);
  await act(async () => void (await setMyList('ann', film('new'), true)));
  await pass(3000); // the ones from before it come in
  await leave();
  mockDays.mockImplementation(() => later(500, days('with')));
  await enter();
  await pass(600);
  await act(async () => void (await l.read()));
  expect((l.data!.cal as unknown as Any).name).toBe('with');
});

test('the first look of a new day waits for the days again', async () => {
  jest.setSystemTime(new Date(2026, 0, 1, 23, 0));
  mockDays.mockImplementation(async () => days('thursday'));
  await enter();
  await leave();
  jest.setSystemTime(new Date(2026, 0, 2, 19, 0));
  mockDays.mockImplementation(() => later(500, days('friday')));
  await enter();
  await pass(600);
  expect((l.data!.cal as unknown as Any).name).toBe('friday');
});

test('the app comes back to the front: the list is read again', async () => {
  await enter();
  mockList.mockResolvedValue({items: [film('c'), film('a'), film('b')]}); // put there on a phone
  await act(async () => mockApp.say('background'));
  await pass(50);
  expect(names()).toEqual(['a', 'b']);
  await act(async () => mockApp.say('active'));
  await pass(50);
  expect(names()).toEqual(['c', 'a', 'b']);
});

test('a page made ahead of the press gets what the menu reads behind it', async () => {
  await enter();
  await leave();
  let ahead!: Hook;
  const Ahead = () => {
    ahead = useMyList('ann', false);
    return null;
  };
  await act(async () => void (r = TestRenderer.create(<Ahead />)));
  expect(ahead.data!.items.map(i => i.id)).toEqual(['a', 'b']);
  mockList.mockResolvedValue({items: [film('c'), film('a'), film('b')]}); // put there on a phone
  await act(async () => void (await warmMyList('ann')));
  expect(ahead.data!.items.map(i => i.id)).toEqual(['c', 'a', 'b']);
});
