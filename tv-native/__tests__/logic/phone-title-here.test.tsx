// A title's page with no connection (src/phone/screens/Detail.tsx, title/here.tsx): what is on this phone
// plays, what needs the server is dimmed, and it fills itself when the server is back.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {Saved} from '../../src/phone/offline/store';

const mockNow: {away: string | null; page: any; saved: any[]; kept: any} = {away: null, page: {}, saved: [], kept: null};
const mockRetry = jest.fn();
const mockPush = jest.fn();
const mockRemove = jest.fn();
let mockMenu: any = null;
let mockDoors: any = null;
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true}));
jest.mock('../../src/title/usePage', () => ({
  usePage: (_p: object, _n: object, _l: boolean, doors: object) => (
    (mockDoors = doors),
    {page: {state: null, jobs: [], season: null, place: {}, profileId: 'p1', kids: false, retry: mockRetry, ...mockNow.page}, setSeason: () => {}, from: [], listed: false, list: () => {}, line: null, waiting: null, act: {word: 'Live'}}
  ),
}));
jest.mock('../../src/title/around', () => ({useAround: () => ({people: [], similar: [], series: null})}));
jest.mock('../../src/downloadsPage', () => ({}));
jest.mock('../../src/openItem', () => ({openItem: () => {}}));
jest.mock('../../src/overlay', () => ({openPeek: () => {}, closeOverlay: () => {}, openPanel: (el: {props: object}) => (mockMenu = el.props)}));
jest.mock('../../src/toast', () => ({showToast: jest.fn()}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));
jest.mock('../../src/useArrived', () => ({useArrived: () => true}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
jest.mock('../../src/api', () => ({api: {stateKept: () => null}, artSrc: () => ({}), imgSrc: () => null}));
jest.mock('../../src/phone/nav', () => ({goTab: () => {}, pushPhone: (...a: unknown[]) => mockPush(...a)}));
jest.mock('../../src/phone/native', () => ({phoneNative: {haptic: () => {}}}));
jest.mock('../../src/phone/offline/reach', () => ({useNoConnection: () => !!mockNow.away, useWhy: (cut: boolean) => mockNow.away || (cut ? 'server' : null), useSaysSo: () => {}, stillPlays: (w: string) => `${w}, still plays`}));
jest.mock('../../src/phone/offline/store', () => ({useOffline: () => mockNow.saved, removeOffline: (...a: unknown[]) => mockRemove(...a)}));
jest.mock('../../src/phone/offline/pages', () => ({idHere: () => null, useKept: () => mockNow.kept}));
jest.mock('../../src/phone/offline/lines', () => ({copyLines: () => [{label: 'Stop'}]}));
jest.mock('../../src/phone/offline/RestTitle', () => 'Rest');
jest.mock('../../src/phone/sheets/PersonSheet', () => ({openPerson: () => {}}));
jest.mock('../../src/phone/title/Body', () => 'Body');
jest.mock('../../src/phone/title/device', () => ({canDownload: () => true, isHere: (c: {state: string}) => c?.state === 'done', shortly: (c: {state: string}) => (c.state === 'done' ? 'Downloaded' : '40%')}));
jest.mock('../../src/phone/title/More', () => ({inShort: (s: string) => s}));
jest.mock('../../src/phone/title/Notes', () => ({}));
jest.mock('../../src/phone/title/Tools', () => ({__esModule: true, default: 'Tools', ToolRow: 'ToolRow'}));
jest.mock('../../src/phone/title/Versions', () => ({}));
jest.mock('../../src/phone/ui/Dock', () => ({useDockSpace: () => 80}));
jest.mock('../../src/phone/ui/Empty', () => 'Empty');
jest.mock('../../src/phone/ui/Icon', () => 'Icon');
jest.mock('../../src/phone/ui/Menu', () => 'Menu');
jest.mock('../../src/phone/ui/Tap', () => 'Tap');
jest.mock('../../src/phone/ui/Top', () => ({__esModule: true, default: 'Top', useBarBottom: () => 60}));

import Detail from '../../src/phone/screens/Detail';
import {showToast} from '../../src/toast';

const ep = (episode: number, over: Partial<Saved> = {}): Saved => ({id: `e${episode}`, profileId: 'p1', title: `Episode ${episode}`, showId: 'silo', showTitle: 'Silo', season: 1, episode, duration: 3000, quality: '720', sizeBytes: 1e9, file: '/x', subs: [], state: 'done', pct: 1, at: 1, ...over});
const lost = {t: {name: 'Silo', poster: null, trailers: [], imdbId: null}, ready: true, cut: true, gone: null};
const back = {t: {...lost.t, lib: {id: 'silo'}}, ready: true, cut: false, gone: null};
const goBack = jest.fn();
let tree: TestRenderer.ReactTestRenderer;
const el = (params: object) => <Detail {...({route: {params: {item: {id: 'silo', type: 'show', title: 'Silo'}, ...params}}, navigation: {canGoBack: () => true, goBack}} as unknown as React.ComponentProps<typeof Detail>)} />;
const draw = (params: object = {here: true}) => act(async () => void (tree = TestRenderer.create(el(params))));
const again = (over: object, params: object = {here: true}) => act(async () => (Object.assign(mockNow, over), tree.update(el(params))));
const all = (name: string) => tree.root.findAllByType(name as never);
const body = () => all('Body')[0]?.props;
const tools = () => body().tools.type(body().tools.props).props;
beforeEach(() => {
  jest.clearAllMocks();
  mockMenu = null;
  Object.assign(mockNow, {away: 'line', page: lost, saved: [ep(1), ep(2)], kept: null});
});

test('no connection: the page of what is on this phone; its copies play, the server\'s tools are dimmed', async () => {
  await draw();
  expect(body()).toMatchObject({alone: true, why: 'line, still plays', act: {nothing: false, plays: true}});
  body().act.press();
  expect(mockPush).toHaveBeenCalledWith('OfflinePlayer', {id: 'e1'});
  body().onPlay({season: 1, episode: 2});
  expect(mockPush).toHaveBeenLastCalledWith('OfflinePlayer', {id: 'e2'});
  body().onPlay({season: 1, episode: 3});
  expect(mockPush).toHaveBeenCalledTimes(2);
  expect(showToast).toHaveBeenCalledWith("That episode isn't on this device");
  const t = tools();
  expect([t.list, t.rate, t.share, t.more].map(x => x.disabled)).toEqual([true, true, true, true]);
  t.down.onPress();
  mockMenu.lines[0].onPress();
  expect(mockRemove).toHaveBeenCalledWith(mockNow.saved, 'Removed 2 episodes of Silo');
});

test('opened from anywhere, not only from Downloads', async () => {
  await draw({});
  expect(body()?.alone).toBe(true);
});

test('Children mode: no Download', async () => {
  mockNow.page = {...lost, kids: true};
  await draw();
  expect(tools().down).toBeNull();
});

test('begun: More holds its beginning', async () => {
  mockNow.saved = [ep(1, {position: 900, positionAt: 9})];
  await draw();
  tools().more.onPress();
  mockMenu.lines[0].onPress();
  expect(mockPush).toHaveBeenCalledWith('OfflinePlayer', {id: 'e1', restart: true});
});

test('still coming in: a page with nothing to play yet', async () => {
  mockNow.saved = [ep(1, {state: 'saving', pct: 0.4})];
  await draw();
  expect(body().act).toMatchObject({word: 'Not on this device yet', nothing: true});
  expect(tools().down.label).toBe('40%');
});

test('nothing of it here: it waits; what was kept is still being looked up: nothing wrong is said', async () => {
  Object.assign(mockNow, {saved: [], page: {...lost, ready: true}});
  await draw();
  expect([all('Rest').length, all('Body').length]).toEqual([1, 0]);
  Object.assign(mockNow, {saved: [ep(1)], kept: undefined});
  await draw();
  expect([all('Rest').length, all('Body').length, all('Empty').length]).toEqual([0, 0, 0]);
});

test('the server is back: the page stands until the whole one is there', async () => {
  await draw();
  await again({away: null, page: {...lost, cut: false, ready: false}});
  expect(body()).toMatchObject({alone: true, why: null});
  await again({page: back});
  expect(body().act.word).toBe('Live');
  expect(mockDoors.own.has({season: 1, episode: 2})).toBe(true); // (opened from Downloads: Play is still the copy)
  mockDoors.own.play({season: 1, episode: 2}, true);
  expect(mockPush).toHaveBeenLastCalledWith('OfflinePlayer', {id: 'e2', restart: true});
});

test('the whole page was there when the line went: it stays as it is unless there is no connection at all', async () => {
  Object.assign(mockNow, {away: null, page: back});
  await draw();
  await again({page: {...back, cut: true}});
  expect(body().act.word).toBe('Live');
  await again({away: 'line'});
  expect(body()).toMatchObject({alone: true});
});

test('taken off the server since: the page of what is here, and why', async () => {
  Object.assign(mockNow, {away: null, page: {...lost, cut: false, gone: {why: 'missing'}}});
  await draw();
  expect(body()).toMatchObject({alone: true, why: 'gone, still plays'});
  mockNow.page = {...lost, cut: false, gone: {why: 'closed', message: 'no'}};
  await draw();
  expect([all('Body').length, all('Empty').length]).toEqual([0, 1]); // (closed for this profile stays closed)
});

test('its last copy is taken off: back to where one came from; brought back in time, it is there', async () => {
  await draw();
  await again({saved: []});
  expect(goBack).toHaveBeenCalledTimes(1);
  expect(all('Rest')).toHaveLength(0);
});

test('nobody answered: it asks again by itself', async () => {
  jest.useFakeTimers();
  await draw();
  await act(async () => void jest.advanceTimersByTime(5000));
  expect(mockRetry).toHaveBeenCalled();
  jest.useRealTimers();
});
