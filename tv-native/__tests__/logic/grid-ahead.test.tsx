// While the remote rests on a wall of posters (src/components/Grid.tsx): the rows a DOWN brings next are fetched.
// (A row that is off the screen is not attached, and a card asks for its picture only once it is.)
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock('react-native', () => {
  const R = require('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    FlatList: (p: {data: {key: string}[]; renderItem: (o: {item: unknown}) => unknown}) => p.data.map(item => R.createElement(R.Fragment, {key: item.key}, p.renderItem({item}))),
  };
});
const mockFocus: ((item: unknown, index: number) => void)[] = [];
jest.mock('../../src/components/Card', () => ({
  __esModule: true,
  CARD_W: 124,
  CARD_H: 186,
  default: (p: {index: number; onFocus: (item: unknown, index: number) => void}) => {
    mockFocus[p.index] = p.onFocus;
    return null;
  },
}));
jest.mock('../../src/components/Skeleton', () => () => null);
jest.mock('../../src/focus', () => ({atRightEdge: () => false, focusJustMoved: () => false, pressMovedFocus: () => false, railOpen: () => false, useListClaim: () => () => false, useTVKeys: () => {}}));
jest.mock('../../src/listFocus', () => ({useListFocus: () => ({nodeAt: () => () => {}, at: {current: 0}, came: () => {}, top: () => {}})}));
jest.mock('../../src/useArrived', () => ({useArrived: () => true}));
jest.mock('../../src/openItem', () => ({pageOf: () => {}}));
jest.mock('../../src/prefetch', () => ({warmItem: () => {}}));
let mockRest: () => ({uri: string} | null)[] = () => [];
jest.mock('../../src/artPrefetch', () => ({artForget: () => {}, artIdle: (_: string, f: typeof mockRest) => void (mockRest = f), limits: () => ({gridRows: 2})}));
import {setBaseUrl} from '../../src/api';
import Grid from '../../src/components/Grid';

test('at rest on a row: the posters of the two rows after the one that peeks', () => {
  setBaseUrl('http://tv.test:4000');
  const items = Array.from({length: 400}, (_, i) => ({id: `m${i}`, title: `t${i}`, cover: `/img/m${i}`}));
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Grid head={<></>} headH={100} groups={[{items}]} onOpen={() => {}} />);
  });
  const cols = 6; // (960 wide in the stub)
  act(() => mockFocus[cols + 2](items[cols + 2], cols + 2)); // the second row
  const asked = mockRest().map(s => Number(/m(\d+)/.exec(s!.uri)![1]));
  expect(asked).toEqual(Array.from({length: 2 * cols}, (_, i) => 3 * cols + i)); // the fourth and the fifth
  act(() => r.unmount());
});
