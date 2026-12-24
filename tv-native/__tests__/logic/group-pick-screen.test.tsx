// "Choose together" on the TV (src/screens/GroupPick.tsx), driven the way the remote drives it: the room is
// there at once, a phone that joins or answers moves the page on, Play starts the film once whoever pressed
// it, the TV answers with the arrows, and Back asks before it leaves the others.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockBack: Array<() => boolean> = [];
jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  ActivityIndicator: 'ActivityIndicator',
  ScrollView: 'ScrollView',
  BackHandler: {
    addEventListener: (_: string, fn: () => boolean) => {
      mockBack.push(fn);
      return {remove: () => mockBack.splice(mockBack.indexOf(fn), 1)};
    },
  },
}));
jest.mock('react-native-svg', () => ({__esModule: true, default: 'Svg', Circle: 'Circle', Defs: 'Defs', LinearGradient: 'LinearGradient', Stop: 'Stop'}));
jest.mock('react-native-qrcode-svg', () => ({__esModule: true, default: 'QRCode'}));
const mockDrawn: string[] = []; // whose faces were drawn
const host = (name: string) => () => {
  const R = jest.requireActual('react');
  const Host = (p: Record<string, unknown>) => {
    if (name === 'Face') mockDrawn.push(p.name as string);
    return R.createElement(name, p, p.children as never);
  };
  return {__esModule: true, default: Host, Say: 'Text', Wrong: 'Text'};
};
for (const name of ['Btn', 'Focusable', 'Icon', 'Sheet', 'Field', 'Line', 'Pic', 'Face']) jest.doMock(`../../src/components/${name}`, () => host(name)());
jest.mock('../../src/components/HomeHero', () => {
  const R = jest.requireActual('react');
  return {HeroPicture: 'HeroPicture', Name: (p: {name: string}) => R.createElement('Text', null, p.name)};
});
jest.mock('../../src/components/States', () => {
  const R = jest.requireActual('react');
  const State = (p: Record<string, unknown>) => R.createElement('State', p);
  return {Empty: State, ErrorState: State};
});
jest.mock('../../src/perfTier', () => ({isLite: () => false}));
const mockHit = jest.fn();
jest.mock('../../src/telemetry', () => ({uiHit: (id: string) => mockHit(id)}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (t: string) => mockToast(t)}));
type Panel = {title: string; items: {label: string; onPress: () => void}[]; value?: string; onPick?: (id: string) => void};
const mockPanel: {up: Panel | null} = {up: null};
jest.mock('../../src/overlay', () => ({
  openActions: (o: Panel) => (mockPanel.up = o),
  openChoose: (o: Panel) => (mockPanel.up = o),
  overlayOpen: () => !!mockPanel.up,
  closeOverlay: () => (mockPanel.up = null),
}));
jest.mock('../../src/api', () => ({
  artSrc: (u?: string) => ({src: u ? {uri: u} : null}),
  getBaseUrl: () => 'https://nufurora.com',
  getActiveProfile: () => 'elia',
  api: {state: async () => ({progress: {'lib-a': {position: 600, duration: 6000}}})},
}));
const mockReady = jest.fn(); // what Play opens, read before the press
jest.mock('../../src/playback/ahead', () => ({warmStart: async (id: string, _who: string, saved?: {position: number}) => mockReady(id, saved?.position)}));
jest.mock('../../src/prefetch', () => ({warmTouch: (i: {id: string}) => mockReady(i.id)}));
jest.mock('../../src/cardArt', () => ({heroArt: (i: {id: string}) => ({uri: `/hero/${i.id}`}), logoArt: (id: string | null) => (id ? {uri: `/logo/${id}`} : null)}));
const mockAhead: string[] = []; // the pictures asked for before anything draws them
jest.mock('../../src/artPrefetch', () => {
  const ask = (l: ({uri: string} | null)[]) => mockAhead.push(...l.filter(Boolean).map(s => s!.uri));
  return {artNow: ask, artFirst: ask};
});
jest.mock('../../src/useRouteShown', () => ({useRouteShown: () => {}}));
const mockKeys = new Set<(e: {eventType: string; eventKeyAction?: number}) => void>();
jest.mock('../../src/focus', () => ({
  useFocusFallback: () => {},
  noteOwnFocusMove: () => {},
  pressMovedFocus: () => false,
  afterFocusLeaves: (fn: () => void) => fn(),
  useTVKeys: (fn: (e: {eventType: string}) => void) =>
    jest.requireActual('react').useEffect(() => {
      mockKeys.add(fn);
      return () => mockKeys.delete(fn);
    }, [fn]),
}));

type Fn = jest.Mock;
const mockGroup: Record<string, Fn> = {
  options: jest.fn(),
  create: jest.fn(),
  join: jest.fn(),
  settings: jest.fn(),
  role: jest.fn(),
  start: jest.fn(),
  vote: jest.fn(),
  search: jest.fn(),
  add: jest.fn(),
  finish: jest.fn(),
  extend: jest.fn(),
  pick: jest.fn(),
  again: jest.fn(),
  choose: jest.fn(),
  leave: jest.fn(),
  end: jest.fn(),
  ai: jest.fn(),
  vibe: jest.fn(),
  ask: jest.fn(),
};
// the live follow, held by the test: `live.push(s)` is the server saying something changed
const live: {code: string | null; push: (s: unknown) => void; lost: (w: {status: number; message: string}) => void; stopped: number} = {
  code: null,
  push: () => {},
  lost: () => {},
  stopped: 0,
};
jest.mock('../../src/groupPickApi', () => ({
  get groupApi() {
    return mockGroup;
  },
  followGroup: (code: string, onSession: (s: unknown) => void, onLost: (w: {status: number; message: string}) => void) => {
    let rev = -1;
    const take = (s: {rev: number}) => {
      if (s.rev < rev) return;
      rev = s.rev;
      onSession(s);
    };
    live.code = code;
    live.push = take as never;
    live.lost = onLost;
    return {stop: () => live.stopped++, refresh: () => {}, told: () => {}, take, receivedAt: () => Date.now()};
  },
  playTarget: (c: {id?: string; imdbId?: string; type: string}) =>
    c.id ? {kind: 'library', id: c.id, type: c.type} : c.imdbId ? {kind: 'discover', imdbId: c.imdbId, type: c.type} : null,
}));

const GroupPick = require('../../src/screens/GroupPick').default as typeof import('../../src/screens/GroupPick').default;
import type {GroupMember, GroupSession} from '../../src/groupPick';

const OPTIONS = {
  moods: [{id: 'any', label: 'Anything'}, {id: 'funny', label: 'Funny'}],
  lengths: [{id: 'any', label: 'Any length'}],
  kinds: [{id: 'movie', label: 'Movies'}, {id: 'show', label: 'Shows'}],
  limits: [120, 180, 300],
};
const member = (o: Partial<GroupMember>): GroupMember => ({
  id: 'x|d', profileId: 'x', name: 'X', role: 'voter', app: 'phone', host: false, away: false, answered: 0, done: false, ...o,
});
const TV = member({id: 'elia|tv', profileId: 'elia', name: 'Elia', role: 'screen', app: 'tv', host: true});
const DANA = member({id: 'dana|1', profileId: 'dana', name: 'Dana'});
const CARD_A = {key: 'a', title: 'Alpha', type: 'movie' as const, lib: true, id: 'lib-a', year: 2021, runtime: 108, genres: ['Comedy']};
const CARD_B = {key: 'b', title: 'Beta', type: 'show' as const, lib: false, imdbId: 'tt2'};
let rev = 1;
const session = (o: Partial<GroupSession> = {}): GroupSession => ({
  code: 'AB7K', rev: rev++, phase: 'lobby', round: 1, now: 1000000, createdAt: 0, expiresAt: 0,
  settings: {kind: 'movie', mood: 'funny', length: 'any', limitSec: 180},
  host: {id: 'elia|tv', name: 'Elia', profileId: 'elia'},
  you: {id: 'elia|tv', profileId: 'elia', role: 'screen', host: true},
  members: [TV], voters: 0, added: [], deck: [], mine: {}, deadline: null, limitSec: 180,
  ...o,
});
const swiping = (o: Partial<GroupSession> = {}) =>
  session({phase: 'swiping', members: [TV, {...DANA, answered: 1}], voters: 1, deck: [CARD_A, CARD_B], deadline: 1000000 + 150000, ...o});
const resultOf = (o: Partial<GroupSession> = {}) =>
  session({
    phase: 'result', members: [TV, DANA], voters: 1, deck: [CARD_A, CARD_B],
    result: {method: 'best', index: 0, at: 0, why: 'done', picks: [
      {key: 'a', why: '1 of 1 said yes', yes: 1, maybe: 0, no: 0, missing: 0, of: 1, everyone: true, card: CARD_A},
      {key: 'b', why: '1 maybe', yes: 0, maybe: 1, no: 0, missing: 0, of: 1, everyone: false, card: CARD_B},
    ]},
    ...o,
  });

const flush = () => act(async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
});
const wait = (ms: number) => act(async () => {
  await new Promise<void>(res => setTimeout(() => res(), ms));
});
// (without the mark that keeps a line with a Hebrew name running from the left)
const words = () => written().map(w => w.replace(/^\u200e/, ''));
const written = () => r.root.findAll(n => (n.type as unknown) === 'Text').map(n => [].concat(n.props.children).filter(c => typeof c === 'string').join(''));
const all = (id: string) => r.root.findAll(n => ['Btn', 'Focusable'].includes(n.type as never) && n.props.uiId === id);
const one = (id: string) => {
  expect({id, count: all(id).length}).toEqual({id, count: 1});
  return all(id)[0];
};
const press = async (id: string) => {
  await act(async () => one(id).props.onPress());
  await flush();
};
// a panel's line: it closes the panel first, as Overlays does
const choose = async (label: string) => {
  const it = mockPanel.up!.items.find(i => i.label === label)!;
  mockPanel.up = null;
  await act(async () => it.onPress());
  await flush();
};
const remote = (key: string, eventKeyAction?: number) => act(async () => [...mockKeys].forEach(fn => fn({eventType: key, eventKeyAction})));
const back = async () => {
  let took = false;
  await act(async () => {
    took = mockBack[mockBack.length - 1]();
  });
  return took;
};
const part = (type: string) => r.root.findAll(n => (n.type as unknown) === type);

const nav = {isFocused: () => true, canGoBack: () => true, replace: jest.fn(), goBack: jest.fn(), push: jest.fn()};
let r: TestRenderer.ReactTestRenderer;
/** The page, opened; `s`: the room the server makes. */
const open = async (s: GroupSession = session(), params?: {code?: string}) => {
  mockGroup.create.mockResolvedValue({session: s});
  await act(async () => {
    r = TestRenderer.create(<GroupPick navigation={nav as never} route={{key: 'g', name: 'GroupPick', params} as never} />);
  });
  await flush();
};
const push = (s: GroupSession) => act(async () => live.push(s));
const VOTER = {id: 'elia|tv', profileId: 'elia', role: 'voter' as const, host: true};
const GUEST = {id: 'elia|tv', profileId: 'elia', role: 'screen' as const, host: false};
const DANAS = {id: 'dana|1', name: 'Dana', profileId: 'dana'};

beforeEach(() => {
  jest.clearAllMocks();
  mockBack.length = 0;
  mockKeys.clear();
  mockPanel.up = null;
  live.stopped = 0;
  mockAhead.length = 0;
  rev = 1;
  mockGroup.options.mockResolvedValue(OPTIONS);
  mockGroup.vote.mockResolvedValue({ok: true, answered: 1, of: 2});
  mockGroup.leave.mockResolvedValue({ok: true});
  mockGroup.end.mockResolvedValue({ok: true});
});
afterEach(() => act(() => r?.unmount()));

test('the room is there at once: its code and QR code, nothing asked; mood and length change while people join', async () => {
  await open();
  expect(mockGroup.create).toHaveBeenCalledWith({kind: 'movie', mood: 'any', length: 'any', limitSec: 180}, 'screen');
  expect(live.code).toBe('AB7K');
  expect(words()).toEqual(expect.arrayContaining(['AB7K', 'Waiting for the others']));
  expect(part('QRCode')[0].props.value).toBe('https://nufurora.com/#/group/AB7K');
  expect(all('group.option').map(b => b.props.label)).toEqual(['Movies', 'Funny', 'Any length']);
  mockGroup.settings.mockResolvedValue({session: session({settings: {kind: 'show', mood: 'funny', length: 'any', limitSec: 180}})});
  await act(async () => all('group.option')[0].props.onPress());
  expect(mockPanel.up!.value).toBe('movie');
  await act(async () => mockPanel.up!.onPick!('show'));
  mockPanel.up = null;
  await flush();
  expect(mockGroup.settings).toHaveBeenCalledWith('AB7K', {kind: 'show'});
  expect(all('group.option')[0].props.label).toBe('Shows');
});

test('Start waits for somebody; a room of one TV is never stuck; somebody joining does not move the focus', async () => {
  await open();
  expect(one('group.votehere').props.hasTVPreferredFocus).toBe(true);
  expect(one('group.deal').props.dim).toBe(true);
  await press('group.deal');
  expect(mockGroup.start).not.toHaveBeenCalled();
  expect(mockToast).toHaveBeenCalledWith(expect.stringMatching(/join first/));
  await push(session({members: [TV, DANA], voters: 1}));
  expect(words()).toContain('Dana is in');
  expect(one('group.deal').props).toMatchObject({dim: false});
  expect(one('group.deal').props.hasTVPreferredFocus).toBeFalsy();
  mockGroup.start.mockResolvedValue({session: swiping()});
  await press('group.deal');
  // the TV is the screen: who is still answering, the clock, the host's buttons
  expect(words()).toEqual(expect.arrayContaining(['Waiting for Dana', '2:30 left']));
  expect(one('group.finish').props.hasTVPreferredFocus).toBe(true);
  expect(all('group.votehere')).toHaveLength(1);
  mockGroup.finish.mockResolvedValue({session: resultOf()});
  await press('group.finish'); // (OK pressed twice: it was meant for Start)
  expect(mockGroup.finish).not.toHaveBeenCalled();
  await wait(720);
  await press('group.finish');
  expect(words()).toEqual(expect.arrayContaining(['Alpha', '1 of 1 said yes']));
});

test('Play: not by an OK meant for the page before; then it starts the library film here, once', async () => {
  await open(resultOf());
  const chosen = () => session({phase: 'chosen', members: [TV, DANA], chosen: {key: 'a', by: 'Elia', card: CARD_A}});
  mockGroup.choose.mockResolvedValue({session: chosen()});
  expect(one('group.play').props.hasTVPreferredFocus).toBe(true);
  await press('group.play');
  expect(mockGroup.choose).not.toHaveBeenCalled();
  await wait(720);
  await press('group.play');
  expect(mockGroup.choose).toHaveBeenCalledWith('AB7K', 'a');
  expect(nav.replace).toHaveBeenCalledWith('Player', {id: 'lib-a', title: 'Alpha'});
  await push(chosen()); // the same choice, again over the socket
  expect(nav.replace).toHaveBeenCalledTimes(1);
});

test('a phone turns to another film just as Play is pressed here: that one is not started', async () => {
  await open(resultOf());
  await wait(720);
  const second = resultOf();
  second.result!.index = 1;
  await push(second);
  mockGroup.choose.mockResolvedValue({session: resultOf()});
  await press('group.play'); // (it was meant for Alpha)
  expect(mockGroup.choose).not.toHaveBeenCalled();
  await wait(720);
  await press('group.play');
  expect(mockGroup.choose).toHaveBeenCalledWith('AB7K', 'b');
});

test("a phone pressed Play: the TV, the room's screen, opens it by itself (a catalogue series: its page)", async () => {
  await open(resultOf());
  await push(session({phase: 'chosen', members: [TV, DANA], chosen: {key: 'b', by: 'Dana', card: CARD_B}}));
  expect(nav.replace).toHaveBeenCalledWith('Detail', {item: expect.objectContaining({id: 'tt2', imdbId: 'tt2', type: 'show', source: 'stream'})});
});

test('the pick is looked at: what Play opens here is read, and the picture Something else would show', async () => {
  await open(resultOf());
  expect(mockReady).not.toHaveBeenCalled(); // (not while the page comes)
  await wait(330);
  expect(mockReady.mock.calls).toEqual([['lib-a', 600]]);
  expect(mockAhead).toEqual(['/hero/tt2', '/logo/tt2']);
  const second = resultOf();
  second.result!.index = 1;
  await push(second);
  await wait(330);
  expect(mockReady.mock.calls).toEqual([['lib-a', 600], ['tt2']]);
  act(() => r.unmount());
  // another TV is the room's screen: it would play there, so nothing is read here
  mockReady.mockClear();
  await open(resultOf({you: VOTER, members: [{...TV, role: 'voter'}, {...DANA, role: 'screen', app: 'tv'}]}));
  await wait(330);
  expect(mockReady).not.toHaveBeenCalled();
});

test('a panel that is open when a phone presses Play does not stay over the film', async () => {
  await open(resultOf());
  await back();
  expect(mockPanel.up!.title).toBe('Leave this room?');
  await push(session({phase: 'chosen', members: [TV, DANA], chosen: {key: 'a', by: 'Dana', card: CARD_A}}));
  expect(nav.replace).toHaveBeenCalledWith('Player', {id: 'lib-a', title: 'Alpha'});
  expect(mockPanel.up).toBeNull();
});

test('Something else is the next pick; at the last one, more films', async () => {
  await open(resultOf());
  const second = resultOf();
  second.result!.index = 1;
  mockGroup.pick.mockResolvedValue({session: second});
  await press('group.next');
  expect(mockGroup.pick).toHaveBeenCalledWith('AB7K', 1);
  expect(words()).toContain('Beta');
  mockGroup.again.mockResolvedValue({session: swiping()});
  await press('group.again'); // (OK pressed twice: it was meant for "Something else")
  expect(mockGroup.again).not.toHaveBeenCalled();
  await wait(720);
  await press('group.again');
  expect(mockGroup.again).toHaveBeenCalledWith('AB7K');
});

test('no match: more films, for anyone in the room', async () => {
  await open(resultOf({you: GUEST, result: {method: 'none', index: 0, at: 0, why: 'time', picks: []}}));
  expect(words()).toContain('No match this time');
  expect(one('group.again').props.hasTVPreferredFocus).toBe(true);
});

test('the TV answers too: OK or RIGHT is yes, LEFT no, DOWN maybe; Undo brings the card back', async () => {
  await open(session({members: [TV, DANA], voters: 1}));
  const voting = {you: VOTER, members: [{...TV, role: 'voter' as const}, DANA], voters: 2};
  mockGroup.role.mockResolvedValue({session: session(voting)});
  await press('group.votehere');
  expect(mockGroup.role).toHaveBeenCalledWith('AB7K', 'voter');
  expect(one('group.votehere').props.label).toBe('Only show the pick here');
  await push(swiping({...voting, rev: 50, notice: 'Running out of titles none of you has seen'}));
  expect(words()).toEqual(expect.arrayContaining(['Movie, 2021, 1h 48m, Ready to play', '1 of 2', 'Yes', 'No', 'Maybe']));
  expect(mockToast).toHaveBeenCalledWith('Running out of titles none of you has seen');
  const card = () => part('Focusable')[0];
  expect(card().props.hasTVPreferredFocus).toBe(true);
  await act(async () => card().props.onPress());
  await flush();
  expect(mockGroup.vote).toHaveBeenCalledWith('AB7K', 'a', 'yes');
  expect(words()).toContain('2 of 2'); // before the server says it back
  await press('group.undo');
  expect(mockGroup.vote).toHaveBeenLastCalledWith('AB7K', 'a', null);
  expect(words()).toContain('1 of 2');
  // the arrows count only while the card holds the focus
  await remote('left');
  expect(mockGroup.vote).toHaveBeenCalledTimes(2);
  await act(async () => card().props.onFocusChange(true));
  await remote('left');
  expect(mockGroup.vote).toHaveBeenLastCalledWith('AB7K', 'a', 'no');
  expect(mockHit).toHaveBeenLastCalledWith('group.no');
  await remote('down');
  await flush();
  expect(mockGroup.vote).toHaveBeenLastCalledWith('AB7K', 'b', 'maybe');
  expect(words()).toContain('Waiting for Dana');
  await remote('right'); // nothing left to answer: nothing happens
  expect(mockGroup.vote).toHaveBeenCalledTimes(4);
});

test('the posters after the next one are asked for before an answer brings them up', async () => {
  const deck = ['a', 'b', 'c', 'd', 'e', 'f'].map(k => ({key: k, title: k, type: 'movie' as const, lib: false, poster: `/${k}.jpg`}));
  await open(swiping({you: VOTER, members: [{...TV, role: 'voter'}, DANA], voters: 2, deck}));
  expect(part('Image').map(i => i.props.source.uri)).toEqual(['/b.jpg', '/a.jpg']); // (drawn: this one and the next)
  expect(mockAhead).toEqual(['/c.jpg', '/d.jpg', '/e.jpg']);
  await act(async () => part('Focusable')[0].props.onPress());
  expect(mockAhead.slice(3)).toEqual(['/d.jpg', '/e.jpg', '/f.jpg']);
});

test('an arrow held a little too long is one answer (Android names it anew, and once more as it comes up)', async () => {
  await open(swiping({you: VOTER, members: [{...TV, role: 'voter'}, DANA], voters: 2}));
  await act(async () => part('Focusable')[0].props.onFocusChange(true));
  await remote('longRight', 0);
  await remote('longRight', 1);
  expect(mockGroup.vote.mock.calls).toEqual([['AB7K', 'a', 'yes']]);
  await remote('longDown', 0);
  expect(mockGroup.vote).toHaveBeenLastCalledWith('AB7K', 'b', 'maybe');
});

test('OK on the last card, and once more: the round goes on for the others, and the answer stays', async () => {
  const room = (host: boolean) => swiping({you: {...VOTER, host}, members: [{...TV, role: 'voter'}, DANA], voters: 2, deck: [CARD_A]});
  for (const host of [true, false]) {
    await open(room(host));
    await act(async () => part('Focusable')[0].props.onPress());
    await flush();
    expect(words()).toContain('Waiting for Dana');
    await press(host ? 'group.finish' : 'group.undo'); // (what has the focus now)
    expect(mockGroup.finish).not.toHaveBeenCalled();
    expect(mockGroup.vote.mock.calls).toEqual([['AB7K', 'a', 'yes']]);
    mockGroup.vote.mockClear();
    act(() => r.unmount());
  }
});

test('no match, as the round is ended here: the OK that ended it deals no new cards', async () => {
  await open(swiping());
  await wait(720);
  mockGroup.finish.mockResolvedValue({session: resultOf({result: {method: 'none', index: 0, at: 0, why: 'host', picks: []}})});
  await press('group.finish');
  await press('group.again');
  expect(mockGroup.again).not.toHaveBeenCalled();
  mockGroup.again.mockResolvedValue({session: swiping()});
  await wait(720);
  await press('group.again');
  expect(mockGroup.again).toHaveBeenCalledTimes(1);
});

test('somebody answers: only their seat is drawn again', async () => {
  const AVI = member({id: 'avi|1', profileId: 'avi', name: 'Avi'});
  const room = (dana: number, avi: number) =>
    swiping({you: VOTER, voters: 3, members: [{...TV, role: 'voter'}, {...DANA, answered: dana}, {...AVI, answered: avi}]});
  await open(room(0, 0));
  mockDrawn.length = 0;
  await push(room(1, 0));
  await push(room(1, 1));
  expect(mockDrawn).toEqual(['Dana', 'Avi']);
});

test('an answer the server did not take comes back', async () => {
  await open(swiping({you: VOTER, members: [{...TV, role: 'voter'}, DANA], voters: 2}));
  mockGroup.vote.mockRejectedValue(new Error('Cannot reach server'));
  await act(async () => part('Focusable')[0].props.onPress());
  await flush();
  expect(words()).toContain('1 of 2');
  expect(mockToast).toHaveBeenCalledWith("That didn't work. Try again.");
});

test('Back: alone it just leaves; with others it asks, and only the host can close the room', async () => {
  await open();
  expect(await back()).toBe(true);
  expect(mockPanel.up).toBeNull();
  expect(mockGroup.leave).toHaveBeenCalledWith('AB7K');
  expect(nav.goBack).toHaveBeenCalledTimes(1);
  act(() => r.unmount());
  await open(session({members: [TV, DANA], voters: 1}));
  expect(await back()).toBe(true);
  expect(nav.goBack).toHaveBeenCalledTimes(1);
  expect(mockPanel.up!.items.map(i => i.label)).toEqual(['Stay', 'Leave', 'Close the room for everybody']);
  await choose('Close the room for everybody');
  expect(mockGroup.end).toHaveBeenCalledWith('AB7K');
  expect(nav.goBack).toHaveBeenCalledTimes(2);
  act(() => r.unmount());
  await open(session({you: GUEST, members: [TV, DANA], voters: 1}));
  await back();
  expect(mockPanel.up!.items.map(i => i.label)).toEqual(['Stay', 'Leave']);
});

test('left before the room was there: it is not left open behind', async () => {
  let made: (v: unknown) => void = () => {};
  mockGroup.create.mockReturnValue(new Promise(res => (made = res)));
  await act(async () => {
    r = TestRenderer.create(<GroupPick navigation={nav as never} route={{key: 'g', name: 'GroupPick'} as never} />);
  });
  act(() => r.unmount());
  made({session: session()});
  await flush();
  expect(mockGroup.leave).toHaveBeenCalledWith('AB7K');
});

test('a room the server no longer knows: closed, and a new one from there', async () => {
  await open();
  await act(async () => live.lost({status: 403, message: 'You are not in this session'}));
  expect(part('State')[0].props).toMatchObject({message: 'This room is closed', detail: '\u200eYou are not in this session'});
  expect(await back()).toBe(false); // Back just leaves
  mockGroup.create.mockResolvedValue({session: session({code: 'NEW2', rev: 1})});
  await act(async () => part('State')[0].props.onAction());
  await flush();
  expect(words()).toContain('NEW2');
});

test("somebody else's code: joined as a screen, out of the own room; the server says why not", async () => {
  await open();
  await press('group.more');
  await choose("Type somebody else's code");
  const field = () => part('Field')[0];
  await act(async () => field().props.onChangeText('ab-7'));
  expect(field().props.value).toBe('AB7');
  expect(mockGroup.join).not.toHaveBeenCalled();
  mockGroup.join.mockRejectedValueOnce(Object.assign(new Error('No session with that code'), {status: 404}));
  await act(async () => field().props.onChangeText('ab7x')); // the fourth letter asks
  await flush();
  expect(mockGroup.join).toHaveBeenCalledWith('AB7X', 'screen');
  expect(words()).toContain('Nobody has that code now. Look at their screen again.');
  mockGroup.join.mockResolvedValueOnce({session: session({code: 'AB7X', you: GUEST, host: DANAS, members: [TV, DANA], voters: 1})});
  await act(async () => field().props.onSubmitEditing());
  await flush();
  expect(mockGroup.leave).toHaveBeenCalledWith('AB7K');
  expect(words()).toEqual(expect.arrayContaining(['AB7X', "You're in", 'Dana starts when everybody is here.']));
  expect(all('group.deal')).toHaveLength(0); // only the person who opened it starts it
  expect(all('group.option')).toHaveLength(0);
});

test('a code that is corrected while the first one is still asked for: the right one is asked for next, and never called wrong', async () => {
  await open();
  await press('group.more');
  await choose("Type somebody else's code");
  const NO = 'Nobody has that code now. Look at their screen again.';
  const type = (t: string) => act(async () => part('Field')[0].props.onChangeText(t));
  let refuse = () => {};
  const slow = () => mockGroup.join.mockReturnValueOnce(new Promise((_, no) => (refuse = () => no(Object.assign(new Error('x'), {status: 404})))));
  slow();
  await type('K7MP');
  await type('K7M');
  refuse(); // (of the code before: it says nothing of the three letters)
  await flush();
  expect(words()).not.toContain(NO);
  slow();
  await type('K7MP');
  await type('K7M');
  await type('K7MQ');
  let come = (_: unknown) => {};
  mockGroup.join.mockReturnValueOnce(new Promise(yes => (come = yes)));
  refuse();
  await flush();
  expect(mockGroup.join.mock.calls.map(c => c[0])).toEqual(['K7MP', 'K7MP', 'K7MQ']);
  expect(words()).not.toContain(NO);
  come({session: session({code: 'K7MQ', you: GUEST, host: DANAS, members: [TV, DANA], voters: 1})});
  await flush();
  expect(words()).toEqual(expect.arrayContaining(['K7MQ', "You're in"]));
  expect(part('Sheet')).toHaveLength(0);
});

test('a code with a letter no code has (O, I, 0, 1) is answered too', async () => {
  await open();
  await press('group.more');
  await choose("Type somebody else's code");
  await act(async () => part('Field')[0].props.onChangeText('K7MO'));
  expect(words()).toContain('Nobody has that code now. Look at their screen again.');
  expect(mockGroup.join).not.toHaveBeenCalled();
  await act(async () => part('Field')[0].props.onChangeText('K7M'));
  expect(words()).not.toContain('Nobody has that code now. Look at their screen again.');
});

test('opened with a code: joined straight away; a closed one says so', async () => {
  mockGroup.join.mockResolvedValue({session: session({code: 'QQ22'})});
  await open(undefined, {code: 'qq22'});
  expect(mockGroup.join).toHaveBeenCalledWith('QQ22', 'screen');
  expect(mockGroup.create).not.toHaveBeenCalled();
  act(() => r.unmount());
  mockGroup.join.mockRejectedValue(Object.assign(new Error('x'), {status: 404}));
  await open(undefined, {code: 'qq22'});
  expect(part('State')[0].props.message).toBe('That room is closed');
});

test('Add a title: found, added once, and what is in already says so', async () => {
  await open();
  await press('group.more');
  await choose('Add a title');
  mockGroup.search.mockResolvedValue({results: [
    {key: 'lib1', id: 'lib1', type: 'movie', title: 'Gamma', year: 2019, lib: true, inDeck: false},
    {key: 'tt9', imdbId: 'tt9', type: 'movie', title: 'Delta', lib: false, inDeck: true},
  ]});
  mockGroup.add.mockResolvedValue({ok: true, key: 'lib1'});
  await act(async () => part('Field')[0].props.onChangeText('ga'));
  await wait(330);
  const lines = () => part('Line').map(l => [l.props.label, l.props.value]);
  expect(lines()).toEqual([['Gamma', 'Add'], ['Delta', 'In']]);
  for (const l of part('Line')) await act(async () => l.props.onPress());
  await flush();
  expect(mockGroup.add).toHaveBeenCalledTimes(1);
  expect(mockGroup.add).toHaveBeenCalledWith('AB7K', expect.objectContaining({id: 'lib1', title: 'Gamma', type: 'movie'}));
  expect(lines()).toEqual([['Gamma', 'In'], ['Delta', 'In']]);
});

test('Add a title: a search that did not come through does not say that there is no such title', async () => {
  await open();
  await press('group.more');
  await choose('Add a title');
  mockGroup.search.mockRejectedValueOnce(new Error('Cannot reach server')).mockResolvedValueOnce({results: []});
  await act(async () => part('Field')[0].props.onChangeText('dune'));
  await wait(330);
  expect(words()).toContain("That didn't work. Try again.");
  expect(words()).not.toContain('Nothing called “dune”.');
  await act(async () => part('Field')[0].props.onChangeText('dune 2'));
  await wait(330);
  expect(words()).not.toContain("That didn't work. Try again.");
  expect(words()).toContain('Nothing called “dune 2”.');
  await act(async () => part('Field')[0].props.onChangeText('dune 21'));
  expect(words().filter(w => /^Nothing/.test(w))).toEqual([]); // (not asked yet)
});

// ---------- let Aurora choose
const VIBES = [{id: 'funny', label: 'Funny'}, {id: 'cozy', label: 'Cozy'}, {id: 'scary', label: 'Scary'}];
const vibeOf = (o: Partial<GroupSession> = {}, ai: Partial<NonNullable<GroupSession['ai']>> = {}) =>
  session({phase: 'vibe', members: [{...TV, role: 'voter'}, DANA], voters: 2, you: VOTER, deadline: 1000000 + 60000, limitSec: 60, ai: {round: 1, mine: null, vibed: 0, of: 2, asking: false, ...ai}, ...o});
const PICKS = [
  {key: 'a', why: 'Dana gets the laughs, Elia the warmth', for: ['Dana', 'Elia'], card: CARD_A},
  {key: 'b', why: 'A safe middle ground', for: ['Dana'], card: CARD_B},
];

test('a line that begins with a Hebrew name runs from the left, like the English it is', async () => {
  const NOAM = {...DANA, name: 'נועם'};
  const back = () => written().filter(w => /^[\u0590-\u05ff].*[a-z]/.test(w)); // (the whole line would run from the right)
  await open(session({you: GUEST, host: {...DANAS, name: 'נועם'}, members: [TV, NOAM], voters: 1}));
  expect(words()).toEqual(expect.arrayContaining(['נועם is in', 'נועם starts when everybody is here.']));
  expect(back()).toEqual([]);
  await push(swiping({you: VOTER, members: [{...TV, role: 'voter'}, NOAM], voters: 2, deck: [{...CARD_A, seenBy: ['נועם']}]}));
  expect(words()).toContain('נועם has seen it');
  expect(back()).toEqual([]);
  await push(vibeOf({phase: 'ai', deadline: null}, {picks: [{...PICKS[0], why: 'נועם gets the laughs'}], source: 'ai'}));
  expect(words()).toContain('נועם gets the laughs');
  expect(back()).toEqual([]);
  await push(session({phase: 'chosen', you: {...VOTER, host: false}, members: [NOAM, {...TV, id: 'x|tv'}], chosen: {key: 'a', by: 'נועם', card: CARD_A}}));
  expect(words()).toContain('נועם pressed Play. Look at the other TV.');
  expect(back()).toEqual([]);
  await push(session({phase: 'ended', ended: {reason: 'נועם ended it'}}));
  expect(part('State')[0].props.detail).toBe('\u200eנועם ended it');
});

test('let Aurora choose is offered only when the server has it, and somebody is in', async () => {
  await open(session({members: [TV, DANA], voters: 1}));
  expect(all('group.ai')).toHaveLength(0);
  act(() => r.unmount());
  mockGroup.options.mockResolvedValue({...OPTIONS, ai: true, vibes: VIBES});
  await open();
  expect(all('group.ai')).toHaveLength(0);
  await push(session({members: [TV, DANA], voters: 1}));
  mockGroup.ai.mockResolvedValue({session: vibeOf({you: {...VOTER, role: 'screen'}, members: [TV, DANA], voters: 1}, {of: 1})});
  await press('group.ai');
  // the TV only shows: who has not said it yet, and a way in for somebody without a phone
  expect(words()).toContain('Waiting for Dana');
  expect(all('group.votehere')).toHaveLength(1);
  expect(all('group.ask')).toHaveLength(1);
});

test('the moods with the remote, changing them, the three picks, Play', async () => {
  mockGroup.options.mockResolvedValue({...OPTIONS, ai: true, vibes: VIBES});
  await open(vibeOf());
  const chosen = () => all('group.vibe').map(c => /chosen/.test(c.props.accessibilityLabel));
  expect(all('group.vibe')[0].props.hasTVPreferredFocus).toBe(true);
  for (const i of [1, 2]) await act(async () => all('group.vibe')[i].props.onPress());
  expect(chosen()).toEqual([false, true, true]);
  const mine = {moods: ['cozy', 'scary'], text: '', given: true};
  mockGroup.vibe.mockResolvedValue({session: vibeOf({}, {vibed: 1, mine})});
  await press('group.vibe.done');
  expect(mockGroup.vibe).toHaveBeenCalledWith('AB7K', ['cozy', 'scary'], '');
  await press('group.ask'); // (OK pressed twice: it was meant for Done)
  expect(mockGroup.ask).not.toHaveBeenCalled();
  await wait(720);
  await press('group.vibe.change');
  expect(chosen()).toEqual([false, true, true]);
  expect(await back()).toBe(true); // Back: it stays as it was said
  expect(all('group.vibe')).toHaveLength(0);
  expect(mockPanel.up).toBeNull();
  // the question is out: nothing under the focus
  await push(vibeOf({phase: 'thinking', deadline: null}, {vibed: 2, asking: true, mine}));
  expect(words()).toContain('Aurora is choosing');
  expect(part('Btn')).toHaveLength(0);
  await push(vibeOf({phase: 'ai', deadline: null}, {vibed: 2, picks: PICKS, source: 'ai', mine}));
  expect(all('group.play').map(b => b.props.hasTVPreferredFocus)).toEqual([true, false]);
  expect(words()).toContain('For Dana');
  expect(words()).not.toContain('For Dana and Elia'); // (everybody: nothing to say)
  mockGroup.choose.mockResolvedValue({session: vibeOf({phase: 'chosen', chosen: {key: 'a', by: 'Elia', card: CARD_A}})});
  await act(async () => all('group.play')[0].props.onPress());
  expect(mockGroup.choose).not.toHaveBeenCalled(); // an OK meant for the page before
  await wait(720);
  await act(async () => all('group.play')[0].props.onPress());
  await flush();
  expect(mockGroup.choose).toHaveBeenCalledWith('AB7K', 'a');
  expect(nav.replace).toHaveBeenCalledWith('Player', {id: 'lib-a', title: 'Alpha'});
});

test('a mood that was being changed when the round ended does not swallow Back in the next one', async () => {
  mockGroup.options.mockResolvedValue({...OPTIONS, ai: true, vibes: VIBES});
  const mine = {moods: ['cozy'], text: '', given: true};
  await open(vibeOf({}, {vibed: 1, mine}));
  await wait(720);
  await press('group.vibe.change');
  expect(all('group.vibe')).toHaveLength(3);
  await push(vibeOf({phase: 'thinking', deadline: null}, {vibed: 2, asking: true, mine})); // (the time was up)
  await push(vibeOf({}, {round: 2, mine: {...mine, given: false}}));
  expect(all('group.vibe')).toHaveLength(3);
  await back();
  expect(mockPanel.up?.title).toBe('Leave this room?');
});

test('nothing found: the plain word, and the ways on', async () => {
  mockGroup.options.mockResolvedValue({...OPTIONS, ai: true, vibes: VIBES});
  await open(vibeOf({phase: 'ai', deadline: null}, {picks: [], source: 'none', note: 'No answer in time.'}));
  expect(words()).toEqual(expect.arrayContaining(['Nothing this time', 'No answer in time.']));
  expect(one('group.ask').props.hasTVPreferredFocus).toBe(true);
  mockGroup.again.mockResolvedValue({session: swiping()});
  await press('group.more');
  await choose('Answer movies instead');
  expect(mockGroup.again).toHaveBeenCalledWith('AB7K');
});

test('picks arriving under the Leave panel do not take its focus', async () => {
  mockGroup.options.mockResolvedValue({...OPTIONS, ai: true, vibes: VIBES});
  await open(vibeOf({phase: 'thinking', deadline: null}, {asking: true, mine: {moods: [], text: '', given: true}}));
  await back();
  expect(mockPanel.up!.title).toBe('Leave this room?');
  await push(vibeOf({phase: 'ai', deadline: null}, {picks: PICKS, source: 'ai'}));
  expect(all('group.play')[0].props.hasTVPreferredFocus).toBe(false);
});
