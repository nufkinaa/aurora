// The phone's player over the same engine: what a finger does, what the phone itself does (turned, locked,
// called, put away), what the film asks at its end, and a copy that plays with no server.
import React from 'react';
import {AppState} from 'react-native';
import {act} from 'react-test-renderer';

const mockHeard: Record<string, ((v?: unknown) => void)[]> = {};
const mockNative: [string, ...unknown[]][] = [];
const mockInPip = {on: false};
jest.mock('../../src/phone/native', () => {
  const hears = (name: string) => (fn: () => void) => {
    (mockHeard[name] ||= []).push(fn);
    return () => void mockHeard[name].splice(mockHeard[name].indexOf(fn), 1);
  };
  const says = (name: string) => (...a: unknown[]) => {
    mockNative.push([name, ...a]);
    return Promise.resolve(0.5);
  };
  return {
    onPipChange: hears('pip'),
    onTurn: hears('turn'),
    onAway: hears('away'),
    onSeen: hears('seen'),
    phoneNative: Object.assign({isInPip: async () => mockInPip.on}, Object.fromEntries(['setPip', 'filmPage', 'setKeepAwake', 'setImmersive', 'setBrightness', 'getBrightness', 'setOrientation', 'getVolume', 'setVolume', 'haptic'].map(n => [n, says(n)]))),
  };
});
jest.mock('../../src/formFactor', () => ({isPhone: () => true, appId: () => 'phone', markPhone: () => {}}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
  useSafeAreaFrame: () => ({x: 0, y: 0, width: 960, height: 540}),
}));
jest.mock('../../src/phone/ui/Icon', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/ui/Pic', () => ({__esModule: true, default: () => null, posterArt: () => [], wideArt: () => []}));
jest.mock('../../src/phone/ui/Hero', () => ({Art: () => null, Name: ({name}: {name: string}) => name}));
jest.mock('../../src/phone/ui/Face', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/remote/PlayOnTvSlot', () => ({__esModule: true, default: () => null}));
jest.mock('../../src/phone/ui/Tap', () => {
  const R = jest.requireActual('react');
  return {__esModule: true, default: (p: Record<string, unknown>) => R.createElement('Tap', p, p.children as never)};
});
jest.mock('../../src/phone/nav', () => ({pushPhone: jest.fn(), replacePhone: jest.fn(), usePNav: () => ({})}));
const mockCopies: Record<string, unknown>[] = [];
const mockKept: unknown[][] = [];
jest.mock('../../src/phone/offline/store', () => ({
  offlineFor: () => null,
  offlineForProfile: () => mockCopies,
  noteOfflineProgress: (...a: unknown[]) => mockKept.push(a),
  noteOfflinePlayed: () => {},
  flushOfflineProgress: () => {},
}));
import {back, drawn, episode, film, last, mockSent, mockServer, mockVideo, nav, next, open, render, report, said, show, start, told, wait} from './player-rig';
import {ApiError} from '../../src/api';
import {party, setPartyItem} from '../../src/party';
import * as line from '../../src/realtime';
import Player from '../../src/playback/Player';
import {BIG} from '../../src/phone/player/look';
import {OfflinePlayerView} from '../../src/phone/screens/OfflinePlayer';

const hear = (name: string, v?: unknown) => act(async () => [...(mockHeard[name] || [])].forEach(fn => fn(v)));
const appState = jest.spyOn(AppState, 'addEventListener');
const front = () => act(async () => appState.mock.calls.forEach(([, fn]) => (fn as (to: string) => void)('active')));
const film_ = () => mockVideo.props;
const sought = () => mockVideo.seeks[mockVideo.seeks.length - 1];

// (what is faded away cannot be pressed: `pointerEvents` of everything round it)
const reachable = (n: ReturnType<typeof drawn> | null): boolean => !n || (n.props.pointerEvents !== 'none' && reachable(n.parent));
const buttons = () =>
  drawn()
    .findAll(n => (n.type as unknown) === 'Tap')
    .filter(reachable)
    .map(n => n.props);
const words = () => buttons().map(b => b.accessibilityLabel);
const button = (says: string) => {
  const b = buttons().find(x => x.accessibilityLabel === says);
  if (!b) throw new Error(`no "${says}" in: ${words().join(', ')}`);
  return b;
};
const press = async (says: string) => {
  await act(async () => button(says).onPress());
  await wait(60);
};

// ---- a finger on the picture
const picture = () => drawn().find(n => n.props.testID === 'picture').props;
let clock = 1000;
const at = (x: number, y: number) => ({nativeEvent: {pageX: x, pageY: y, timestamp: clock, touches: [{pageX: x, pageY: y}]}});
const down = (x: number, y = 260) => act(async () => picture().onPanResponderGrant(at(x, y)));
const move = (x: number, y: number, dx: number, dy: number) => act(async () => picture().onPanResponderMove(at(x + dx, y + dy), {dx, dy}));
const up = (x: number, y = 260, dx = 0, dy = 0) => act(async () => picture().onPanResponderRelease(at(x + dx, y + dy), {dx, dy}));
const tap = async (x: number, after = 1000) => {
  clock += after;
  await down(x);
  await up(x);
};

beforeEach(() => {
  mockNative.length = 0;
  mockCopies.length = 0;
  mockKept.length = 0;
  nav.setOptions.mockClear();
});

test("the phone's own screen is asked for the film's rate, and not waited for: some never say that they changed", async () => {
  const {NativeModules} = jest.requireMock('react-native') as {NativeModules: Record<string, unknown>};
  const match = jest.fn(() => new Promise(() => {}));
  NativeModules.AuroraAv = {matchFrameRate: match, restoreFrameRate: () => {}, setPassthrough: () => {}};
  await open({...film, play: {mode: 'direct', fps: 23.976}});
  await wait(500);
  delete NativeModules.AuroraAv;
  expect(match).toHaveBeenCalledWith(23.976, 5000, 0);
  expect(film_().source).toMatchObject({uri: expect.stringContaining('/f1')});
});

test('a tap brings the controls and another takes them; it never pauses', async () => {
  await open(film);
  await start();
  await wait(8000);
  expect(words()).toEqual([]);
  await tap(480);
  expect(words()).toEqual(['Back 10 seconds', 'Pause', 'Forward 10 seconds', 'Back', 'Lock the screen', 'Subtitles and sound', 'Settings', 'Leave full screen']);
  await tap(480);
  expect(words()).toContain('Pause');
  await wait(300);
  expect(words()).toEqual([]);
  expect(film_().paused).toBe(false);
});

test('two taps at a side are ten seconds, and each quick one after them ten more', async () => {
  await open(film);
  await start(600);
  await tap(900);
  await tap(900, 120);
  expect(said()).toContain('+10 s');
  await tap(900, 150);
  await tap(900, 150);
  expect(said()).toContain('+30 s');
  await wait(900);
  expect(Math.round(sought())).toBe(634);
  await report(634);
  await tap(60, 3000);
  await tap(60, 120);
  await wait(900);
  expect(Math.round(sought())).toBe(624);
});

test('upright "+10 s" stands over the key that was pressed, not across it', async () => {
  const RN = jest.requireMock('react-native');
  const window = jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({width: 390, height: 844, fontScale: 1});
  await open(film);
  await start(600);
  await press('Forward 10 seconds');
  const words_ = drawn().findAll(n => (n.type as unknown) === 'Text' && n.children.join('') === '+10 s')[0];
  const style = (n: typeof words_) => Object.assign({}, ...[n.props.style].flat(9));
  // (it stands in the middle of the height, less what is kept free under it)
  const over = (style(words_.parent!).paddingBottom || 0) / 2;
  expect(over).toBeGreaterThanOrEqual((BIG.jumpIcon + style(words_).lineHeight) / 2);
  window.mockRestore();
});

test('two taps in the middle fill the screen, and two more fit it again', async () => {
  await open(film);
  await start();
  await tap(480);
  await tap(480, 120);
  expect(film_().resizeMode).toBe('cover');
  await tap(480);
  await tap(480, 120);
  expect(film_().resizeMode).toBe('contain');
});

test('a finger drawn sideways moves the marker; the film goes there once, and the way back is offered', async () => {
  await open(film);
  await start(600);
  await down(400);
  await move(400, 260, 60, 0);
  await move(400, 260, 240, 0);
  await wait(400);
  expect(mockVideo.seeks).toEqual([]);
  await up(400, 260, 240, 0);
  await wait(600);
  expect(mockVideo.seeks).toHaveLength(1);
  expect(Math.round(sought())).toBe(664);
  await press('Back to 10:04');
  await wait(600);
  expect(Math.round(sought())).toBe(604);
});

test('the film ends under a held finger: it is not left at double speed, and nothing says it is', async () => {
  await open(film);
  await start(600);
  await down(480);
  await wait(600);
  expect(film_().rate).toBe(2);
  expect(said()).toContain('Double speed while you hold');
  await act(async () => film_().onEnd());
  await wait(100);
  expect(film_().rate).toBe(1);
  expect(said()).not.toContain('Double speed while you hold');
});

test('a tap on the line goes there, and one drawn along it too', async () => {
  await open(film);
  await start(600);
  const track = () => drawn().find(n => n.props.accessibilityLabel === 'Position' && n.props.onPanResponderGrant).props;
  await act(async () => track().onLayout({nativeEvent: {layout: {width: 600}}}));
  const touch = async (x: number, dx: number) => {
    await act(async () => track().onPanResponderGrant({nativeEvent: {locationX: x}}));
    if (dx) await act(async () => track().onPanResponderMove({}, {dx}));
    await act(async () => track().onPanResponderRelease({}, {dx}));
    await wait(600);
  };
  await touch(300, 0);
  expect(sought()).toBeCloseTo(film.duration / 2, 0);
  await touch(300, 150);
  expect(sought()).toBeCloseTo((film.duration * 3) / 4, 0);
  expect(mockVideo.seeks).toHaveLength(2);
});

test('up and down is the light on the left and the sound on the right; from the edge it is the phone’s own', async () => {
  await open(film);
  await start();
  await down(100, 300);
  await move(100, 300, 0, -20);
  await move(100, 300, 0, -189);
  expect(mockNative.filter(c => c[0] === 'setBrightness').pop()![1]).toBeCloseTo(1);
  await up(100, 300, 0, -189);
  await down(900, 300);
  await move(900, 300, 0, 20);
  await move(900, 300, 0, 95);
  expect(mockNative.filter(c => c[0] === 'setVolume').pop()![1]).toBeCloseTo(0.25, 1);
  await up(900, 300, 0, 95);
  mockNative.length = 0;
  await down(900, 4);
  await move(900, 4, 0, 120);
  await up(900, 4, 0, 120);
  expect(mockNative.filter(c => c[0] === 'setVolume')).toEqual([]);
});

test('held down it runs at double speed, and at its own again when let go', async () => {
  await open(film);
  await start();
  await down(480);
  await wait(500);
  expect(film_().rate).toBe(2);
  expect(said()).toContain('Double speed');
  await up(480);
  expect(film_().rate).toBe(1);
});

test('locked: a touch only offers the way out, Back too, and turning the phone changes nothing', async () => {
  await open(film);
  await start();
  await press('Lock the screen');
  await wait(4000);
  expect(words()).toEqual([]);
  await tap(900);
  await tap(900, 120);
  await wait(500);
  expect(mockVideo.seeks).toEqual([]);
  expect(words()).toEqual(['Unlock the screen']);
  await wait(4000);
  expect(await back()).toBe(true);
  nav.setOptions.mockClear();
  await hear('turn', false);
  expect(nav.setOptions).not.toHaveBeenCalled();
  await press('Unlock the screen');
  expect(words()).toContain('Pause');
});

test('the lock goes with its film: at the end Back leads out', async () => {
  await open(film);
  await start(5000);
  await press('Lock the screen');
  await report(5995);
  await act(async () => film_().onEnd());
  await wait(3000);
  expect(said()).toContain('The end');
  expect(await back()).toBe(false);
});

test('the phone turned, and turned by hand', async () => {
  await open(film);
  await start();
  await hear('turn', false);
  expect(nav.setOptions).toHaveBeenLastCalledWith({orientation: 'portrait'});
  await hear('turn', true);
  expect(nav.setOptions).toHaveBeenLastCalledWith({orientation: 'landscape'});
});

describe('watching together', () => {
  const answer = (state: object) =>
    told('party_joined', {rejoin: true, party: {code: 'ABCD', you: 'a', host: {id: 'a', name: 'A'}, members: [{id: 'a'}, {id: 'b'}], state, now: Date.now()}});
  const together = async () => {
    party.role = 'host';
    party.current = {code: 'ABCD', item: {id: 'f1'}, members: [{id: 'a'}, {id: 'b'}], state: {playing: true, position: 1200, at: Date.now()}} as never;
    await open(film, {party: 'ABCD'});
    await start();
    await wait(9000);
    mockSent.length = 0;
  };
  afterEach(() => {
    party.current = null;
    party.role = null;
    party.aside = false;
  });
  const words_ = (type: string) => mockSent.filter(m => m.type === type);

  test('put away it stands aside; back in front it asks where the others are, and goes there', async () => {
    await together();
    await hear('away');
    expect(film_().paused).toBe(true);
    expect(words_('party_aside')).toHaveLength(1);
    // (what the others do meanwhile sets nothing going in a pocket, and its own place is told to nobody)
    const seeks = mockVideo.seeks.length;
    await answer({playing: true, position: 1300, at: Date.now()});
    await wait(9000);
    expect(mockVideo.seeks).toHaveLength(seeks);
    expect(film_().paused).toBe(true);
    expect(words_('party_state')).toEqual([]);
    await front();
    expect(words_('party_join').pop()).toMatchObject({rejoin: true, aside: false});
    await answer({playing: true, position: 1215, at: Date.now()});
    expect(sought()).toBeGreaterThan(1215);
    expect(sought()).toBeLessThan(1230);
  });

  test('they paused meanwhile: it stands where they stand', async () => {
    await together();
    await hear('away');
    await front();
    await answer({playing: false, position: 1800, at: Date.now()});
    expect(sought()).toBeCloseTo(1800, 0);
    expect(film_().paused).toBe(true);
  });

  test('they went on to the next episode meanwhile: along, once it is looked at', async () => {
    await together();
    party.role = 'guest';
    nav.replace.mockClear();
    await hear('away');
    await told('party_item', {item: {id: 'e2', title: 'Two', showTitle: 'Silo', season: 1, episode: 2}, party: {...party.current, state: {playing: false, position: 0, at: Date.now()}}});
    expect(nav.replace).not.toHaveBeenCalled();
    await front();
    expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'e2', party: 'ABCD'}));
  });

  test('Play pressed before the answer takes nobody back; a party that stands goes on from where it stands', async () => {
    await together();
    await hear('away');
    await front();
    await press('Play');
    expect(words_('party_state')).toEqual([]);
    await answer({playing: false, position: 1800, at: Date.now()});
    expect(words_('party_state').pop()).toMatchObject({playing: true, kind: 'play', position: 1800});
    await wait(9000);
    expect(film_().paused).toBe(false);
  });

  test('back alone: the film stays where it is, and the party is there', async () => {
    await together();
    await hear('away');
    await front();
    const seeks = mockVideo.seeks.length;
    await told('party_joined', {rejoin: true, party: {code: 'ABCD', you: 'a', host: {id: 'a', name: 'A'}, item: {id: 'f1'}, members: [{id: 'a'}], state: {playing: false, position: 5999, at: Date.now()}, now: Date.now()}});
    await wait(500);
    expect(mockVideo.seeks).toHaveLength(seeks);
    expect(words_('party_state').pop()).toMatchObject({playing: false, kind: 'sync'});
  });

  test('the word that they went on was lost: the answer says it', async () => {
    await together();
    party.role = 'guest';
    nav.replace.mockClear();
    await hear('away');
    await front();
    await told('party_joined', {rejoin: true, party: {code: 'ABCD', you: 'b', host: {id: 'a', name: 'A'}, item: {id: 'e2', title: 'Two', showTitle: 'Silo', season: 1, episode: 2}, members: [{id: 'a'}, {id: 'b'}], state: {playing: true, position: 30, at: Date.now()}, now: Date.now()}});
    expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'e2', party: 'ABCD'}));
  });

  test('another film over the party\'s is nobody else\'s', async () => {
    party.role = 'host';
    party.aside = true;
    party.current = {code: 'ABCD', item: {id: 'x'}, members: [{id: 'a'}, {id: 'b'}], state: {playing: true, position: 1200, at: Date.now()}} as never;
    mockSent.length = 0;
    await open(film);
    await start();
    await wait(9000);
    await hear('away');
    await front();
    expect(mockSent.filter(m => String(m.type).startsWith('party_'))).toEqual([]);
    expect(party.current).not.toBeNull();
  });

  test('the next episode begins at its own start, not at the last one\'s place', () => {
    party.role = 'host';
    party.current = {code: 'ABCD', item: {id: 'e1'}, members: [{id: 'a'}], state: {playing: true, position: 2530, at: Date.now()}} as never;
    setPartyItem({id: 'e2', title: 'Two'} as never);
    expect((party.current as unknown as {state: object}).state).toMatchObject({playing: false, position: 0});
  });

  test('the film of the one who leads begins the party', async () => {
    await together();
    (party.current as unknown as {state: object}).state = {playing: false, position: 0, at: Date.now()};
    await wait(4000);
    expect(words_('party_state')[0]).toMatchObject({playing: true, kind: 'sync'});
  });
});

test('the next episode begins in the small window its film was in', async () => {
  mockInPip.on = true;
  await open(episode);
  await start();
  await wait(50);
  expect(words()).toEqual([]);
  mockInPip.on = false;
});

test('from one episode to the next the phone is not turned upright and back, its bars and its brightness stay; after the last they are given back', async () => {
  mockServer.item = (id: string) => (id === 's1' ? show : {...episode, id});
  let go: (id: string) => void = () => {};
  const Stack = () => {
    const [id, to] = React.useState('e4');
    go = to;
    return id ? <Player key={id} route={{params: {id, title: 'Dark'}} as never} navigation={nav as never} /> : null;
  };
  await render(<Stack />);
  await start();
  const givenBack = () => mockNative.filter(([name, v]) => (name === 'setOrientation' && v === 'auto') || (/Immersive|Awake/.test(name) && v === false) || (name === 'setBrightness' && v === -1)).map(c => c[0]);
  mockNative.length = 0;
  await act(async () => go('e5'));
  await start();
  expect(givenBack()).toEqual([]);
  await act(async () => go(''));
  expect(givenBack()).toEqual(['setKeepAwake', 'setImmersive', 'setBrightness', 'setOrientation']);
});

test('headphones pulled out pause it; a call pauses it and gives it back; put away it waits', async () => {
  await open(film);
  await start();
  await act(async () => film_().onAudioBecomingNoisy());
  expect(film_().paused).toBe(true);
  expect(film_().enterPictureInPictureOnLeave).toBe(false);
  // (nothing gives it back but a person)
  await act(async () => film_().onAudioFocusChanged({hasAudioFocus: true}));
  expect(film_().paused).toBe(true);
  await press('Play');
  await wait(1000);
  expect(film_().enterPictureInPictureOnLeave).toBe(true);
  await act(async () => film_().onAudioFocusChanged({hasAudioFocus: false}));
  expect(film_().paused).toBe(true);
  await act(async () => film_().onAudioFocusChanged({hasAudioFocus: true}));
  expect(film_().paused).toBe(false);
  await hear('away');
  expect(film_().paused).toBe(true);
  expect(words()).toContain('Play');
  // back in front, the player starts by itself for a moment: that is nobody's press
  await front();
  await act(async () => film_().onPlaybackStateChanged({isPlaying: true}));
  expect(film_().paused).toBe(true);
  await wait(4000);
  await act(async () => film_().onPlaybackStateChanged({isPlaying: true})); // the headphones' button
  expect(film_().paused).toBe(false);
});

test('in the small window only the film is drawn', async () => {
  await open(film);
  await start();
  await press('Settings');
  await hear('pip', true);
  expect(words()).toEqual([]);
  expect(film_().paused).toBe(false);
  await hear('pip', false);
  expect(words()).toContain('Pause');
});

test('each panel opens, and Back closes it before the player', async () => {
  mockServer.nextEpisode = next;
  await open(episode);
  await start();
  for (const [says, words_] of [
    ['Subtitles and sound', 'Hebrew'],
    ['Settings', 'Stop by itself'],
    ['Episodes', 'Name 3'],
  ]) {
    await press(says);
    await wait(500);
    expect(said()).toContain(words_);
    await back();
    await wait(500);
    expect(said()).not.toContain(words_);
  }
  expect(nav.goBack).not.toHaveBeenCalled();
  await press('Back');
  expect(nav.goBack).toHaveBeenCalled();
});

test('the episodes of a short season: all of them are there, once each, and it opens at the one that plays', async () => {
  const files = [1, 2, 3, 3, 4, 5, 6].map((n, i) => ({id: n === 4 ? 'e4' : `f${i}`, season: 1, episode: n, title: `Name ${n}`}));
  await open({...episode, id: 'e4', episode: 4} as never, {}, (id: string) => (id === 's1' ? {id, type: 'show', title: 'Dark', seasons: [{number: 1, episodes: files}]} : {...episode, id: 'e4', episode: 4}) as never);
  await start();
  await press('Episodes');
  await wait(500);
  expect(said().match(/Name \d/g)).toEqual([1, 2, 3, 4, 5, 6].map(n => `Name ${n}`));
  const list = drawn().findAll(n => n.props.getItemLayout)[0].props;
  expect(list.initialScrollIndex).toBe(0); // (else the first ones are never drawn)
  const scrollToOffset = jest.fn();
  list.ref.current = {scrollToOffset};
  await act(async () => (list.onContentSizeChange(), list.onContentSizeChange()));
  expect(scrollToOffset.mock.calls).toEqual([[{offset: 2 * list.getItemLayout(null, 1).offset, animated: false}]]);
});

test('skip intro is one press, and the next episode a card that counts', async () => {
  mockServer.nextEpisode = next;
  mockServer.introAuto = {intro: {start: 20, end: 80}, credits: {start: 2900}};
  await open(episode);
  await start(20);
  await press('Skip intro');
  await wait(600);
  expect(sought()).toBe(80);
  await report(81);
  await report(2901);
  expect(said()).toContain('Next episode');
  expect(said()).toContain('Five');
  await wait(12000);
  expect(nav.replace).toHaveBeenCalledWith('Player', expect.objectContaining({id: 'e5'}));
});

test('"At the end" chosen while the next episode counts: nothing starts by itself', async () => {
  mockServer.nextEpisode = next;
  mockServer.introAuto = {credits: {start: 2900}};
  await open(episode);
  await start(2890);
  await report(2901);
  if (!words().includes('Settings')) await tap(300);
  await press('Settings');
  await wait(400);
  await press('At the end');
  for (let at = 2903; at < 2915; at++) {
    await wait(1000);
    await report(at);
  }
  expect(nav.replace).not.toHaveBeenCalled();
  expect(said()).toContain('Next episode');
  nav.goBack.mockClear();
  await report(5990);
  await act(async () => film_().onEnd());
  expect(nav.goBack).toHaveBeenCalled();
});

test('after a film: how it was, and what is like it', async () => {
  mockServer.similar = {items: [{id: 'x1', title: 'Arrival', imdbId: 'tt2543164', type: 'movie'}]};
  mockServer.mayAskHow = {ask: true};
  await open(film);
  await start(5000);
  await report(5995);
  await act(async () => film_().onEnd());
  await wait(3000);
  expect(said()).toContain('How was it?');
  await press('It was good');
  expect(last('sayHow')).toEqual(['me', 'f1', 'good']);
  expect(said()).toContain('Arrival');
});

test('a last word of the source before counts for nothing once another is on its way', async () => {
  await open(film);
  await start(600);
  await press('Settings');
  await press('Less data');
  await wait(1500);
  expect(film_().source.uri).toContain('/stream/hls/');
  await report(604);
  await back();
  expect(said()).toContain('10:0');
  expect(said()).not.toContain('20:0');
});

test('one that cannot be opened says so, with something to do about it', async () => {
  await open({id: 'x', title: 'Lost'}, {}, () => Promise.reject(new Error('gone')));
  expect(words()).toEqual(expect.arrayContaining(['Try again', 'Back']));
});

test('no line at the start: it says so, and starts by itself when the line is back', async () => {
  let line_ = false;
  await open(film, {}, () => (line_ ? Promise.resolve(film) : Promise.reject(new Error('Cannot reach server'))));
  expect(said()).toContain('It starts by itself when the connection is back');
  line_ = true;
  await told('welcome', {});
  await start();
  expect(said()).not.toContain("Can't reach Aurora");
  expect(words()).toContain('Pause');
});

test('…and while the server starts, when what stands before it answers in its place', async () => {
  let up = false;
  await open(film, {}, () => (up ? Promise.resolve(film) : Promise.reject(new ApiError(502, '502 /api/item/f1?profile=me'))));
  expect(said()).toContain("Can't reach Aurora");
  expect(said()).toContain('It starts by itself when the connection is back');
  expect(said()).not.toContain('/api/');
  up = true;
  await told('welcome', {});
  await start();
  expect(words()).toContain('Pause');
});

// ---- a copy on the phone
const copy = (n: number) => ({
  id: `c${n}`,
  profileId: 'me',
  state: 'done',
  title: `Name ${n}`,
  showId: 's1',
  showTitle: 'Dark',
  season: 1,
  episode: n,
  duration: 3000,
  file: `/data/c${n}.mp4`,
  subs: [{label: 'Hebrew', lang: 'he', file: `/data/c${n}.he.vtt`}],
  position: n === 1 ? 500 : 0,
});
const openCopy = async (id: string) => {
  const onBack = jest.fn();
  const onNext = jest.fn();
  await render(<OfflinePlayerView id={id} profileId="me" onBack={onBack} onNext={onNext} orient={() => {}} />);
  return {onBack, onNext};
};

test('a copy plays from the phone with no server: its place, its subtitles, its next one', async () => {
  const open_ = jest.spyOn(line, 'isOpen').mockReturnValue(false);
  mockCopies.push(copy(1), copy(2));
  const {onNext} = await openCopy('c1');
  expect(film_().source.uri).toBe('file:///data/c1.mp4');
  await start(496);
  expect(mockVideo.seeks[0]).toBe(496);
  await tap(480);
  expect(words()).toEqual(expect.arrayContaining(['Subtitles and sound', 'Next episode', 'Settings']));
  expect(words()).not.toContain('Episodes');
  await press('Settings');
  await wait(400);
  expect(said()).toContain('This is the copy on this phone');
  await back();
  await wait(20000);
  await report(520);
  expect(mockKept[mockKept.length - 1]).toEqual(['c1', expect.any(Number), 6000, 'me']);
  await tap(480);
  await press('Next episode');
  expect(onNext).toHaveBeenCalledWith('c2');
  open_.mockRestore();
});

test('a copy that is gone says so', async () => {
  const {onBack} = await openCopy('c9');
  expect(said()).toContain("This copy isn't on this phone any more");
  await press('Back');
  expect(onBack).toHaveBeenCalled();
});
