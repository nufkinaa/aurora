// This TV as a target of the phone remote, over a fake socket
// (src/remote/target.ts with the real realtime.ts): it announces itself on
// every open, answers every command once, reports on the cadence the server
// asks for, re-announces a new name, and leaves when the profile is left.
import {setBaseUrl, setToken} from '../../src/api';

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 1;
  onopen: null | (() => void) = null;
  onmessage: null | ((e: {data: string}) => void) = null;
  onclose: null | (() => void) = null;
  onerror: null | (() => void) = null;
  sent: Record<string, unknown>[] = [];
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  say(msg: unknown) {
    this.onmessage?.({data: JSON.stringify(msg)});
  }
  of(type: string) {
    return this.sent.filter(m => m.type === type);
  }
}
(globalThis as unknown as {WebSocket: unknown}).WebSocket = FakeSocket;

jest.mock('react-native', () => {
  const heard = new Set();
  const AppState = {currentState: 'active', heard, addEventListener: (_: string, fn: unknown) => (heard.add(fn), {remove: () => heard.delete(fn)})};
  return {...jest.requireActual('./rn-stub.js'), AppState};
});
jest.mock('../../src/rootNav', () => ({currentRouteName: () => 'Home', navRef: {isReady: () => false}}));
const mockPlayItem = jest.fn(async (_a: unknown) => ({ok: true, message: 'Opening'}));
jest.mock('../../src/remote/open', () => ({
  playItemOnTv: (a: unknown) => mockPlayItem(a),
  goHomeOnTv: () => true,
}));

import {AppState, NativeModules} from 'react-native';
import {connect, disconnect} from '../../src/realtime';
import {_targetSession, startTarget, stopTarget} from '../../src/remote/target';
import {_resetClock} from '../../src/remote/clock';
import {_resetIdentity, setTvName} from '../../src/remote/identity';
import {registerRemotePlayer} from '../../src/remote/player';
import {clearProfileCaches} from '../../src/profileScope';

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
// the fake timers' clock moves; promises in between are let through
const wait = async (ms: number) => {
  for (let t = 0; t < ms; t += 50) {
    jest.advanceTimersByTime(50);
    await flush();
  }
};

const nativeCalls: string[] = [];
const setNative = (on: boolean) => {
  (NativeModules as Record<string, unknown>).AuroraRemote = on
    ? {
        pressKey: async (k: string) => (nativeCalls.push(`press ${k}`), true),
        getVolume: async () => ({supported: true, level: 0.4, muted: false}),
        setVolume: async (l: number) => (nativeCalls.push(`set ${l}`), {supported: true, level: l, muted: false}),
        stepVolume: async (d: number) => (nativeCalls.push(`step ${d}`), {supported: true, level: 0.5, muted: false}),
        setMuted: async (m: boolean) => (nativeCalls.push(`mute ${m}`), {supported: true, level: 0.4, muted: m}),
        deviceName: async () => 'Mi TV',
        bringToFront: async () => true,
      }
    : undefined;
};

beforeEach(async () => {
  jest.useFakeTimers();
  FakeSocket.all = [];
  nativeCalls.length = 0;
  mockPlayItem.mockClear();
  const store = require('@react-native-async-storage/async-storage').__store as Map<string, string>;
  store.clear();
  _resetIdentity();
  _resetClock();
  setNative(true);
  setBaseUrl('http://tv.test');
  setToken('tok-1');
});
afterEach(() => {
  stopTarget();
  disconnect();
  jest.useRealTimers();
});

// The app put away, or back in front. (Put away, its timers stand still: only promises run.)
const appTo = async (st: string) => {
  Object.assign(AppState, {currentState: st});
  [...(AppState as unknown as {heard: Set<(st: string) => void>}).heard].forEach(fn => fn(st));
  await flush();
};
afterEach(() => void Object.assign(AppState, {currentState: 'active'}));
const film = (n: object = {}) => ({
  id: 'm1', title: 'Dune', showTitle: null, epTitle: null, season: null, episode: null, poster: '/img/m1.jpg', backdrop: null,
  duration: 6000, position: 12, paused: false, buffering: false, canSeek: true, hasNext: false, nextLabel: null,
  subs: [], sub: null, audios: [], audio: null, subDelay: 0, ...n,
});
const filmOn = (now: () => ReturnType<typeof film>, over: object = {}) =>
  registerRemotePlayer({
    now, play: () => {}, pause: () => {}, toggle: () => {}, stop: () => {}, position: () => 12, seekTo: () => {},
    next: () => false, setSub: () => true, setAudio: () => true, subDelay: () => 0, setSubDelay: () => true, ...over,
  });

const started = async () => {
  connect();
  const sock = FakeSocket.all[0];
  sock.onopen?.();
  startTarget('p1');
  await wait(100);
  return sock;
};

test('announces itself once it knows what it is — kind tv, the profile, its token, its caps, its state', async () => {
  const sock = await started();
  const a = sock.of('device_announce');
  expect(a).toHaveLength(1);
  expect(a[0]).toMatchObject({
    type: 'device_announce',
    kind: 'tv',
    form: 'tv',
    name: 'Mi TV', // the system's own name for the TV
    profileId: 'p1',
    token: 'tok-1',
    caps: {navigate: true, volume: true, playItem: true, tracks: true},
    state: {screen: 'home', appState: 'active', now: null, // (the remotes' word for it: "On Home")
      volume: {supported: true, level: 0.4, muted: false, scope: 'system'}},
  });
  expect(String(a[0].deviceId)).toMatch(/^[A-Za-z0-9_-]{8,48}$/);
});

test('again on every socket open, with the same id', async () => {
  const sock = await started();
  const id = sock.of('device_announce')[0].deviceId;
  sock.close(); // an outage: the socket comes back by itself
  jest.advanceTimersByTime(1500);
  const again = FakeSocket.all[1];
  again.onopen?.();
  await wait(50);
  expect(again.of('device_announce')).toHaveLength(1);
  expect(again.of('device_announce')[0].deviceId).toBe(id);
});

test('without the native module: no arrows, no volume — "Living room TV"', async () => {
  setNative(false);
  const sock = await started();
  expect(sock.of('device_announce')[0]).toMatchObject({name: 'Living room TV', caps: {navigate: false, volume: false, playItem: true, tracks: true}});
});

test('every command is answered once, with its ref', async () => {
  const sock = await started();
  sock.say({type: 'remote_command', ref: 'r1', cmd: 'pause', args: {}, from: {label: 'iPhone', profileName: 'Elia'}, first: true});
  sock.say({type: 'remote_command', ref: 'r2', cmd: 'key', args: {key: 'left'}, from: {label: 'iPhone', profileName: 'Elia'}, first: false});
  sock.say({type: 'remote_command', ref: 'r3', cmd: 'volume', args: {step: 1}, from: {label: 'iPhone'}, first: false});
  sock.say({type: 'remote_command', ref: 'r4', cmd: 'play_item', args: {item: {id: 'm1', title: 'Dune'}, position: 61}, from: {label: 'iPhone'}, first: false});
  await wait(400);
  const acks = sock.of('remote_ack');
  expect(acks).toHaveLength(4);
  expect(Object.fromEntries(acks.map(a => [a.ref, a]))).toEqual({
    r1: {type: 'remote_ack', ref: 'r1', ok: false, error: 'nothing-playing', message: 'Nothing is playing on the TV'},
    r2: {type: 'remote_ack', ref: 'r2', ok: true},
    r3: {type: 'remote_ack', ref: 'r3', ok: true},
    r4: {type: 'remote_ack', ref: 'r4', ok: true, message: 'Opening'},
  });
  expect(nativeCalls).toEqual(expect.arrayContaining(['press left', 'step 1']));
  expect(mockPlayItem).toHaveBeenCalledWith(expect.objectContaining({position: 61, item: expect.objectContaining({id: 'm1'})}));
});

test("the TV's own clock is put right after the server's was learned: what the phone sends is still carried out; what really is late is not", async () => {
  const sock = await started();
  const server = Date.now(); // (the server's clock)
  let gone = 0;
  const say = (ref: string, at: number) => sock.say({type: 'remote_command', ref, cmd: 'key', args: {key: 'left'}, at, ttl: 6000, from: {label: 'iPhone'}});
  const ok = () => sock.say({type: 'device_ok', deviceId: 'x', now: server + gone});
  jest.setSystemTime(server - 9 * 3600_000); // a box without a battery wakes up with an old time…
  ok();
  jest.setSystemTime(server); // …and gets the right one a moment later
  sock.sent.length = 0;
  say('r1', server);
  say('r2', server);
  await wait(50);
  expect(sock.of('device_announce')).toHaveLength(1); // (the server is asked, once)
  expect(sock.of('remote_ack')).toEqual([]);
  ok();
  await wait(400);
  expect(sock.of('remote_ack').map(a => [a.ref, a.ok])).toEqual([['r1', true], ['r2', true]]);
  gone = 60_000; // (a minute later the one of a minute ago)
  jest.setSystemTime(server + gone);
  say('r3', server);
  await wait(50);
  ok();
  await wait(50);
  expect(sock.of('remote_ack').pop()).toMatchObject({ref: 'r3', ok: false, error: 'expired'});
});

test('with a player up: the state carries what plays, and a change is reported at once', async () => {
  const sock = await started();
  let paused = false;
  const off = filmOn(() => film({paused}), {pause: () => (paused = true)});
  await wait(100);
  const states = () => sock.of('device_state').map(m => m.state as {now: {paused: boolean} | null});
  expect(states().pop()?.now).toMatchObject({id: 'm1', paused: false});
  sock.say({type: 'remote_command', ref: 'r1', cmd: 'pause', args: {}, from: {label: 'iPhone'}, first: false});
  await wait(150);
  expect(sock.of('remote_ack')).toEqual([{type: 'remote_ack', ref: 'r1', ok: true}]);
  expect(states().pop()?.now).toMatchObject({paused: true});
  off();
  await wait(100);
  expect(states().pop()?.now).toBeNull();
});

test('the TV is switched to another app while a film is on: the phones hear it now, though the timers of an app put away stand still', async () => {
  const sock = await started();
  const off = filmOn(() => film());
  await wait(100);
  sock.sent.length = 0;
  await appTo('background');
  expect(sock.of('device_state').map(m => (m.state as {appState: string}).appState)).toEqual(['background']);
  // (the film is held where it was: a remote does not count on)
  expect((sock.of('device_state')[0].state as {now: object}).now).toMatchObject({position: 12, paused: false, buffering: true});
  await appTo('active');
  await wait(100);
  expect(sock.of('device_state').pop()?.state).toMatchObject({appState: 'active', now: {buffering: false}});
  off();
});

test('remote_watch on: a state every second; off: quiet again', async () => {
  const sock = await started();
  const n0 = sock.of('device_state').length;
  sock.say({type: 'remote_watch', on: true});
  await wait(3000);
  const watched = sock.of('device_state').length - n0;
  expect(watched).toBeGreaterThanOrEqual(3);
  sock.say({type: 'remote_watch', on: false});
  const n1 = sock.of('device_state').length;
  await wait(3000);
  expect(sock.of('device_state').length - n1).toBe(0);
});

test('the server restarts while a screensaver is over Aurora: the TV is back on the phones without anybody waking it', async () => {
  await started();
  const native: [number, () => void][] = [];
  Object.assign((NativeModules as Record<string, object>).AuroraRemote, {after: (ms: number) => new Promise<boolean>(r => native.push([ms, () => r(true)]))});
  const last = () => FakeSocket.all[FakeSocket.all.length - 1];
  await appTo('background'); // (its timers stand still from here on: none is let run)
  last().close();
  await flush();
  expect(native).toHaveLength(1);
  native[0][1]();
  await flush();
  expect(FakeSocket.all).toHaveLength(2);
  last().close(); // (it is not up yet)
  await flush();
  native[1][1]();
  await flush();
  expect(native[1][0]).toBeGreaterThan(native[0][0] / 2);
  last().onopen?.();
  await flush();
  expect(last().of('device_announce')[0]).toMatchObject({profileId: 'p1', state: {appState: 'background'}});
  // lost in front, and put away before the next try
  await appTo('active');
  last().close();
  expect(native).toHaveLength(2);
  await appTo('background');
  native[2][1]();
  await flush();
  expect(FakeSocket.all).toHaveLength(4);
  await appTo('active');
});

test('a new name is announced again', async () => {
  const sock = await started();
  await setTvName('Bedroom TV');
  await wait(50);
  const a = sock.of('device_announce');
  expect(a).toHaveLength(2);
  expect(a[1].name).toBe('Bedroom TV');
  // and `rename` from the phone does the same
  sock.say({type: 'remote_command', ref: 'r1', cmd: 'rename', args: {name: 'Office TV'}, from: {label: 'iPhone'}, first: false});
  await wait(100);
  expect(sock.of('device_announce').pop()?.name).toBe('Office TV');
  expect(sock.of('remote_ack')).toEqual([{type: 'remote_ack', ref: 'r1', ok: true}]);
});

test('the toast names the remote once', async () => {
  const toast = require('../../src/toast');
  const spy = jest.spyOn(toast, 'showToast');
  const sock = await started();
  for (const ref of ['r1', 'r2']) sock.say({type: 'remote_command', ref, cmd: 'toggle', args: {}, from: {label: 'iPhone', profileName: 'Elia'}, first: true});
  await wait(100);
  expect(spy.mock.calls.filter(c => String(c[0]).startsWith('Controlled from'))).toEqual([["Controlled from Elia's iPhone"]]);
  spy.mockRestore();
});

test('leaving the profile: device_leave, and no more answers', async () => {
  const sock = await started();
  clearProfileCaches(); // what App.tsx does on a profile change (target.ts registered stopTarget)
  expect(sock.of('device_leave')).toHaveLength(1);
  expect(_targetSession()).toBeNull();
  sock.say({type: 'remote_command', ref: 'r1', cmd: 'pause', args: {}, from: {label: 'iPhone'}, first: false});
  await wait(100);
  expect(sock.of('remote_ack')).toEqual([]);
});
