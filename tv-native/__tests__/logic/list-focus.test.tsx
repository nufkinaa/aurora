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
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}, useFocusFallback: () => {}, useIsLive: () => true}));

import {useListFocus} from '../../src/listFocus';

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
const focus = (cell: number) => (list.at.current = cell);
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

test('a panel over the page: Back closes it, also when the list under it has changed meanwhile', () => {
  show(18, 5);
  focus(13);
  mockAsked.push(() => !!asked.push('panel'));
  now(17, 4);
  expect(back()).toBe(true);
  expect(asked).toEqual(['panel']);
  mockAsked.pop();
});
