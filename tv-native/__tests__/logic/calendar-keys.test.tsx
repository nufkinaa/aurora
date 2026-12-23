// The TV's calendar with the real focus.ts: a month is turned, and the next press only moves the focus.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Props = Record<string, any>;
const mockKeys = new Set<{current: (e: object) => void}>();
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  const useTVEventHandler = (fn: (e: object) => void) => {
    const now = R.useRef(fn);
    now.current = fn;
    R.useEffect(() => (mockKeys.add(now), () => void mockKeys.delete(now)), []);
  };
  return {...jest.requireActual('./rn-stub.js'), ScrollView: 'ScrollView', useTVEventHandler};
});
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null)}));
const mockNodes = new Map<string, {requestTVFocus: () => void}>();
jest.mock('../../src/components/Focusable', () => ({
  __esModule: true,
  default: (p: Props) => {
    const R = jest.requireActual('react');
    const me = R.useRef(null);
    const now = R.useRef(p);
    now.current = p;
    if (!me.current) me.current = {requestTVFocus: () => (jest.requireActual('../../src/focus').noteFocus(me.current, !!now.current.edgeLeft), now.current.onFocusChange(true))};
    mockNodes.set(p.accessibilityLabel.slice(0, 10), me.current);
    R.useImperativeHandle(p.ref, () => me.current, []);
    return null;
  },
}));
function mockNone() {
  return {__esModule: true, default: () => null, Empty: () => null, ErrorState: () => null};
}
jest.mock('../../src/components/Btn', () => mockNone());
jest.mock('../../src/components/TitleLine', () => mockNone());
jest.mock('../../src/components/NavRail', () => mockNone());
jest.mock('../../src/components/Icon', () => mockNone());
jest.mock('../../src/components/Page', () => mockNone());
jest.mock('../../src/components/Skeleton', () => mockNone());
jest.mock('../../src/components/States', () => mockNone());
jest.mock('../../src/api', () => ({artSrc: () => ({src: null})}));
const mockCalendar = () => {
  const byDay: Props = {};
  for (let t = Date.UTC(2026, 10, 1); t < Date.UTC(2027, 0, 1); t += 86400000) byDay[new Date(t).toISOString().slice(0, 10)] = {label: new Date(t).toISOString().slice(0, 10), date: null, items: []};
  const month = (key: string, name: string, last: number) => ({key, month: name, year: '2026', first: `${key}-01`, last: `${key}-${last}`});
  return {today: '2026-11-09', counts: {titles: 4}, empty: {pending: null}, grid: {weekStart: 1, weekdays: Array(7).fill({short: 'M'}), months: [month('2026-11', 'November', 30), month('2026-12', 'December', 31)], byDay}};
};
jest.mock('../../src/calendar', () => ({...jest.requireActual('../../src/calendar'), loadCalendar: async () => mockCalendar()}));
jest.mock('../../src/realtime', () => ({onMessage: () => () => {}}));
jest.mock('../../src/openItem', () => ({openItem: () => {}}));
jest.mock('../../src/playFrom', () => ({playEntry: () => {}}));
jest.mock('../../src/navSection', () => ({goSection: () => {}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));

import {atLeftEdge, noteKey, pressMovedFocus} from '../../src/focus';
import Calendar from '../../src/screens/Calendar';

// (its second word that the focus is about to move came when the day had it already, and stood for the next
// press: LEFT to the first day of the week opened the menu as the key came up)
test('LEFT after another month goes one day, and does not open the menu', async () => {
  jest.useFakeTimers();
  const later = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Calendar navigation={{isFocused: () => true} as never} route={{} as never} />)));
  act(() => mockNodes.get('2026-11-10')!.requestTVFocus());
  await later(300);
  act(() => mockKeys.forEach(k => k.current({eventType: 'fastForward', eventKeyAction: 1})));
  await later(200);
  // (the key goes down and the focus with it; it comes up later)
  act(() => mockNodes.get('2026-12-07')!.requestTVFocus());
  await later(150);
  noteKey({eventType: 'left', eventKeyAction: 1});
  expect([atLeftEdge(), pressMovedFocus(120)]).toEqual([true, true]);
  act(() => tree.unmount());
  jest.useRealTimers();
});
