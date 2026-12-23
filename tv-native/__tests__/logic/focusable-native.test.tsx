// The TV's Focusable (src/components/Focusable.tsx) and its native view: which edge of the page
// the one in focus stands at.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('@react-navigation/native', () => ({useIsFocused: () => true}));
jest.mock('../../src/telemetry', () => ({uiHit: () => {}}));

import Focusable from '../../src/components/Focusable';
import {atLeftEdge, atRightEdge} from '../../src/focus';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

const show = (el: React.ReactElement) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  const native = () => r.root.find(n => (n.type as unknown) === 'AuroraNative').props;
  return {
    native,
    focus: () => act(() => native().onFocusChange({nativeEvent: {focused: true}})),
    again: (next: React.ReactElement) => act(() => r.update(next)),
    gone: () => act(() => r.unmount()),
  };
};

// Downloads: the first of two lines side by side is done and leaves, and the second, in focus, takes its place.
test('an element that comes to another edge with the focus on it is at that edge', () => {
  const v = show(<Focusable edgeLeft={false}>{null}</Focusable>);
  v.focus();
  expect(atLeftEdge()).toBe(false);
  v.again(<Focusable edgeLeft>{null}</Focusable>);
  expect(atLeftEdge()).toBe(true);
  v.again(<Focusable edgeRight>{null}</Focusable>);
  expect([atLeftEdge(), atRightEdge()]).toEqual([false, true]);
  v.gone();
});

test('one that is not in focus says nothing about the edge', () => {
  const a = show(<Focusable edgeLeft>{null}</Focusable>);
  const b = show(<Focusable>{null}</Focusable>);
  a.focus();
  b.again(<Focusable edgeRight>{null}</Focusable>);
  expect([atLeftEdge(), atRightEdge()]).toEqual([true, false]);
  a.gone();
  b.gone();
});
