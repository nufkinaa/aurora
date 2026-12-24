// The one line to the server, with a socket that behaves as native's does: a line that nobody answers on
// tells of its end a minute after it was asked to close (OkHttp's own wait), and one that is still being
// opened cannot be closed at all.
import {setBaseUrl} from '../../src/api';
import {FakeSocket} from './fake-socket';

import {AppState} from 'react-native';

jest.mock('react-native', () => {
  const fns: ((s: string) => void)[] = [];
  return {
    ...jest.requireActual('react-native'),
    AppState: {currentState: 'active', addEventListener: (_: string, fn: (s: string) => void) => (fns.push(fn), {remove: () => {}}), say: (s: string) => fns.forEach(fn => fn(s))},
  };
});

class NativeSocket extends FakeSocket {
  static CONNECTING = 0;
  static CLOSING = 2;
  static CLOSED = 3;
  dead = false; // nobody at the other end
  greeted = false; // (the server's first word is its welcome)
  constructor(url: string) {
    super(url);
    this.readyState = 0;
  }
  send(d: string) {
    super.send(d);
    if (JSON.parse(d).type === 'presence' && this.greeted && !this.dead) this.say({type: 'presence_ok'});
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
    if (this.readyState !== 1) return;
    this.greeted = true;
    this.say({type: 'welcome', clientId: `c${FakeSocket.all.length}`, presence: 60});
    if (!this.dead) this.say({type: 'presence_ok'});
  }
  ended(code?: number) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.(code == null ? undefined : {code});
  }
}
(globalThis as unknown as {WebSocket: unknown}).WebSocket = NativeSocket;

import {connect, disconnect, hurry, isOpen, onLibraryNews, onMessage, setIdentity} from '../../src/realtime';

const last = () => FakeSocket.all[FakeSocket.all.length - 1] as NativeSocket;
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

test('a TV that slept longer than the server waits for a word gets a new line at once', () => {
  connect();
  last().opened();
  app('background');
  last().dead = true;
  // (its timers stand while it sleeps, its clock goes on)
  jest.setSystemTime(Date.now() + 8 * 3600e3);
  app('active');
  expect(untilOpen()).toBe(0);
  expect(last().sent[0]).toMatchObject({type: 'hello', profileId: 'p1'});
});

test('put away for a moment: the same line goes on', () => {
  connect();
  last().opened();
  app('background');
  jest.setSystemTime(Date.now() + 100e3);
  app('active');
  expect(FakeSocket.all).toHaveLength(1);
  expect(last().sent.filter(m => m.type === 'presence')).toHaveLength(3);
});

test('somebody waits for the line: it is tried now, not when the wait of up to half a minute is over', () => {
  connect();
  last().opened();
  last().ended();
  for (let i = 0; i < 6; i++) {
    jest.advanceTimersByTime(30000);
    last().ended(); // the Wi-Fi is off
  }
  const n = FakeSocket.all.length;
  jest.advanceTimersByTime(1000);
  expect(FakeSocket.all).toHaveLength(n);
  hurry();
  expect(FakeSocket.all).toHaveLength(n + 1);
  hurry(); // (one try at a time)
  expect(FakeSocket.all).toHaveLength(n + 1);
  last().opened();
  jest.advanceTimersByTime(40000);
  expect(FakeSocket.all).toHaveLength(n + 1);
});

test('a TV that wakes before its Wi-Fi: the line is there soon after the Wi-Fi, not up to half a minute later', () => {
  connect();
  last().opened();
  last().ended();
  for (let i = 0; i < 6; i++) {
    jest.advanceTimersByTime(30000);
    last().ended();
  }
  app('background');
  app('active');
  let ms = 0;
  for (; ms < 60000; ms += 50) {
    jest.advanceTimersByTime(50);
    if (last().readyState !== 0) continue;
    if (ms > 3000) break; // the Wi-Fi is there
    last().ended();
  }
  last().opened();
  expect(ms).toBeLessThan(6000);
});

test('a profile left while its line was still being opened: that line says nothing to the next one, and ends', () => {
  const heard: unknown[] = [];
  const off = onMessage('server_notice', d => heard.push(d.message));
  connect();
  const first = last();
  disconnect();
  connect();
  last().opened();
  first.opened(); // (native could not stop it)
  first.say({type: 'server_notice', message: 'Back in a minute'});
  last().say({type: 'server_notice', message: 'Back in a minute'});
  expect(heard).toEqual(['Back in a minute']);
  jest.advanceTimersByTime(1000);
  expect(first.readyState).toBe(3);
  expect(isOpen()).toBe(true);
  off();
});

test('a line that is never answered while it opens is given up, and tried again', () => {
  connect();
  const first = last(); // …and no word, ever: the server hung, or the Wi-Fi went
  jest.advanceTimersByTime(17000);
  expect(last()).not.toBe(first);
  expect(untilOpen()).toBe(0);
  expect(isOpen()).toBe(true);
});

describe('what was missed while there was no line', () => {
  const heard: string[] = [];
  let off = () => {};
  beforeEach(() => {
    heard.length = 0;
    off = onMessage('library_updated', d => heard.push(d.type));
  });
  afterEach(() => off());

  test('the server restarted, and found a new film before the TV was back: the screens read again', () => {
    connect();
    last().opened();
    last().say({type: 'server_restarting', retryInMs: 4000});
    last().ended(1012);
    expect(untilOpen()).toBeGreaterThan(3000);
    jest.advanceTimersByTime(5000);
    expect(heard).toHaveLength(1);
  });

  test('an outage: read again once; a blink of the line: not', () => {
    connect();
    last().opened();
    jest.advanceTimersByTime(6000);
    last().ended();
    untilOpen();
    jest.advanceTimersByTime(6000);
    expect(heard).toHaveLength(0);
    last().ended();
    jest.advanceTimersByTime(1000);
    last().ended(); // (the first try found nobody)
    untilOpen();
    jest.advanceTimersByTime(6000);
    expect(heard).toHaveLength(1);
  });

  test('the line had died without a word, up to a minute before that was found out: read again', () => {
    connect();
    last().opened();
    last().dead = true;
    jest.advanceTimersByTime(60000);
    untilOpen();
    jest.advanceTimersByTime(6000);
    expect(heard).toHaveLength(1);
  });

  test('off for the night with a page open: in the morning it is read again, once', () => {
    connect();
    last().opened();
    app('background');
    last().dead = true;
    jest.setSystemTime(Date.now() + 8 * 3600e3);
    app('active');
    untilOpen();
    jest.advanceTimersByTime(60000);
    expect(heard).toHaveLength(1);
  });

  test('the first greeting of a profile, after an hour at the wall of faces: nothing was missed', () => {
    connect();
    last().opened();
    disconnect();
    jest.setSystemTime(Date.now() + 3600e3);
    connect();
    last().opened();
    jest.advanceTimersByTime(6000);
    expect(heard).toHaveLength(0);
  });

  test('whoever keeps something up to date behind a film hears of it too', () => {
    const news = jest.fn();
    const no = onLibraryNews(news);
    connect();
    last().opened();
    last().say({type: 'server_restarting', retryInMs: 4000});
    last().ended(1012);
    untilOpen();
    expect(news).toHaveBeenCalledTimes(1);
    no();
  });
});
