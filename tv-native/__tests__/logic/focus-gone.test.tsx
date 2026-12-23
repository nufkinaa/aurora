// What holds the focus is taken off the page. Android gives the focus to the first thing on the page then,
// so nobody has lost it as far as JS can tell, and one stood at the top of a long list with the next press.
// It goes to the neighbour.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

type Props = Record<string, any>;
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    BackHandler: {addEventListener: () => ({remove: () => {}})},
    FlatList: (p: Props) => p.data.map((item: unknown, index: number) => R.createElement(R.Fragment, {key: p.keyExtractor(item)}, p.renderItem({item, index}))),
  };
});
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
jest.mock('../../src/components/Line', () => {
  const R = jest.requireActual('react');
  return {
    __esModule: true,
    default: (p: Props) => {
      const me = R.useMemo(() => mockThing(p.label), [p.label]);
      R.useImperativeHandle(p.ref, () => me, [me]);
      R.useEffect(() => () => me.gone(), [me]);
      return R.createElement('Line', {...p, ref: undefined, node: me});
    },
  };
});
function mockNone() {
  return {__esModule: true, default: () => null, Empty: () => null, ErrorState: () => null};
}
jest.mock('../../src/components/Btn', () => mockNone());
jest.mock('../../src/components/NavRail', () => mockNone());
jest.mock('../../src/components/Page', () => mockNone());
jest.mock('../../src/components/States', () => mockNone());
const mockTitles = ['Dark', 'Dune', 'Heat'].map((title, i) => ({key: `k${i}`, title, type: 'movie', libraryId: `f${i}`, at: 1, finished: true}));
jest.mock('../../src/api', () => ({artSrc: () => ({src: null}), api: {watchHistory: async () => ({items: mockTitles}), forgetHistory: async () => ({})}}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'me'})}));
jest.mock('../../src/navSection', () => ({useMe: () => null}));
jest.mock('../../src/openItem', () => ({openItem: () => {}}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
let mockItems: {label: string; onPress: () => void}[] = [];
jest.mock('../../src/overlay', () => ({openActions: (a: {items: typeof mockItems}) => (mockItems = a.items)}));

import {useListFocus} from '../../src/listFocus';
import Watched from '../../src/screens/Watched';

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

test('"What you\'ve watched": Remove leaves the focus on the line after it, not on "Clear everything"', async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Watched route={{} as never} navigation={{push: () => {}, goBack: () => {}} as never} />)));
  const line = (label: string) => tree.root.findAll(n => (n.type as unknown) === 'Line' && n.props.label === label)[0]?.props;
  line('Dune').node.requestTVFocus();
  await wait();
  await act(async () => line('Dune').onPress());
  const menu = mockThing('Remove');
  menu.requestTVFocus();
  await wait();
  // (the panel closes, and gives the focus back to the line it was opened from)
  line('Dune').node.requestTVFocus();
  await act(async () => mockItems.find(i => i.label === 'Remove')!.onPress());
  await wait();
  expect(line('Dune')).toBeUndefined();
  expect(mockFocus.on).toBe('Heat');
  await act(async () => tree.unmount());
});
