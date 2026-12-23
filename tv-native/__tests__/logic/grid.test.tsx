// The wall of posters: what a change of the page around it costs, in which order another list appears,
// and where the page stands when the focus comes to a poster.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {HeroItem} from '../../src/api';

const mockSaw = {list: 0, cards: [] as string[], scrolls: [] as number[], focus: [] as (() => void)[]};
type MockList = {data: {key: string}[]; renderItem: (x: {item: unknown}) => unknown; ListHeaderComponent: unknown; ListFooterComponent: unknown; ListEmptyComponent: unknown};
jest.mock('react-native', () => {
  const R = require('react');
  const part = (C: unknown) => (!C ? null : R.isValidElement(C) ? C : R.createElement(C));
  class FlatList extends R.PureComponent {
    scrollToOffset = ({offset}: {offset: number}) => mockSaw.scrolls.push(offset);
    render() {
      const p = this.props as MockList;
      mockSaw.list++;
      return [
        R.createElement(R.Fragment, {key: 'head'}, part(p.ListHeaderComponent)),
        ...p.data.map(item => R.createElement(R.Fragment, {key: item.key}, p.renderItem({item}))),
        R.createElement(R.Fragment, {key: 'foot'}, part(p.data.length ? p.ListFooterComponent : p.ListEmptyComponent)),
      ];
    }
  }
  return {...jest.requireActual('react-native'), BackHandler: {addEventListener: () => ({remove() {}})}, FlatList};
});
jest.mock('../../src/components/Card', () => {
  const R = require('react');
  const Card = R.memo(({item, index, onFocus, hasTVPreferredFocus}: {item: HeroItem; index: number; onFocus: (i: HeroItem, n: number) => void; hasTVPreferredFocus?: boolean}) => {
    mockSaw.cards.push(item.id!);
    mockSaw.focus[index] = () => onFocus(item, index);
    return R.createElement('Card', {name: item.id, takes: hasTVPreferredFocus});
  });
  return {__esModule: true, default: Card, CARD_W: 124, CARD_H: 186};
});
jest.mock('../../src/focus', () => ({atRightEdge: () => false, focusJustMoved: () => false, pressMovedFocus: () => false, railOpen: () => false, useListClaim: (_: string, ready: boolean) => (i: number) => ready && i === 0, useTVKeys: () => true, useIsLive: () => true, useFocusFallback: () => {}, noteOwnFocusMove: () => {}}));
jest.mock('../../src/useArrived', () => ({useArrived: () => true}));
jest.mock('../../src/prefetch', () => ({warmItem: () => {}}));
jest.mock('../../src/openItem', () => ({pageOf: () => {}}));
jest.mock('../../src/holdHint', () => ({cardFocused: () => {}}));
jest.mock('../../src/artPrefetch', () => ({artForget: () => {}, artIdle: () => {}, limits: () => ({gridRows: 0})}));

import Grid from '../../src/components/Grid';

const many = (n: number, p: string) => Array.from({length: n}, (_, i) => ({id: `${p}${i}`, title: p}) as HeroItem);
const nothing = () => {};
type Props = Partial<React.ComponentProps<typeof Grid>>;
const wall = (p: Props) => <Grid head={<>{'Movies'}</>} headH={130} groups={[]} onOpen={nothing} {...p} />;
const show = (p: Props) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => void (r = TestRenderer.create(wall(p))));
  mockSaw.list = 0;
  mockSaw.cards = [];
  mockSaw.scrolls = [];
  return r;
};
const cards = (r: TestRenderer.ReactTestRenderer) => r.root.findAll(n => (n.type as unknown) === 'Card');
const onScreen = (r: TestRenderer.ReactTestRenderer) => cards(r).map(n => n.props.name as string);
const taking = (r: TestRenderer.ReactTestRenderer) => cards(r).filter(n => n.props.takes).map(n => n.props.name as string);

test('the head or the foot changes: no poster and no row is looked at', () => {
  const groups = [{items: many(60, 'a')}];
  const r = show({groups});
  act(() => r.update(wall({groups, head: <>{'Movies, newest'}</>, foot: <>{'the rest is coming'}</>})));
  expect(JSON.stringify(r.toJSON())).toMatch(/Movies, newest.*the rest is coming/);
  expect(mockSaw.list).toBe(0);
});

test('another genre: the posters on the screen come first, and in the end all of them', () => {
  const passes: string[][] = [];
  const page = (p: string) => (
    <React.Profiler id="wall" onRender={() => mockSaw.cards.length && passes.push(mockSaw.cards.splice(0))}>
      {wall({groups: [{items: many(60, p)}]})}
    </React.Profiler>
  );
  let r!: TestRenderer.ReactTestRenderer;
  act(() => void (r = TestRenderer.create(page('a'))));
  passes.length = 0;
  act(() => r.update(page('b')));
  expect(passes.map(p => p.length)).toEqual([12, 48]);
  expect(passes[0]).toEqual(many(12, 'b').map(i => i.id));
  expect(onScreen(r)).toEqual(many(60, 'b').map(i => i.id));
});

test('My List with three to watch: a poster under "Watched" does not send the page back to its start', () => {
  show({groups: [{items: many(3, 'next')}, {title: 'Watched', items: many(8, 'seen')}], headH: 83});
  act(() => mockSaw.focus[4]());
  expect(mockSaw.scrolls).toEqual([]);
  act(() => mockSaw.focus[1]());
  expect(mockSaw.scrolls).toEqual([0]);
});

test('up to the first row and down again at once: the page does not go on to its start', () => {
  show({groups: [{items: many(60, 'a')}]}); // (six in a row)
  act(() => mockSaw.focus[8]());
  expect(mockSaw.scrolls).toEqual([]);
  act(() => mockSaw.focus[2]());
  expect(mockSaw.scrolls).toEqual([0]);
  act(() => mockSaw.focus[8]());
  expect(mockSaw.scrolls).toEqual([0, 130 + 202 + 186 + 76 - 540]); // (the second row, free of the dark at the foot)
  act(() => mockSaw.focus[14]());
  expect(mockSaw.scrolls.length).toBe(2);
});

test('the next page is asked for before a held key is at the end', () => {
  const onEnd = jest.fn();
  show({groups: [{items: many(60, 'a')}], onEnd});
  act(() => mockSaw.focus[17]());
  expect(onEnd).not.toHaveBeenCalled();
  act(() => mockSaw.focus[18]());
  expect(onEnd).toHaveBeenCalled();
});

test('the first poster takes the focus, but not out of the panel that was opened while the posters were awaited', () => {
  const groups = [{items: many(12, 'a')}];
  expect(taking(show({groups}))).toEqual(['a0']);
  const r = show({claim: false});
  act(() => r.update(wall({groups, claim: false})));
  act(() => r.update(wall({groups, claim: true})));
  expect(taking(r)).toEqual([]);
});
