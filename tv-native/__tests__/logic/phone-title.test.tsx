// A title's page on the phone (src/phone/screens/Detail.tsx): where the trailer is asked for.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  FlatList: (p: {ListHeaderComponent: React.ReactNode}) => jest.requireActual('react').createElement('Page', null, p.ListHeaderComponent),
  useWindowDimensions: () => ({width: 390, height: 844, fontScale: 1}),
}));
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true, useNavigation: () => ({canGoBack: () => true, goBack: () => {}})}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 24, bottom: 0, left: 0, right: 0})}));
const mockIt: {begun: boolean; waiting: object | null; trailers: string[]} = {begun: false, waiting: null, trailers: ['abc']};
jest.mock('../../src/title/usePage', () => ({
  usePage: () => ({
    page: {
      t: {name: 'A film', isShow: false, imdbId: 'tt1', type: 'movie', seasons: [], genres: [], trailers: mockIt.trailers},
      state: null, jobs: [], ready: true, whole: true, season: null, place: {begun: mockIt.begun, minutes: 0, share: 0}, profileId: 'p1', retry: () => {},
    },
    act: {word: 'Play', plays: true}, from: [], waiting: mockIt.waiting,
  }),
}));
jest.mock('../../src/title/around', () => ({useAround: () => ({people: [], similar: [], series: null})}));
jest.mock('../../src/title/data', () => ({asCard: (t: object) => t, epCards: () => [], foldAt: () => 0}));
jest.mock('../../src/phone/title/here', () => ({useHere: () => null}));
jest.mock('../../src/phone/offline/pages', () => ({idHere: () => null}));
jest.mock('../../src/phone/offline/pageRules', () => ({}));
jest.mock('../../src/title/get', () => ({jobOf: () => null}));
jest.mock('../../src/downloadsPage', () => ({}));
jest.mock('../../src/openItem', () => ({openItem: () => {}}));
jest.mock('../../src/overlay', () => ({openPeek: () => {}}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));
jest.mock('../../src/useArrived', () => ({useArrived: () => true}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/phone/nav', () => ({goTab: () => {}, pushPhone: () => {}}));
jest.mock('../../src/phone/tabs', () => ({setTab: () => {}}));
jest.mock('../../src/phone/offline/reach', () => ({useNoConnection: () => false, useWhy: () => null, useSaysSo: () => {}}));
jest.mock('../../src/phone/offline/store', () => ({useOffline: () => []}));
jest.mock('../../src/phone/offline/RestTitle', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/sheets/PersonSheet', () => ({openPerson: () => {}}));
const mockTrailer = jest.fn();
jest.mock('../../src/phone/title/More', () => ({trailer: (p: object) => mockTrailer(p), openEpisode: () => {}, openSeason: () => {}}));
jest.mock('../../src/phone/title/Cast', () => () => null);
jest.mock('../../src/phone/title/Episodes', () => ({}));
jest.mock('../../src/phone/title/Notes', () => ({}));
jest.mock('../../src/phone/title/Tools', () => () => null);
jest.mock('../../src/phone/title/Versions', () => ({openVersions: () => {}}));
jest.mock('../../src/phone/ui/Bone', () => () => null);
jest.mock('../../src/phone/ui/Btn', () => ({__esModule: true, default: 'Btn', IconBtn: 'IconBtn'}));
jest.mock('../../src/phone/ui/Dock', () => ({useDockSpace: () => 80}));
jest.mock('../../src/phone/ui/Empty', () => 'Empty');
jest.mock('../../src/phone/ui/Hero', () => ({__esModule: true, default: 'Hero', useSideways: () => false}));
jest.mock('../../src/phone/ui/Icon', () => 'Icon');
jest.mock('../../src/phone/ui/Shelf', () => 'Shelf');
jest.mock('../../src/phone/ui/Tap', () => 'Tap');
jest.mock('../../src/phone/ui/sides', () => ({useSides: () => ({})}));

import Detail from '../../src/phone/screens/Detail';

type Node = TestRenderer.ReactTestInstance;
const draw = async (over: Partial<typeof mockIt> = {}) => {
  Object.assign(mockIt, {begun: false, waiting: null, trailers: ['abc']}, over);
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => void (tree = TestRenderer.create(<Detail {...({route: {params: {item: {id: 'a'}}}, navigation: {}} as unknown as React.ComponentProps<typeof Detail>)} />)));
  return tree.root.findAll(n => (n.type as unknown) === 'Tap' && n.props.uiId === 'detail.trailer');
};
const inside = (n: Node | null, name: string): boolean => !!n && ((n.type as unknown) === name || inside(n.parent, name));
const back = (n: Node) => n.parent!.findAll(x => (x.type as unknown) === 'IconBtn').map(x => x.props.says);

test('Trailer stands in the bar, on the line of Back, and not in the picture', async () => {
  const [it, ...more] = await draw();
  expect(more).toEqual([]);
  expect(inside(it, 'Page')).toBe(false);
  let bar: Node = it;
  while (!back(bar).length) bar = bar.parent!; // (the row that holds Back holds it too, itself and not in a layer of its own)
  expect(back(bar)).toEqual(['Back']);
  expect(it.props.style.position).toBeUndefined();
  expect(it.props.style.minHeight).toBeGreaterThanOrEqual(44);
  it.props.onPress();
  expect(mockTrailer).toHaveBeenCalledWith(expect.objectContaining({profileId: 'p1'}));
});

test.each([
  ['begun: it is under More', {begun: true}],
  ['on its way here', {waiting: {share: 0.4, words: 'Ready in 5 minutes'}}],
  ['none is known', {trailers: []}],
])('no Trailer in the bar when it is %s', async (_, over) => {
  expect(await draw(over)).toEqual([]);
});
