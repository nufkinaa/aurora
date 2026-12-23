// Wrapped season (src/wrappedSeason.ts): the Home shortcut on the TV and the phone goes at
// midnight between 2026 and 2027 in Israel — one moment, kept in one place, read by both.
import React from 'react';
import {AppState} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
import {useWrappedShortcut, WRAPPED_SHORTCUT_ENDS, wrappedShortcutLeft, wrappedShortcutOn} from '../../src/wrappedSeason';

test('the end is 2027-01-01 00:00 in Asia/Jerusalem', () => {
  expect(WRAPPED_SHORTCUT_ENDS).toBe('2026-12-31T22:00:00Z');
  const end = new Date(WRAPPED_SHORTCUT_ENDS);
  const inIsrael = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23'}).format(end);
  expect(inIsrael).toBe('01/01/2027, 00:00:00');
});

test('shown until the last second of 2026 there, gone from the first of 2027', () => {
  const end = Date.parse(WRAPPED_SHORTCUT_ENDS);
  expect(wrappedShortcutOn(Date.parse('2026-12-02T20:00:00Z'))).toBe(true);
  expect(wrappedShortcutOn(end - 1)).toBe(true);
  expect(wrappedShortcutOn(end)).toBe(false);
  expect(wrappedShortcutOn(end + 1)).toBe(false);
  expect(wrappedShortcutOn(Date.parse('2027-06-01T00:00:00Z'))).toBe(false);
  expect(wrappedShortcutOn(NaN)).toBe(false);
  expect(wrappedShortcutLeft(end - 5000)).toBe(5000);
  expect(wrappedShortcutLeft(end + 5000)).toBe(0);
});

describe('a Home that is never left', () => {
  const end = Date.parse(WRAPPED_SHORTCUT_ENDS);
  let on: boolean;
  let tree: TestRenderer.ReactTestRenderer;
  const Probe = () => ((on = useWrappedShortcut()), null);
  let changed: ((s: string) => void)[];
  beforeEach(() => {
    changed = [];
    jest.useFakeTimers({now: end - 3 * 3600_000});
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_e: string, fn: (s: string) => void) => (changed.push(fn), {remove: () => {}})) as never);
    act(() => void (tree = TestRenderer.create(React.createElement(Probe))));
  });
  afterEach(() => {
    act(() => tree.unmount());
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('lets it go at midnight', () => {
    act(() => jest.advanceTimersByTime(3 * 3600_000 - 1000));
    expect(on).toBe(true);
    act(() => jest.advanceTimersByTime(2000));
    expect(on).toBe(false);
  });

  // (Android's timers count the time the box is awake: put to sleep at nine in the evening and
  // woken the next day, the old one still had three hours to go)
  test('and as soon as a box wakes up that slept through midnight', () => {
    jest.setSystemTime(end + 9 * 3600_000);
    act(() => changed.forEach(f => f('active')));
    expect(on).toBe(false);
  });
});
