// The TV's Focusable (src/components/Focusable.tsx) and its native view: what crosses to it, and which
// edge of the page the one in focus stands at.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('@react-navigation/native', () => ({useIsFocused: () => true}));
jest.mock('../../src/telemetry', () => ({uiHit: () => {}}));

import Focusable from '../../src/components/Focusable';
import {atLeftEdge, atRightEdge} from '../../src/focus';
import theme, {cardAura} from '../../src/theme';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
declare const __dirname: string;
const fs = require('fs');
const path = require('path');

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

// The calendar: one day on, the first title of the day before is gone, and for one commit the focus guide beside
// the month is still told to go there. findNodeHandle throws for a thing without a number, and the app ended.
test('one that is gone still says which it was, for a focus guide that has not heard yet', () => {
  let at: {_nativeTag?: number} | null = null;
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Focusable ref={((n: never) => (at = n || at)) as never}>{null}</Focusable>, {createNodeMock: () => ({__nativeTag: 42})});
  });
  expect(at!._nativeTag).toBe(42);
  act(() => r.unmount());
  expect(at!._nativeTag).toBe(42);
});

describe('what crosses to the native view', () => {
  const sent = (el: React.ReactElement) => {
    const v = show(el);
    const {children, style, ref, onFocusChange, onPress, onLongPress, ...rest} = v.native();
    v.gone();
    return Object.fromEntries(Object.entries(rest).filter(([, x]) => x !== undefined));
  };
  const nothing = () => {};

  test('only what is not as usual', () => {
    expect(sent(<Focusable onPress={nothing}>{null}</Focusable>)).toEqual({});
    expect(sent(<Focusable onPress={nothing} light shadow={cardAura.shadow} onLongPress={nothing} hasTVPreferredFocus={false}>{null}</Focusable>)).toEqual({
      light: true,
      shadowOffsetY: 18,
      shadowBlur: 36,
      shadowColor: 'rgba(0,0,0,0.6)',
      hasLongPress: true,
    });
    expect(sent(<Focusable round ring="none" noScale scaleTo={1.04} holdLeft focusDisabled hasTVPreferredFocus>{null}</Focusable>)).toEqual({
      ringKind: 'none',
      ringRadius: theme.radius.pill,
      noScale: true,
      scaleTo: 1.04,
      holdLeft: true,
      focusDisabled: true,
      preferredFocus: true,
      hasPress: false,
    });
  });

  test('and the native view takes the same for usual', () => {
    const read = (f: string): string => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
    const view = read('android/app/src/main/java/com/auroratv/ui/view/AuroraFocusableView.kt');
    const has = (name: string) => new RegExp(`const val ${name} = (\\S+)`).exec(view)![1];
    const spec = read('src/specs/AuroraFocusableNativeComponent.ts');
    const usual = (name: string) => Number(new RegExp(`${name}\\?: CT.WithDefault<CT.Double, ([\\d.]+)>`).exec(spec)![1]);
    expect(['ringRadius', 'scaleTo', 'shadowOffsetY', 'shadowBlur'].map(usual)).toEqual([theme.radius.m, theme.focus.scale, Number(has('SHADOW_Y')), Number(has('SHADOW_BLUR'))]);
  });
});

test('the white copy of an inverting element lies exactly on it: nothing that places the element is said twice', () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <Focusable invert={ink => ink} style={{marginHorizontal: -13, marginTop: 4, minHeight: 50, flexDirection: 'row', paddingHorizontal: 13, borderRadius: 13, opacity: 0.6}} />,
    );
  });
  const flat = (st: unknown): Record<string, unknown> => Object.assign({}, ...[st].flat(9).filter(Boolean));
  const white = r.root.findAll(n => typeof n.type === 'string').map(n => flat(n.props.style)).find(st => st.backgroundColor === '#ffffff')!;
  expect(white).toMatchObject({position: 'absolute', left: -(white.borderWidth as number), right: -(white.borderWidth as number), flexDirection: 'row', paddingHorizontal: 13, borderRadius: 13});
  expect(Object.keys(white).filter(k => /^(margin|min|opacity)/.test(k))).toEqual([]);
  act(() => r.unmount());
});
