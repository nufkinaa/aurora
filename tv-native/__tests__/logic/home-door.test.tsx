// Home opens on the first card of its first shelf (components/Row.tsx): it asks for the focus once, and a newer
// title that comes before anybody touches the remote stands under the ring, in the view that has the focus.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {HeroItem} from '../../src/api';
import {handOver} from '../../src/shelfPool';

type Shown = {item: HeroItem; index: number; hasTVPreferredFocus?: boolean; onFocus: (i: HeroItem, n: number) => void; onPress: (i: HeroItem) => void; ref: (el: unknown) => void};
const mockCards = new Map<number, Shown>(); // by instance: the view
const mockAsked: number[] = [];
jest.mock('../../src/components/Card', () => {
  const R = require('react');
  let n = 0;
  const Card = (p: Shown) => {
    const [me] = R.useState(() => ++n);
    mockCards.set(me, p);
    R.useLayoutEffect(() => {
      p.ref({requestTVFocus: () => mockAsked.push(p.index)});
      return () => {
        p.ref(null);
      };
    }, [p.ref]);
    R.useEffect(() => () => void mockCards.delete(me), [me]);
    return null;
  };
  return {__esModule: true, default: Card, CARD_W: 124, CARD_H: 186, FRAME_W: 224, FRAME_H: 140};
});
import Row, {RowApi} from '../../src/components/Row';

const film = (id: string) => ({id, title: id}) as HeroItem;
const some = (s: string) => s.split('').map(film);
const viewOf = (id: string) => [...mockCards].find(([, p]) => p.item.id === id)![0];
const at = (index: number) => [...mockCards.values()].find(p => p.index === index)!;
let door: {current: RowApi | null};
let touched: boolean;
let pressed: string[];
let seen: string[];
const onSelect = (i: HeroItem) => void pressed.push(i.id);
const onItemFocus = (i: HeroItem) => void seen.push(i.id);
const follows = () => !touched;
const yes = () => true;
const shelf = (items: HeroItem[]) => <Row title="Continue Watching" wide items={items} onSelect={onSelect} onItemFocus={onItemFocus} onRemove={() => {}} rowIndex={0} api={door} opens={yes} follows={follows} holdsFocus={yes} />;
const open = (items: HeroItem[]) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => void (r = TestRenderer.create(shelf(items))));
  return r;
};
const focus = (index: number) => act(() => at(index).onFocus(at(index).item, index));
beforeEach(() => {
  jest.useFakeTimers();
  mockCards.clear();
  mockAsked.length = 0;
  door = {current: null};
  touched = false;
  pressed = [];
  seen = [];
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('the first card asks for the focus as the shelf is made, and never again', () => {
  const r = open(some('abcdefghij'));
  expect([...mockCards.values()].filter(p => p.hasTVPreferredFocus).map(p => p.index)).toEqual([0]);
  for (let i = 0; i < 9; i++) focus(i);
  act(() => void jest.advanceTimersByTime(1000));
  for (let i = 8; i >= 0; i--) focus(i); // (its slot was handed on, and it comes back in another)
  act(() => r.update(shelf(some('abcdefghijk'))));
  expect([...mockCards.values()].some(p => p.hasTVPreferredFocus)).toBe(false);
});

test('nobody has touched the remote: what they saw last on another device stands under the ring', () => {
  const r = open(some('abc'));
  focus(0);
  const view = viewOf('a');
  act(() => r.update(shelf(some('babc'.slice(0, 1) + 'ac'))));
  expect([viewOf('b'), at(0).item.id, at(1).item.id]).toEqual([view, 'b', 'a']);
  expect(seen).toEqual(['a', 'b']); // (Home hears of it: it is made ready)
  // a press in that very moment was meant for the one that stood there
  at(0).onPress(at(0).item);
  jest.advanceTimersByTime(500);
  at(0).onPress(at(0).item);
  expect(pressed).toEqual(['a', 'b']);
});

test('a title that is new on the shelf, too', () => {
  const r = open(some('abc'));
  focus(0);
  const view = viewOf('a');
  act(() => r.update(shelf(some('xabc'))));
  expect([viewOf('x'), at(1).item.id]).toEqual([view, 'a']);
});

test('somebody has touched the remote: the card they are on stays where it is', () => {
  const r = open(some('abc'));
  focus(0);
  touched = true;
  act(() => r.update(shelf(some('bac'))));
  expect([at(0).item.id, at(1).item.id]).toEqual(['a', 'b']);
});

test('the door: the card that had the focus last, or the first one', () => {
  open(some('abcdefghij'));
  focus(0);
  focus(1);
  focus(2);
  door.current!.requestTVFocus();
  door.current!.first();
  expect(mockAsked).toEqual([2, 0]);
});

test('the slots change hands', () => {
  expect(handOver(['a', 'b', null], 'a', 'b')).toEqual(['b', 'a', null]);
  expect(handOver(['a', 'b'], 'a', 'x')).toEqual(['x', 'b']);
});
