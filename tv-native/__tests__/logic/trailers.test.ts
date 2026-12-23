// Which trailer plays (src/trailers.ts): what is asked, of whom, and what a failure keeps from being asked again.
const mockResolve = jest.fn();
const mockTrailer = jest.fn();
const mockReport = jest.fn(async (_: {why: string}) => {});
jest.mock('react-native', () => ({NativeModules: {AuroraTrailers: {resolve: (id: string) => mockResolve(id)}}}));
jest.mock('../../src/api', () => ({api: {trailer: (...a: unknown[]) => mockTrailer(...a), trailerReport: (b: {why: string}) => mockReport(b)}}));
jest.mock('../../src/usage', () => ({track: () => {}}));

type Trailers = typeof import('../../src/trailers');
let t: Trailers;
let n = 0;
let clock = 1_800_000_000_000;
const MIN = 60_000;
const page = (o: object = {}) => ({imdbId: 'tt1', type: 'movie' as const, youtubeIds: ['videoAAAA', 'videoBBBB', 'videoCCCC'], maxYoutube: 2, quiet: true, ...o});
const press = {imdbId: 'tt1', type: 'movie' as const, youtubeIds: ['videoAAAA', 'videoBBBB', 'videoCCCC']};
const plays = async (id: string) => ({url: `file://${id}-${++n}.mpd`, mime: '', kind: 'dash', quality: 1080});
const no = (code: string) => async () => {
  throw Object.assign(new Error('no'), {code});
};
const APPLE = 'https://play.itunes.apple.com/x.m3u8';

beforeEach(() => {
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockResolve.mockReset().mockImplementation(plays);
  mockTrailer.mockReset().mockResolvedValue({source: 'youtube', ids: ['videoAAAA']});
  mockReport.mockClear();
  jest.isolateModules(() => {
    t = require('../../src/trailers');
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  delete (globalThis as {__AURORA_PHONE__?: boolean}).__AURORA_PHONE__;
});

test('the page has it ready, and the press takes it from there', async () => {
  const r = await t.prepareTrailer(page());
  expect(r).toMatchObject({source: 'youtube', ytId: 'videoAAAA', type: 'mpd'});
  expect(await t.prepareTrailer(press)).toBe(r);
  expect(mockResolve).toHaveBeenCalledTimes(1);
});

test('YouTube turned this address away: the next pages do not ask it, a press does', async () => {
  mockResolve.mockImplementation(no('blocked'));
  expect(await t.prepareTrailer(page())).toBeNull();
  expect(mockResolve).toHaveBeenCalledTimes(1);
  for (let i = 2; i < 12; i++) expect(await t.prepareTrailer(page({imdbId: `tt${i}`, youtubeIds: [`video${i}xxxx`]}))).toBeNull();
  expect(mockResolve).toHaveBeenCalledTimes(1);
  // it is still away: one question is enough to know
  expect(await t.prepareTrailer(press)).toBeNull();
  expect(mockResolve).toHaveBeenCalledTimes(2);
  // and when it is not, the press has its trailer, the video that failed for the page's sake included
  mockResolve.mockImplementation(plays);
  expect(await t.prepareTrailer(press)).toMatchObject({ytId: 'videoAAAA'});
  // from then on the pages have theirs ready again
  expect(await t.prepareTrailer(page({imdbId: 'tt20', youtubeIds: ['videoZZZZ']}))).toMatchObject({ytId: 'videoAAAA'});
});

test('no connection while the page was opened: a press asks again when it is back', async () => {
  mockResolve.mockImplementation(no('network'));
  mockTrailer.mockRejectedValue(new Error('no line'));
  expect(await t.prepareTrailer(page({youtubeIds: ['videoAAAA']}))).toBeNull();
  mockResolve.mockImplementation(plays);
  clock += 10_000;
  expect(await t.prepareTrailer({...press, youtubeIds: ['videoAAAA']})).toMatchObject({ytId: 'videoAAAA'});
});

test('a video YouTube does not give out is not asked for again, not by a press either', async () => {
  mockResolve.mockImplementation(async (id: string) => (id === 'videoAAAA' ? no('unavailable')() : plays(id)));
  expect(await t.prepareTrailer(page())).toMatchObject({ytId: 'videoBBBB'});
  t.trailerPlayFailed((await t.prepareTrailer(press))!, '23003 ERROR_CODE_DECODING_FAILED');
  expect(await t.prepareTrailer(press)).toMatchObject({ytId: 'videoCCCC'});
  expect(mockResolve.mock.calls.map(c => c[0])).toEqual(['videoAAAA', 'videoBBBB', 'videoCCCC']);
});

test('pressed while the page is still looking: what it finds is taken, and if it finds nothing the press asks', async () => {
  let answer: (v: unknown) => void = () => {};
  mockTrailer.mockImplementationOnce(() => new Promise(r => (answer = r)));
  mockResolve.mockImplementationOnce(no('timeout'));
  const quiet = t.prepareTrailer(page({youtubeIds: ['videoAAAA']}));
  const pressed = t.prepareTrailer({...press, youtubeIds: ['videoAAAA']});
  answer({source: 'youtube', ids: ['videoAAAA']});
  expect(await quiet).toBeNull();
  expect(await pressed).toMatchObject({ytId: 'videoAAAA'});
});

test("the connection went during Apple's trailer: it plays again soon, not only when Aurora is opened anew", async () => {
  mockTrailer.mockResolvedValue({source: 'apple', hls: APPLE, id: 'x', quality: 1080});
  const r = (await t.prepareTrailer(press))!;
  expect(r.uri).toBe(APPLE);
  t.trailerPlayFailed(r, '22001 ExoPlaybackException: ERROR_CODE_IO_NETWORK_CONNECTION_FAILED');
  expect(await t.prepareTrailer(press)).toMatchObject({source: 'youtube'}); // (what there is instead, for now)
  t.trailerPlayFailed((await t.prepareTrailer(press))!, 'x');
  clock += 2 * MIN;
  expect(await t.prepareTrailer(press)).toMatchObject({uri: APPLE});
  // one the player cannot play is left alone for longer
  t.trailerPlayFailed(r, '24003 ExoPlaybackException: ERROR_CODE_DECODING_FAILED');
  clock += 10 * MIN;
  expect(await t.prepareTrailer(press)).toMatchObject({source: 'youtube'});
  clock += 50 * MIN;
  expect(await t.prepareTrailer(press)).toMatchObject({uri: APPLE});
});

test('refused part-way and got again: the next press starts from the new address', async () => {
  const first = (await t.prepareTrailer(press))!;
  const second = (await t.refreshTrailer(first))!;
  expect(second.uri).not.toBe(first.uri);
  expect((await t.prepareTrailer(press))!.uri).toBe(second.uri);
});

test("Home's stopped part-way: a press on Trailer still has it, from a new address", async () => {
  const first = (await t.prepareTrailer(page()))!;
  t.trailerPlayFailed(first, '22004 ExoPlaybackException: ERROR_CODE_IO_BAD_HTTP_STATUS', true);
  const next = (await t.prepareTrailer(press))!;
  expect(next.ytId).toBe(first.ytId);
  expect(next.uri).not.toBe(first.uri);
});

test('what lay ready may no longer hold; what was given just now does', async () => {
  const r = (await t.prepareTrailer(page()))!;
  clock += 20_000;
  expect(t.isOldTrailer(r)).toBe(false);
  clock += 20 * MIN;
  expect(await t.prepareTrailer(press)).toBe(r);
  expect(t.isOldTrailer(r)).toBe(true);
  expect(t.isOldTrailer((await t.refreshTrailer(r))!)).toBe(false);
});

test("a phone looks nothing up: YouTube's own app plays it there", async () => {
  (globalThis as {__AURORA_PHONE__?: boolean}).__AURORA_PHONE__ = true;
  expect(await t.prepareTrailer(page())).toBeNull();
  expect(mockTrailer).not.toHaveBeenCalled();
  expect(mockResolve).not.toHaveBeenCalled();
});
