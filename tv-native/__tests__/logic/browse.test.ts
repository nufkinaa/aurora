// The order of Movies and Shows (src/browse.ts), and that ten thousand titles do not change what a page costs.
import type {HeroItem, ProfileState} from '../../src/api';
import {ADDED, arrived, PLAIN, seenBy, shelfFor, tasteOf} from '../../src/browse';
import {FIRST_ROWS, gridOf, headingsRound, rowOf, rowSlots, rowsRound} from '../../src/gridRows';

const here = (n: number, more: Partial<HeroItem> = {}): HeroItem => ({id: `f${n}`, type: 'movie', title: `Here ${n}`, imdbId: `tt9${n}`, addedAt: n, genres: ['Drama'], source: 'downloaded', ...more});
const far = (n: number, more: Partial<HeroItem> = {}) => ({type: 'movie', title: `Far ${n}`, imdbId: `tt1${n}`, genres: ['Comedy'], ...more}) as HeroItem;
const names = (l: HeroItem[]) => l.map(i => i.title);
const no = () => false;
const none = new Set<string>();
const many = (n: number, f: (i: number) => HeroItem) => Array.from({length: n}, (_, i) => f(i));

test('one that is here after every five popular ones, the newest arrival first, and none twice', () => {
  const s = shelfFor(PLAIN, [here(1), here(2), here(3)], no, none);
  const page = many(12, i => far(i));
  page[1] = {...page[1], inLibrary: 'f3', imdbId: 'tt93'};
  const a = s.add(page, false);
  expect(names(a)).toEqual(['Far 0', 'Here 3', 'Far 2', 'Far 3', 'Far 4', 'Here 2', 'Far 5', 'Far 6', 'Far 7', 'Far 8', 'Far 9', 'Here 1', 'Far 10', 'Far 11']);
  expect(a[1].source).toBe('downloaded');
  expect(s.add([far(3), far(20)], true).map(i => i.title)).toEqual(['Far 20']);
});

test('begun with what is here, before the catalogue has answered: its pages go on, and nothing comes twice', () => {
  const s = shelfFor(PLAIN, [here(1), here(2), here(3)], no, none);
  expect(names(s.begin(2))).toEqual(['Here 3', 'Here 2']);
  const page = many(6, i => far(i));
  page[0] = {...page[0], inLibrary: 'f3', imdbId: 'tt93'};
  expect(names(s.add(page, true))).toEqual(['Far 1', 'Far 2', 'Far 3', 'Far 4', 'Far 5', 'Here 1']);
});

test('the last page brings whatever is here and has not come up', () => {
  const s = shelfFor({...PLAIN, order: 'top'}, [here(1, {rating: 5}), here(2, {rating: 9})], no, none);
  expect(names(s.add([far(1)], true))).toEqual(['Far 1', 'Here 2', 'Here 1']);
});

test('a genre, recently added, not watched yet', () => {
  const lib = [here(1), here(2, {genres: ['Crime']}), here(3)];
  expect(names(shelfFor({...PLAIN, word: 'Crime', here: true}, lib, no, none).local)).toEqual(['Here 2']);
  expect(names(shelfFor({...PLAIN, word: ADDED}, lib, no, none).local)).toEqual(['Here 3', 'Here 2', 'Here 1']);
  const seen = seenBy({progress: {f3: {position: 9, duration: 9, finished: true}}, streamProgress: {tt91: {position: 9, duration: 9, finished: true}}, episodeProgress: {'tt5:1:1': {position: 9, duration: 9, finished: true}}} as ProfileState);
  expect(names(shelfFor({...PLAIN, unseen: true, here: true}, lib, seen, none).local)).toEqual(['Here 2']);
  expect(seen({id: 's', type: 'show', title: 'Begun', imdbId: 'tt5'})).toBe(true);
  expect(seen({id: 's', type: 'show', title: 'New', imdbId: 'tt55'})).toBe(false);
});

test('For you: what this person likes leads each page, and the pages before it stay as they were', () => {
  const s = shelfFor({...PLAIN, order: 'foryou'}, [], no, tasteOf(['Horror'], []));
  expect(names(s.add([far(1), far(2, {genres: ['Horror']}), far(3)], false))).toEqual(['Far 2', 'Far 1', 'Far 3']);
  expect(names(s.add([far(4), far(5, {genres: ['Horror']})], false))).toEqual(['Far 5', 'Far 4']);
});

test('something arrived: it gets its own copy where it stands, and the list is the same one when nothing did', () => {
  const shown = [far(1, {source: 'stream'}), far(2, {source: 'stream'})];
  expect(arrived(shown, [here(1)])).toBe(shown);
  expect(names(arrived(shown, [here(1, {imdbId: 'tt12'})]))).toEqual(['Far 1', 'Here 1']);
});

test('rows: each stands under the last, headings between the groups, places counted through', () => {
  const {rows, items} = gridOf([{items: many(8, i => here(i))}, {title: 'Watched', items: [here(20)]}, {title: 'Empty', items: []}], 6);
  expect(rows.map(r => [r.key, r.from, r.y, r.items.length])).toEqual([['0.0', 0, 0, 6], ['0.1', 6, 202, 2], ['t1', 8, 404, 0], ['1.0', 8, 460, 1]]);
  expect(items).toHaveLength(9);
});

test('a held key: one row gets new titles per press, none is made, and what is on the screen is always there', () => {
  const MOST = 12;
  const {rows} = gridOf([{items: many(300, i => here(i))}, {title: 'Watched', items: many(200, i => here(1000 + i))}], 7);
  const places = new Map(rows.map((r, i) => [r.key, i]));
  const at = (r: number, slots: (string | null)[], ahead = MOST + FIRST_ROWS) => {
    const {from, to} = rowsRound(rows.length, r, MOST, ahead);
    return rowSlots(slots, rows, places, from, to, MOST);
  };
  // at the start three rows, then one more at a time
  let slots = at(0, [], FIRST_ROWS - 1);
  expect(slots).toEqual(['0.0', '0.1', '0.2']);
  for (let n = FIRST_ROWS; n < MOST + FIRST_ROWS; n++) expect((slots = at(0, slots, n))).toHaveLength(n + 1);
  const made = slots.length;
  const walk = [...rows.keys(), ...[...rows.keys()].reverse()].filter(r => rows[r].title == null);
  for (const r of walk) {
    const next = at(r, slots);
    expect(next.filter((k, i) => k !== slots[i]).length).toBeLessThanOrEqual(2); // (two where a heading is passed)
    expect(next.length).toBeLessThanOrEqual(made);
    expect(next.every(k => k != null) || rows.length < made).toBe(true);
    const there = new Set(next);
    for (const i of [0, 1, 2, r - 2, r - 1, r, r + 1, r + 2]) if (rows[i] && rows[i].title == null) expect(there.has(rows[i].key)).toBe(true);
    slots = next;
  }
  // a shorter list lets the rest go, and the rows that stay keep their cards
  const short = gridOf([{items: many(15, i => here(i))}], 7).rows;
  const left = rowSlots(slots, short, new Map(short.map((r, i) => [r.key, i])), 0, short.length, MOST);
  expect(left.filter(Boolean).sort()).toEqual(['0.0', '0.1', '0.2']);
  expect(left.indexOf('0.1')).toBe(slots.indexOf('0.1'));
});

test('a heading among the first rows is there wherever the focus is: Back goes to it at once', () => {
  const {rows} = gridOf([{title: 'Ready to watch', items: many(6, i => here(i))}, {title: 'Watched', items: many(300, i => here(100 + i))}], 6);
  const on = (r: number) => {
    const {from, to} = rowsRound(rows.length, r, 12, 15);
    return headingsRound(rows, from, to).map(i => rows[i].title);
  };
  expect(on(0)).toEqual(['Ready to watch', 'Watched']);
  expect(on(40)).toEqual(['Ready to watch', 'Watched']);
  const far = gridOf([{items: many(120, i => here(i))}, {title: 'Watched', items: many(120, i => here(200 + i))}], 6).rows;
  expect(headingsRound(far, 0, 15)).toEqual([]);
  expect(headingsRound(far, 15, 30).map(i => far[i].title)).toEqual(['Watched']);
});

test('the row of a title, counted through the headings', () => {
  const {rows} = gridOf([{items: many(8, i => here(i))}, {title: 'Watched', items: many(9, i => here(20 + i))}], 6);
  expect([0, 5, 6, 7, 8, 13, 14, 16].map(i => rows[rowOf(rows, i)].key)).toEqual(['0.0', '0.0', '0.1', '0.1', '1.0', '1.0', '1.1', '1.1']);
  expect(rowOf([], 0)).toBe(0);
});

test('ten thousand titles: the order is made in well under a frame budget of a page change, a page costs only itself', () => {
  const genres = ['Drama', 'Comedy', 'Crime', 'Horror', 'Action'];
  const lib = many(10000, i => here(i, {addedAt: (i * 7919) % 10007, genres: [genres[i % 5]], rating: i % 10}));
  const pages = many(400, i => far(i));
  const ms = (f: () => void) => {
    const t = Date.now();
    for (let i = 0; i < 8; i++) f();
    return (Date.now() - t) / 8;
  };
  let s = shelfFor(PLAIN, lib, no, none);
  const make = ms(() => (s = shelfFor(PLAIN, lib, no, none)));
  let p = 0;
  const page = ms(() => s.add(pages.slice(p, (p += 50)), false));
  const rows = ms(() => gridOf([{items: lib}], 6));
  console.log(`[10,000 titles] in order ${make.toFixed(1)} ms, one page ${page.toFixed(2)} ms, all rows ${rows.toFixed(1)} ms`);
  expect(make).toBeLessThan(100);
  expect(page).toBeLessThan(5);
  expect(rows).toBeLessThan(20);
});

declare const __dirname: string;
test('only the phone asks for everything about everything (3 MB on a big server); a television asks for one kind, in short', () => {
  const fs = require('fs');
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, {withFileTypes: true}).flatMap((f: {name: string; isDirectory(): boolean}) => (f.isDirectory() ? (f.name === 'phone' ? [] : files(`${dir}/${f.name}`)) : /\.tsx?$/.test(f.name) ? [`${dir}/${f.name}`] : []));
  const src = `${__dirname}/../../src`;
  expect(files(src).filter(f => /\bapi\s*\.library\(|\bpeekLibraryItem\(/.test(fs.readFileSync(f, 'utf8')))).toEqual([]);
});
