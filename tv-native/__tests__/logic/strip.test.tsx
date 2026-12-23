// The strip of a title's page (its episodes, its cast): the cards that can be on screen are there, also when
// the list became longer under focus.
import React from 'react';
import {Text} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
jest.mock('../../src/components/Card', () => ({__esModule: true, default: () => null, CARD_W: 124, CARD_H: 186, FRAME_W: 212, FRAME_H: 120}));
import Strip, {CardProps, StripApi} from '../../src/components/Strip';

const focus: Record<number, (index: number) => void> = {};
let claims: number[] = []; // the cards that ask for the focus as they are drawn
const render = (item: string, card: CardProps) => {
  focus[card.index] = card.onFocus;
  if (card.focus) claims.push(card.index);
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

// ("Episodes 1 to 30" opened: the first of them takes the focus. Its view was handed on to a later episode, and
// the one that showed the first again on the way back took the focus as well: from the fifth to the first.)
test('an opened season: the first episode takes the focus once, not again on the way back', async () => {
  await act(async () => void (tree = TestRenderer.create(<Strip items={names(30)} keyOf={k => k} render={render} cardW={212} cardH={120} claim />)));
  expect(claims).toContain(0);
  await go(0);
  claims = [];
  for (let i = 1; i <= 14; i++) await go(i);
  expect(shown()).not.toContain(0);
  for (let i = 13; i >= 2; i--) await go(i);
  expect(shown()).toContain(0);
  expect(claims).toEqual([]);
});

// (a show nobody else knows, whose last episodes are taken off the disk on a phone: "Episodes" did nothing then)
test('the episode in focus is gone: its view shows the last one left, and the way back leads there', async () => {
  let views = 0;
  const view: Record<string, number> = {};
  let asked = 0;
  const Face = ({item, card}: {item: string; card: CardProps}) => {
    const [me] = React.useState(() => ++views);
    view[item] = me;
    focus[card.index] = card.onFocus;
    React.useLayoutEffect(() => {
      card.ref({requestTVFocus: () => (asked = me)});
      return () => card.ref(null);
    }, [card.ref, me]);
    return null;
  };
  const draw = (item: string, card: CardProps) => <Face item={item} card={card} />;
  const api = React.createRef<StripApi>();
  const el = (n: number) => <Strip items={names(n)} keyOf={k => k} render={draw} cardW={212} cardH={120} api={api} />;
  await act(async () => void (tree = TestRenderer.create(el(5))));
  for (let i = 0; i <= 4; i++) await go(i);
  const lit = view.e4;
  await act(async () => tree.update(el(3)));
  expect(view.e2).toBe(lit);
  api.current!.focus();
  expect(asked).toBe(lit);
});
