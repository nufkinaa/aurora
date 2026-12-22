// Getting a copy (src/title/get.ts): which one is taken without asking, and the few plain ones offered.
import type {Copy, HeroItem, MyDownload, Stream} from '../../src/api';
import {buildTitle} from '../../src/title/data';
import {alive, bestOf, choiceWords, fileWords, jobOf, plainChoices, wishOf} from '../../src/title/get';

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
      ['4K', 'uhd'],
      ['1080p, the finest', 'fine'],
      ['1080p', 'usual'],
      ['1080p, a small file', 'small'],
      ['720p', 'low'],
    ]);
  });
  test('the copy that is here is not offered again', () => {
    expect(plainChoices(all, [{id: 'f', sizeBytes: 6 * GB} as Copy]).map(c => c.label)).not.toContain('1080p');
  });
  test('nothing out there: no lines', () => expect(plainChoices([], [])).toEqual([]));
  test('their words: the picture and sound worth naming, the language', () => {
    expect(choiceWords(s('a', '2160p', 22, {formats: ['Dolby Vision', 'Dolby Atmos', 'HDR10'], languages: ['EN', 'HE']}))).toBe('Dolby Vision, Dolby Atmos, English and Hebrew');
    expect(fileWords(s('a', '2160p', 22, {seeders: 7}))).toBe('4K, 7 sharing');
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
