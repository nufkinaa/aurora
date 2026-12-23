// A film that stopped: how soon it is there again, by which way, and what is said meanwhile
// (src/playback/parts/repair.ts, events.ts, report.ts).
import {act} from 'react-test-renderer';
import {activePlayer} from '../../src/remote/player';
import {SERVER_BUSY} from '../../src/serverManners';
import {film, key, mockPlayed, mockServer, mockVideo, open, press, report, said, start, told, wait} from './player-rig';
import {party} from '../../src/party';

jest.mock('../../src/av', () => ({...jest.requireActual('../../src/av')}));

type Answer = {ok: boolean; status: number; text: () => Promise<string>; headers: {get: () => null}};
const answer = (status: number): Answer => ({ok: status < 300, status, text: async () => '#EXTM3U\n#EXTINF:6,\n0.ts\n', headers: {get: () => null}});
const av = jest.requireMock('../../src/av') as Record<string, unknown>;
/** The server's stream answers with this; `null`: nothing answers. */
let stream: number | null = 200;
const asked: string[] = [];
const opened = new Set<() => void>();
beforeEach(() => {
  stream = 200;
  asked.length = 0;
  opened.clear();
  Object.assign(av, {outputsMultichannel: () => false, lastLineKbps: () => null});
  (globalThis as {fetch: unknown}).fetch = jest.fn(async (u: string) => {
    asked.push(u);
    if (stream == null) throw new Error('Network request failed');
    return answer(stream);
  });
  const live = jest.requireMock('../../src/realtime') as {onSocketOpen: (fn: () => void) => () => void};
  live.onSocketOpen = fn => {
    opened.add(fn);
    return () => opened.delete(fn);
  };
});

const uri = (): string => mockVideo.props.source.uri;
const fails = (errorString = 'x', errorCode = '1') => act(async () => mockVideo.props.onError({error: {errorString, errorCode}}));
const loads = () => act(async () => mockVideo.props.onLoad({duration: 6000, naturalSize: {}, audioTracks: [{selected: true}]}));
/** Seconds until the player is handed something else than `was`. */
const until = async (was: string, max = 120) => {
  let s = 0;
  while (uri() === was && s < max) {
    await wait(1000);
    s++;
  }
  return s;
};
/** The server's copy of the film, twenty minutes into it, begun at ten. */
const onServer = async () => {
  mockServer.state = {progress: {f1: {position: 600, duration: 6000}}};
  await open(film);
  await fails('decoder');
  await wait(500);
  await start(0);
  for (let i = 1; i <= 3; i++) await report(598 + i);
  expect(uri()).toMatch(/hls.f1.59\d.index.m3u8.v=copy/);
};

test('a stream is kept by its own address, whatever sound would be asked for now', async () => {
  av.outputsMultichannel = () => true;
  await onServer();
  expect(uri()).toContain('&snd=mc');
  await act(async () => activePlayer()!.pause());
  av.lastLineKbps = () => 900; // (the line was measured since: too thin for 5.1)
  asked.length = 0;
  await wait(61000);
  expect(asked).toEqual([uri().replace(/&g=\d+$/, '')]);
});

test('a stream cut short that cannot be had again: the film stopped, it is not over', async () => {
  await onServer();
  const was = uri();
  stream = null;
  await act(async () => mockVideo.props.onEnd());
  await wait(1000);
  expect(said()).toContain('Playback stopped');
  stream = 200;
  await press('Try again');
  await wait(500);
  expect(uri()).not.toBe(was);
  expect(uri()).toMatch(/hls.f1.1\d\d\d.index.m3u8.v=copy/);
});

test('a file shorter than its length on paper: its last seconds are not played for ever', async () => {
  await onServer();
  await report(4800); // (of 6000: there is no more of it)
  for (let i = 0; i < 6; i++) {
    const was = uri();
    await act(async () => mockVideo.props.onEnd());
    await wait(500);
    if (uri() === was) return expect(i).toBe(1); // (once more, in case it was only cut short)
    await start(0);
  }
  throw new Error('it goes on and on');
});

test('back ten minutes on a slow line, just after the start: a wait, not a film this TV cannot play', async () => {
  mockServer.state = {progress: {f1: {position: 3000, duration: 6000}}};
  await open(film);
  await start(3000);
  const was = uri();
  await act(async () => activePlayer()!.seekTo(2400));
  await act(async () => mockVideo.props.onBuffer({isBuffering: true}));
  await wait(12000); // (the player says nothing while it waits)
  expect(uri()).toBe(was);
  expect(said()).not.toContain('plays better another way');
  await act(async () => mockVideo.props.onBuffer({isBuffering: false}));
  for (let i = 0; i < 4; i++) await report(2400 + i);
  // …and one that really stands there, with film to show, still goes the other way
  await wait(9000);
  expect(uri()).toMatch(/v=h264/);
});

// damage in the file: it plays a little, fails, and fails there again
const damaged = async () => {
  await fails();
  await wait(1000);
  await start(1200);
  await fails();
};
test('the server\'s copy of a damaged file, refused: the next try asks for the copy again, not for the damage', async () => {
  await open(film);
  await start(1200);
  stream = 500;
  await damaged();
  await wait(2000);
  expect(said()).toContain('Playback stopped');
  stream = 200;
  await press('Try again');
  await wait(500);
  expect(uri()).toMatch(/hls.f1.120\d.index.m3u8.v=copy/);
});

test('refused another way, then a lighter picture: a film that stops later still comes back at "Try again"', async () => {
  await open(film);
  await start(600);
  stream = 500;
  await wait(9000); // (film is there, and the picture stands: the encode, and no room for it)
  stream = 200;
  await press('Lighter picture');
  await wait(500);
  expect(uri()).toContain('v=h264-480');
  await start(0);
  for (let i = 0; i < 12 && !said().includes('Playback stopped'); i++) {
    await fails();
    await wait(4000);
    await loads();
  }
  const was = uri();
  await press('Try again');
  await wait(500);
  expect(uri()).not.toBe(was);
});

test('the key for play and pause while the card is up asks for the film again', async () => {
  await onServer();
  stream = null;
  await fails('network');
  await wait(50000);
  expect(said()).toContain('Playback stopped');
  stream = 200;
  const was = uri();
  await key('playPause');
  await wait(500);
  expect(uri()).not.toBe(was);
  expect(mockVideo.props.paused).toBe(false);
  expect(said()).not.toContain('Playback stopped');
});

test('stopped during a pause: "Try again" plays it, one press', async () => {
  await onServer();
  await key('select');
  expect(mockVideo.props.paused).toBe(true);
  for (let i = 0; i < 12 && !said().includes('Playback stopped'); i++) {
    if (i) await loads();
    await fails();
    await wait(4000);
  }
  await press('Try again');
  await wait(500);
  expect(mockVideo.props.paused).toBe(false);
});

test('"Can\'t reach Aurora" for minutes, then "Try again": it only begins now, and is not called slow', async () => {
  let there = false;
  await open(film, {}, (id: string) => (there ? {...film, id} : Promise.reject(new Error('down'))));
  expect(said()).toContain("Can't reach Aurora");
  await wait(120000);
  there = true;
  await press('Try again');
  await wait(3000);
  expect(said()).not.toContain('Keep waiting');
  await wait(25000);
  expect(said()).toContain('Keep waiting');
});

test('the TV slept while the picture stood: awake again, nothing has stopped', async () => {
  await open(film);
  await start(600);
  await report(605, 0.5);
  await act(async () => mockVideo.props.onBuffer({isBuffering: true}));
  await wait(3000);
  jest.setSystemTime(Date.now() + 8 * 3600000);
  await wait(3000);
  expect(said()).not.toContain('Playback stopped');
});

test('a sound of the file itself, chosen while a long jump is asked for: an error after that is mended', async () => {
  const own = {index: 0, audio: 'decode', form: 'aac'};
  await open({
    ...film,
    audioTracks: [{index: 0, language: 'eng', original: true}, {index: 1, language: 'fra'}],
    play: {mode: 'direct', audio: 'decode', form: 'aac', decodes: true, container: true, tracks: [own, {index: 1, audio: 'convert'}]},
  });
  await start(1000);
  await act(async () => void activePlayer()!.setAudio('1'));
  await wait(500);
  expect(uri()).toMatch(/v=copy&a=1/);
  await start(0);
  (globalThis.fetch as jest.Mock).mockImplementation(() => new Promise(() => {})); // (the server takes its time)
  await act(async () => activePlayer()!.seekTo(300));
  await wait(1000);
  await act(async () => void activePlayer()!.setAudio('0'));
  await wait(500);
  expect(uri()).toMatch(/stream.file.f1/);
  await start(300);
  const was = uri();
  await fails('network');
  await wait(1000);
  expect(uri()).not.toBe(was);
  expect(uri()).toMatch(/stream.file.f1/);
});

test('stopped, and then paused: the film is there again, the card goes, and nothing is asked for all night', async () => {
  await onServer();
  stream = null;
  await fails('network');
  await wait(50000);
  expect(said()).toContain('Playback stopped');
  await act(async () => activePlayer()!.pause()); // (the phone that is the remote)
  stream = 200;
  await wait(31000);
  await loads();
  expect(said()).not.toContain('Playback stopped');
  expect(mockVideo.props.paused).toBe(true);
  const was = uri();
  await wait(50000);
  expect(uri()).toBe(was);
  await key('playPause');
  expect(mockVideo.props.paused).toBe(false);
});

test('no other way to be had, and the film moves by itself: no wait is shown over it, and its seconds count', async () => {
  await open(film);
  await start(600);
  stream = 500;
  await wait(9000); // (film is there, and the picture stands: the encode, and no room for it)
  expect(said()).toContain('Playback stopped');
  await wait(5000);
  const before = mockPlayed.s;
  for (let i = 1; i <= 12; i++) {
    await report(604 + i);
    await wait(940);
  }
  expect(said()).not.toContain('Playback stopped');
  expect(mockPlayed.s - before).toBeGreaterThan(5);
});

describe('a server with no room for long', () => {
  test('during a pause: asked for again, and the film is there at Play', async () => {
    await onServer();
    await act(async () => activePlayer()!.pause());
    const was = uri();
    stream = 503;
    await fails('network');
    await wait(20000); // (busy, three waits of five seconds, and then a no)
    expect(uri()).toBe(was);
    stream = 200;
    await wait(32000);
    expect(uri()).not.toBe(was);
  });

  test('among others, who wait for this one: asked for again', async () => {
    mockServer.state = {progress: {f1: {position: 600, duration: 6000}}};
    await open({...film, play: {mode: 'remux'}}, {party: 'ABCD'});
    await told('party_joined', {party: {code: 'ABCD', item: {id: 'f1'}, you: 'a', now: Date.now(), host: {id: 'h', name: 'H'}, members: [{id: 'a', name: 'A'}, {id: 'h', name: 'H'}], state: {playing: true, position: 700, at: Date.now()}}});
    await wait(500);
    await start(0);
    await wait(100);
    const there = mockVideo.seeks[0]; // (it has landed on them)
    for (let i = 0; i < 7; i++) await report(there + i);
    const was = uri();
    stream = 503;
    await fails('network');
    await wait(20000);
    expect(uri()).toBe(was);
    stream = 200;
    await wait(20000);
    expect(uri()).not.toBe(was);
    party.current = party.role = null;
  });
});

test('a lighter picture, and no room for it, while the film is still on its way: that goes on', async () => {
  await open(film);
  await wait(26000);
  stream = 503;
  await press('Lighter picture');
  await wait(17000);
  expect(said()).toContain('A lighter picture is not possible right now');
  expect(said()).not.toContain(SERVER_BUSY);
  await start(0);
  expect(said()).not.toContain('Dune');
});

test('it moves by itself while another way is asked for: it stays as it is', async () => {
  await open(film);
  await start(600);
  const was = uri();
  stream = 503;
  await wait(9000); // (the picture stands: the encode, and the server has no room yet)
  for (let i = 1; i <= 20; i++) {
    if (i === 5) stream = 200;
    await report(604 + i);
    await wait(940);
  }
  expect(uri()).toBe(was);
  expect(said()).not.toContain('Playback stopped');
});

describe('the server starts again under its own stream', () => {
  test('a no at once is asked again every two seconds: there within two of the server', async () => {
    await onServer();
    const was = uri();
    stream = null;
    await fails('network');
    await wait(5000); // (the server is back after five seconds)
    expect(uri()).toBe(was);
    stream = 200;
    const s = await until(was);
    expect(s).toBeLessThanOrEqual(2);
    expect(uri()).toMatch(/hls.f1.1\d\d\d.index.m3u8.v=copy/); // (at the place, not at the stream's beginning)
  });

  test('a longer one: the card, and the film as soon as the server is heard of', async () => {
    await onServer();
    const was = uri();
    stream = null;
    await fails('network');
    await wait(50000);
    expect(said()).toContain('Playback stopped');
    stream = 200;
    await act(async () => opened.forEach(fn => fn()));
    const s = await until(was);
    expect(s).toBeLessThanOrEqual(1);
    await start(0);
    await wait(3000);
    expect(said()).not.toContain('Playback stopped');
    // (nothing is asked again of a film that plays)
    const now = uri();
    await act(async () => opened.forEach(fn => fn()));
    await wait(1000);
    expect(uri()).toBe(now);
  });
});
