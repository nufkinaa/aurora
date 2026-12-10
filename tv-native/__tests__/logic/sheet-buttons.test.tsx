// The one button pair of every sheet (src/components/SheetButtons.tsx): the
// numbers and the states the TV pass of 2026-12-11 settled on.
import React from 'react';
import TestRenderer from 'react-test-renderer';
import {StyleSheet} from 'react-native';

jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), ActivityIndicator: 'ActivityIndicator'}));
// the Focusable as a host that keeps its props (the ring, the fill, the press)
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement('Focusable', p, p.children as never)};
});
// eslint-disable-next-line import/first
import {SheetGhost, SheetPrimary, SHEET_BTN_GAP, SHEET_BTN_H, DANGER_TEXT, DANGER_FILL, sheetActions} from '../../src/components/SheetButtons';

const make = (el: React.ReactElement) => {
  let r!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    r = TestRenderer.create(el);
  });
  return r;
};
const focusable = (r: TestRenderer.ReactTestRenderer) => r.root.findByType('Focusable' as never);
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;
const label = (r: TestRenderer.ReactTestRenderer) => r.root.findAll(n => (n.type as unknown) === 'Text')[0];

test('the white key and the grey one are the same height', () => {
  const p = flat(focusable(make(<SheetPrimary label="Update now" onPress={() => {}} />)).props.style);
  const g = flat(focusable(make(<SheetGhost label="Later" onPress={() => {}} />)).props.style);
  expect(p.height).toBe(SHEET_BTN_H);
  expect(g.height).toBe(SHEET_BTN_H);
  expect(SHEET_BTN_H).toBe(46); // Btn's height: one text-button height on the TV
  // no border of its own on either: a border replaces the 3dp the focus ring is drawn in
  expect(p.borderWidth).toBeUndefined();
  expect(g.borderWidth).toBeUndefined();
});

test('the white key takes the violet ring held off the fill; the grey one the white ring', () => {
  const p = focusable(make(<SheetPrimary label="Send" onPress={() => {}} />)).props;
  expect(p.light).toBe(true);
  expect(p.ring).toBe('violet');
  expect(flat(p.style).backgroundColor).toBe('#ffffff');
  const g = focusable(make(<SheetGhost label="Cancel" onPress={() => {}} />)).props;
  expect(g.light).toBeUndefined();
  expect(g.ring).toBeUndefined(); // Focusable's default: white
});

test('a row of them leaves room for the violet ring (7dp) between two buttons', () => {
  expect(SHEET_BTN_GAP).toBeGreaterThanOrEqual(10);
  expect(flat(sheetActions.row).gap).toBe(SHEET_BTN_GAP);
});

test('off: grey, no offset ring, still focusable and pressable', () => {
  const press = jest.fn();
  const r = make(<SheetPrimary label="Send" off onPress={press} />);
  const f = focusable(r).props;
  expect(f.light).toBe(false);
  expect(flat(f.style).backgroundColor).not.toBe('#ffffff');
  f.onPress();
  expect(press).toHaveBeenCalledTimes(1);
});

test('busy: a spinner in place of the label, the same box', () => {
  const r = make(<SheetPrimary label="Send" busy onPress={() => {}} />);
  expect(r.root.findAll(n => (n.type as unknown) === 'Text')).toHaveLength(0);
  expect(flat(focusable(r).props.style).height).toBe(SHEET_BTN_H);
});

test('danger: the one red look, never the white key', () => {
  const r = make(<SheetGhost danger label="End for everyone" onPress={() => {}} />);
  expect(flat(focusable(r).props.style).backgroundColor).toBe(DANGER_FILL);
  expect(flat(label(r).props.style).color).toBe(DANGER_TEXT);
  expect(focusable(r).props.light).toBeUndefined();
});

test('focus, the control id and the focus callback reach the Focusable', () => {
  const seen = jest.fn();
  const f = focusable(make(<SheetGhost label="Close" focus uiId="x.close" onFocusChange={seen} onPress={() => {}} />)).props;
  expect(f.hasTVPreferredFocus).toBe(true);
  expect(f.uiId).toBe('x.close');
  f.onFocusChange(true);
  expect(seen).toHaveBeenCalledWith(true);
});
