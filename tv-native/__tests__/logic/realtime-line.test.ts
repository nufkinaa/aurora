// The one line to the server, with a socket that behaves as native's does: a line that nobody answers on
// tells of its end a minute after it was asked to close (OkHttp's own wait), and one that is still being
// opened cannot be closed at all.
import {setBaseUrl} from '../../src/api';

import {AppState} from 'react-native';

jest.mock('react-native', () => {
  const fns: ((s: string) => void)[] = [];
  return {
    ...jest.requireActual('react-native'),
    AppState: {currentState: 'active', addEventListener: (_: string, fn: (s: string) => void) => (fns.push(fn), {remove: () => {}}), say: (s: string) => fns.forEach(fn => fn(s))},
  };
});

class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = 0;
  dead = false; // nobody at the other end
  onopen: null | (() => void) = null;
  onmessage: null | ((e: {data: string}) => void) = null;
  onclose: null | ((e?: {code?: number}) => void) = null;
  onerror: null | (() => void) = null;
  sent: Record<string, unknown>[] = [];
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: string) {
    const m = JSON.parse(d);
    this.sent.push(m);
    if (m.type === 'presence' && !this.dead) this.say({type: 'presence_ok'});
  }
  close() {
    if (this.readyState > 1) return;
    const was = this.readyState;
    this.readyState = 2;
    if (was) setTimeout(() => this.ended(), this.dead ? 60000 : 20);
  }
  opened() {
    this.readyState = 1;
    this.onopen?.();
    if (this.readyState === 1) this.say({type: 'welcome', clientId: `c${FakeSocket.all.length}`, presence: 60});
  }
  ended(code?: number) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.(code == null ? undefined : {code});
  }
  say(msg: unknown) {
    this.onmessage?.({data: JSON.stringify(msg)});
  }
}
(globalThis as unknown as {WebSocket: unknown}).WebSocket = FakeSocket;

import {connect, disconnect, isOpen, onMessage, setIdentity} from '../../src/realtime';

const last = () => FakeSocket.all[FakeSocket.all.length - 1];
const app = (to: string) => (AppState as unknown as {say: (s: string) => void}).say(to);
let rnd: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  rnd = jest.spyOn(Math, 'random').mockReturnValue(0.5);
  FakeSocket.all = [];
  setBaseUrl('http://tv.test');
  setIdentity({id: 'p1', name: 'Ann'});
});
afterEach(() => {
  disconnect();
  rnd.mockRestore();
  jest.useRealTimers();
});
/** Until there is a line again, in ms (every new socket opens at once). */
const untilOpen = () => {
  for (let ms = 0; ms <= 120000; ms += 50) {
    if (last().readyState === 0) {
      last().opened();
      return ms;
    }
    jest.advanceTimersByTime(50);
  }
  return Infinity;
};

test('a line that died without a word is left behind when its beat goes unanswered', () => {
  connect();
  last().opened();
  last().dead = true;
  jest.advanceTimersByTime(60000); // the next beat
  const ms = untilOpen();
  expect(ms).toBeLessThan(17000);
  expect(isOpen()).toBe(true);
  // (the old one's end comes later, and changes nothing)
  jest.advanceTimersByTime(59000);
  expect(FakeSocket.all).toHaveLength(2);
  expect(isOpen()).toBe(true);
});
