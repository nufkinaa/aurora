// The strip of a title's page (its episodes, its cast): the cards that can be on screen are there, also when
// the list became longer under focus.
import React from 'react';
import {Text} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
jest.mock('../../src/components/Card', () => ({__esModule: true, default: () => null, CARD_W: 124, CARD_H: 186, FRAME_W: 212, FRAME_H: 120}));
import Strip, {CardProps} from '../../src/components/Strip';

const focus: Record<number, (index: number) => void> = {};
const render = (item: string, card: CardProps) => {
  focus[card.index] = card.onFocus;
  return <Text>{item}</Text>;
};
const names = (n: number) => Array.from({length: n}, (_, i) => `e${i}`);
const strip = (n: number, cardW = 212) => <Strip items={names(n)} keyOf={k => k} render={render} cardW={cardW} cardH={120} />;
let tree!: TestRenderer.ReactTestRenderer;
const shown = () => tree.root.findAll(n => (n.type as unknown) === 'Text').map(n => Number(n.props.children.slice(1))).sort((a, b) => a - b);
const go = (i: number) => act(async () => focus[i](i));
afterEach(() => act(() => tree.unmount()));

// (a slow catalogue: the page shows the episodes on disk first)
test('the season gets the rest of its episodes while focus is on the last one that was there', async () => {
  await act(async () => void (tree = TestRenderer.create(strip(3))));
  for (const i of [0, 1, 2]) await go(i);
  await act(async () => tree.update(strip(24)));
  expect(shown()).toEqual(expect.arrayContaining([0, 1, 2, 3, 4]));
  for (const i of [3, 4]) await go(i);
  expect(shown()).toEqual(expect.arrayContaining([2, 3, 4, 5, 6]));
});

// (the slide is four faces behind the key at most: row-window.test.ts)
test('a key held along the cast: a face stays until it has left the screen', async () => {
  await act(async () => void (tree = TestRenderer.create(strip(24, 112))));
  for (let i = 0; i <= 14; i++) await go(i);
  expect(shown()).toEqual(expect.arrayContaining([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]));
  expect(shown().length).toBeLessThanOrEqual(14);
});
