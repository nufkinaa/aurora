// Back in a long list: from below the first row to the top, from there out. An empty list lets it out.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockBack: () => boolean = () => false;
jest.mock('react-native', () => ({
  BackHandler: {
    addEventListener: (_: string, fn: () => boolean) => {
      mockBack = fn;
      return {remove: () => (mockBack = () => false)};
    },
  },
}));
jest.mock('../../src/focus', () => ({noteOwnFocusMove: () => {}, passFocus: () => {}, useFocusFallback: () => {}, useIsLive: () => true}));

import {useListFocus} from '../../src/listFocus';

let list: ReturnType<typeof useListFocus>;
const asked: string[] = [];
const List = ({cells, firstRow}: {cells: number; firstRow: number}) => {
  list = useListFocus(firstRow, () => asked.push('scroll'));
  for (let i = 0; i < 20; i++) list.nodeAt(i)(i < cells ? ({requestTVFocus: () => asked.push(`focus ${i}`)} as never) : null);
  return null;
};
const show = (cells: number, firstRow: number) => act(() => void TestRenderer.create(<List cells={cells} firstRow={firstRow} />));
beforeEach(() => (asked.length = 0));

test('from below the first row Back goes to the top; from the first row it leaves', () => {
  show(18, 6);
  list.at.current = 13;
  expect(mockBack()).toBe(true);
  expect(asked).toEqual(['scroll', 'focus 0']);
  list.at.current = 5;
  expect(mockBack()).toBe(false);
});

test('an empty list (My List with nothing in it, a filter that finds nothing) lets Back out', () => {
  show(0, 0);
  expect(mockBack()).toBe(false);
  expect(asked).toEqual([]);
});
