// The TV's one text-button scale (src/components/Btn.tsx): 46dp, 39dp small,
// and the sheet pair on the same 46 — so two buttons side by side never differ.
import React from 'react';
import TestRenderer from 'react-test-renderer';
import {StyleSheet} from 'react-native';

jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement('Focusable', p, p.children as never)};
});
jest.mock('../../src/trail', () => ({trail: () => {}}));
jest.mock('react-native-svg', () => {
  const R = jest.requireActual('react');
  const host = (n: string) => (p: Record<string, unknown>) => R.createElement(n, p, p.children as never);
  return {__esModule: true, default: host('Svg'), Defs: host('Defs'), LinearGradient: host('LinearGradient'), Rect: host('Rect'), Stop: host('Stop'), Path: host('Path'), Circle: host('Circle'), G: host('G')};
});
// eslint-disable-next-line import/first
import Btn from '../../src/components/Btn';
// eslint-disable-next-line import/first
import {SHEET_BTN_H} from '../../src/components/SheetButtons';

const RING = 3; // Focusable's reserved border, each side
const box = (el: React.ReactElement) => {
  let r!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    r = TestRenderer.create(el);
  });
  const f = r.root.findByType('Focusable' as never);
  const st = StyleSheet.flatten(f.props.style) as Record<string, number>;
  const label = r.root.findAll(n => (n.type as unknown) === 'Text').pop()!;
  const lh = (StyleSheet.flatten(label.props.style) as Record<string, number>).lineHeight;
  return {height: st.paddingVertical * 2 + lh + RING * 2, props: f.props};
};

test('a button is 46dp, the sheet pair too', () => {
  expect(box(<Btn label="Details" onPress={() => {}} />).height).toBe(46);
  expect(box(<Btn primary label="Play" onPress={() => {}} />).height).toBe(46);
  expect(SHEET_BTN_H).toBe(46);
});

test('small is 39dp', () => {
  expect(box(<Btn small label="Try again" onPress={() => {}} />).height).toBe(39);
});

test('only the white key takes the violet ring off the fill', () => {
  const p = box(<Btn primary label="Play" onPress={() => {}} />).props;
  expect(p.light).toBe(true);
  expect(p.ring).toBe('violet');
  const g = box(<Btn label="Details" onPress={() => {}} />).props;
  expect(g.light).toBeFalsy();
  expect(g.ring).toBe('white');
});
