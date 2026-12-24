// The title page's rules (src/title/data.ts): which episode Play means, which of several copies it plays,
// and the words on the page.
import type {DiscoverMeta, Episode, HeroItem, Item, ProfileState, Progress} from '../../src/api';
import {libMatch} from '../../src/detailLogic';
import {asCard, buildTitle, copiesOf, copyWords, epCards, epCode, factsOf, findEp, firstWord, foldAt, markOf, placeIn, playWord, seriesWords, tierOf, watchId} from '../../src/title/data';

const DAY = 86400e3;
const NOW = Date.UTC(2026, 11, 20);
const file = (id: string, episode: number, more: object = {}) => ({id, episode, title: `Name ${episode}`, duration: 3000, ...more}) as unknown as Episode;
const aired = (n: number) => new Date(NOW - (400 - n) * DAY).toISOString();
const later = new Date(Date.now() + 30 * DAY).toISOString();
const card = {id: 's1', title: 'The Show', type: 'show', imdbId: 'tt7'} as HeroItem;
const show = (seasons: {number: number; episodes: Episode[]}[], more: object = {}) => ({id: 's1', type: 'show', title: 'The Show', imdbId: 'tt7', seasons, ...more}) as unknown as Item;
const meta = (eps: {episode: number; released?: string; title?: string}[]) => ({type: 'show', title: 'The Show', seasons: [{number: 1, episodes: eps}]}) as unknown as DiscoverMeta;
const at = (position: number, updatedAt: number, more: Partial<Progress> = {}) => ({position, duration: 3000, updatedAt, ...more}) as Progress;
const seen = (updatedAt: number, more: Partial<Progress> = {}) => at(3000, updatedAt, {finished: true, ...more});
const state = (progress: Record<string, Progress>, more: object = {}) => ({progress, ...more}) as unknown as ProfileState;

const four = buildTitle(card, show([{number: 1, episodes: [1, 2, 3, 4].map(n => file(`e${n}`, n))}]), null, 'tt7');
const film = (more: object = {}) => ({id: 'f1', type: 'movie', title: 'The Film', year: 2024, duration: 6900, ...more}) as unknown as Item;
const filmCard = {id: 'f1', title: 'The Film', type: 'movie'} as HeroItem;

describe('the episode Play means', () => {
  test('a show nobody began: the first one, and the button is just Play', () => {
    const p = placeIn(four, null);
    expect(p).toMatchObject({begun: false, resume: false, done: false, share: 0});
    expect(epCode(p.ep!)).toBe('S1 E1');
    expect(playWord(four, p, false)).toBe('Play');
  });
  test('half way through one: that one, with what is left of it', () => {
    const p = placeIn(four, state({e1: seen(NOW - DAY), e2: at(1500, NOW)}));
    expect(p).toMatchObject({resume: true, share: 0.5, minutes: 25});
    expect(playWord(four, p, false)).toBe('Resume S1 E2, 25 min left');
  });
  test('one finished: the next one not seen', () => {
    const p = placeIn(four, state({e1: seen(NOW), e2: seen(NOW - DAY)}));
    expect(playWord(four, p, false)).toBe('Play S1 E3');
  });
  test('seen again after a while: the next one, though it was seen the last time round', () => {
    const p = placeIn(four, state({e1: seen(NOW), e2: seen(NOW - 90 * DAY), e3: seen(NOW - 90 * DAY), e4: seen(NOW - 90 * DAY)}));
    expect(p.ep!.episode).toBe(2);
  });
  test('one only looked into does not take the place of the one really being watched; with no other it counts', () => {
    expect(placeIn(four, state({e2: at(900, NOW - DAY), e3: at(60, NOW)})).ep!.episode).toBe(2);
    expect(placeIn(four, state({e2: at(900, NOW - DAY), e3: at(4, NOW)})).ep!.episode).toBe(2);
    expect(placeIn(four, state({e3: at(60, NOW)})).ep!.episode).toBe(3);
  });
  test('all of it seen: Watch again, from the first', () => {
    const p = placeIn(four, state(Object.fromEntries([1, 2, 3, 4].map(n => [`e${n}`, seen(NOW + n)]))));
    expect(p).toMatchObject({done: true, share: 1});
    expect(playWord(four, p, false)).toBe('Watch again');
  });
  test('the one its card named wins, here or not', () => {
    const t = buildTitle(card, show([{number: 1, episodes: [file('e1', 1)]}]), meta([{episode: 1, released: aired(1)}, {episode: 2, released: aired(2)}]), 'tt7');
    const p = placeIn(t, state({e1: at(1500, NOW)}), {season: 1, episode: 2});
    expect(p.ep).toMatchObject({episode: 2, local: null});
    expect(playWord(t, p, true)).toBe('Play S1 E2');
    expect(watchId(t, p.ep)).toBe('stream|tt7|1|2');
  });
  test('one that is not out yet is never the next one', () => {
    const t = buildTitle(card, show([{number: 1, episodes: [file('e1', 1)]}]), meta([{episode: 1, released: aired(1)}, {episode: 2, released: later}]), 'tt7');
    expect(placeIn(t, state({e1: seen(NOW)}))).toMatchObject({done: true});
  });
});

describe('several copies of one thing', () => {
  const twice = [file('small', 1, {height: 720}), file('mid', 1, {height: 1080}), file('big', 1, {height: 2160})];
  test('an episode: the chosen file plays, not the first; without a choice the first (the best) does', () => {
    const lib = show([{number: 1, episodes: [twice[2], twice[1], twice[0]]}]);
    expect(findEp(buildTitle(card, lib, null, 'tt7'), {season: 1, episode: 1})!.local!.id).toBe('big');
    const chosen = buildTitle(card, {...lib, chosenVersions: ['mid']} as Item, null, 'tt7');
    const ep = findEp(chosen, {season: 1, episode: 1})!;
    expect(ep.local!.id).toBe('mid');
    expect(copiesOf(chosen, ep).map(c => c.id)).toEqual(['big', 'mid', 'small']);
  });
  test('a film: the file the server answers with is the one that plays; every copy is there to choose', () => {
    const t = buildTitle(filmCard, film({versions: [{id: 'best'}, {id: 'f1'}, {id: 'third'}]}), null, null);
    expect(watchId(t, null)).toBe('f1');
    expect(copiesOf(t, null)).toHaveLength(3);
    expect(copiesOf(buildTitle(filmCard, film(), null, null), null).map(c => c.id)).toEqual(['f1']);
  });
  test('one is told from another in words people know', () => {
    const c = {id: 'x', width: 3840, height: 1600, video: {hdr: 'dolby-vision'}, audio: {codec: 'eac3', atmos: true}} as never;
    expect(tierOf(c)).toBe('4K');
    expect(copyWords(c)).toBe('Dolby Vision, Dolby Atmos');
    expect(copyWords({id: 'y', fileName: 'film.mkv'} as never)).toBe('film.mkv');
  });
});

describe('how far, on any device', () => {
  test('the newest of the two places counts (this file, or the title by its number)', () => {
    const t = buildTitle(filmCard, film({imdbId: 'tt1'}), null, 'tt1');
    const s = state({f1: {...at(600, NOW - DAY), duration: 6900}}, {streamProgress: {tt1: {...at(3450, NOW), duration: 6900}}});
    expect(placeIn(t, s)).toMatchObject({resume: true, share: 0.5});
  });
  test('marked by hand: the file that is here, or the title that is not', () => {
    const t = buildTitle(filmCard, film(), null, null);
    expect(markOf(t, null, false)).toEqual({itemId: 'f1', watched: false, duration: 6900, item: undefined});
    const away = buildTitle({id: 'tt1', title: 'The Film', type: 'movie'} as HeroItem, null, null, 'tt1');
    expect(markOf(away, null, true)).toMatchObject({itemId: 'stream|tt1', item: {imdbId: 'tt1', type: 'movie'}});
  });
});

describe('a season', () => {
  const s = state({e1: seen(NOW - 3 * DAY), e2: seen(NOW - 2 * DAY), e3: at(1500, NOW)});
  const cards = (t = four, st: ProfileState | null = s) => epCards(t, st, t.seasons[0], () => null, true);
  test('the cards say number, name and one thing worth knowing', () => {
    expect(cards().map(c => [c.title, c.sub, c.share])).toEqual([
      ['1. Name 1', 'Watched', null],
      ['2. Name 2', 'Watched', null],
      ['3. Name 3', '25 min left', 0.5],
      ['4. Name 4', '50 min', null],
    ]);
  });
  test('one of them is theirs: half-way through it, or the next they have not begun; none on a show nobody began, or one seen to its end', () => {
    const mine = (st: ProfileState | null) => cards(four, st).map(c => c.mine);
    expect(mine(s)).toEqual([null, null, "You're here", null]);
    expect(mine(state({e1: seen(NOW)}))).toEqual([null, 'Up next', null, null]);
    expect(mine(null)).toEqual([null, null, null, null]);
    expect(mine(state(Object.fromEntries([1, 2, 3, 4].map(n => [`e${n}`, seen(NOW - n)]))))).toEqual([null, null, null, null]);
  });
  test('it says whose file is on the server', () => {
    const t = buildTitle(card, show([{number: 1, episodes: [file('e1', 1)]}]), meta([1, 2].map(episode => ({episode, released: aired(episode)}))), 'tt7');
    expect(epCards(t, null, t.seasons[0], () => null, true).map(c => c.here)).toEqual([true, false]);
  });
  test('one on its way says when; one that is not out says its day; one that is missing says so', () => {
    const t = buildTitle(card, show([{number: 1, episodes: [file('e1', 1)]}]), meta([{episode: 1, released: aired(1)}, {episode: 2, released: aired(2)}, {episode: 3, released: aired(3)}, {episode: 4, released: later}]), 'tt7');
    const [, two, three, last] = epCards(t, null, t.seasons[0], ep => (ep.episode === 2 ? {words: 'Ready in about 5 minutes', share: 0.4} : null), true);
    expect(two).toMatchObject({title: 'Episode 2', sub: 'Ready in about 5 minutes', share: 0.4});
    expect(three.sub).toBe('Not here yet');
    expect(last.sub).toMatch(/^\d+ [A-Z][a-z]{2}/);
  });
  test('what is behind this person is one card, when it is two or more', () => {
    expect(foldAt(four, s, four.seasons[0], placeIn(four, s))).toBe(2);
    expect(foldAt(four, null, four.seasons[0], placeIn(four, null))).toBe(0);
    const one = state({e1: seen(NOW)});
    expect(foldAt(four, one, four.seasons[0], placeIn(four, one))).toBe(0);
  });
});

test('the facts are three or four plain words; the specials are no season', () => {
  const t = buildTitle({...card, year: 2019, genres: ['Drama', 'Crime', 'Mystery']} as HeroItem, show([{number: 0, episodes: [file('x', 1)]}, {number: 1, episodes: [file('e1', 1)]}]), null, 'tt7');
  expect(factsOf(t)).toEqual(['2019', '1 season', 'Drama', 'Crime']);
  expect(t.seasons.map(s => s.number)).toEqual([1, 0]); // (they come last)
  expect(factsOf(buildTitle(filmCard, film({genres: ['Comedy']}), null, null))).toEqual(['2024', '1h 55m', 'Comedy']);
});

test('as a card it keeps the copy that is here, else the catalogue number', () => {
  expect(asCard(buildTitle(filmCard, film({imdbId: 'tt1'}), null, 'tt1'))).toMatchObject({id: 'f1', imdbId: 'tt1', type: 'movie'});
  expect(asCard(buildTitle({id: 'tt1', title: 'The Film', type: 'movie'} as HeroItem, null, null, 'tt1'))).toMatchObject({id: 'tt1', source: 'stream'});
});

test('the films it belongs with, in words', () => {
  expect(seriesWords(2, 3, 'Before Sunrise', 'Before Midnight')).toBe('Second of three. Before this: Before Sunrise');
  expect(seriesWords(1, 3, null, 'Before Sunset')).toBe('First of three. After this: Before Sunset');
  expect(seriesWords(12, 34, 'Thor')).toBe('Number 12 of 34. Before this: Thor');
});

test('until the page knows, the button says what its card knew', () => {
  const card = (progress?: object) => ({id: 'a', title: 'A', type: 'movie', progress}) as never;
  expect(firstWord(card({position: 600, duration: 3000}))).toBe('Resume');
  expect(firstWord(card({position: 4, duration: 3000}))).toBe('Play');
  expect(firstWord(card({position: 2990, duration: 3000, finished: true}))).toBe('Play');
  expect(firstWord(card())).toBe('Play');
});

describe('the copy that is here', () => {
  const lib = (id: string, title: string, year?: number, imdbId?: string, type = 'movie') => ({id, title, year, imdbId, type});
  test('of a name in another script: its own, never another with the same number in it', () => {
    const pool = [lib('a', '\u05d0\u05e1\u05e7\u05d9\u05de\u05d5 \u05dc\u05d9\u05de\u05d5\u05df 2'), lib('b', '\u05d2\u05d1\u05e2\u05ea \u05d7\u05dc\u05e4\u05d5\u05df')];
    expect(libMatch(pool, '\u05d2\u05d1\u05e2\u05ea \u05d7\u05dc\u05e4\u05d5\u05df')?.id).toBe('b');
    expect(libMatch(pool, '\u05d4\u05d0\u05d7 \u05e9\u05dc\u05d9 2')).toBeNull();
  });
  test('another film of the same name is not it', () => {
    const pool = [lib('old', 'Dune', 1984, 'tt0087182'), lib('plain', 'Alien', 1979)];
    expect(libMatch(pool, 'Dune', 2021, 'tt1160419')).toBeNull();
    expect(libMatch(pool, 'Dune', 1984, 'tt0087182')?.id).toBe('old');
    expect(libMatch(pool, 'Alien', 2024, 'tt9')).toBeNull();
    expect(libMatch(pool, 'Alien!', 1980, 'tt0078748')?.id).toBe('plain');
    expect(libMatch(pool, 'Alien')?.id).toBe('plain');
  });
  test('its IMDb id comes before a name; a show may carry the year of a season', () => {
    const pool = [lib('us', 'The Office', 2005, 'tt0386676', 'show'), lib('uk', 'The Office', 2001, 'tt0290978', 'show'), lib('s', 'Severance', 2025, undefined, 'show')];
    expect(libMatch(pool, 'The Office', 2001, 'tt0290978')?.id).toBe('uk');
    expect(libMatch(pool, 'Severance', 2022, 'tt11280740')?.id).toBe('s');
  });
  test('a folder with more words in its name, of the same year', () => {
    expect(libMatch([lib('x', 'Avatar Movie', 2009)], 'Avatar', 2009, 'tt0499549')?.id).toBe('x');
    expect(libMatch([lib('x', 'Avatar Movie')], 'Avatar', 2009)).toBeNull();
  });
});
