// The phone in very large letters: no word breaks in two, no time is cut in half. And a code's empty field.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

let mockSize = {width: 390, height: 844, fontScale: 1};
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    FlatList: (p: Record<string, any>) => R.createElement(R.Fragment, null, p.data.map((item: any, index: number) => R.createElement(R.Fragment, {key: index}, p.renderItem({item, index})))),
    TextInput: 'TextInput',
    useWindowDimensions: () => mockSize,
  };
});
function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
jest.mock('@react-navigation/native', () => ({StackActions: {}}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('react-native-svg', () => ({__esModule: true, default: 'Svg', Circle: 'Circle'}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/navSection', () => ({useMe: () => ({name: 'A'})}));
jest.mock('../../src/rootNav', () => ({navRef: {isReady: () => false}}));
jest.mock('../../src/phone/arrivals', () => ({useArrivals: () => ({share: null, news: false})}));
jest.mock('../../src/phone/ui/Face', () => mockHost('Face'));
jest.mock('../../src/phone/ui/foot', () => ({useAboveDock: () => 0}));
jest.mock('../../src/realtime', () => ({isOpen: () => true, onLibraryNews: () => {}}));
jest.mock('../../src/phone/ui/Icon', () => mockHost('Icon'));
jest.mock('../../src/phone/ui/Tap', () => mockHost('Tap'));
jest.mock('../../src/phone/ui/Pic', () => ({...mockHost('Pic'), posterArt: () => [], wideArt: () => [], artSrc: () => ({src: null})}));
jest.mock('../../src/phone/ui/Track', () => mockHost('Track'));
jest.mock('../../src/phone/ui/Top', () => ({useBarBottom: () => 90}));
jest.mock('../../src/phone/lowEnd', () => ({FADE_MS: 0, LISTS: {}}));

import type {HeroItem} from '../../src/api';
import Cast from '../../src/phone/title/Cast';
import Card from '../../src/phone/ui/Card';
import Dock from '../../src/phone/ui/Dock';
import Field from '../../src/phone/ui/Field';
import Head from '../../src/phone/ui/Head';

type Node = TestRenderer.ReactTestInstance;
let tree: TestRenderer.ReactTestRenderer;
const draw = (fontScale: number, what: React.ReactElement) => {
  mockSize = {...mockSize, fontScale};
  act(() => void (tree = TestRenderer.create(what)));
  return tree.root;
};
afterEach(() => act(() => tree.unmount()));
const style = (n: Node) => Object.assign({}, ...[n.props.style].flat(9));
const text = (root: Node, says: string) => root.find(n => (n.type as unknown) === 'Text' && n.children.join('') === says);
const said = (n: Node | string): string => (typeof n === 'string' ? n : n.children.map(said).join(''));

test('a page\'s name keeps its own width beside a button, so the button goes under it when there is no room', () => {
  const head = <Head title="Downloads" right={<Card item={{id: 'a', title: 'A', type: 'movie'} as HeroItem} width={140} onPress={() => {}} />} />;
  const large = text(draw(2, head), 'Downloads');
  expect(style(large).flex).toBeUndefined();
  // (growing and shrinking at once, the layout takes its width as nothing and never breaks the line)
  expect([style(large).flexGrow, style(large).flexShrink]).toEqual([1, undefined]);
  expect(style(large.parent!)).toMatchObject({flexDirection: 'row', flexWrap: 'wrap'});
  act(() => tree.unmount());
  mockSize.width = 320;
  expect(style(text(draw(1, head), 'Downloads')).flex).toBeUndefined();
  act(() => tree.unmount());
  mockSize.width = 390;
  const plain = text(draw(1, head), 'Downloads');
  expect([style(plain).flex, style(plain.parent!).flexWrap]).toEqual([1, undefined]);
});

test('"Downloads" stands whole in the dock of a small phone', () => {
  const WORD = 63; // (as wide as it is at 11.5, measured)
  for (const [width, letters] of [[320, 1.15], [360, 1.3], [390, 2]]) {
    mockSize.width = width;
    const word = text(draw(letters, <Dock routes={['Home']} />), 'Downloads');
    expect((width - 12) / 5 - 2 * (style(word).marginHorizontal || 0)).toBeGreaterThanOrEqual(WORD * Math.min(letters, word.props.maxFontSizeMultiplier));
    act(() => tree.unmount());
  }
  mockSize.width = 390;
  draw(1, <Field value="" />);
});

test('"Christopher" is as wide as his photo at most', () => {
  const root = draw(2, <Cast people={[{id: 1, name: 'Christopher Nolan', role: 'Director', photo: null} as never]} onPress={() => {}} />);
  const name = text(root, 'Christopher Nolan');
  const w = style(root.find(n => (n.type as unknown) === 'Tap')).width;
  const LETTER = 0.54; // (of its size, in this weight)
  expect('Christopher'.length * LETTER * style(name).fontSize * Math.min(2, name.props.maxFontSizeMultiplier || 9)).toBeLessThanOrEqual(w);
});

test('the dots of a saved film stand beside the line under its name, not on the name', () => {
  const root = draw(2, <Card item={{id: 'a', title: 'Zz Clip two', type: 'movie'} as HeroItem} width={110} words={'2 min left · 13 MB'} more onPress={() => {}} onMenu={() => {}} />);
  const dots = root.find(n => (n.type as unknown) === 'Tap' && n.props.uiId === 'card.more');
  let box = dots.parent!;
  while ((box.type as unknown) !== 'View') box = box.parent!;
  expect(said(box)).toBe('2 min left\n13 MB');
});

test('a card says when it would be over, or nothing: not half of the time', () => {
  jest.useFakeTimers({now: new Date(2026, 11, 24, 0, 30)});
  const item = {id: 'a', title: 'Arrival', type: 'movie', progress: {position: 2000, duration: 6680, finished: false}} as never;
  const card = <Card item={item} width={257} wide going onPress={() => {}} />;
  expect(said(draw(1, card))).toMatch(/1h 18m left\s+ends/);
  act(() => tree.unmount());
  const large = said(draw(2, card));
  expect(large).toContain('1h 18m left');
  expect(large).not.toContain('ends');
  jest.useRealTimers();
});

test('the empty field of a code shows no caret: Android draws it at the far edge, not where the code will stand', () => {
  const caret = (root: Node) => root.find(n => (n.type as unknown) === 'TextInput').props.caretHidden;
  expect(caret(draw(1, <Field code value="" />))).toBe(true);
  act(() => tree.unmount());
  expect(caret(draw(1, <Field code value="K" />))).toBe(false);
  act(() => tree.unmount());
  expect(caret(draw(1, <Field value="" />))).toBe(false);
});
