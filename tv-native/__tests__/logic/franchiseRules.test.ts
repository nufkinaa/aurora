// Franchise order on the TV and the phone (src/franchiseRules.ts): an entry of its page, and the end card
// of a film: when it counts down, which buttons, its words, when it is asked for, shown and taken back.
import {
  endWindow,
  entryArt,
  entryItem,
  entryNumber,
  entryStateWord,
  firstFocusIndex,
  franchiseEndStep,
  isImdbId,
  nextLine,
  planFranchiseEnd,
  readFranchiseNext,
  showOrderSwitch,
} from '../../src/franchiseRules';
import type {FranchiseEntry, FranchiseNext} from '../../src/api';

declare const __dirname: string;

const entry = (o: Partial<FranchiseEntry> = {}): FranchiseEntry => ({
  imdbId: 'tt0800369',
  type: 'movie',
  title: 'Thor',
  year: 2011,
  poster: 'https://img/thor.jpg',
  cover: null,
  optional: false,
  onServer: null,
  position: 4,
  state: null,
  ...o,
});
const next = (o: Partial<FranchiseEntry> = {}): FranchiseNext => ({
  franchise: {id: 'mcu', name: 'Marvel Cinematic Universe', the: true},
  kicker: 'Next in the Marvel Cinematic Universe',
  order: 'release',
  position: 4,
  total: 34,
  entry: entry(o),
});
const end = (n: FranchiseNext, o: Partial<{autoplayPref: boolean; guest: boolean; asleep: boolean}> = {}) =>
  planFranchiseEnd({next: n, autoplayPref: true, guest: false, asleep: false, ...o});

describe('the franchise page', () => {
  test('state words and the number', () => {
    expect(entryStateWord(entry({state: 'watched'}))).toBe('Watched');
    expect(entryStateWord(entry({state: 'started'}))).toBe('Started');
    expect(entryStateWord(entry({state: null}))).toBeNull();
    expect(entryNumber(entry({position: 12}))).toBe('12');
    expect(entryNumber(entry({position: null, optional: true}))).toBeNull();
  });
  test('the entry as the card its title page opens', () => {
    const lib = entryItem(entry({onServer: {id: 'lib1', type: 'movie'}}));
    expect(lib).toMatchObject({id: 'lib1', type: 'movie', imdbId: 'tt0800369', title: 'Thor'});
    expect(lib.source).toBeUndefined(); // a library card: Detail reads /api/item
    const st = entryItem(entry({type: 'show'}));
    expect(st).toMatchObject({id: '', type: 'show', source: 'stream', imdbId: 'tt0800369'});
  });
  test("the entry's picture: the household's cover first, as the website draws it", () => {
    // a film on the server: its library cover (franchise.js `e.cover || e.poster`), not the catalogue poster
    const owned = entry({onServer: {id: 'lib1', type: 'movie'}, cover: '/img/abc123', poster: 'https://images.metahub.space/poster/small/tt0800369/img'});
    expect(entryArt(owned)).toBe('/img/abc123');
    expect(entryItem(owned).cover).toBe('/img/abc123');
    // not on the server: the server sends the poster as the cover too; either way the poster
    expect(entryArt(entry({cover: null}))).toBe('https://img/thor.jpg');
    expect(entryArt(entry({cover: null, poster: null}))).toBeNull();
  });
  test('focus starts on the first main entry not watched', () => {
    expect(firstFocusIndex([{state: 'watched', optional: false}, {state: null, optional: true}, {state: 'started', optional: false}])).toBe(2);
    expect(firstFocusIndex([{state: 'watched', optional: false}])).toBe(0);
    expect(firstFocusIndex([])).toBe(0);
  });
  test('the order switch only when there is a choice', () => {
    expect(showOrderSwitch([{id: 'release'}])).toBe(false);
    expect(showOrderSwitch([{id: 'release'}, {id: 'story'}])).toBe(true);
    expect(showOrderSwitch(null)).toBe(false);
  });
  test('only an IMDb id is asked about', () => {
    expect(isImdbId('tt0800369')).toBe(true);
    expect(isImdbId('lib-123')).toBe(false);
    expect(isImdbId(null)).toBe(false);
  });
});

describe('the end of a film', () => {
  const lib = {onServer: {id: 'lib9', type: 'movie' as const}};
  test('the line and the kicker are the server words', () => {
    const p = end(next(lib));
    expect(p.kicker).toBe('Next in the Marvel Cinematic Universe');
    expect(p.line).toBe('Thor · 4 of 34');
    expect(nextLine({position: 12, total: 34, entry: {title: 'Iron Man 3'}})).toBe('Iron Man 3 · 12 of 34');
  });
  test('counts only for a film on the server, autoplay on, for someone who is awake and is not a guest', () => {
    expect(end(next(lib))).toMatchObject({primary: 'play', countdown: 15});
    expect(end(next(lib), {autoplayPref: false}).countdown).toBeNull();
    expect(end(next(lib), {guest: true}).countdown).toBeNull();
    expect(end(next(lib), {asleep: true}).countdown).toBeNull();
  });
  test('not on the server: Save & watch, no countdown', () => {
    expect(end(next())).toMatchObject({primary: 'save', primaryLabel: 'Save & watch', countdown: null});
  });
  test('a show next: its title page, no countdown', () => {
    expect(end(next({type: 'show'}))).toMatchObject({primary: 'choose', primaryLabel: 'Choose episode', countdown: null});
    expect(end(next({type: 'show', onServer: {id: 's1', type: 'show'}}))).toMatchObject({primary: 'open', primaryLabel: 'Open', countdown: null});

  });
  test('the answer read: a usable next or null', () => {
    expect(readFranchiseNext({next: next()})).toMatchObject({position: 4, total: 34});
    expect(readFranchiseNext({next: null})).toBeNull();
    expect(readFranchiseNext(null)).toBeNull();
    expect(readFranchiseNext({next: {kicker: 'x', position: 1, total: 2}})).toBeNull(); // no entry
    expect(readFranchiseNext({error: 'nope'})).toBeNull();
  });

  describe('asked, shown and taken back (Up next moment)', () => {
    const D = 7200; // a two-hour film: the window is Up next's 90 s cap
    const W = endWindow(D, null);
    const at = (content: number, o: Partial<{asked: boolean; shown: boolean; paused: boolean; creditsStart: number | null}> = {}) =>
      franchiseEndStep({content, duration: D, creditsStart: null, asked: false, shown: false, paused: false, ...o});
    test('the window is the credits when known, else the runtime-scaled one', () => {
      expect(W).toBe(90);
      expect(endWindow(D, 6600)).toBe(600);
      expect(endWindow(D, D - 2)).toBe(90); // credits in the last 5 s: not believed
    });
    test('asks once, a minute before the window', () => {
      expect(at(D - W - 120)).toBe('hold');
      expect(at(D - W - 30)).toBe('ask');
      expect(at(D - W - 30, {asked: true})).toBe('hold');
    });
    test('shows in the window — not while paused', () => {
      expect(at(D - W + 1, {asked: true})).toBe('show');
      expect(at(D - W + 1, {asked: true, paused: true})).toBe('hold');
    });
    test('seeking back out of the window by more than 15 s retracts it', () => {
      expect(at(D - W - 10, {asked: true, shown: true})).toBe('hold');
      expect(at(D - W - 20, {asked: true, shown: true})).toBe('retract');
    });
    test('nothing before the film plays or without a length', () => {
      expect(franchiseEndStep({content: 0, duration: D, creditsStart: null, asked: false, shown: false, paused: false})).toBe('hold');
      expect(franchiseEndStep({content: 100, duration: 0, creditsStart: null, asked: false, shown: false, paused: false})).toBe('hold');
    });
  });
});
