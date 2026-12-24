// BACK from a title page after a long visit to Home landed on the billboard
// (2026-10-18): Home re-reads /api/home on its way back (its last read 15 s
// old or more), the fresh answer had the pressed title at another index, and
// the shelf's window — derived from the INDEX focus was on — unmounted the
// card that Android had just given focus back to. shelfPin.ts holds the
// focused title at its index across the re-read.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {HeroItem} from '../../src/api';
import {pinFocused} from '../../src/shelfPin';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

// Which titles have a mounted card, and at which index; the view each one stands in (Android's focus is on a
// view); the handlers by index.
const mockSeen = {
  at: new Map<string, number>(),
  view: new Map<string, number>(),
  unmounted: [] as string[],
  focus: {} as Record<number, (item: HeroItem, index: number) => void>,
  item: {} as Record<number, HeroItem>,
  remove: {} as Record<number, ((item: HeroItem) => void) | undefined>,
};
jest.mock('../../src/components/Card', () => {
  const R = require('react');
  let views = 0;
  const Card = R.memo((p: {item: HeroItem; index: number; onFocus: (item: HeroItem, index: number) => void; onRemove?: (item: HeroItem) => void}) => {
    const [view] = R.useState(() => ++views);
    mockSeen.focus[p.index] = p.onFocus;
    mockSeen.remove[p.index] = p.onRemove;
    mockSeen.item[p.index] = p.item;
    const id = p.item.id!;
    mockSeen.at.set(id, p.index);
    R.useEffect(() => {
      mockSeen.at.set(id, p.index);
      mockSeen.view.set(id, view);
      return () => {
        mockSeen.at.delete(id);
        mockSeen.view.delete(id);
        mockSeen.unmounted.push(id);
      };
    }, [id, view, p.index]);
    return null;
  });
  return {__esModule: true, default: Card, CARD_W: 124, CARD_H: 186, FRAME_W: 224, FRAME_H: 140};
});

import Row from '../../src/components/Row';

const mk = (ids: string[]) => ids.map(id => ({id, title: id}) as HeroItem);
const ITEMS = mk(Array.from({length: 30}, (_, i) => `c${i}`));
const onSelect = () => {};
const here = () => true; // (focus is on this shelf)
const rest = () => act(() => void jest.advanceTimersByTime(1000));
const press = (i: number) => act(() => mockSeen.focus[i](mockSeen.item[i], i));

beforeEach(() => {
  jest.useFakeTimers();
  mockSeen.at.clear();
  mockSeen.view.clear();
  mockSeen.unmounted = [];
  mockSeen.focus = {};
  mockSeen.item = {};
  mockSeen.remove = {};
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('pinFocused', () => {
  const key = (s: string) => s;
  test('moves the pinned title back to its index, the rest in the new order', () => {
    expect(pinFocused(['a', 'b', 'x', 'c', 'd', 'e'], key, {key: 'e', index: 1})).toEqual(['a', 'e', 'b', 'x', 'c', 'd']);
    expect(pinFocused(['e', 'a', 'b', 'c'], key, {key: 'e', index: 3})).toEqual(['a', 'b', 'c', 'e']);
  });
  test('the same array when nothing has to move, or there is no pin', () => {
    const l = ['a', 'b', 'c'];
    expect(pinFocused(l, key, {key: 'b', index: 1})).toBe(l);
    expect(pinFocused(l, key, null)).toBe(l);
  });
  test('a title that has left the shelf is not brought back', () => {
    const l = ['a', 'b', 'c'];
    expect(pinFocused(l, key, {key: 'z', index: 1})).toBe(l);
  });
  test('an index beyond a shorter shelf: its last place', () => {
    expect(pinFocused(['b', 'a', 'c'], key, {key: 'b', index: 12})).toEqual(['a', 'c', 'b']);
  });
});

// Long visit: focus walked out to card 12 and rested, the card was pressed,
// Home was re-read on the way back with eight new titles in front of it.
const reread = () => mk([...Array.from({length: 8}, (_, i) => `n${i}`), ...ITEMS.map(i => i.id!)].slice(0, 30));

test('BACK after a re-read: the focused card stays mounted, at the index focus was on', () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Row title="Drama" items={ITEMS} onSelect={onSelect} rowIndex={4} holdsFocus={here} />);
  });
  for (let f = 0; f <= 12; f++) press(f);
  rest();
  expect(mockSeen.at.get('c12')).toBe(12);
  const next = reread();
  // the server has it at 20 now — outside the window built around 12
  expect(next.findIndex(i => i.id === 'c12')).toBe(20);
  mockSeen.unmounted = [];
  act(() => {
    r.update(<Row title="Drama" items={next} onSelect={onSelect} rowIndex={4} holdsFocus={here} />);
  });
  rest();
  expect(mockSeen.unmounted).not.toContain('c12');
  expect(mockSeen.at.get('c12')).toBe(12);
  // around it, the server's order
  expect(mockSeen.item[11].id).toBe(next[11].id);
  expect(mockSeen.item[13].id).toBe(next[12].id);
  // and the shelf goes on from there: RIGHT is the title after it
  press(13);
  expect(mockSeen.item[13].id).toBe(next[12].id);
});

test('a re-read in the same order hands the shelf nothing new to place', () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Row title="x" items={ITEMS} onSelect={onSelect} />);
  });
  for (let f = 0; f <= 5; f++) press(f);
  rest();
  const before = new Map(mockSeen.at);
  mockSeen.unmounted = [];
  act(() => {
    r.update(<Row title="x" items={ITEMS.map(i => ({...i}))} onSelect={onSelect} />);
  });
  expect(mockSeen.at).toEqual(before);
  expect(mockSeen.unmounted).toEqual([]);
});

// Continue Watching, focus on its third film; then Play on the billboard. Back from it that film is the first.
test('a shelf that does not hold focus takes the server order as it is', () => {
  let r!: TestRenderer.ReactTestRenderer;
  let on = 0;
  const row = (items: HeroItem[]) => <Row title="cw" items={items} onSelect={onSelect} wide rowIndex={0} holdsFocus={i => i === on} onRemove={onSelect} />;
  act(() => {
    r = TestRenderer.create(row(ITEMS.slice(0, 5)));
  });
  for (let f = 0; f <= 2; f++) press(f);
  rest();
  on = -1; // UP to the billboard
  act(() => r.update(row([ITEMS[2], ITEMS[0], ITEMS[1], ITEMS[3], ITEMS[4]])));
  rest();
  expect([0, 1, 2].map(i => mockSeen.item[i].id)).toEqual(['c2', 'c0', 'c1']);
});

// The title that has focus leaves the shelf. Focus is on a view, and nobody asks for it: the view shows the
// card that takes the title's place. (Asked for 60 ms later, it was pulled out of an open menu, too.)
describe('the title in focus is gone', () => {
  let r!: TestRenderer.ReactTestRenderer;
  const heard: string[] = [];
  const hear = (item: HeroItem, row: number) => void heard.push(`${row}:${item.id}`);
  const cw = (items: HeroItem[], onRemove: (item: HeroItem) => void = onSelect) => (
    <Row title="cw" items={items} onSelect={onSelect} onItemFocus={hear} wide rowIndex={0} holdsFocus={here} onRemove={onRemove} />
  );
  /** Focus walks to card `f`, then the shelf becomes `next`: the view focus is on. */
  const change = (from: HeroItem[], f: number, next: HeroItem[], el: (items: HeroItem[]) => React.ReactElement = cw) => {
    act(() => void (r = TestRenderer.create(el(from))));
    for (let i = 0; i <= f; i++) press(i);
    rest();
    const view = mockSeen.view.get(from[f].id!);
    heard.length = 0;
    act(() => r.update(el(next)));
    rest();
    return view;
  };

  // Children mode is turned on on the phone while the TV's Home stands on a film for grown-ups: the answer is
  // taken whole (useHome.ts), and the shelf must not put the film back.
  test('a shelf of other titles: the one now in that place', () => {
    const el = (items: HeroItem[]) => <Row title="Recommended" items={items} onSelect={onSelect} onItemFocus={hear} rowIndex={1} holdsFocus={here} />;
    const view = change(ITEMS, 6, mk(Array.from({length: 24}, (_, i) => `r${i}`)), el); // c6 is not in it
    expect([...mockSeen.at.keys()].filter(k => k.startsWith('c'))).toEqual([]);
    expect(mockSeen.view.get('r6')).toBe(view);
    expect(heard).toEqual(['1:r6']); // Home knows which one has focus
  });

  // Continue Watching, a title page, along its "More like this", back, Play to the end, BACK: the film is finished.
  test('also after focus has been on the shelves of a title page over it', () => {
    let page!: TestRenderer.ReactTestRenderer;
    act(() => void (r = TestRenderer.create(cw(ITEMS.slice(0, 5)))));
    press(0);
    press(1);
    rest();
    const view = mockSeen.view.get('c1');
    act(() => {
      page = TestRenderer.create(<Row title="More like this" items={mk(['o0', 'o1', 'o2'])} onSelect={onSelect} />);
    });
    press(0); // (the last mounted shelf's card 0)
    rest();
    act(() => page.unmount());
    act(() => r.update(cw([ITEMS[0], ITEMS[2], ITEMS[3], ITEMS[4]])));
    expect(mockSeen.view.get('c2')).toBe(view);
  });

  test('the last one of the shelf: the one before it', () => {
    const view = change(ITEMS.slice(0, 3), 2, ITEMS.slice(0, 2));
    expect(mockSeen.view.get('c1')).toBe(view);
    expect(heard).toEqual(['0:c1']);
  });

  // An episode is played to its end from Continue Watching, and on the way back a film was begun, which comes
  // first there: the next episode is a new title, and the film must not come under the focus.
  test('an episode that was seen: the next one of its show, also when another title came first', () => {
    const show = (id: string) => ({id, title: id, seriesKey: 'show'}) as HeroItem;
    const view = change([ITEMS[0], show('s1e3'), ITEMS[1]], 1, [mk(['new'])[0], show('s1e4'), ITEMS[0], ITEMS[1]]);
    expect(mockSeen.at.get('s1e4')).toBe(1);
    expect(mockSeen.view.get('s1e4')).toBe(view);
    expect(mockSeen.unmounted).not.toContain('new');
  });

  test.each(['its menu', 'an answer'])('the first one, by %s: the one after it, which a later answer keeps in its place', by => {
    act(() => void (r = TestRenderer.create(cw(ITEMS.slice(0, 12), () => r.update(cw(ITEMS.slice(1, 12)))))));
    press(0);
    rest();
    const lit = mockSeen.view.get('c0');
    act(() => (by === 'its menu' ? mockSeen.remove[0]!(mockSeen.item[0]) : r.update(cw(ITEMS.slice(1, 12)))));
    expect([mockSeen.item[0].id, mockSeen.view.get('c1')]).toEqual(['c1', lit]);
    // the ring has not moved, so nobody else says which card it is on now
    expect(heard.slice(-2)).toEqual(['0:c0', '0:c1']);
    act(() => r.update(cw([ITEMS[2], ITEMS[1], ...ITEMS.slice(3, 12)])));
    expect(mockSeen.item[0].id).toBe('c1');
  });

  test('"Remove from this row": the card after it; refused, the title is back beside it', () => {
    const all = ITEMS.slice(0, 5);
    const onRemove = (item: HeroItem) => r.update(cw(all.filter(i => i.id !== item.id), onRemove));
    act(() => void (r = TestRenderer.create(cw(all, onRemove))));
    for (let f = 0; f <= 2; f++) press(f);
    rest();
    const view = mockSeen.view.get('c2');
    act(() => mockSeen.remove[2]!(mockSeen.item[2]));
    expect(mockSeen.at.has('c2')).toBe(false);
    expect([mockSeen.at.get('c3'), mockSeen.view.get('c3')]).toEqual([2, view]);
    act(() => r.update(cw([...all], onRemove))); // (no network: useHome.ts puts it back)
    rest();
    expect([mockSeen.at.get('c3'), mockSeen.view.get('c3')]).toEqual([2, view]);
    expect(mockSeen.at.get('c2')).toBe(3);
  });

  test('not when focus is elsewhere: Home hears nothing', () => {
    const el = (items: HeroItem[]) => <Row title="x" items={items} onSelect={onSelect} onItemFocus={hear} rowIndex={2} holdsFocus={() => false} />;
    const view = change(ITEMS, 3, ITEMS.filter(i => i.id !== 'c3'), el);
    expect(heard).toEqual([]);
    expect(mockSeen.view.get('c4')).toBe(view); // (where focus comes back to)
  });
});
