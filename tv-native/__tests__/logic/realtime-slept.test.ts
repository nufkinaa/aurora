// A television that slept the night has no line in the morning, and gets one at the first try. "The library changed"
// was said in the night, once: the open page reads again all the same (src/realtime.ts).
import {AppState} from 'react-native';
import {setBaseUrl} from '../../src/api';

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 1;
  onopen: null | (() => void) = null;
  onmessage: null | ((e: {data: string}) => void) = null;
  onclose: null | (() => void) = null;
  send() {}
  constructor() {
    FakeSocket.all.push(this);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  say(msg: unknown) {
    this.onmessage?.({data: JSON.stringify(msg)});
  }
}
(globalThis as unknown as {WebSocket: unknown}).WebSocket = FakeSocket;
let appState: ((s: string) => void)[] = [];
(AppState as unknown as {addEventListener: unknown}).addEventListener = (_: string, fn: (s: string) => void) => {
  appState.push(fn);
  return {remove: () => {}};
};

const {BEAT_MS, connect, disconnect, onMessage, setIdentity} = require('../../src/realtime') as typeof import('../../src/realtime');

let heard = 0;
let off = () => {};
beforeEach(() => {
  jest.useFakeTimers();
  FakeSocket.all = [];
  setBaseUrl('http://tv.test');
  heard = 0;
  off = onMessage('library_updated', () => heard++);
});
afterEach(() => {
  off();
  disconnect();
  jest.useRealTimers();
});

const greeted = () => {
  const s = FakeSocket.all[FakeSocket.all.length - 1];
  s.onopen?.();
  s.say({type: 'welcome', clientId: 'c', presence: 1});
  s.say({type: 'presence_ok'});
  return s;
};
const start = () => {
  setIdentity({id: 'p1', name: 'Ann'});
  connect();
  return greeted();
};

test('off for the night with a page open: in the morning it reads again, once', () => {
  start();
  appState.forEach(fn => fn('background'));
  // (asleep: no timer of this app runs, the clock does)
  jest.setSystemTime(Date.now() + 8 * 60 * 60 * 1000);
  appState.forEach(fn => fn('active')); // it says a word, and nobody answers on that line
  jest.advanceTimersByTime(17000);
  expect(FakeSocket.all).toHaveLength(2);
  greeted();
  jest.advanceTimersByTime(6000);
  expect(heard).toBe(1);
});

test('a line that broke for a moment, and the first greeting of a profile: nothing is read again', () => {
  const s = start();
  jest.advanceTimersByTime(BEAT_MS - 5000);
  s.close();
  jest.advanceTimersByTime(1000);
  greeted();
  jest.advanceTimersByTime(6000);
  disconnect();
  // (the wall of faces, for an hour)
  jest.setSystemTime(Date.now() + 60 * 60 * 1000);
  start();
  jest.advanceTimersByTime(6000);
  expect(heard).toBe(0);
});
