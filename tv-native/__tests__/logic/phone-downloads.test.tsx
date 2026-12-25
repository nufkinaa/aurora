// The phone's Downloads page (src/phone/screens/Downloads.tsx): what is on this phone is the page, what Aurora
// still gets is a line over it, and what Aurora has but this phone has not is never here.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockApi = {
  myDownloads: jest.fn(async (): Promise<object[]> => []),
  state: jest.fn(async () => ({progress: {}})),
  serverInfo: jest.fn(async () => ({adminName: 'Dana'})),
  downloadCancel: jest.fn(async () => ({})),
  downloadDismiss: jest.fn(async () => ({})),
  downloadSeen: jest.fn(async () => ({})),
};
jest.mock('../../src/api', () => ({api: new Proxy({}, {get: (_, k) => (mockApi as Record<string, unknown>)[k as string]})}));
jest.mock('../../src/AppContext', () => ({useApp: () => ({profileId: 'p1'})}));
jest.mock('../../src/authFlow', () => ({adminWord: (n?: string) => n || 'the admin'}));
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true}));
jest.mock('../../src/navLock', () => ({canNavigate: () => true}));
const mockPanel: {current: any} = {current: null};
const mockActions: {current: any} = {current: null};
jest.mock('../../src/overlay', () => ({openPanel: (e: unknown) => void (mockPanel.current = e), closeOverlay: () => {}, openActions: (o: unknown) => void (mockActions.current = o), openReplace: () => {}}));
const mockSocket: Record<string, (d: object) => void> = {};
jest.mock('../../src/realtime', () => ({connect: () => {}, isOpen: () => true, onMessage: (t: string, f: (d: object) => void) => ((mockSocket[t] = f), () => {})}));
jest.mock('../../src/toast', () => ({showToast: jest.fn()}));
const mockNav = {push: jest.fn(), canGoBack: () => true};
jest.mock('../../src/phone/nav', () => ({usePNav: () => mockNav, pushPhone: jest.fn()}));
jest.mock('../../src/phone/tabs', () => ({useTab: () => 'downloads', onReselect: () => () => {}}));
const mockSaved: {current: object[]} = {current: []};
jest.mock('../../src/phone/offline/store', () => ({useOffline: () => mockSaved.current, offlineAvailable: () => true, noteFromServer: () => {}, saveItemOf: (i: object) => i, saveOffline: jest.fn()}));
jest.mock('../../src/phone/offline/hereRules', () => ({hereOf: (l: {id: string}[]) => l.map(c => ({id: c.id, title: c.id, mark: 'here', eps: [c], next: c})), coverOf: () => null, cardOf: (i: {id: string; title: string}) => ({id: i.id, title: i.title})}));
jest.mock('../../src/phone/offline/Here', () => ({HereHead: 'HereHead', useFree: () => 0, menuHere: jest.fn(), watchedOf: () => []}));
jest.mock('../../src/phone/offline/lines', () => ({copyLines: () => []}));
jest.mock('../../src/phone/offline/choose', () => ({choose: () => null}));
jest.mock('../../src/phone/offline/Trip', () => ({openTrip: () => {}}));
jest.mock('../../src/phone/offline/wishAsk', () => ({toggleWish: jest.fn()}));
const mockAway: {current: string | null} = {current: null};
jest.mock('../../src/phone/offline/reach', () => ({useAway: () => mockAway.current, stillPlays: (why: string) => `${why}, still plays`}));
const mockWishes: {current: any[]} = {current: []};
const mockUnwish = jest.fn();
jest.mock('../../src/phone/offline/wishes', () => {
  const {wishFor} = jest.requireActual('../../src/phone/offline/wishRules');
  return {useWishes: () => mockWishes.current, wishOf: (t: object) => wishFor(mockWishes.current, t), removeWish: (id: string) => mockUnwish(id), addWish: jest.fn()};
});
jest.mock('../../src/phone/ui/Btn', () => ({__esModule: true, default: 'Btn', IconBtn: 'IconBtn'}));
jest.mock('../../src/phone/ui/Empty', () => 'Empty');
jest.mock('../../src/phone/ui/Grid', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: any) => R.createElement('Grid', p, p.header), BoneGrid: 'BoneGrid'};
});
jest.mock('../../src/phone/ui/Head', () => 'Head');
jest.mock('../../src/phone/ui/Line', () => 'Line');
jest.mock('../../src/phone/ui/Menu', () => 'Menu');
jest.mock('../../src/phone/ui/Note', () => ({Trouble: 'Trouble'}));
jest.mock('../../src/phone/ui/TitleLine', () => 'TitleLine');
jest.mock('../../src/phone/ui/Top', () => ({__esModule: true, default: () => null, useTop: () => ({})}));

import {pushPhone} from '../../src/phone/nav';
import Downloads from '../../src/phone/screens/Downloads';

const now = () => new Date().toISOString();
const job = (id: string, over: object = {}) => ({id, mine: true, status: 'downloading', type: 'movie', title: id, imdbId: `tt-${id}`, at: now(), etaSec: 1500, progress: 0.4, ...over});
const came = (id: string, over: object = {}) => job(id, {status: 'done', libraryId: `lib-${id}`, doneAt: now(), ...over});
const wish = (id: string, over: object = {}) => ({id: `w-${id}`, scope: 'title', type: 'movie', imdbId: `tt-${id}`, title: id, state: 'waiting', ...over});
let r: TestRenderer.ReactTestRenderer;
const show = async (jobs: object[], over: {saved?: object[]; wishes?: object[]; away?: string} = {}) => {
  mockSaved.current = over.saved || [];
  mockWishes.current = over.wishes || [];
  mockAway.current = over.away || null;
  mockApi.myDownloads.mockResolvedValue(jobs);
  await act(async () => void (r = TestRenderer.create(<Downloads />)));
};
const all = (name: string) => r.root.findAll(n => (n.type as unknown) === name).map(n => n.props);
const lines = () => all('TitleLine').map(p => [p.title, p.sub]);
const heads = () => r.root.findAll(n => n.props.accessibilityRole === 'header' && typeof n.type === 'string').map(n => n.props.children);
const posters = () => all('Grid')[0].items.map((i: {id: string}) => i.id);
const menu = async (title: string) => {
  await act(async () => all('TitleLine').find(p => p.title === title)!.onLongPress());
  return mockPanel.current.props.lines.filter(Boolean) as {label: string; onPress: () => void}[];
};
beforeEach(() => jest.clearAllMocks());
afterEach(async () => act(async () => r.unmount()));

test('what came and is not on the phone is not on the page: no poster, no word', async () => {
  await show([came('Promised'), came('Land')]);
  expect(all('Empty')[0].title).toBe('Nothing on this device yet');
  expect(posters()).toEqual([]);
});

test('the posters are what is on the phone; what is still being fetched is a line over them', async () => {
  await show([job('Heat'), came('Alien')], {saved: [{id: 'Ran', state: 'done'}]});
  expect(posters()).toEqual(['Ran']);
  expect(heads()).toEqual(['Getting ready']);
  expect(lines()).toEqual([['Heat', 'Ready in about 25 minutes']]);
  await act(async () => all('TitleLine')[0].onPress());
  expect(mockNav.push).toHaveBeenCalledWith('Detail', {item: expect.objectContaining({imdbId: 'tt-Heat', title: 'Heat'})});
  act(() => all('Grid')[0].onPress(all('Grid')[0].items[0]));
  expect(pushPhone).toHaveBeenCalledWith('Detail', {item: {id: 'Ran', title: 'Ran'}, here: true}); // (its page: Play is on it)
});

test('one that comes while one looks stays as a line that plays; the next visit has it no more', async () => {
  await show([job('Heat')]);
  await act(async () => mockSocket.download_update({job: came('Heat')}));
  expect(lines()).toEqual([['Heat', 'Ready, plays with internet']]);
  await act(async () => all('TitleLine')[0].onPress());
  expect(mockNav.push).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'lib-Heat'}));
  await act(async () => r.unmount());
  await show([came('Heat')]);
  expect(lines()).toEqual([]);
});

test('pressed "Download" before it was there: one line that says both; stopping it, this phone stops waiting too', async () => {
  await show([job('Heat')], {wishes: [wish('Heat')]});
  expect(lines()).toEqual([['Heat', 'Ready in about 25 minutes, then it downloads']]);
  const l = await menu('Heat');
  expect(l.map(x => x.label)).toEqual(['Details', "Don't download it after", 'Stop getting it']);
  l[2].onPress();
  await act(async () => mockActions.current.items.find((i: {label: string}) => i.label === 'Stop').onPress());
  expect(mockApi.downloadCancel).toHaveBeenCalledWith('Heat', 'p1');
  expect(mockUnwish).toHaveBeenCalledWith('w-Heat');
});

test('a wish whose download the person stopped says nothing; one nobody speaks for has its line', async () => {
  await show([job('Heat', {status: 'canceled', canceledBy: 'self'})], {wishes: [wish('Heat', {state: 'failed'}), wish('Alien', {state: 'failed'})]});
  expect(lines()).toEqual([['Alien', "It didn't download"]]);
});

test('two lines at most over what is on the phone, until all are asked for', async () => {
  const many = ['a', 'b', 'c', 'd', 'e'].map(id => job(id));
  await show(many, {saved: [{id: 'Ran', state: 'done'}]});
  expect(lines()).toHaveLength(2);
  await act(async () => all('Btn').find(p => p.uiId === 'downloads.all')!.onPress());
  expect(lines()).toHaveLength(5);
  await act(async () => r.unmount());
  await show(many);
  expect(lines()).toHaveLength(5);
});

test('without a connection only what is on the phone', async () => {
  await show([job('Heat'), job('Alien', {status: 'error'})], {saved: [{id: 'Ran', state: 'done'}], wishes: [wish('Up')], away: 'line'});
  expect(lines()).toEqual([]);
  expect(all('Line')).toEqual([]);
  expect(posters()).toEqual(['Ran']);
  expect(all('Trouble')[0].text).toBe('line, still plays');
});
