// The faces sorted by mood: the rules both apps share, the TV's page as the remote drives it, and the phone's sheet.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.children as never)};
}
type MockList = {data: {id: string}[]; renderItem: (x: {item: unknown; index: number}) => unknown; ListHeaderComponent?: unknown};
let mockWindow = {width: 412, height: 890};
const mockScroll = jest.fn();
jest.mock('react-native', () => {
  const R = jest.requireActual('react');
  return {
    ...jest.requireActual('./rn-stub.js'),
    useWindowDimensions: () => mockWindow,
    FlatList: R.forwardRef((p: MockList, ref: unknown) => {
      R.useImperativeHandle(ref, () => ({scrollToOffset: mockScroll}));
      return R.createElement('List', p, p.ListHeaderComponent, p.data.map((item, index) => R.createElement(R.Fragment, {key: item.id}, p.renderItem({item, index}))));
    }),
  };
});
for (const c of ['components/Face', 'components/Focusable', 'components/NavRail', 'components/Page', 'components/Words', 'phone/ui/Face', 'phone/ui/Field', 'phone/ui/Tap', 'phone/ui/Words'])
  jest.doMock(`../../src/${c}`, () => mockHost(c.replace(/^components\//, '').replace(/^phone\/ui\//, '')));
jest.mock('../../src/phone/ui/Btn', () => ({...mockHost('Btn'), Stack: 'Stack'}));
jest.mock('../../src/phone/ui/Sheet', () => {
  const R = jest.requireActual('react');
  return {...mockHost('Sheet'), default: (p: Record<string, unknown>) => R.createElement('Sheet', null, p.children, p.footer), CloseBtn: 'CloseBtn', PAD: 20, useCloseSheet: () => () => {}, useSheetRoom: () => 372};
});
jest.mock('../../src/phone/settings/server', () => ({pickPhoto: jest.fn(), said: String}));
let mockMe: object = {};
jest.mock('../../src/navSection', () => ({useMe: () => mockMe}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/navigation', () => ({}));
jest.mock('../../src/navLock', () => ({leavePage: () => {}}));
jest.mock('../../src/overlay', () => ({closeOverlay: () => {}}));
const mockSave = jest.fn((..._: unknown[]) => Promise.resolve());
jest.mock('../../src/faceSave', () => ({saveFace: (...a: unknown[]) => mockSave(...a)}));

import {FACES, MOODS} from '../../src/faceList';
import {inMood, landing, moodsOf, offeredTo} from '../../src/faceMoods';
const YourFace = require('../../src/screens/YourFace').default;
const FaceSheet = require('../../src/phone/settings/FaceSheet').default;

const of = (name: string) => FACES.find(f => f.name === name)!;
const named = (mood: string, kid = false) => inMood(offeredTo(kid), mood).map(f => f.says);
let tree: TestRenderer.ReactTestRenderer;
const show = (el: React.ReactElement) => act(async () => void (tree = TestRenderer.create(el, {createNodeMock: e => ({node: (e.props as {accessibilityLabel?: string}).accessibilityLabel})})));
const all = (type: string) => tree.root.findAll(n => (n.type as unknown) === type);
const one = (type: string) => all(type)[0].props;
const saysOf = (label: string) => label.split(', ')[0];

describe('the rules', () => {
  test('"All", then the moods in their order, each with faces, and every face in exactly one', () => {
    expect(moodsOf(FACES).map(m => m.says)).toEqual(['All', ...MOODS.map(m => m.says)]);
    expect(inMood(FACES, '')).toBe(FACES);
    const sorted = MOODS.flatMap(m => inMood(FACES, m.id));
    expect(sorted).toHaveLength(FACES.length);
    expect(new Set(sorted).size).toBe(FACES.length);
  });

  test('Children mode: none for grown-ups, and a mood that has no other has no word', () => {
    expect(offeredTo(true).some(f => f.grown)).toBe(false);
    expect(offeredTo(false)).toHaveLength(FACES.length);
    expect(moodsOf(FACES.filter(f => f.mood === 'angry')).map(m => m.id)).toEqual(['', 'angry']);
  });

  test('down from the words: their own where it is in sight, else the first', () => {
    const [a, b, c] = FACES;
    expect(landing([a, b, c], b, 2)).toBe(b);
    expect(landing([a, b, c], c, 2)).toBe(a);
    expect(landing([a, b, c], null, 2)).toBe(a);
  });
});

describe('the TV', () => {
  const page = () => show(<YourFace navigation={{goBack: () => {}}} route={{}} />);
  const faces = () => all('Focusable').map(f => saysOf(f.props.accessibilityLabel));
  const door = () => one('TVFocusGuideView').destinations.map((d: {node: string}) => d.node);
  const pick = (id: string) => act(async () => one('Words').onPick(id));
  const claimed = () => all('Focusable').filter(f => f.props.hasTVPreferredFocus).map(f => f.props.accessibilityLabel);

  test('it opens on all of them, at their own; a word shows its faces, takes no focus, and leads down to the first', async () => {
    mockMe = {avatar: '🦥'};
    await page();
    expect(one('Words')).toMatchObject({on: ''});
    expect(faces()).toEqual(named(''));
    expect(claimed()).toEqual([`Sloth, ${of('sloth').look}, chosen`]);
    expect(door()).toEqual([]);
    await pick('angry');
    expect(faces()).toEqual(named('angry'));
    expect(claimed()).toEqual([]);
    expect(door().map(saysOf)).toEqual(named('angry').slice(0, 1));
    expect(all('Text')[0].props.children).toBe(named('angry')[0]); // (large at the left: the one that comes next)
  });

  test('in the mood of their own face, down leads to that one; once the focus was there, back to where it was', async () => {
    mockMe = {avatar: '🦥'};
    await page();
    await pick(of('sloth').mood);
    expect(door().map(saysOf)).toEqual(['Sloth']);
    await act(async () => all('Focusable')[0].props.onFocusChange(true));
    expect(door()).toEqual([]);
    await pick('neon');
    expect(door().map(saysOf)).toEqual(named('neon').slice(0, 1));
  });

  test('the menu is at the left of every row, in every mood', async () => {
    mockMe = {avatar: '🦥', kids: {maxAge: 7}};
    await page();
    for (const m of ['', ...MOODS.map(x => x.id)]) {
      if (m) await pick(m);
      expect(faces()).toEqual(named(m, true));
      expect(all('Focusable').map(f => f.props.edgeLeft)).toEqual(all('Focusable').map((_, i) => i % 7 === 0));
    }
  });
});

describe('the phone', () => {
  const me = {id: 'p1', name: 'Noa', avatar: '🦥', color: '#38b26c'};
  const faces = () => all('Tap').filter(t => t.props.accessibilityLabel.includes(', '));
  const names = () => faces().map(t => saysOf(t.props.accessibilityLabel));
  const pick = (id: string) => act(async () => one('Words').onChange(id));

  test('a word shows its faces in the same room; a face taken there is the one that is saved', async () => {
    await show(<FaceSheet me={me as never} />);
    expect(names()).toEqual(named(''));
    expect(one('List').initialScrollIndex).toBeGreaterThan(0); // (their own is far down)
    const room = () => tree.root.findAll(n => n.props.accessibilityLabel === 'Face')[0].props.style;
    const before = room();
    await pick('angry');
    expect(names()).toEqual(named('angry'));
    expect(one('List').initialScrollIndex).toBe(0);
    expect(mockScroll).not.toHaveBeenCalled();
    expect(room()).toEqual(before);
    await act(async () => faces()[1].props.onPress());
    expect(faces().map(t => t.props.accessibilityState.checked).indexOf(true)).toBe(1);
    await act(async () => all('Btn').filter(b => b.props.label === 'Save')[0].props.onPress());
    const taken = inMood(FACES, 'angry')[1];
    expect(mockSave).toHaveBeenCalledWith('p1', {name: 'Noa', avatar: taken.id, color: taken.colour}, false);
  });

  test('a phone on its side: the name and the words go along with the faces, which come up with their word', async () => {
    mockWindow = {width: 890, height: 412};
    await show(<FaceSheet me={me as never} />);
    mockWindow = {width: 412, height: 890};
    const list = all('List')[0];
    expect(list.findAll(n => (n.type as unknown) === 'Field')).toHaveLength(1);
    expect(list.props.initialScrollIndex).toBe(0);
    expect(mockScroll).not.toHaveBeenCalled();
    await act(async () => {
      list.findAll(n => !!n.props.onLayout)[0].props.onLayout({nativeEvent: {layout: {y: 190}}});
      list.findAll(n => (n.type as unknown) === 'Words')[0].props.onChange('neon');
    });
    expect(names()).toEqual(named('neon'));
    expect(mockScroll).toHaveBeenCalledWith({offset: 190, animated: true});
  });
});
