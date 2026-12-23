// What holds the focus is taken off the page. Android gives the focus to the first thing on the page then,
// so nobody has lost it as far as JS can tell, and one stood at the top of a long list with the next press.
// It goes to the neighbour.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), BackHandler: {addEventListener: () => ({remove: () => {}})}}));
jest.mock('@react-navigation/native', () => ({NavigationContext: jest.requireActual('react').createContext(null), useIsFocused: () => true, createNavigationContainerRef: () => ({isReady: () => false})}));

// ---- Android's focus: a moment after it is asked for, and by itself when what has it goes
const mockFocus = {on: ''};
const mockThing = (name: string) => {
  const {noteFocus, noteFocusLost} = jest.requireActual('../../src/focus');
  const it = {
    requestTVFocus: () =>
      void setTimeout(() => {
        mockFocus.on = name;
        noteFocus(it, false);
      }, 5),
    gone: () => {
      if (mockFocus.on !== name) return;
      noteFocusLost(it);
      const top = {};
      mockFocus.on = 'the top of the page';
      setTimeout(() => noteFocus(top, false), 5);
    },
  };
  return it;
};

import {useListFocus} from '../../src/listFocus';

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());
const wait = async (ms = 300) => {
  for (; ms > 0; ms -= 10) await act(async () => void jest.advanceTimersByTime(10));
};

test('My List: the last poster is taken off it, and the one before it has the focus', async () => {
  const cells = Array.from({length: 6}, (_, i) => mockThing(`poster ${i}`));
  let list!: ReturnType<typeof useListFocus>;
  const Cell = ({i}: {i: number}) => {
    React.useImperativeHandle(list.nodeAt(i) as never, () => cells[i], [i]); // eslint-disable-line react-hooks/exhaustive-deps
    React.useEffect(() => () => cells[i].gone(), [i]);
    return null;
  };
  const Page = ({n}: {n: number}) => {
    list = useListFocus(6, () => {});
    return <>{cells.slice(0, n).map((_, i) => <Cell key={i} i={i} />)}</>;
  };
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Page n={6} />)));
  cells[5].requestTVFocus();
  list.at.current = 5;
  await wait();
  await act(async () => tree.update(<Page n={5} />));
  await wait();
  expect(mockFocus.on).toBe('poster 4');
  await act(async () => tree.unmount());
});
