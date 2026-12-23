// The TV's Downloads page (src/screens/Downloads.tsx): what a press does to somebody's download.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

function mockHost(name: string) {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement(name, p, p.head as never, p.empty as never, p.children as never)};
}
jest.mock('../../src/components/Btn', () => mockHost('Btn'));
jest.mock('../../src/components/Grid', () => ({...mockHost('Grid'), GridWaiting: () => null}));
const mockDrawn: string[] = [];
jest.mock('../../src/components/TitleLine', () => {
  const Line = mockHost('TitleLine').default;
  return {__esModule: true, default: (p: Record<string, unknown>) => (mockDrawn.push(p.title as string), Line(p)), lineH: () => 90};
});
jest.mock('../../src/components/NavRail', () => mockHost('NavRail'));
jest.mock('../../src/components/Page', () => mockHost('PageHead'));
jest.mock('../../src/components/States', () => ({Empty: mockHost('Empty').default, ErrorState: mockHost('ErrorState').default}));
const mockApi = {
  myDownloads: jest.fn(),
  state: jest.fn(() => Promise.resolve({progress: {}})),
  serverInfo: jest.fn(() => Promise.resolve({adminName: 'Dana'})),
  downloadCancel: jest.fn(() => Promise.resolve({})),
  downloadDismiss: jest.fn(() => Promise.resolve({})),
  downloadSeen: jest.fn(() => Promise.resolve({})),
  requestDownload: jest.fn((_: Record<string, unknown>) => Promise.resolve({})),
};
jest.mock('../../src/api', () => ({api: new Proxy({}, {get: (_, k) => (mockApi as Record<string, unknown>)[k as string]})}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/authFlow', () => ({adminWord: (n?: string) => n || 'the admin'}));
let mockLive = true;
jest.mock('@react-navigation/native', () => ({useIsFocused: () => mockLive}));
jest.mock('../../src/focus', () => ({...jest.requireActual('../../src/focus'), useFocusFallback: () => {}}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));
jest.mock('../../src/navSection', () => ({goSection: jest.fn()}));
const mockOpen = jest.fn();
const mockReplace = jest.fn();
jest.mock('../../src/overlay', () => ({openActions: (o: unknown) => mockOpen(o), openReplace: (o: unknown) => mockReplace(o)}));
const mockSocket: Record<string, (d: object) => void> = {};
jest.mock('../../src/realtime', () => ({
  isOpen: () => true,
  onMessage: (type: string, fn: (d: object) => void) => {
    mockSocket[type] = fn;
    return () => {};
  },
}));
jest.mock('../../src/toast', () => ({showToast: jest.fn()}));
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));

import {noteFocus} from '../../src/focus';
import DownloadsScreen from '../../src/screens/Downloads';

const job = (id: string, over: object = {}) => ({id, mine: true, status: 'downloading', type: 'movie', title: id, imdbId: `tt-${id}`, infoHash: `h-${id}`, at: new Date().toISOString(), ...over});
const nav = {push: jest.fn()};
let r: TestRenderer.ReactTestRenderer;
const screen = () => React.createElement(DownloadsScreen as React.ComponentType<object>, {navigation: nav, route: {params: undefined}} as object);
const mockFocus = jest.fn();
const nodes: Record<string, {requestTVFocus: () => void}> = {};
const mount = async (jobs: object[]) => {
  mockApi.myDownloads.mockResolvedValue(jobs);
  await act(async () => {
    r = TestRenderer.create(screen(), {
      createNodeMock: el => {
        const {title} = el.props as {title: string};
        return (nodes[title] = {requestTVFocus: () => mockFocus(title)});
      },
    });
  });
};
const all = (name: string) => r.root.findAll(n => (n.type as unknown) === name).map(n => n.props);
const lines = () => all('TitleLine').map(p => p.title);
const press = (title: string) => act(async () => all('TitleLine').find(p => p.title === title)!.onPress());
const panel = () => mockOpen.mock.calls[mockOpen.mock.calls.length - 1][0] as {title: string; items: {label: string; onPress: () => void}[]};
const choose = (label: string) => act(async () => panel().items.find(i => i.label === label)!.onPress());

beforeEach(() => {
  mockLive = true;
  jest.useFakeTimers();
  jest.clearAllMocks();
});
afterEach(async () => {
  await act(async () => r.unmount());
  jest.useRealTimers();
});

test('stopping one always asks first', async () => {
  await mount([job('Heat', {etaSec: 100, progress: 0.5})]);
  expect(all('TitleLine')[0]).toMatchObject({title: 'Heat', sub: 'Ready in about 2 minutes', share: 0.5});
  await press('Heat');
  await choose('Stop getting it');
  expect(mockApi.downloadCancel).not.toHaveBeenCalled();
  expect(panel()).toMatchObject({title: 'Stop getting Heat?', items: [{label: 'Keep going'}, {label: 'Stop'}]});
  await choose('Stop');
  expect(mockApi.downloadCancel).toHaveBeenCalledWith('Heat', 'p1');
  expect(lines()).toEqual([]);
});

test('one that was not found can be asked for again; one the admin refused cannot', async () => {
  await mount([job('Heat', {status: 'error', quality: '1080p', season: null}), job('Alien', {status: 'declined'})]);
  expect(lines()).toEqual(["Couldn't find Heat", 'Dana said no to Alien']);
  await press('Dana said no to Alien');
  expect(panel().items.map(i => i.label)).toEqual(['Details', 'Take it off this page']);
  await press("Couldn't find Heat");
  await choose('Try again');
  expect(mockApi.requestDownload).toHaveBeenCalledWith(expect.objectContaining({infoHash: 'h-Heat', title: 'Heat', quality: '1080p', profile: 'p1'}));
  expect(mockApi.downloadDismiss).toHaveBeenCalledWith('Heat', 'p1');
});

test('another version that was not found: choose one, never the same request again', async () => {
  await mount([job('Heat', {status: 'error', replaces: {libraryId: 'lib1'}})]);
  await press('No other version of Heat yet');
  expect(panel().items.map(i => i.label)).toEqual(['Choose another', 'Details', 'Take it off this page']);
  // (it waits until this menu has given the focus back: downloads-another.test.tsx)
  const focus = jest.requireMock('../../src/focus');
  const {afterFocusLeaves} = focus;
  focus.afterFocusLeaves = (open: () => void) => open();
  await choose('Choose another');
  focus.afterFocusLeaves = afterFocusLeaves;
  expect(mockReplace).toHaveBeenCalledWith(expect.objectContaining({libraryId: 'lib1'}));
});

test('it moves by itself: from on its way to a poster that plays; news that shows nothing new draws nothing', async () => {
  await mount([job('Heat', {progress: 0.5, etaSec: 100})]);
  const before = all('TitleLine')[0];
  await act(async () => mockSocket.download_update({job: job('Heat', {progress: 0.501, etaSec: 95})}));
  expect(all('TitleLine')[0]).toBe(before);
  await act(async () => mockSocket.download_update({job: job('Heat', {status: 'done', libraryId: 'lib1', doneAt: new Date().toISOString()})}));
  expect(lines()).toEqual([]);
  const grid = all('Grid')[0];
  expect(grid.groups[0].items.map((i: {title: string}) => i.title)).toEqual(['Heat']);
  await act(async () => grid.onOpen(grid.groups[0].items[0]));
  expect(nav.push).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'lib1', title: 'Heat'}));
});

test('a page that did not load asks again by itself', async () => {
  mockApi.myDownloads.mockRejectedValueOnce(new Error('down'));
  await act(async () => {
    r = TestRenderer.create(screen());
  });
  expect(all('ErrorState')).toHaveLength(1);
  mockApi.myDownloads.mockResolvedValue([job('Heat')]);
  await act(async () => void (await jest.advanceTimersByTimeAsync(3100)));
  expect([all('ErrorState').length, lines()]).toEqual([0, ['Heat']]);
});

const done = (id: string) => job(id, {status: 'done', libraryId: `lib-${id}`, doneAt: new Date().toISOString()});
test('what the server said while the list was on its way is not lost: it landed, it was stopped on the phone', async () => {
  let answer: (list: object[]) => void = () => {};
  mockApi.myDownloads.mockImplementation(() => new Promise(ok => (answer = ok)));
  await act(async () => {
    r = TestRenderer.create(screen());
  });
  await act(async () => {
    mockSocket.download_update({job: done('Heat')});
    mockSocket.download_removed({id: 'Alien'});
    answer([job('Heat', {status: 'done'}), job('Alien')]);
  });
  expect(lines()).toEqual([]);
  expect(all('Grid')[0].groups[0].items.map((i: {title: string}) => i.title)).toEqual(['Heat']);
  // (the connection came back: the list is read again, and the same happens during it)
  await act(async () => void mockSocket.welcome({}));
  await act(async () => {
    mockSocket.download_update({job: job('Dune', {etaSec: 10})});
    answer([done('Heat')]);
  });
  expect(lines()).toEqual(['Dune']);
  await act(async () => void mockSocket.welcome({}));
  await act(async () => answer([done('Heat'), done('Dune')]));
  expect(lines()).toEqual([]);
});

test('left while the server is down: nobody is asked any more', async () => {
  let fail: (e: Error) => void = () => {};
  mockApi.myDownloads.mockImplementation(() => new Promise((_, no) => (fail = no)));
  await act(async () => {
    r = TestRenderer.create(screen());
  });
  mockLive = false;
  await act(async () => r.update(screen()));
  await act(async () => fail(new Error('down')));
  await act(async () => void (await jest.advanceTimersByTimeAsync(60000)));
  expect(mockApi.myDownloads).toHaveBeenCalledTimes(1);
});

test('a film asked for on the phone while somebody looks at the posters here does not take the focus from them', async () => {
  await mount([done('Heat')]);
  await act(async () => mockSocket.download_update({job: job('Dune')}));
  expect(all('TitleLine').map(p => [p.title, p.focus])).toEqual([['Dune', false]]);
});

test('the first line has the focus: as the page opens, and on a page that had nothing on it', async () => {
  await mount([job('Dune'), done('Heat')]);
  expect(all('TitleLine').map(p => p.focus)).toEqual([true]);
  await act(async () => r.unmount());
  await mount([]);
  await act(async () => mockSocket.download_update({job: job('Dune')}));
  expect(all('TitleLine').map(p => p.focus)).toEqual([true]);
});

test('"All 10" shows the others and goes on with the first of them (its button goes, and the focus went back to the top of the page)', async () => {
  await mount(Array.from({length: 10}, (_, i) => job(`Film ${i}`, {at: new Date(Date.now() - (60 - i) * 1000).toISOString()})));
  expect(lines()).toHaveLength(6);
  await act(async () => all('Btn').find(b => b.label === 'All 10')!.onPress());
  expect(lines()).toHaveLength(10);
  expect(all('TitleLine').filter(p => p.focus).map(p => p.title)).toEqual(['Film 6']);
  // (later another one stands in its place: it does not take the focus)
  await act(async () => mockSocket.download_removed({id: 'Film 0'}));
  expect(all('TitleLine').filter(p => p.focus).map(p => p.title)).toEqual(['Film 6']);
});

test('a line that goes gives the focus to the one after it, and to the one before it at the end', async () => {
  const lost = {status: 'error'};
  await mount([job('Heat'), job('Dune'), job('Alien', lost), job('Jaws', lost)]);
  noteFocus(nodes.Dune, true);
  await act(async () => {
    mockSocket.download_update({job: done('Dune')});
    jest.advanceTimersByTime(1);
  });
  await act(async () => void jest.advanceTimersByTime(1));
  expect(mockFocus.mock.calls).toEqual([["Couldn't find Alien"]]);
  // (taken off in the panel: it goes once the panel has given the focus back)
  noteFocus({}, true);
  await press("Couldn't find Jaws");
  await choose('Take it off this page');
  expect(lines()).toHaveLength(3);
  noteFocus(nodes["Couldn't find Jaws"], true);
  await act(async () => void jest.advanceTimersByTime(20));
  await act(async () => void jest.advanceTimersByTime(1));
  expect(lines()).toEqual(['Heat', "Couldn't find Alien"]);
  expect(mockFocus).toHaveBeenLastCalledWith("Couldn't find Alien");
  // (one the remote is not on)
  await act(async () => mockSocket.download_removed({id: 'Heat'}));
  await act(async () => void jest.advanceTimersByTime(1));
  expect(mockFocus).toHaveBeenCalledTimes(2);
});

test("one that moves on draws its own line; somebody else's, or one Aurora gets by itself, draws nothing", async () => {
  await mount([job('Heat'), job('Dune'), job('Alien')]);
  await act(async () => mockSocket.download_update({job: job('Heat', {progress: 0.4})})); // (it had the focus to ask for, once)
  mockDrawn.length = 0;
  await act(async () => mockSocket.download_update({job: job('Dune', {progress: 0.4})}));
  expect(mockDrawn).toEqual(['Dune']);
  await act(async () => mockSocket.download_update({job: job('Jaws', {mine: false, progress: 0.4})}));
  await act(async () => mockSocket.download_update({job: job('Tron', {smart: true, progress: 0.4})}));
  expect(mockDrawn).toEqual(['Dune']);
});

test("said to be somebody else's: the list is asked. It stays when that was only a connection too new to know, and goes when it was stopped on the phone", async () => {
  const all3 = [job('Heat'), job('Dune', {status: 'pending'}), job('Alien')];
  await mount(all3);
  const said = {job: job('Dune', {status: 'pending', mine: false})};
  let answer: (list: object[]) => void = () => {};
  mockApi.myDownloads.mockImplementation(() => new Promise(ok => (answer = ok)));
  await act(async () => void mockSocket.welcome({}));
  await act(async () => mockSocket.download_update(said));
  expect(lines()).toHaveLength(3); // (nothing went from under the remote)
  await act(async () => answer(all3));
  expect(lines()).toHaveLength(3);
  await act(async () => mockSocket.download_update(said));
  await act(async () => answer([job('Heat'), {...said.job}, job('Alien')]));
  expect(lines()).toEqual(['Heat', 'Alien']);
});
