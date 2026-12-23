// The row of words to choose from (src/components/Words.tsx): what is in view, and what fades.
import React from 'react';
import TestRenderer from 'react-test-renderer';

jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement('Focusable', p)};
});
const mockScrollTo = jest.fn();
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  const rn = jest.requireActual('react-native');
  return {
    ...rn,
    ScrollView: R.forwardRef((p: {children?: unknown}, ref: unknown) => {
      R.useImperativeHandle(ref, () => ({scrollTo: mockScrollTo}));
      return R.createElement('ScrollView', p, p.children);
    }),
  };
});
// eslint-disable-next-line import/first
import Words from '../../src/components/Words';

const seasons = Array.from({length: 23}, (_, i) => ({id: String(i + 1), label: `Season ${i + 1}`}));
const row = (on: string) => {
  let r!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    r = TestRenderer.create(<Words words={seasons} on={on} onPick={() => {}} inset={84} />);
  });
  const list = () => r.root.findByType('ScrollView' as never).props;
  const focus = (i: number, f: boolean) => TestRenderer.act(() => r.root.findAllByType('Focusable' as never)[i].props.onFocusChange(f));
  const layOut = () =>
    TestRenderer.act(() => {
      list().onLayout({nativeEvent: {layout: {width: 896}}});
      r.root.findAll(n => (n.type as unknown) === 'View' && !!n.props.onLayout).forEach((n, i) => n.props.onLayout({nativeEvent: {layout: {x: i * 110, width: 108}}}));
    });
  return {list, focus, layOut};
};
beforeEach(() => mockScrollTo.mockClear());

test('the first word is not dimmed; the start fades once words are gone there', () => {
  const {list} = row('1');
  expect(list().fadingEdgeLength.start).toBe(0);
  expect(list().fadingEdgeLength.end).toBeGreaterThan(0);
  TestRenderer.act(() => list().onScroll({nativeEvent: {contentOffset: {x: 300}}}));
  expect(list().fadingEdgeLength.start).toBeGreaterThan(0);
  TestRenderer.act(() => list().onScroll({nativeEvent: {contentOffset: {x: 0}}}));
  expect(list().fadingEdgeLength.start).toBe(0);
});

test('a late season is in view from the start, an early one leaves the row where it is', () => {
  row('20').layOut();
  const x = mockScrollTo.mock.lastCall![0].x;
  expect(x).toBeGreaterThan(0);
  expect(19 * 110).toBeGreaterThan(x);
  expect(19 * 110 + 108).toBeLessThan(x + 896);
  mockScrollTo.mockClear();
  row('2').layOut();
  expect(mockScrollTo.mock.lastCall![0].x).toBe(0);
});

test('the row does not move by itself under somebody who is in it', () => {
  const {focus, layOut} = row('20');
  focus(3, true);
  layOut();
  expect(mockScrollTo).not.toHaveBeenCalled();
});

test('the row asks for the focus once: a word chosen since does not pull it back from somebody who walked on', () => {
  const draw = (on: string) => <Words words={seasons} on={on} onPick={() => {}} pickOnFocus claimFocus inset={84} />;
  let r!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    r = TestRenderer.create(draw('4'));
  });
  const asks = () => r.root.findAll(n => (n.type as unknown) === 'Focusable' && n.props.hasTVPreferredFocus).map(n => n.props.accessibilityLabel);
  expect(asks()).toEqual(['Season 4, chosen']);
  TestRenderer.act(() => r.update(draw('5')));
  expect(asks()).toEqual(['Season 4']);
});
