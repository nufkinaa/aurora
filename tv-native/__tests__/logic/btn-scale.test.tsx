// The TV's one text button (src/components/Btn.tsx): 46 dp, 38 small, and the sheet pair on the same
// 46, so two buttons side by side never differ. White means focused, and only that.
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
// eslint-disable-next-line import/first
import theme from '../../src/theme';

const props = (el: React.ReactElement) => {
  let r!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    r = TestRenderer.create(el);
  });
  return r.root.findByType('Focusable' as never).props as {style: never; invert: (ink: string) => React.ReactElement};
};
const style = (el: React.ReactElement) => StyleSheet.flatten(props(el).style) as Record<string, number | string>;

test('a button is 46 dp, the sheet pair too; small is 38; an icon alone is a square', () => {
  expect(style(<Btn label="Details" onPress={() => {}} />).minHeight).toBe(46);
  expect(style(<Btn primary label="Play" onPress={() => {}} />).minHeight).toBe(46);
  expect(SHEET_BTN_H).toBe(46);
  expect(style(<Btn small label="Try again" onPress={() => {}} />).minHeight).toBe(38);
  expect(style(<Btn label="" icon="more" onPress={() => {}} />).width).toBe(46);
  expect(style(<Btn small label="" icon="more" onPress={() => {}} />).width).toBe(38);
});

test('no button is white at rest, the primary one neither; its words are drawn in the ink they are given', () => {
  for (const el of [<Btn label="Details" onPress={() => {}} />, <Btn primary label="Play" onPress={() => {}} />]) expect(style(el).backgroundColor).not.toBe(theme.colors.white);
  const {invert} = props(<Btn label="Play" onPress={() => {}} />);
  let words!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    words = TestRenderer.create(invert('#123456'));
  });
  expect((StyleSheet.flatten(words.root.findByType('Text' as never).props.style) as {color: string}).color).toBe('#123456');
});
