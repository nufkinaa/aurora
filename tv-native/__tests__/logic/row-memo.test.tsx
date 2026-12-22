// Home's shelves: a re-render of the screen must not re-render the cards.
//
// Row and Card are React.memo, which only holds while every prop keeps its identity: Home
// hands every Row the same function plus `rowIndex`.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {HeroItem} from '../../src/api';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

const mockSeen = {renders: 0, focus: {} as Record<string, (item: HeroItem, index: number) => void>};
jest.mock('../../src/components/Card', () => {
  const R = require('react');
  const Card = R.memo((p: {item: HeroItem; index: number; onFocus: (item: HeroItem, index: number) => void}) => {
    mockSeen.renders++;
    mockSeen.focus[p.item.id] = p.onFocus;
    return null;
  });
  return {__esModule: true, default: Card, CARD_W: 124, CARD_H: 186, FRAME_W: 224, FRAME_H: 140};
});

import Row from '../../src/components/Row';

const items = (row: number): HeroItem[] => Array.from({length: 4}, (_, i) => ({id: `r${row}c${i}`, title: `t${i}`}));
const ROWS = [items(0), items(1), items(2)];
const onSelect = () => {};

function Screen({seen}: {tick: number; seen: (item: HeroItem, row: number) => void}) {
  const one = React.useCallback((it: HeroItem, rowIndex: number) => seen(it, rowIndex), [seen]);
  return (
    <>
      {ROWS.map((r, i) => (
        <Row key={i} title={`row ${i}`} items={r} onSelect={onSelect} onItemFocus={one} rowIndex={i} showKind />
      ))}
    </>
  );
}

let r!: TestRenderer.ReactTestRenderer;
const mount = (seen: (item: HeroItem, row: number) => void) => {
  act(() => {
    r = TestRenderer.create(<Screen tick={0} seen={seen} />);
  });
  return r;
};

beforeEach(() => {
  mockSeen.renders = 0;
});
afterEach(() => act(() => r.unmount())); // (a row has a timer that would run after the tests)

test('one stable onItemFocus + rowIndex: a screen re-render renders no card', () => {
  const seen = jest.fn();
  mount(seen);
  expect(mockSeen.renders).toBe(12);
  for (let t = 1; t <= 5; t++) act(() => r.update(<Screen tick={t} seen={seen} />));
  expect(mockSeen.renders).toBe(12);
});

test('the row index reaches the caller with the focused item', () => {
  const seen = jest.fn();
  mount(seen);
  act(() => mockSeen.focus.r2c1(ROWS[2][1], 1));
  expect(seen).toHaveBeenLastCalledWith(ROWS[2][1], 2);
  act(() => mockSeen.focus.r0c3(ROWS[0][3], 3));
  expect(seen).toHaveBeenLastCalledWith(ROWS[0][3], 0);
});
