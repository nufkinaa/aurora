// What is held, shared or replaced from a title (src/components/TitleMenu.tsx, src/title/share.ts and
// wrong.ts), as somebody who is quicker than the server meets it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({...jest.requireActual('./rn-stub.js'), ScrollView: 'ScrollView', BackHandler: {addEventListener: () => ({remove: () => {}})}}));
jest.mock('../../src/components/Focusable', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: ({invert, ...p}: Record<string, unknown>) => R.createElement('Focusable', p, typeof invert === 'function' ? invert('#fff') : null)};
});
jest.mock('../../src/components/Icon', () => ({__esModule: true, default: () => null}));
const mockPush = jest.fn();
jest.mock('../../src/rootNav', () => ({
  navRef: {isReady: () => false},
  rootNav: () => ({profileId: 'p1', profileName: 'Dana', nav: {}}),
  pushScreen: (...a: unknown[]) => mockPush(...a),
  currentRouteName: () => 'Home',
}));
jest.mock('../../src/pageAhead', () => ({titleAhead: () => {}, titleParams: (item: {id: string}) => (item.id === 'f1' ? {item, ahead: 3} : {item})}));
jest.mock('../../src/navSection', () => ({useMe: () => ({id: 'p1'})}));
const mockList: {read: unknown[] | null} = {read: null}; // My List as it was read last
jest.mock('../../src/useMyList', () => ({listThere: () => mockList.read}));
jest.mock('../../src/usage', () => ({track: () => {}, trackError: () => {}}));
jest.mock('../../src/focus', () => ({useKeyTrap: () => {}, afterFocusLeaves: (fn: () => void) => fn()}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (...a: unknown[]) => mockToast(...a)}));

import {api, HeroItem} from '../../src/api';
import TitleMenu from '../../src/components/TitleMenu';
import {imdbOf} from '../../src/leadWords';
import {setMyList} from '../../src/myList';
import {clearProfileCaches} from '../../src/profileScope';
import {useShare} from '../../src/title/share';
import {useWrong} from '../../src/title/wrong';

type Any = Record<string, unknown>;
const never = () => new Promise<never>(() => {});
let tree: TestRenderer.ReactTestRenderer;
const show = (el: React.ReactElement) => act(async () => void (tree = TestRenderer.create(el)));
const lines = () => tree.root.findAll(n => (n.type as unknown) === 'Focusable');
const labels = () => lines().map(n => n.props.accessibilityLabel);
const press = (label: string) => act(async () => lines().find(n => n.props.accessibilityLabel === label)!.props.onPress());
/** What the server answers when the test says so. */
const later = <T,>(value: T) => {
  let say = () => {};
  const answer = new Promise<T>(r => (say = () => r(value)));
  return {ask: () => answer, say: () => act(async () => say())};
};

beforeEach(() => {
  mockPush.mockClear();
  mockToast.mockClear();
});
afterEach(() => act(async () => tree.unmount()));

describe('the menu of a card', () => {
  const film = {id: 'f1', type: 'movie', title: 'The Film', imdbId: 'tt1'} as HeroItem;
  const menu = [['Play', 'Details', 'Remove from My List', 'Mark as not watched', 'Share'], ['Play', 'Details', 'Add to My List', 'Mark as not watched', 'Share']];
  test('all its lines are there in the first frame, once the list has been read on this TV', async () => {
    mockList.read = [film];
    Object.assign(api, {watchlist: never, state: never, stateKept: () => ({progress: {f1: {finished: true}}}), toggleWatchlist: async () => ({watchlist: {}})});
    await show(<TitleMenu item={film} />);
    expect(labels()).toEqual(menu[0]);
    await act(async () => tree.unmount());
    await setMyList('p1', film, false);
    await show(<TitleMenu item={film} />);
    expect(labels()).toEqual(menu[1]);
    await act(async () => tree.unmount());
    clearProfileCaches(); // (the next person's list is not this one's)
    mockList.read = null;
    await show(<TitleMenu item={film} />);
    expect(labels()).not.toEqual(expect.arrayContaining(['Add to My List']));
  });
  test('Details brings on the page that was made while focus rested on the card', async () => {
    Object.assign(api, {watchlist: never, state: never});
    await show(<TitleMenu item={film} />);
    await press('Details');
    expect(mockPush).toHaveBeenCalledWith('Detail', {item: film, ahead: 3});
  });
  test("Episodes: the show's page opens knowing its picture and its number in the catalogue", async () => {
    Object.assign(api, {watchlist: never, state: never});
    await show(<TitleMenu item={{id: 'e3', showId: 's1', showTitle: 'The Show', title: 'Name 3', season: 1, episode: 3, cover: '/img/s1', seriesKey: 's:tt7'} as HeroItem} />);
    await press('Episodes');
    const {item} = mockPush.mock.calls[0][1];
    expect(item).toMatchObject({id: 's1', type: 'show', title: 'The Show', cover: '/img/s1'});
    expect([item.season, item.episode, imdbOf(item)]).toEqual([undefined, undefined, 'tt7']);
  });
});

describe('Back before the server has answered: whatever is open by then stays open', () => {
  test('a recommendation: it is sent, and said', async () => {
    const sent = later({sent: ['p2'], line: 'Sent to Noa'});
    Object.assign(api, {recommendPeople: async () => ({people: [{id: 'p2', name: 'Noa', state: 'ok'}]}), household: async () => ({items: []}), householdSent: async () => ({items: []}), recommend: sent.ask});
    const close = jest.fn();
    let share: ReturnType<typeof useShare>;
    const Probe = () => ((share = useShare({id: 'f1', type: 'movie', title: 'The Film', imdbId: 'tt1'} as never, 'tt1', close)), null);
    await show(<Probe />);
    await act(async () => share.toggle(share.people![0]));
    await act(async () => void share.send());
    await act(async () => tree.unmount());
    await sent.say();
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });
  test('another version: it is asked for, and said', async () => {
    const asked = later({});
    Object.assign(api, {replaceView: async () => ({can: true, active: null}), replaceSources: async () => ({streams: [{infoHash: 'a', fileIdx: 0, release: 'a', recommended: true}]}), replaceRequest: asked.ask});
    const close = jest.fn();
    let wrong: ReturnType<typeof useWrong>;
    const Probe = () => ((wrong = useWrong({libraryId: 'f1', title: 'The Film'}, 'tv', close)), null);
    await show(<Probe />);
    await act(async () => void wrong.pick('sound', 'Bad sound'));
    await act(async () => tree.unmount());
    await asked.say();
    expect(mockToast.mock.calls[0][0]).toBe('Getting another one. This one plays until then.');
    expect(close).not.toHaveBeenCalled();
  });
});

test('nothing better is found, and whoever runs Aurora is told: also which title it is', async () => {
  const told = jest.fn(async (..._: unknown[]) => ({}));
  Object.assign(api, {replaceView: async () => ({can: true, active: null}), replaceSources: async () => ({streams: []}), report: told});
  let wrong: ReturnType<typeof useWrong>;
  const Probe = () => ((wrong = useWrong({libraryId: 'e3', title: 'The Show, S1 E3'}, 'tv', () => {})), null);
  await show(<Probe />);
  await act(async () => wrong.pick('sound', 'The sound is bad'));
  await act(async () => wrong.tell());
  expect(told).toHaveBeenCalledWith('Problem with this copy: The sound is bad', expect.objectContaining({title: 'The Show, S1 E3', itemId: 'e3'}), 'Dana');
});

test('another version nobody has yet: said in whole sentences', async () => {
  const job: Any = {id: 'j1', status: 'approved', retryAt: 5, mine: true};
  Object.assign(api, {replaceView: async () => ({can: false, active: {jobId: 'j1', mine: true, status: 'approved'}}), myDownloads: async () => [job]});
  let wrong: ReturnType<typeof useWrong>;
  const Probe = () => ((wrong = useWrong({libraryId: 'f1', title: 'The Film'}, 'tv', () => {})), null);
  await show(<Probe />);
  expect(wrong!.active!.words).toBe('No copy yet. Aurora keeps looking. This one plays until then.');
});

test('the other version is in while its panel is still up: the panel goes, and never asks what is wrong with the new one', async () => {
  jest.useFakeTimers();
  let active: Any | null = {jobId: 'j1', mine: true, status: 'downloading', progress: 0.9};
  Object.assign(api, {replaceView: async () => ({can: !active, active}), myDownloads: async () => []});
  const close = jest.fn();
  const Probe = () => (useWrong({libraryId: 'f1', title: 'The Film'}, 'tv', close), null);
  await show(<Probe />);
  await act(async () => jest.advanceTimersByTime(4100));
  expect(close).not.toHaveBeenCalled();
  active = null;
  await act(async () => jest.advanceTimersByTime(4100));
  jest.useRealTimers();
  expect(close).toHaveBeenCalledTimes(1);
});
