// The read cache (api.ts memo): bounded, and a library change forgets only
// what the library decides.
import {api, setBaseUrl, forgetLibraryReads, _memoInternals} from '../../src/api';
import {queue, sent, resetXhr} from './fake-xhr';

const ok = (body: unknown = {}) => ({status: 200, body: JSON.stringify(body)});

beforeEach(() => {
  resetXhr();
  _memoInternals.clear();
  setBaseUrl('http://tv.test');
  jest.restoreAllMocks();
});

test('a memoised read is asked once while it is young', async () => {
  queue(ok({trailers: []}));
  await api.discoverMeta('movie', 'tt1');
  await api.discoverMeta('movie', 'tt1');
  expect(sent).toHaveLength(1);
});

test('the store never holds more than its cap, and the oldest goes first', async () => {
  const n = _memoInternals.max + 25;
  for (let i = 0; i < n; i++) {
    queue(ok({trailers: []}));
    await api.discoverMeta('movie', `tt${i}`);
  }
  const keys = _memoInternals.keys();
  expect(keys).toHaveLength(_memoInternals.max);
  expect(keys).not.toContain('meta:movie:tt0');
  expect(keys).toContain(`meta:movie:tt${n - 1}`);
  // an evicted read is simply asked again
  queue(ok({trailers: ['x']}));
  await expect(api.discoverMeta('movie', 'tt0')).resolves.toEqual({trailers: ['x']});
});

test('expired entries leave when the next one comes in', async () => {
  let now = 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  queue(ok({id: 'a'}), ok({id: 'b'}));
  await api.item('a'); // answers for 45 s, and for ten minutes to a player that opens
  await api.item('b');
  expect(_memoInternals.keys()).toEqual(['/api/item/a', '/api/item/b']);
  now += 600_000;
  queue(ok({trailers: []}));
  await api.discoverMeta('movie', 'tt9');
  expect(_memoInternals.keys()).toEqual(['meta:movie:tt9']);
});

test('a player that opens takes what a page read within ten minutes, if it can be played', async () => {
  let now = 1_500_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  queue(ok({id: 'a', videoUrl: '/stream/video/a'}), ok({id: 'b', videoUrl: null}));
  await api.item('a', 'p1');
  await api.item('b', 'p1');
  now += 500_000;
  await expect(api.itemToPlay('a', 'p1')).resolves.toMatchObject({videoUrl: '/stream/video/a'});
  expect(sent).toHaveLength(2);
  queue(ok({id: 'b', videoUrl: '/stream/video/b'}));
  await expect(api.itemToPlay('b', 'p1')).resolves.toMatchObject({videoUrl: '/stream/video/b'});
  forgetLibraryReads();
  queue(ok({id: 'a', videoUrl: '/stream/video/other'}));
  await expect(api.itemToPlay('a', 'p1')).resolves.toMatchObject({videoUrl: '/stream/video/other'});
});

test('subtitles the server fetched for a film are there when it is played again', async () => {
  const he = {lang: 'he', url: '/stream/subtitle/s1'};
  queue(ok({id: 'a', videoUrl: '/v', subtitles: []}), ok({tracks: [he]}), ok({id: 'a', videoUrl: '/v', subtitles: [he]}));
  await api.itemToPlay('a', 'p1');
  await api.subtitlesFetch('a', 'he');
  await expect(api.itemToPlay('a', 'p1')).resolves.toMatchObject({subtitles: [he]});
});

test('a key asked again after it expired moves to the young end', async () => {
  let now = 2_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  queue(ok({id: 'a'}), ok({trailers: []}));
  await api.item('a'); // 45 s
  await api.discoverMeta('movie', 'tt1'); // 10 min
  now += 46_000;
  queue(ok({id: 'a'}));
  await api.item('a');
  expect(_memoInternals.keys()).toEqual(['meta:movie:tt1', '/api/item/a']);
});

test('a failed read is not kept', async () => {
  queue({status: 500, body: '{"error":"no"}'});
  await expect(api.item('zz')).rejects.toMatchObject({status: 500});
  expect(_memoInternals.keys()).toEqual([]);
});

test('"none", which the server also says when it could not find out, is asked again soon', async () => {
  let now = 3_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  queue(ok({imdbId: null}), ok({imdbId: 'tt1'}), ok({genres: []}), ok({genres: ['Drama']}), ok({items: []}), ok({items: [{id: 'a'}]}));
  const asks = [() => api.imdbFor('movie', 'Troy', 2004), () => api.catalogGenres('movie'), () => api.similar('movie', 'tt1', 'p1')];
  for (const ask of asks) {
    await ask();
    now += 31_000;
    const got = await ask();
    now += 200_000;
    expect(await ask()).toBe(got); // (and an answer is kept)
  }
  expect(sent).toHaveLength(6);
  expect(api.genresThere('movie')).toEqual(['Drama']);
});

test('another version under the same id: the places in the old file are forgotten with it', async () => {
  queue(ok({v: 1, reads: null}), ok({v: 1, keys: [0, 2]}), ok({v: 1, reads: null}), ok({v: 1, keys: [0, 3]}));
  await api.start('a', 0, false);
  await api.keyframes('a');
  forgetLibraryReads();
  await api.start('a', 0, false);
  await expect(api.keyframes('a')).resolves.toMatchObject({keys: [0, 3]});
});

test('library_updated forgets the library, its items and the catalogue pages, and nothing else', async () => {
  queue(ok({movies: [], shows: []}), ok({id: 'a'}), ok({items: [], page: 0, hasMore: false}), ok({trailers: []}), ok({genres: ['Drama']}), ok({source: 'none'}), ok({imdbId: 'tt1'}), ok({versions: []}));
  await api.library();
  await api.item('a', 'p1');
  await api.catalog({type: 'movie', category: 'trending', page: 0});
  await api.discoverMeta('series', 'tt2');
  await api.catalogGenres('movie');
  await api.trailer('tt2', 'show');
  await api.imdbFor('movie', 'Troy', 2004);
  await api.changelog();
  expect(_memoInternals.keys()).toHaveLength(8);
  forgetLibraryReads();
  expect(_memoInternals.keys().sort()).toEqual(
    ['/api/imdb-for?type=movie&title=Troy&year=2004', 'changelog', 'genres:movie', 'meta:series:tt2', 'trailer:show:tt2'].sort(),
  );
});

test('a page the catalogue did not give, and genres that are not there yet, are asked for again', async () => {
  queue(ok({items: [], hasMore: false, failed: true}), ok({items: [{id: 'a'}], hasMore: true}));
  const page = {type: 'movie', category: 'trending', page: 0} as const;
  expect((await api.catalog(page)).failed).toBe(true);
  expect((await api.catalog(page)).items).toHaveLength(1);
  await api.catalog(page);
  expect(sent).toHaveLength(2);
  queue(ok({genres: []}), ok({genres: ['Drama']}));
  await api.catalogGenres('movie');
  expect((await api.catalogGenres('movie')).genres).toEqual(['Drama']);
});

test('the genres are there with the page’s first picture for a day, and are read again behind it', async () => {
  let now = 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  queue(ok({genres: ['Drama']}), ok({genres: ['Drama', 'War']}));
  await api.catalogGenres('movie');
  now += 60 * 60000;
  expect(api.genresThere('movie')).toEqual(['Drama']);
  await api.catalogGenres('movie');
  expect([api.genresThere('movie'), sent.length]).toEqual([['Drama', 'War'], 2]);
});

test('a series of films is read after the last save of the part that was played from it', async () => {
  queue(ok({ok: true}), ok({entries: []}));
  const save = api.saveProgress('p1', 'f1', 90, 100);
  const page = api.franchise('x', 'p1');
  await Promise.resolve();
  expect(sent.map(r => r.method)).toEqual(['POST']);
  await Promise.all([save, page]);
  expect(sent.map(r => r.method)).toEqual(['POST', 'GET']);
});
