// Where what has the focus stands (src/focus.ts focusedBox): the notices keep clear of it. On the TV a
// Focusable is a native view and hands out a stand-in, which must be able to say it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('@react-navigation/native', () => ({useIsFocused: () => true}));
jest.mock('../../src/telemetry', () => ({uiHit: () => {}}));

import Focusable from '../../src/components/Focusable';
import {focusedBox} from '../../src/focus';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

test('the TV\'s Focusable says where it stands', () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Focusable>{null}</Focusable>, {
      createNodeMock: () => ({measureInWindow: (then: (...box: number[]) => void) => then(84, 400, 210, 119)}),
    });
  });
  const seen = jest.fn();
  expect(focusedBox(seen)).toBe(false);
  const native = r.root.find(n => (n.type as unknown) === 'AuroraNative');
  act(() => native.props.onFocusChange({nativeEvent: {focused: true, edgeLeft: true, edgeRight: false}}));
  expect(focusedBox(seen)).toBe(true);
  expect(seen).toHaveBeenCalledWith(84, 400, 210, 119);
  act(() => r.unmount());
});
