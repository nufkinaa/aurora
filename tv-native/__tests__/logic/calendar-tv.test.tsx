// The TV's calendar (src/screens/Calendar.tsx), the way the remote drives it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), ScrollView: 'ScrollView'}));
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('../../src/components/Focusable', () => mockHost('Focusable'));
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
const mockDrawn: string[] = [];
let mockMade = 0;
jest.mock('../../src/components/TitleLine', () => {
  const Line = mockHost('TitleLine').default;
  const {useState} = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => (useState(() => mockMade++), mockDrawn.push(p.title as string), Line(p))};
});
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/Icon', () => mockHost('Icon'));
jest.mock('../../src/components/Page', () => mockHost('PageHead'));
jest.mock('../../src/components/Skeleton', () => mockHost('Skeleton'));
jest.mock('../../src/components/States', () => ({Empty: mockHost('Empty').default, ErrorState: mockHost('ErrorState').default}));
jest.mock('../../src/api', () => ({artSrc: () => ({src: null})}));
const mockLoad = jest.fn();
jest.mock('../../src/calendar', () => ({...jest.requireActual('../../src/calendar'), loadCalendar: (...a: unknown[]) => mockLoad(...a)}));
const mockOpen = jest.fn();
const mockPlay = jest.fn();
jest.mock('../../src/openItem', () => ({openItem: (...a: unknown[]) => mockOpen(...a)}));
jest.mock('../../src/playFrom', () => ({playEntry: (...a: unknown[]) => mockPlay(...a)}));
jest.mock('../../src/navSection', () => ({goSection: jest.fn()}));
const mockKeys: {fn?: (evt: {eventType: string}) => void} = {};
jest.mock('../../src/focus', () => ({
  noteOwnFocusMove: () => {},
  useFocusFallback: () => {},
  useIsLive: () => true,
  useTVKeys: (fn: (evt: {eventType: string}) => void) => {
    mockKeys.fn = fn;
  },
}));
const mockSocket: Record<string, () => void> = {};
jest.mock('../../src/realtime', () => ({onMessage: (type: string, fn: () => void) => ((mockSocket[type] = fn), () => {})}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));

import CalendarScreen from '../../src/screens/Calendar';
import type {CalendarEntry} from '../../src/calendar';
import {clearProfileCaches} from '../../src/profileScope';

const entry = (key: string, day: string, over: Partial<CalendarEntry> = {}) =>
  ({key, day, kind: 'episode', type: 'show', imdbId: key, title: key, what: 'New episode', detail: 'S2 E5 · The Long Night', season: 2, episode: 5, state: 'none', canSave: false, play: null, item: {id: `disc:${key}`, type: 'show', title: key}, ...over}) as unknown as CalendarEntry;
const HERE = entry('Here', '2026-11-09', {state: 'have', play: {id: 'ep25', showId: 's', season: 2, episode: 5}});
const AWAY = entry('Away', '2026-11-12', {canSave: true});
const LATER = entry('Later', '2026-12-03', {state: 'waiting'});
const calendar = (entries: CalendarEntry[], titles = 4, today = '2026-11-09') => {
  const byDay: Record<string, {label: string; date: string | null; items: CalendarEntry[]}> = {};
  for (let t = Date.parse('2026-11-01T00:00:00Z'); t <= Date.parse('2027-01-31T00:00:00Z'); t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    byDay[d] = {label: d, date: null, items: entries.filter(e => e.day === d)};
  }
  const month = (key: string, name: string, last: number) => ({key, month: name, year: key.slice(0, 4), first: `${key}-01`, last: `${key}-${last}`});
  return {
    today,
    counts: {titles},
    empty: {pending: null},
    grid: {weekStart: 1, weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(short => ({short})), months: [month('2026-11', 'November', 30), month('2026-12', 'December', 31), month('2027-01', 'January', 31)], byDay},
  };
};

const mockFocus = jest.fn();
const mockScroll = jest.fn();
let r: TestRenderer.ReactTestRenderer;
const by = (id: string) => r.root.findAll(n => typeof n.type === 'string' && n.props.uiId === id);
const day = (d: string) => by('calendar.day').find(n => n.props.accessibilityLabel.startsWith(d))!;
const titles = () => by('calendar.open').map(n => n.props.title);
const head = () => r.root.findByType('PageHead' as never).props;
const nav = {push: jest.fn(), isFocused: () => true};
const mount = async (cal: unknown = calendar([HERE, AWAY, LATER])) => {
  if (cal instanceof Error) mockLoad.mockRejectedValue(cal);
  else mockLoad.mockResolvedValue(cal);
  await act(async () => {
    r = TestRenderer.create(<CalendarScreen navigation={nav as never} route={{key: 'c', name: 'Calendar'} as never} />, {
      createNodeMock: el => ({scrollTo: mockScroll, requestTVFocus: () => mockFocus((el.type as unknown) === 'TitleLine' ? titles()[0] : (el.props as {accessibilityLabel?: string}).accessibilityLabel)}), // (only the first title is asked for it)
    });
  });
};
const later = (ms: number) => act(async () => jest.advanceTimersByTime(ms));
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});
afterEach(() => {
  act(() => r.unmount());
  clearProfileCaches();
  jest.useRealTimers();
});

test('it opens on today, with what comes that day and after it', async () => {
  await mount();
  expect(head().title).toBe('November');
  expect(day('2026-11-09').props.hasTVPreferredFocus).toBe(true);
  expect(titles()).toEqual(['Here', 'Away', 'Later']);
  expect(by('calendar.open').map(n => n.props.sub)).toEqual(['New episode', 'New episode', 'Asked for']);
  expect(by('calendar.today')).toHaveLength(0);
});

test('the day under the focus is the chosen one, once the remote rests; OK goes into its titles', async () => {
  await mount();
  act(() => day('2026-11-10').props.onFocusChange(true));
  act(() => day('2026-11-11').props.onFocusChange(true));
  await later(60);
  expect(titles()).toHaveLength(3);
  await later(60);
  expect(titles()).toEqual(['Away', 'Later']);
  act(() => day('2026-11-12').props.onPress());
  await later(1);
  expect(mockFocus).toHaveBeenLastCalledWith('Away');
});

test('Play plays that line; OK opens its title', async () => {
  await mount();
  expect(by('calendar.play')).toHaveLength(2);
  act(() => by('calendar.play')[0].props.onPress());
  expect(mockPlay.mock.calls[0][2]).toMatchObject({play: {id: 'ep25'}});
  act(() => by('calendar.open')[1].props.onPress());
  expect(mockOpen).toHaveBeenCalledWith(nav, AWAY.item);
});

test('another month opens on its first day with something, and the focus goes with it only from a day', async () => {
  await mount();
  act(() => by('calendar.month')[1].props.onPress());
  expect(head().title).toBe('December');
  expect(titles()).toEqual(['Later']);
  expect(mockFocus).not.toHaveBeenCalled();
  act(() => day('2026-12-03').props.onFocusChange(true));
  act(() => mockKeys.fn!({eventType: 'fastForward'}));
  expect([head().title, head().fact]).toEqual(['January', '2027']);
  await later(200);
  expect(mockFocus).toHaveBeenCalledWith(expect.stringMatching(/^2027-01-03/));
  act(() => mockKeys.fn!({eventType: 'fastForward'})); // (the last one)
  expect(head().title).toBe('January');
  act(() => by('calendar.today')[0].props.onPress());
  expect(head().title).toBe('November');
});

test('"Today" goes away with the press: today has the focus then, also from another day of this month', async () => {
  await mount();
  act(() => by('calendar.month')[1].props.onPress());
  act(() => by('calendar.today')[0].props.onPress());
  await later(200);
  expect(mockFocus).toHaveBeenLastCalledWith(expect.stringMatching(/^2026-11-09/));
  mockFocus.mockClear();
  act(() => day('2026-11-20').props.onPress());
  await later(1);
  act(() => by('calendar.today')[0].props.onPress());
  await later(200);
  expect(mockFocus).toHaveBeenLastCalledWith(expect.stringMatching(/^2026-11-09/));
});

test('nothing to wait for, and no answer', async () => {
  await mount(calendar([], 0));
  expect(r.root.findByType('Empty' as never).props.message).toBe('Nothing to wait for yet');
  act(() => r.unmount());
  await mount(new Error('x'));
  mockLoad.mockResolvedValue(calendar([HERE]));
  await act(async () => r.root.findByType('ErrorState' as never).props.onAction());
  expect(titles()).toEqual(['Here']);
});

test('a television that slept over midnight wakes on the new day', async () => {
  await mount();
  expect(day('2026-11-09').props.hasTVPreferredFocus).toBe(true);
  mockLoad.mockResolvedValue(calendar([HERE, AWAY, LATER], 4, '2026-11-12'));
  await act(async () => mockSocket.welcome());
  expect(day('2026-11-12').props.hasTVPreferredFocus).toBe(true);
  expect(titles()).toEqual(['Away', 'Later']);
});

test('dates that are still being looked up come by themselves, and nobody asks once there is nothing new', async () => {
  const looking = {...calendar([]), pending: 12, empty: {pending: 'Still looking up the dates of 12 titles'}};
  await mount(looking);
  expect(titles()).toEqual([]);
  mockLoad.mockResolvedValue({...looking, ...calendar([HERE, AWAY]), pending: 4});
  await later(8000);
  expect(titles()).toEqual(['Here', 'Away']);
  await later(8000);
  expect(mockLoad).toHaveBeenCalledTimes(3);
  await later(60000);
  expect(mockLoad).toHaveBeenCalledTimes(3);
});

test('opened again it is where it was left, but only on the same day', async () => {
  await mount();
  act(() => day('2026-11-11').props.onFocusChange(true));
  await later(120);
  act(() => r.unmount());
  await mount();
  expect(day('2026-11-11').props.hasTVPreferredFocus).toBe(true);
  act(() => r.unmount());
  await mount(calendar([HERE, AWAY, LATER], 4, '2026-11-12'));
  expect(day('2026-11-12').props.hasTVPreferredFocus).toBe(true);
});

test('from day to day the lines on the right stay, and RIGHT goes to the first of them', async () => {
  await mount();
  const guide = () => r.root.findAll(n => (n.type as unknown) === 'TVFocusGuideView')[1].props;
  const made = mockMade;
  const goes = () => guide().destinations.length;
  expect(goes()).toBe(1);
  act(() => by('calendar.open')[1].props.onFocusChange(true)); // (it was left from there: it comes back there)
  expect(goes()).toBe(0);
  act(() => day('2026-11-10').props.onFocusChange(true));
  await later(120);
  expect(titles()).toEqual(['Away', 'Later']);
  expect(mockMade).toBe(made);
  expect(mockScroll).toHaveBeenLastCalledWith({y: 0, animated: false});
  expect(goes()).toBe(1);
  act(() => day('2026-11-09').props.onFocusChange(true));
  await later(120);
  expect(goes()).toBe(1);
  expect(mockFocus).not.toHaveBeenCalled();
});

test('DOWN and at once RIGHT: the titles are those of the day one was on, and the focus is on the first', async () => {
  await mount();
  act(() => day('2026-11-10').props.onFocusChange(true));
  act(() => by('calendar.open')[1].props.onFocusChange(true));
  await later(1);
  expect(titles()).toEqual(['Away', 'Later']);
  expect(mockFocus).toHaveBeenLastCalledWith('Away');
  await later(300);
  expect(mockFocus).toHaveBeenCalledTimes(1);
});

test('opened again the same day it is there before the answer, and an answer with nothing new draws nothing', async () => {
  jest.setSystemTime(new Date(2026, 10, 9, 20));
  await mount();
  act(() => r.unmount());
  mockDrawn.length = 0;
  let answer: (cal: unknown) => void = () => {};
  mockLoad.mockImplementation(() => new Promise(ok => (answer = ok)));
  const open = () =>
    act(async () => {
      r = TestRenderer.create(<CalendarScreen navigation={nav as never} route={{key: 'c', name: 'Calendar'} as never} />);
    });
  await open();
  expect(titles()).toEqual(['Here', 'Away', 'Later']);
  mockDrawn.length = 0;
  await act(async () => answer(JSON.parse(JSON.stringify(calendar([HERE, AWAY, LATER])))));
  expect(mockDrawn).toEqual([]);
  await act(async () => void mockSocket.welcome());
  await act(async () => answer(calendar([HERE, {...AWAY, state: 'waiting', canSave: false}, LATER])));
  expect(by('calendar.open').map(n => n.props.sub)).toEqual(['New episode', 'Asked for', 'Asked for']);
  // (the next day it is asked for first: yesterday's is no use)
  act(() => r.unmount());
  jest.setSystemTime(new Date(2026, 10, 10, 20));
  await open();
  expect(titles()).toEqual([]);
});
