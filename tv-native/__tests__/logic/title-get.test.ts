// Getting a copy (src/title/get.ts): which one is taken without asking, and the few plain ones offered.
import type {Copy, HeroItem, MyDownload, Stream} from '../../src/api';
import {buildTitle} from '../../src/title/data';
import {copyFacts, fileRows, isHere, mostOf, sharpWords, standing, tagsOf} from '../../src/title/formats';
import {alive, bestOf, jobOf, plainChoices, wishOf} from '../../src/title/get';

const GB = 1e9;
const s = (id: string, quality: string, size: number, more: object = {}) => ({infoHash: id, fileIdx: 0, quality, sizeBytes: size * GB, seeders: 50, ...more}) as unknown as Stream;
const job = (more: object) => ({id: 'j', status: 'downloading', progress: 0, imdbId: 'tt1', ...more}) as unknown as MyDownload;
const film = buildTitle({id: 'tt1', title: 'The Film', type: 'movie', year: 2024} as HeroItem, null, null, 'tt1');
const show = buildTitle({id: 'tt1', title: 'The Show', type: 'show'} as HeroItem, null, null, 'tt1');

test('never by itself: a cinema recording, a dub, one reported here; burned-in subtitles only when there is nothing else', () => {
  const cam = s('cam', '1080p', 2, {cam: true, recommended: true});
  const dub = s('dub', '1080p', 2, {dubbed: true});
  const bad = s('bad', '1080p', 2, {badHere: {label: 'No sound'}});
  const hard = s('hard', '1080p', 2, {hardsub: true});
  const fine = s('fine', '720p', 1);
  expect(bestOf([dub, bad])).toBeNull();
  expect(bestOf([dub, bad, hard, fine])).toBe(fine);
  expect(bestOf([bad, hard])).toBe(hard);
  expect(bestOf([fine, s('star', '1080p', 3, {recommended: true})])!.infoHash).toBe('star');
  expect(bestOf([cam, fine])).toBe(fine);
});

test('files nobody shares are left out, unless nobody shares any', () => {
  const dead = s('dead', '1080p', 2, {seeders: 0});
  const live = s('live', '720p', 1);
  expect(alive([dead, live])).toEqual([live]);
  expect(alive([dead])).toEqual([dead]);
});

describe('the plain ones', () => {
  const all = [s('uhd', '2160p', 22), s('usual', '1080p', 6, {recommended: true}), s('fine', '1080p', 14), s('small', '1080p', 2), s('low', '720p', 1)];
  test('at most five, each clearly another thing', () => {
    expect(plainChoices(all, []).map(c => [c.label, c.s.infoHash])).toEqual([
      ['The sharpest picture', 'uhd'],
      ['The best of 1080p', 'fine'],
      ['The best choice', 'usual'],
      ['A small file', 'small'],
      ['For a slow connection', 'low'],
    ]);
  });
  test('the copy that is here is not offered again', () => {
    expect(plainChoices(all, [{id: 'f', sizeBytes: 6 * GB} as Copy]).map(c => c.label)).not.toContain('The best choice');
  });
  test('nothing out there: no lines', () => expect(plainChoices([], [])).toEqual([]));
});

describe('what a copy is, in words', () => {
  const said = (c: object) => copyFacts(c).map(f => f.words);
  test('how sharp, the picture and the sound, each told from the other', () => {
    expect(tagsOf(s('a', '2160p', 22, {formats: ['Dolby Vision', 'Dolby Atmos']}))).toEqual([
      {words: '4K', kind: 'sharp'},
      {words: 'Dolby Vision', kind: 'pic'},
      {words: 'Dolby Atmos', kind: 'snd'},
    ]);
    expect(tagsOf({height: 800, width: 1920, formats: ['HDR10+', 'DTS']}, false).map(x => x.kind)).toEqual(['pic', 'snd']);
    expect(tagsOf({})).toEqual([]);
  });
  test('its size, who shares it, what it was made from, its languages; nothing that is not known', () => {
    expect(said({sizeBytes: 22 * 1024 ** 3, seeders: 7, tags: ['WEB-DL', 'H.265'], languages: ['EN', 'HE']})).toEqual(['22.0\u00a0GB', '7 sharing', 'Web, H.265', 'English and Hebrew']);
    expect(said({sizeBytes: 700 * 1024 ** 2, video: {codec: 'hevc'}, subtitles: [{}]})).toEqual(['700\u00a0MB', 'H.265', '1 subtitle']);
    expect(said({})).toEqual([]);
  });
  test('green for many, yellow for some, red for hardly anybody', () => {
    expect([30, 29, 5, 4, 0].map(seeders => copyFacts({seeders})[0].tone)).toEqual(['many', 'some', 'some', 'few', 'few']);
  });
  test('all files: under a heading for each sharpness, none over the only one', () => {
    const all = [s('a', '1080p', 3), s('b', '2160p', 20), s('c', '480p', 1), s('d', '1080p', 6, {seeders: 900}), s('e', '1080p', 6, {seeders: 40, recommended: true})];
    const rows = (only: string | null, of = all) => fileRows(of, only).map(r => ('head' in r ? `${r.head} ${r.count}` : r.file.infoHash));
    expect(rows(null)).toEqual(['4K 1', 'b', '1080p 3', 'e', 'd', 'a', 'Less than 720p 1', 'c']);
    expect(rows('1080p')).toEqual(['e', 'd', 'a']);
    expect(rows(null, [all[0]])).toEqual(['a']);
    expect(sharpWords(all).map(w => w.label)).toEqual(['All', '4K', '1080p', 'Less']);
    expect(sharpWords([all[0]])).toEqual([]);
  });
});

describe('is it on the server', () => {
  const lib = (more: object = {}) => buildTitle({id: 'f1', title: 'The Film', type: 'movie'} as HeroItem, {id: 'f1', type: 'movie', title: 'The Film', height: 2160, width: 3840, formats: ['Dolby Vision', 'Dolby Atmos 7.1'], ...more} as never, null, 'tt1');
  test('a film that is here says what it is; one that is not, what it can be had in', () => {
    expect(standing(lib(), null, null)).toEqual({here: true, words: 'On the server', tags: [{words: '4K', kind: 'sharp'}, {words: 'Dolby Vision', kind: 'pic'}, {words: 'Dolby Atmos 7.1', kind: 'snd'}]});
    expect(standing(film, null, null)).toEqual({here: false, words: 'Not on the server yet', tags: []});
    expect(standing(film, null, {quality: '1080p', formats: ['DTS']})!.tags.map(x => x.words)).toEqual(['1080p', 'DTS']);
    expect(standing(lib({unavailable: {code: 'away', message: 'A drive is off'}}), null, null)).toBeNull();
  });
  test('the most there is: the sharpest one that people share, with its best picture and sound', () => {
    const all = [s('a', '2160p', 20, {formats: ['HDR10', 'DTS']}), s('b', '2160p', 30, {formats: ['Dolby Vision', 'Dolby Atmos']}), s('c', '1080p', 3, {formats: ['HDR10+']})];
    expect(mostOf(all)).toEqual({quality: '2160p', formats: ['Dolby Vision', 'Dolby Atmos']});
    expect(mostOf([s('dead', '2160p', 20, {seeders: 1}), s('live', '1080p', 3)])!.quality).toBe('1080p');
    expect(mostOf([])).toBeNull();
  });
  test('a card of the library, and one of the catalogue that is here too', () => {
    expect(isHere({id: 'ab12', type: 'movie'} as HeroItem)).toBe(true);
    expect(isHere({id: 'tt5', type: 'movie', source: 'stream', inLibrary: 'ab12'} as HeroItem)).toBe(true);
    expect(isHere({id: 'tt5', type: 'movie', source: 'stream'} as HeroItem)).toBe(false);
  });
});

test('one on its way belongs to the film, or to that very episode; another version of what is here is not it', () => {
  const e2 = job({id: 'e2', season: 1, episode: 2});
  expect(jobOf(show, [e2], {season: 1, episode: 2})).toBe(e2);
  expect(jobOf(show, [e2], {season: 1, episode: 3})).toBeNull();
  expect(jobOf(film, [job({replaces: 'f1'})], null)).toBeNull();
  expect(jobOf(film, [job({status: 'done'})], null)).toBeNull();
});

test('what is asked of the server names the title and the episode; `another` only for one more copy', () => {
  const ep = {season: 1, episode: 2} as never;
  expect(wishOf(show, ep, s('a', '1080p', 2), 'p1', false)).toMatchObject({infoHash: 'a', type: 'show', imdbId: 'tt1', season: 1, episode: 2, label: 'The Show · S1 E2', profile: 'p1'});
  expect(wishOf(film, null, s('a', '1080p', 2), 'p1', false)).not.toHaveProperty('another');
  expect(wishOf(film, null, s('a', '1080p', 2), 'p1', true)).toMatchObject({type: 'movie', season: null, another: true});
});
