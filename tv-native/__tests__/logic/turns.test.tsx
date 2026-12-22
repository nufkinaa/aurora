// Home's first screen while nobody touches it: it goes on to a few titles picked for you, and a press stops it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {itemKey} from '../../src/homeMerge';

let mockOpen = false;
jest.mock('../../src/overlay', () => ({overlayOpen: () => mockOpen}));
jest.mock('react-native', () => ({
  AccessibilityInfo: {isReduceMotionEnabled: async () => mockCalm},
  AppState: {currentState: 'active'},
}));
jest.mock('../../src/perfTier', () => ({readsAloud: async () => mockRead}));
let mockRead = false;
let mockCalm = false;

import {nextOf, picksOf, stays, TURN_MS, useTurns} from '../../src/turns';

const film = (id: string, more: object = {}) => ({id, title: id, type: 'movie', source: 'downloaded', ...more}) as any;
const home = (watching: object[], picks: object[]) => ({hero: picks, rows: [{id: 'continue', title: '', items: watching}, {id: 'new', title: '', items: [film('n')]}]}) as any;

test('picked for you: five at most, nothing you are in the middle of', () => {
  const show = film('e1', {type: 'episode', showId: 's1', imdbId: 'tt1'});
  const picks = [film('s1', {type: 'show'}), film('x', {imdbId: 'tt1'}), ...'abcdefg'.split('').map(i => film(i))];
  expect(picksOf(home([show], picks)).map(i => i.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect(picksOf(null)).toEqual([]);
});

test('the round: your own title, the picks, and back', () => {
  const picks = ['a', 'b'].map(i => film(i));
  const key = (id: string) => itemKey(film(id));
  expect(nextOf(picks, null, key('mine'))?.id).toBe('a');
  expect(nextOf(picks, key('a'), key('mine'))?.id).toBe('b');
  expect(nextOf(picks, key('b'), key('mine'))).toBeNull();
  // the page opened on the first pick itself: it does not come twice
  expect(nextOf(picks, null, key('a'))?.id).toBe('b');
  expect(nextOf([picks[0]], null, key('a'))).toBeUndefined();
  expect(nextOf([], null, key('mine'))).toBeUndefined();
});

test('a new answer without the pick on show: it stays, unless it was begun meanwhile', () => {
  const p = film('p', {imdbId: 'tt9'});
  expect(stays(null, home([], [p]))).toBeNull();
  expect(stays(p, null)).toBeNull();
  expect(stays(p, home([film('a')], ['q', 'r'].map(i => film(i))))).toBe(p);
  const newer = film('p', {imdbId: 'tt9', year: 2020});
  expect(stays(p, home([film('a')], [newer]))).toBe(newer);
  expect(stays(p, home([film('e1', {type: 'episode', showId: 'p'})], []))).toBeNull();
});

describe('the waiting', () => {
  const picks = ['a', 'b'].map(i => film(i));
  let shown: any;
  let went: (string | null)[];
  let api: ReturnType<typeof useTurns>;
  const Page = ({live = true}: {live?: boolean}) => {
    api = useTurns({
      live,
      next: () => nextOf(picks, shown && shown.id !== 'mine' ? itemKey(shown) : null, 'mine'),
      now: () => shown,
      soon: () => {},
      go: i => {
        shown = i;
        went.push(i && i.id);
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
    shown = null;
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
    expect(went).toEqual(['a', 'b', null]);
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

  test('something lies over the page: it stays, and goes on afterwards', async () => {
    await open();
    mockOpen = true;
    await wait(TURN_MS * 2);
    expect(went).toEqual([]);
    mockOpen = false;
    await wait(TURN_MS);
    expect(went).toEqual(['a']);
  });

  test('a device set to stillness: it never moves', async () => {
    mockCalm = true;
    await open();
    await wait(TURN_MS * 3);
    expect(went).toEqual([]);
  });

  test('a press in the moment it turned was meant for the title that stood there', async () => {
    shown = film('mine');
    await open();
    await wait(TURN_MS);
    expect(shown.id).toBe('a');
    expect(api.meant(shown).id).toBe('mine');
    await wait(500);
    expect(api.meant(shown).id).toBe('a');
  });
});
