// What Home suggests, and that it goes on by itself while nobody touches it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockOpen = false;
jest.mock('../../src/overlay', () => ({overlayOpen: () => mockOpen}));
jest.mock('react-native', () => ({
  AccessibilityInfo: {isReduceMotionEnabled: async () => mockCalm},
  AppState: {currentState: 'active'},
}));
jest.mock('../../src/perfTier', () => ({readsAloud: async () => mockRead}));
let mockRead = false;
let mockCalm = false;

import {insteadOf, nextOf, opensOn, picksOf, staysOn, TURN_MS, useTurns} from '../../src/turns';

const film = (id: string, more: object = {}) => ({id, title: id, type: 'movie', source: 'downloaded', ...more}) as any;
const home = (watching: object[], picks: object[]) => ({hero: picks, rows: [{id: 'continue', title: '', items: watching}, {id: 'new', title: '', items: [film('n')]}]}) as any;
const some = (s: string) => s.split('').map(i => film(i));

test('suggestions: five at most, nothing they are in the middle of or have put away', () => {
  const show = film('e1', {type: 'episode', showId: 's1', imdbId: 'tt1'});
  const picks = [film('s1', {type: 'show'}), film('x', {imdbId: 'tt1'}), ...some('abcdefg')];
  expect(picksOf(home([show], picks)).map(i => i.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect(picksOf(home([show], picks), i => i.id === 'b').map(i => i.id)).toEqual(['a', 'c', 'd', 'e', 'f']);
  expect(picksOf(null)).toEqual([]);
});

test('every visit opens on the one after the last, round and round; the first of them for somebody new', () => {
  const picks = some('abc');
  expect([null, 'a', 'b', 'c', 'gone since'].map(led => opensOn(picks, led)?.id)).toEqual(['a', 'b', 'c', 'a', 'a']);
  expect(opensOn([], 'a')).toBeNull();
});

test('the one after it, or before; none when it is alone', () => {
  const picks = some('abc');
  expect([nextOf(picks, picks[2])?.id, nextOf(picks, picks[0], -1)?.id, nextOf(picks, film('other'))?.id]).toEqual(['a', 'c', 'a']);
  expect(nextOf(some('a'), film('a'))).toBeNull();
  expect(nextOf(picks, null)).toBeNull();
});

test('a new answer without the one on show: it stays while it is looked at, unless it was begun or put away', () => {
  const p = film('p', {imdbId: 'tt9'});
  expect(staysOn(home([], [p]), null)).toBeNull();
  expect(staysOn(null, p)).toBeNull();
  expect(staysOn(home([film('a')], some('qr')), p)).toBe(p);
  const newer = film('p', {imdbId: 'tt9', year: 2020});
  expect(staysOn(home([film('a')], [newer]), p)).toBe(newer);
  expect(staysOn(home([film('e1', {type: 'episode', showId: 'p'})], []), p)).toBeNull();
  expect(staysOn(home([], [p]), p, i => i.id === 'p')).toBeNull();
  // back from its page (finished there, or rated): what the answer leaves out is gone
  expect(staysOn(home([], some('qr')), p, undefined, true)).toBeNull();
});

test('in the place of one that is gone comes the one that stood after it, if that is still there', () => {
  const was = some('abc');
  expect(insteadOf(was[1], was, some('acx'))?.id).toBe('c');
  expect(insteadOf(was[2], was, some('bx'))?.id).toBe('b');
  expect(insteadOf(was[2], was, some('xy'))?.id).toBe('x');
  expect(insteadOf(was[0], was, [])).toBeNull();
});

describe('the waiting', () => {
  const picks = some('abc');
  let shown: any;
  let went: string[];
  let api: ReturnType<typeof useTurns>;
  const Page = ({live = true}: {live?: boolean}) => {
    api = useTurns({
      live,
      next: () => nextOf(picks, shown),
      now: () => shown,
      soon: () => {},
      go: i => {
        shown = i;
        went.push(i.id);
      },
    });
    return null;
  };
  const wait = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));
  const open = async () => {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(<Page />);
    });
    return tree;
  };
  beforeEach(() => {
    jest.useFakeTimers();
    shown = picks[0];
    went = [];
    mockOpen = mockCalm = mockRead = false;
  });
  afterEach(() => jest.useRealTimers());

  test('ten seconds each, until a press; opened again it starts anew', async () => {
    const tree = await open();
    await wait(TURN_MS - 1);
    expect(went).toEqual([]);
    await wait(1);
    await wait(TURN_MS * 2);
    expect(went).toEqual(['b', 'c', 'a']);
    api.stop();
    await wait(TURN_MS * 5);
    expect(went.length).toBe(3);
    await act(async () => tree.update(<Page live={false} />));
    await wait(TURN_MS * 3);
    expect(went.length).toBe(3);
    await act(async () => tree.update(<Page />));
    await wait(TURN_MS);
    expect(went.length).toBe(4);
    await act(async () => tree.unmount());
  });

  test('a press stopped it, and they were away for long: it goes on again', async () => {
    await open();
    api.stop();
    await act(async () => api.start());
    await wait(TURN_MS);
    expect(went).toEqual(['b']);
  });

  test('something lies over the page: it stays, and goes on afterwards', async () => {
    await open();
    mockOpen = true;
    await wait(TURN_MS * 2);
    expect(went).toEqual([]);
    mockOpen = false;
    await wait(TURN_MS);
    expect(went).toEqual(['b']);
  });

  test('a device set to stillness: it never moves', async () => {
    mockCalm = true;
    await open();
    await wait(TURN_MS * 3);
    expect(went).toEqual([]);
  });

  test('a press in the moment it turned was meant for the title that stood there', async () => {
    await open();
    await wait(TURN_MS);
    expect(shown.id).toBe('b');
    expect(api.meant(shown).id).toBe('a');
    await wait(500);
    expect(api.meant(shown).id).toBe('b');
  });
});
