// What's new on the TV (src/screens/WhatsNew.tsx): what a press opens, once; whom Back belongs to while
// something it opened stands over it; and that the older things can be read to their end.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockBack: (() => boolean)[] = [];
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    ActivityIndicator: 'ActivityIndicator',
    TextInput: 'TextInput',
    FlatList: (p: {data: unknown[]; renderItem: (o: {item: unknown; index: number}) => unknown}) => R.createElement('FlatList', null, ...p.data.map((item, index) => p.renderItem({item, index}))),
    BackHandler: {
      addEventListener: (_e: string, fn: () => boolean) => {
        mockBack.push(fn);
        return {remove: () => mockBack.splice(mockBack.indexOf(fn), 1)};
      },
    },
  };
});
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null)}));
jest.mock('react-native-qrcode-svg', () => 'QR');
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: ({invert, children, ...p}: Record<string, unknown>) => R.createElement('Focusable', p, typeof invert === 'function' ? invert('#fff') : (children as never))};
});
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/NavRail', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/components/Night', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
const mockSection = jest.fn();
jest.mock('../../src/navSection', () => ({goSection: (...a: unknown[]) => mockSection(...a), markNewSeen: () => {}, useMe: () => ({id: 'p1'})}));
jest.mock('../../src/update', () => ({APP_VERSION: '9.9.9'}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/settle', () => ({noteMove: () => {}}));

import {NavigationContext} from '@react-navigation/native';
import {earlierFor} from '../../src/news';
import WhatsNew from '../../src/screens/WhatsNew';

const Ctx = NavigationContext as unknown as React.Context<unknown>;
const heard: Record<string, (() => void)[]> = {focus: [], blur: []};
let front = true;
const pushed: string[] = [];
const nav = {
  isFocused: () => front,
  addListener: (what: string, fn: () => void) => {
    heard[what].push(fn);
    return () => void heard[what].splice(heard[what].indexOf(fn), 1);
  },
  push: (to: string) => pushed.push(to),
};
// (the navigator says it at once)
const cover = (on: boolean) =>
  act(() => {
    front = !on;
    heard[on ? 'blur' : 'focus'].slice().forEach(f => f());
  });
let tree: TestRenderer.ReactTestRenderer;
const all = (type: string) => tree.root.findAll(n => (n.type as unknown) === type);
const button = (label: string) => all('Focusable').find(n => String(n.props.accessibilityLabel).startsWith(label))!;
const press = (label: string) => act(() => button(label).props.onPress());
// the remote's Back, as Android hands it out: the last one who asked for it first
const back = () => {
  let taken = false;
  act(() => {
    for (const fn of mockBack.slice().reverse()) if (!taken) taken = !!fn();
  });
  return taken;
};
let clock = 1e9;
beforeEach(() => {
  clock += 1e6; // (navLock.ts counts from the last page that opened)
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  front = true;
  pushed.length = mockBack.length = 0;
  mockSection.mockClear();
  act(() => {
    tree = TestRenderer.create(
      <Ctx.Provider value={nav}>
        <WhatsNew navigation={nav as never} route={{} as never} />
      </Ctx.Provider>,
    );
  });
  press('Earlier');
});
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
});

test('two quick presses open what they open once', () => {
  press('Aurora Wrapped 2026');
  press('Aurora Wrapped 2026');
  expect(pushed).toEqual(['Wrapped']);
});

test('Back closes the page that was opened from here with one press; back here it leads to the newest again', () => {
  press('Aurora Wrapped 2026');
  cover(true);
  expect(back()).toBe(false); // (not taken here: the navigator closes the page in front)
  cover(false);
  expect(button('Aurora Wrapped 2026')).toBeTruthy(); // still among the older ones
  expect(back()).toBe(true);
  expect(button('Earlier')).toBeTruthy();
});

test('the older things can be read to their end', () => {
  const long = earlierFor('tv').filter(t => t.what.length > 100);
  expect(long.length).toBeGreaterThan(0);
  for (const t of long) {
    const text = all('Text').find(n => n.children[0] === t.what)!;
    expect(text.props.numberOfLines).toBeGreaterThanOrEqual(2);
  }
});
