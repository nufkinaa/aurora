// The phone's calendar (src/phone/screens/Calendar.tsx) on another day than the one it was left on.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), ScrollView: 'ScrollView'}));
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('../../src/phone/ui/Bone', () => mockHost('Bone'));
jest.mock('../../src/phone/ui/Btn', () => ({...mockHost('Btn'), IconBtn: mockHost('IconBtn').default}));
jest.mock('../../src/phone/ui/CalendarGrid', () => mockHost('Grid'));
jest.mock('../../src/phone/ui/Dock', () => ({useDockSpace: () => 0}));
jest.mock('../../src/phone/ui/Empty', () => mockHost('Empty'));
jest.mock('../../src/phone/ui/Head', () => mockHost('Head'));
jest.mock('../../src/phone/ui/TitleLine', () => mockHost('TitleLine'));
jest.mock('../../src/phone/ui/Top', () => ({...mockHost('Top'), useTop: () => ({})}));
jest.mock('../../src/phone/nav', () => ({usePNav: () => ({push: () => {}})}));
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));
jest.mock('../../src/openItem', () => ({openItem: () => {}}));
jest.mock('../../src/overlay', () => ({openPeek: () => {}}));
jest.mock('../../src/playFrom', () => ({playEntry: () => {}}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/usage', () => ({track: () => {}}));
const mockHears: Record<string, () => void> = {};
jest.mock('../../src/realtime', () => ({
  onMessage: (type: string, fn: () => void) => {
    mockHears[type] = fn;
    return () => delete mockHears[type];
  },
}));
const mockLoad = jest.fn();
jest.mock('../../src/calendar', () => ({...jest.requireActual('../../src/calendar'), loadCalendar: () => mockLoad()}));

import CalendarScreen from '../../src/phone/screens/Calendar';

const on = (today: string) => {
  const byDay: Record<string, unknown> = {};
  for (let t = Date.parse('2026-12-01T00:00:00Z'); t <= Date.parse('2027-01-31T00:00:00Z'); t += 86400000) byDay[new Date(t).toISOString().slice(0, 10)] = {label: '', date: null, items: []};
  const month = (key: string) => ({key, month: key, year: key.slice(0, 4), first: `${key}-01`, last: `${key}-31`});
  return {today, counts: {titles: 3}, empty: {pending: null}, grid: {weekStart: 1, weekdays: [], months: [month('2026-12'), month('2027-01')], byDay}};
};
let tree: TestRenderer.ReactTestRenderer;
const open = () => act(async () => void (tree = TestRenderer.create(<CalendarScreen />)));
const shows = () => tree.root.findByType('Grid' as never).props as {pick: string; month: string; cal: {today: string}; onDay: (d: string) => void};

test('the chosen day is kept while the day is the same; on another day it opens on today', async () => {
  mockLoad.mockResolvedValue(on('2026-12-31'));
  await open();
  await act(async () => shows().onDay('2026-12-29'));
  await act(async () => tree.unmount());
  await open();
  expect(shows().pick).toBe('2026-12-29');
  await act(async () => tree.unmount());
  mockLoad.mockResolvedValue(on('2027-01-01'));
  await open();
  expect([shows().pick, shows().month]).toEqual(['2027-01-01', '2027-01']);
});

test('left open over the night: it is read again when the phone is back', async () => {
  mockLoad.mockResolvedValue(on('2027-01-02'));
  await act(async () => mockHears.welcome());
  expect([shows().cal.today, shows().pick]).toEqual(['2027-01-02', '2027-01-02']);
});
