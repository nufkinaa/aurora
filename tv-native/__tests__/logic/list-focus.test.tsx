// Back in a long list: from below the first row to the top, from there out. An empty list lets it out.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// (as Android has it: who asked last is asked first)
const mockAsked: (() => boolean)[] = [];
const back = () => [...mockAsked].reverse().some(fn => fn());
jest.mock('react-native', () => ({
  BackHandler: {
    addEventListener: (_: string, fn: () => boolean) => {
      mockAsked.push(fn);
      return {remove: () => mockAsked.splice(mockAsked.indexOf(fn), 1)};
    },
  },
}));
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}, passFocus: () => {}, useFocusFallback: () => {}, useIsLive: () => true}));

import {useListFocus} from '../../src/listFocus';
import {noteMove} from '../../src/settle';

let list: ReturnType<typeof useListFocus>;
const asked: string[] = [];
const List = ({cells, firstRow}: {cells: number; firstRow: number}) => {
  list = useListFocus(firstRow, () => asked.push('scroll'));
  for (let i = 0; i < 20; i++) list.nodeAt(i)(i < cells ? ({requestTVFocus: () => asked.push(`focus ${i}`)} as never) : null);
  return null;
};
let tree: TestRenderer.ReactTestRenderer;
const show = (cells: number, firstRow: number) => act(() => void (tree = TestRenderer.create(<List cells={cells} firstRow={firstRow} />)));
const now = (cells: number, firstRow: number) => act(() => tree.update(<List cells={cells} firstRow={firstRow} />));
// (every move of the focus is told; a cell then says that it was the one)
const focus = (cell?: number) => {
  noteMove();
  if (cell != null) list.came(cell);
};
beforeEach(() => (asked.length = 0));
afterEach(() => act(() => tree.unmount()));

test('from below the first row Back goes to the top; from the first row it leaves', () => {
  show(18, 6);
  focus(13);
  expect(back()).toBe(true);
  expect(asked).toEqual(['scroll', 'focus 0']);
  focus(5);
  expect(back()).toBe(false);
});

test('an empty list (My List with nothing in it, a filter that finds nothing) lets Back out', () => {
  show(0, 0);
  expect(back()).toBe(false);
  expect(asked).toEqual([]);
});

test('up from the fifth poster to the genres, and the next genre has three: Back leaves', () => {
  show(18, 6);
  focus(4);
  focus();
  now(3, 3);
  expect(back()).toBe(false);
  expect(asked).toEqual([]);
  focus(2); // (and among them, as ever)
  expect(back()).toBe(false);
});

test('the microphone, pressed far down in the results: Back leaves from the new answer', () => {
  show(18, 6);
  focus(13);
  now(0, 0); // (it listens: nothing is shown)
  focus(); // (the field, then the answer's own Play)
  now(18, 6);
  expect(back()).toBe(false);
  expect(asked).toEqual([]);
});

test('a panel over the page: Back closes it, also when the list under it has changed meanwhile', () => {
  show(18, 5);
  focus(13);
  mockAsked.push(() => !!asked.push('panel'));
  focus();
  now(17, 4);
  expect(back()).toBe(true);
  expect(asked).toEqual(['panel']);
  mockAsked.pop();
});

test('My List, under "Watched": a title added on a phone moves its poster on by a place, and Back still goes to the top', () => {
  const posters = Array.from({length: 9}, (_, i) => ({requestTVFocus: () => asked.push(`poster ${i}`)}) as never);
  let shift = 0;
  const Page = () => {
    list = useListFocus(3 + shift, () => asked.push('scroll'));
    for (let i = 0; i < 12; i++) list.nodeAt(i)(null);
    posters.forEach((p, i) => list.nodeAt(i < 3 ? i : i + shift)(p));
    return null;
  };
  act(() => void (tree = TestRenderer.create(<Page />)));
  focus(4); // (the second of the watched)
  shift = 2;
  act(() => tree.update(<Page />));
  expect(back()).toBe(true);
  expect(asked).toEqual(['scroll', 'poster 0']);
});
