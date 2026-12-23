// A start: the screen's rate and the film's first bytes are asked for at once, and the player gets the film
// only when the screen has settled (src/playback/parts/load.ts, arm.ts; ahead.ts).
import {act} from 'react-test-renderer';
import * as tier from '../../src/perfTier';
import {close, film, key, mockServer, mockVideo, nav, open, press, report, said, start, told, wait} from './player-rig';
import {ApiError} from '../../src/api';
import {lastLineKbps} from '../../src/av';
import {tryLoading} from '../../src/playback/parts/asks';

const {NativeModules} = jest.requireMock('react-native') as {NativeModules: Record<string, unknown>};
const MB = 1048576;
const reads = {size: 3000 * MB, head: 4000, index: [2999 * MB, 2999 * MB + 9000], rate: MB, near: [590, 595, 600].map(t => [t, t * MB])};
const direct = {...film, play: {mode: 'direct', fps: 23.976}};
const saved = {progress: {f1: {position: 600, duration: 6000}}};

let settled: () => void;
const begin = jest.fn();
const drop = jest.fn();
const match = jest.fn();
beforeEach(() => {
  begin.mockClear();
  drop.mockClear();
  match.mockReset().mockImplementation(() => new Promise(r => (settled = () => r({switched: true, ms: 600}))));
  NativeModules.AuroraAhead = {begin, drop, start: async () => null};
  NativeModules.AuroraAv = {matchFrameRate: match, restoreFrameRate: () => {}, setPassthrough: () => {}};
  mockServer.tvTuning = {headStart: true, resumeAtSource: true, rateSettleMs: 900};
  mockServer.start = {v: 1, reads};
  mockVideo.props = {};
});
afterEach(() => {
  delete NativeModules.AuroraAhead;
  delete NativeModules.AuroraAv;
});
const settles = async () => {
  await act(async () => settled());
  await wait(50);
};
const source = () => mockVideo.props.source as {uri: string; startPosition?: number} | undefined;

test('the first bytes set out while the screen changes; the player waits for the screen', async () => {
  await open(direct);
  expect(match).toHaveBeenCalledWith(23.976, 5000, 450);
  expect(begin.mock.calls[0][0]).toMatchObject({url: 'http://srv/stream/file/f1', size: reads.size, full: 2000, skipped: [reads.head, reads.head]});
  await wait(3000);
  expect(source()).toBeUndefined();
  await settles();
  expect(source()).toMatchObject({uri: 'http://srv/stream/file/f1'});
});

test('a screen without a mode for the film says so once: the next film does not wait to hear it again', async () => {
  const answers: ((r: unknown) => void)[] = [];
  match.mockImplementation(() => new Promise(r => void answers.push(r)));
  const other = {...direct, play: {mode: 'direct', fps: 25}};
  await open(other);
  await wait(2000);
  expect(source()).toBeUndefined(); // (it may have one)
  await act(async () => answers.pop()!({switched: false, reason: 'no mode for 25.0 fps'}));
  await wait(50);
  expect(source()).toMatchObject({uri: 'http://srv/stream/file/f1'});
  await close();
  mockVideo.props = {};
  await open(other);
  expect(source()).toMatchObject({uri: 'http://srv/stream/file/f1'});
  expect(match).toHaveBeenCalledTimes(2); // (asked all the same: the restore of the film before is called off)
  await close();
  // another screen, with such a mode: heard, and waited for from then on
  await act(async () => answers.pop()!({switched: true, ms: 600}));
  mockVideo.props = {};
  await open(other);
  await wait(2000);
  expect(source()).toBeUndefined();
  await act(async () => answers.pop()!({switched: true, ms: 600}));
});

test('a resume: from the last known place at once, from where it really is when the history has come', async () => {
  let history: (v: unknown) => void = () => {};
  mockServer.stateKept = saved;
  mockServer.stateIfFresh = null;
  mockServer.state = () => new Promise(r => (history = r));
  await open(direct);
  expect(match).toHaveBeenCalledTimes(1);
  expect(begin.mock.calls[0][0].parts[1][0]).toBe(595 * MB); // (596, on the whole picture before it)
  await settles();
  expect(source()).toBeUndefined();
  await act(async () => history({progress: {f1: {position: 605, duration: 6000}}}));
  await wait(50);
  expect(source()).toMatchObject({startPosition: 600000});
  expect(begin.mock.calls.pop()![0].parts[1][0]).toBe(600 * MB);
});

test('a film left days ago starts twenty seconds back, and those are the bytes that set out', async () => {
  const old = {progress: {f1: {position: 616, duration: 6000, updatedAt: Date.now() - 3 * 86400000}}};
  mockServer.stateKept = old;
  mockServer.stateIfFresh = old;
  await open(direct);
  expect(begin.mock.calls.map(c => c[0].parts[1][0])).toEqual(begin.mock.calls.map(() => 595 * MB)); // (596)
  await settles();
  expect(source()).toMatchObject({startPosition: 595000});
});

test('the server does not answer as Resume is pressed: the film waits for it, and does not begin at 0:00', async () => {
  // (the title is still known from its page; its place is asked for)
  for (const status of [0, 502]) {
    mockServer.state = () => Promise.reject(new ApiError(status, 'Cannot reach server'));
    mockServer.stateIfFresh = null;
    mockServer.stateKept = saved;
    await open(direct);
    await settles();
    await wait(1500);
    expect(source()).toBeUndefined();
    expect(said()).toContain("Can't reach Aurora");
    mockServer.state = saved;
    await press('Try again');
    await wait(500);
    expect(source()).toMatchObject({startPosition: 595000});
    if (!status) await close();
    mockVideo.props = {};
  }
});

test('a start that failed, tried again: from the beginning if that was asked for, or from the phone\'s place in its sound', async () => {
  mockServer.state = saved;
  const asleep = {...direct, unavailable: {message: 'Its drive does not answer'}};
  for (const asked of [{restart: true}, {remote: {position: 50, audioLang: 'he'}}]) {
    await open(asleep, asked);
    expect(said()).toContain('Its drive does not answer');
    await press('Try again');
    expect(nav.replace).toHaveBeenLastCalledWith('Player', expect.objectContaining({id: 'f1', ...asked}));
    await close();
  }
  // one that has played goes on from where it was
  tryLoading({s: {sleep: null, rate: 1}, moved: true, restart: true, navigation: nav, ours: () => null, id: 'f1', title: 'Dune'} as never);
  expect(nav.replace.mock.lastCall![1].restart).toBeUndefined();
  await open(direct); // (for the rig, which closes one)
});

test('without the bytes known in time the film starts as it is', async () => {
  mockServer.start = () => new Promise(() => {});
  match.mockImplementationOnce(() => Promise.resolve({switched: false}) as never);
  await open(direct);
  await wait(500);
  expect(source()).toMatchObject({uri: 'http://srv/stream/file/f1'});
  expect(begin).not.toHaveBeenCalled();
});

test('nothing is asked for ahead of a film the server copies, nor when it is switched off', async () => {
  await open({...film, play: {mode: 'remux', fps: 23.976}});
  await settles();
  expect(begin).not.toHaveBeenCalled();
  await close();
  mockServer.tvTuning = {headStart: false, resumeAtSource: true};
  mockServer.state = saved;
  await act(async () => jest.advanceTimersByTime(61000));
  await open(direct);
  await settles();
  expect(begin).not.toHaveBeenCalled();
  expect(source()).toMatchObject({startPosition: 595000}); // (still on a whole picture)
});

test('the sound that was asked for decides whether the file is fetched ahead, as it decides how it plays', async () => {
  const audioTracks = [{index: 0, language: 'eng', original: true}, {index: 1, language: 'heb'}, {index: 2, language: 'fra'}];
  const tracks = [{index: 0, audio: 'decode'}, {index: 1, audio: 'decode'}, {index: 2, audio: 'convert'}];
  const dubbed = {...film, audioTracks, play: {mode: 'direct', fps: 0, decodes: true, container: true, tracks}};
  // a player made anew in French, which this TV gets from the server: nothing of the file is read
  await open(dubbed, {remote: {position: 600, audioIdx: 2}});
  expect(source()!.uri).toMatch(/v=copy&a=2/);
  expect(begin).not.toHaveBeenCalled();
  await close();
  // "Play on TV" in Hebrew, which plays as it is: a head start like any other
  await open(dubbed, {remote: {position: 600, audioLang: 'he'}});
  expect(source()!.uri).toBe('http://srv/stream/file/f1');
  expect(begin.mock.calls[0][0].parts[1][0]).toBe(600 * MB);
});

test('a film that stopped is opened again AT its place: its beginning is never drawn on the way', async () => {
  await open(direct);
  await settles();
  await start(6000);
  await report(700);
  await act(async () => mockVideo.props.onError({error: {errorString: 'x', errorCode: '1'}}));
  await wait(500);
  expect(source()).toMatchObject({uri: expect.stringMatching(/file.f1.*g=/), startPosition: 700000});
  const seeks = mockVideo.seeks.length;
  await act(async () => mockVideo.props.onLoad({duration: 6000, naturalSize: {}, audioTracks: [{selected: true}]}));
  expect(mockVideo.seeks.length).toBe(seeks);
});

test('the lighter picture of a heavy film: a TV with little memory keeps film behind it by the weight of what plays', async () => {
  jest.spyOn(tier, 'isLowRam').mockReturnValue(true);
  jest.spyOn(tier, 'deviceInfo').mockReturnValue({memoryClass: 256} as never);
  mockServer.features = {};
  const behind = () => mockVideo.props.source.bufferConfig.backBufferDurationMs;
  await open({...film, sizeBytes: 30e9}); // (40 Mbit/s)
  await start(600);
  expect(behind()).toBe(10000);
  await key('menu');
  await press('Less data');
  await wait(1000);
  expect(source()!.uri).toContain('v=h264-720');
  expect(behind()).toBe(25000); // (ten seconds back is still there, as in any light film)
  await close();
  await open({...film, sizeBytes: 45e9, play: {mode: 'transcode'}}); // (its picture is made anew for this TV: 10 Mbit/s at most)
  expect(source()!.uri).toContain('v=h264');
  expect(behind()).toBe(25000);
  jest.restoreAllMocks();
});

test('the file made overnight of a heavy film weighs what it weighs: for what is kept of it, and for how fast the line is', async () => {
  jest.spyOn(tier, 'isLowRam').mockReturnValue(true);
  jest.spyOn(tier, 'deviceInfo').mockReturnValue({memoryClass: 256} as never);
  const prepared = {url: '/stream/prepared/f1?k=h264', kind: 'h264', audioIndex: 0, sizeBytes: 3e9}; // (4 Mbit/s)
  await open({...film, sizeBytes: 45e9, prepared}); // (60 Mbit/s)
  expect(source()!.uri).toBe('http://srv/stream/prepared/f1?k=h264');
  expect(mockVideo.props.source.bufferConfig.backBufferDurationMs).toBe(25000);
  await act(async () => mockVideo.props.onLoad({duration: 6000, naturalSize: {}, audioTracks: [{selected: true}]}));
  await report(1, 10);
  await wait(5000);
  await report(5, 50); // (44 seconds of film in five)
  expect(lastLineKbps()).toBeGreaterThan(30000);
  expect(lastLineKbps()).toBeLessThan(40000);
  jest.restoreAllMocks();
});

test('to watch with others: the film begins where they are, and is not made at the own place first', async () => {
  mockServer.state = saved;
  let know: (it: object) => void = () => {};
  const party = {code: 'ABCD', item: {id: 'f1'}, host: {id: 'h', name: 'Dana'}, you: 'me', members: [{id: 'h', name: 'Dana'}, {id: 'me', name: 'Me'}], now: Date.now(), state: {playing: true, position: 3000, at: Date.now()}};
  const joins = async (it: object) => {
    await open(it, {party: 'ABCD'}, () => new Promise(r => (know = r)));
    await told('party_joined', {party: {...party, now: Date.now(), state: {...party.state, at: Date.now()}}});
    await act(async () => know(it));
    await settles();
  };
  await joins({...film, play: {mode: 'remux', fps: 23.976}});
  await act(async () => mockVideo.props.onLoad({duration: 20, naturalSize: {}, audioTracks: [{selected: true}]})); // (as much as is made so far)
  await wait(3000);
  const made = ((globalThis as {fetch?: unknown}).fetch as jest.Mock).mock.calls.map(c => /hls.f1.(\d+)./.exec(c[0])?.[1]).filter(Boolean);
  expect(made).toHaveLength(1); // (where they are, or a little further: where they will be)
  expect(Math.abs(Number(made[0]) - 3002)).toBeLessThan(3);
  expect(mockVideo.seeks).toEqual([]);
  await told('party_ended', {code: 'ABCD'});
  await close();
  await joins(direct);
  expect(source()!.startPosition).toBeGreaterThanOrEqual(3000000);
  expect(source()!.startPosition).toBeLessThan(3005000);
  await told('party_ended', {code: 'ABCD'});
});

test('left before it plays: what was held of it goes', async () => {
  await open(direct);
  await close();
  expect(drop).toHaveBeenCalledWith('http://srv/stream/file/f1');
  await open(direct); // (for the rig, which closes one)
});
