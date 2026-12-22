// "Something wrong with this one?" (src/replaceLogic.ts), against the server's contract (src/media/replace.js).
declare const __dirname: string;
import {bestOther, replaceEndedToast, replaceJobLine, replaceOffered, WRONG} from '../../src/replaceLogic';

const fs = require('fs');
const path = require('path');

test("what can be wrong: the server's own ids", () => {
  const src: string = fs.readFileSync(path.join(__dirname, '../../../src/media/badreleases.js'), 'utf8');
  const block = src.slice(src.indexOf('const REASONS = ['), src.indexOf('];', src.indexOf('const REASONS = [')));
  expect(WRONG.map(r => r.id).sort()).toEqual([...block.matchAll(/\{ id: "([a-z]+)"/g)].map(m => m[1]).sort());
});

test('offered on a copy that is here, to a grown-up, on a server that can fetch', () => {
  expect(replaceOffered({libraryId: 'a1b2c3'})).toBe(true);
  expect(replaceOffered({libraryId: 'a1b2c3', isTorrent: true})).toBe(false);
  expect(replaceOffered({libraryId: 'torrent|abc|0'})).toBe(false);
  expect(replaceOffered({libraryId: null})).toBe(false);
  expect(replaceOffered({libraryId: 'a1b2c3', kids: {maxAge: 12}})).toBe(false);
  expect(replaceOffered({libraryId: 'a1b2c3', kids: null, torrentsOff: false})).toBe(true);
  expect(replaceOffered({libraryId: 'a1b2c3', torrentsOff: true})).toBe(false);
});

test('one that is ready and held back says so, until it is over', () => {
  expect(replaceJobLine({status: 'downloading', replaceWait: true})).toBe('Ready. It takes over when nobody is watching the old one.');
  expect(replaceJobLine({status: 'downloading'})).toBeNull();
  expect(replaceJobLine({status: 'done', replaceWait: true})).toBeNull();
  expect(replaceJobLine({status: 'canceled', replaceWait: true})).toBeNull();
});

test('one that ended without the person is said; what they stopped themselves is not', () => {
  const j = {mine: true, title: 'Film', replaces: {libraryId: 'x'}};
  expect(replaceEndedToast({...j, status: 'error'})).toBe("Film: the other copy didn't come through. Yours stays.");
  expect(replaceEndedToast({...j, status: 'canceled', canceledBy: 'admin'}, 'Dana')).toBe('Film: Dana stopped the other copy. Yours stays.');
  expect(replaceEndedToast({...j, status: 'declined'})).toBe('Film: the admin said no to another copy. Yours stays.');
  expect(replaceEndedToast({...j, status: 'canceled', canceledBy: 'self'})).toBeNull();
  expect(replaceEndedToast({...j, status: 'done'})).toBeNull();
  expect(replaceEndedToast({...j, mine: false, status: 'error'})).toBeNull();
  expect(replaceEndedToast({mine: true, status: 'error'})).toBeNull();
});

describe('the copy Aurora takes by itself', () => {
  const s = (release: string, more: Parameters<typeof bestOther>[0][number] = {}) => ({release, ...more});
  test("the server's first choice, unless it has the trouble that was named", () => {
    expect(bestOther([s('a'), s('b', {recommended: true})], 'sound')!.release).toBe('b');
    expect(bestOther([s('a'), s('b', {recommended: true, hardsub: true})], 'burned')!.release).toBe('a');
  });
  test('never one that was tried, was bad here, is a cinema recording, dubbed or in another language', () => {
    const none = [s('t', {tried: {status: 'error'}}), s('b', {badHere: {label: 'x'}}), s('c', {cam: true}), s('d', {dubbed: true}), s('l', {langFit: 'other'})];
    expect(bestOther(none, 'language')).toBeNull();
  });
});
