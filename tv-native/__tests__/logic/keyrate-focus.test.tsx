// What a key means (src/focus.ts pressMovedFocus) to the nav rail's LEFT rule and Home's UP rule,
// as the events really arrive: JS hears a D-pad key when it comes UP (a tap as `left`; a hold as
// `longLeft` down once and `longLeft` up at the release), and before that as it goes DOWN when it
// found nowhere to go (MainActivity.arrowIsStuck); focus moves come from the native engine. A held key is
// paced by KeyRepeatGate.kt: one move every ~66.7 ms, none after the release.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Evt = {eventType: string; eventKeyAction?: number};
let mockHandler: ((e: Evt) => void) | null = null;
jest.mock('react-native', () => ({
  useTVEventHandler: (h: (e: Evt) => void) => {
    mockHandler = h;
  },
}));
jest.mock('@react-navigation/native', () => ({NavigationContext: require('react').createContext(null)}));
jest.mock('../../src/settle', () => ({noteMove: () => {}}));

import {atLeftEdge, noteFocus, pressMovedFocus, useTVKeys} from '../../src/focus';

/** The NavRail's LEFT rule and Home's hero UP rule, as the components ask them. */
const seen = {railOpened: 0, heroUp: 0};
function Listener() {
  useTVKeys(e => {
    if (e.eventType === 'left' && atLeftEdge() && !pressMovedFocus(120)) seen.railOpened++;
    if (e.eventType === 'up' && !pressMovedFocus()) seen.heroUp++;
  });
  return null;
}

// a shelf of cards: node i, card 0 at the left edge
const cards = Array.from({length: 30}, (_, i) => ({id: i, requestTVFocus: () => {}}));
let at = 0;
const focusTo = (i: number) => {
  at = i;
  noteFocus(cards[i], i === 0);
};

type Step = [number, 'move' | 'key', number | Evt];
const run = (steps: Step[]) => {
  for (const [t, kind, what] of [...steps].sort((a, b) => a[0] - b[0])) {
    jest.setSystemTime(1_000_000 + t);
    if (kind === 'move') focusTo(what as number);
    else act(() => mockHandler!(what as Evt));
  }
};

/** A hold of LEFT from card `from`, `ms` long: the press moves at once,
 *  then one move every `gap` ms from the first repeat (400 ms) while the key is down; at card 0
 *  a move has nowhere to go (holdLeft) and focus stays. JS: `longLeft` down at the first
 *  repeat, `longLeft` up at the release. */
const gatedHold = (from: number, ms: number, gap = 66.7, t0 = 0): Step[] => {
  const out: Step[] = [];
  let card = from;
  const move = (t: number) => {
    if (card > 0) out.push([t0 + t, 'move', --card]);
  };
  move(5);
  for (let t = 400; t < ms; t += gap) move(t + 3);
  if (ms > 400) out.push([t0 + 401, 'key', {eventType: 'longLeft', eventKeyAction: 0}]);
  out.push([t0 + ms, 'key', {eventType: ms > 400 ? 'longLeft' : 'left', eventKeyAction: 1}]);
  return out;
};

const tapLeft = (t: number, moves: boolean): Step[] => [
  ...(moves && at > 0 ? ([[t + 3, 'move', at - 1]] as Step[]) : []),
  [t + 90, 'key', {eventType: 'left', eventKeyAction: 1}],
];

beforeEach(() => {
  jest.useFakeTimers();
  seen.railOpened = 0;
  seen.heroUp = 0;
  act(() => void TestRenderer.create(<Listener />));
  // settle from any earlier test: a fresh key, then focus on card 5 a while ago
  jest.setSystemTime(900_000);
  act(() => mockHandler!({eventType: 'down', eventKeyAction: 1}));
  focusTo(5);
});
afterEach(() => jest.useRealTimers());

test('a held key never opens the rail by itself, however long', () => {
  for (const ms of [450, 800, 1500, 3000]) {
    focusTo(6);
    run(gatedHold(6, ms, 66.7, 0).map(([t, k, w]) => [t + ms * 10, k, w] as Step));
    expect(seen.railOpened).toBe(0);
  }
});

test('a hold that reaches the edge stops there; the next tap at the edge opens the rail', () => {
  focusTo(3);
  run(gatedHold(3, 1500));
  expect(at).toBe(0);
  expect(seen.railOpened).toBe(0);
  // the viewer taps LEFT 200 ms after letting go: a press that STARTS at the edge
  jest.setSystemTime(1_000_000 + 1700);
  run(tapLeft(1700, false));
  expect(seen.railOpened).toBe(1);
});

test('nothing moves after the release, so the next tap is read as itself', () => {
  focusTo(20);
  const steps = gatedHold(20, 1200);
  const release = 1200;
  expect(steps.filter(([t, k]) => k === 'move' && t > release)).toEqual([]);
  run(steps);
  const stoppedAt = at;
  expect(stoppedAt).toBeGreaterThan(0);
  // a tap 150 ms later moves exactly one card and is not mistaken for anything
  run(tapLeft(release + 150, true));
  expect(at).toBe(stoppedAt - 1);
  expect(seen.railOpened).toBe(0);
});

// The TV is busy (a film's picture, a page being made) and hears two presses in one go: the second one's
// move was taken for the first one's, and the menu opened by itself.
test('UP twice while the TV is busy goes two shelves up and does nothing more', () => {
  focusTo(8);
  run([
    [1000, 'move', 4],
    [1001, 'key', {eventType: 'up', eventKeyAction: 1}],
    [1002, 'move', 0],
    [1003, 'key', {eventType: 'up', eventKeyAction: 1}],
  ]);
  expect(seen.heroUp).toBe(0);
});

describe('an arrow with nowhere to go is told as it goes down', () => {
  const stuck = (t: number, eventType = 'left'): Step => [t, 'key', {eventType, eventKeyAction: 0}];
  const last = (t: number, eventType = 'left'): Step => [t, 'key', {eventType, eventKeyAction: 1}];

  test('the rail comes then, and the release does not open it again', () => {
    focusTo(0);
    run([stuck(1000)]);
    expect(seen.railOpened).toBe(1);
    run([last(1120)]);
    expect(seen.railOpened).toBe(1);
  });

  // An unhurried hand: once the key repeats React Native calls it `longLeft`, and nothing came of it.
  test('a slow press opens the rail too, and the next one is heard', () => {
    focusTo(0);
    run([
      stuck(1000),
      [1401, 'key', {eventType: 'longLeft', eventKeyAction: 0}],
      [1600, 'key', {eventType: 'longLeft', eventKeyAction: 1}],
    ]);
    expect(seen.railOpened).toBe(1);
    run([last(2300)]); // (told as it comes up only: a text field had the focus)
    expect(seen.railOpened).toBe(2);
  });

  test('a quick second press is its own, however lately the first one moved', () => {
    focusTo(1);
    run([
      [1000, 'move', 0],
      last(1080),
      stuck(1115),
      last(1190),
    ]);
    expect(seen.railOpened).toBe(1);
  });

  test('the press after it is heard, also when it follows at once', () => {
    focusTo(0);
    run([stuck(1000, 'up'), last(1100, 'up')]);
    expect(seen.heroUp).toBe(1);
    run([last(1300, 'up')]);
    expect(seen.heroUp).toBe(2);
  });

  test('a press that moves is heard as before: once, and as the one that arrived', () => {
    focusTo(0);
    run([stuck(1000, 'up'), last(1100, 'up'), [1300, 'move', 3], last(1400, 'up')]);
    expect(seen.heroUp).toBe(1);
  });

  test('a remote that does not repeat: a long press is one press', () => {
    focusTo(0);
    run([stuck(1000, 'up'), last(4000, 'up')]);
    expect(seen.heroUp).toBe(1);
  });
});

test('a tap is untouched: UP from the first shelf lands on the hero and does nothing more', () => {
  // the press passes the gate at once (repeatCount 0), so the move precedes its key-up as before
  focusTo(4);
  run([
    [100, 'move', 0],
    [220, 'key', {eventType: 'up', eventKeyAction: 1}],
  ]);
  expect(seen.heroUp).toBe(0);
  // a second UP 300 ms later, made on the hero, is the hero's
  run([[520, 'key', {eventType: 'up', eventKeyAction: 1}]]);
  expect(seen.heroUp).toBe(1);
});
