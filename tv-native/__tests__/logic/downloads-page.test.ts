// The Downloads page (src/downloadsPage.ts): what stands where, when it leaves, and the words.
import {failedOf, movingOf, pageLine, readyOf, shareOf, whenWords} from '../../src/downloadsPage';
import type {MyDownload} from '../../src/api';

const NOW = Date.parse('2026-12-22T20:00:00');
const ago = (days: number) => new Date(NOW - days * 86400e3).toISOString();
const job = (id: string, over: object = {}) => ({id, mine: true, status: 'downloading', type: 'movie', title: id, imdbId: `tt-${id}`, at: ago(1), ...over}) as unknown as MyDownload;
const ready = (id: string, over: object = {}) => job(id, {status: 'done', libraryId: `lib-${id}`, doneAt: ago(1), ...over});
const ids = (l: {id: string}[]) => l.map(j => j.id);

test('when it is there, never more exact than anybody knows', () => {
  const at = (etaSec: number) => whenWords(job('a', {etaSec, progress: 0.4}));
  expect([20, 110, 1500, 3550, 4000, 9000, 200000].map(at)).toEqual([
    'Ready in a moment',
    'Ready in about 2 minutes',
    'Ready in about 25 minutes',
    'Ready in about an hour',
    'Ready in about an hour',
    'Ready in about 3 hours',
    'Ready in a day or more',
  ]);
  expect(whenWords(job('a', {status: 'pending'}), 'Dana')).toBe('Waiting for Dana to say yes');
  expect(whenWords(job('a', {status: 'pending'}))).toBe('Waiting for the admin to say yes');
  expect(whenWords(job('a', {status: 'pending', diskFull: true}), 'Dana')).toBe('Waiting for room on the disk');
  expect(whenWords(job('a'))).toBe('Looking for a good copy');
});

test('its line of light: none while it waits, and never full before it is there', () => {
  const share = (over: object) => shareOf(job('a', over));
  expect([share({status: 'pending', progress: 0.3}), share({progress: 0.3}), share({progress: 1}), share({progress: 1, phase: 'copying'})]).toEqual([null, 0.3, 0.97, 0.98]);
});

test('on its way: what is being fetched, then what waits its turn, then what waits for a yes; only yours', () => {
  const all = [job('yes', {status: 'pending', at: ago(3)}), job('turn', {status: 'approved'}), job('now'), job('older', {at: ago(2)}), job('theirs', {mine: false}), job('byItself', {smart: true}), ready('here'), job('indexing', {status: 'done'})];
  expect(ids(movingOf(all))).toEqual(['older', 'now', 'indexing', 'turn', 'yes']);
  // done, and the library never listed it: not "Almost ready" for ever
  expect(ids(movingOf([job('just', {status: 'done', doneAt: ago(0.01)}), job('never', {status: 'done', doneAt: ago(2)})], NOW))).toEqual(['just']);
});

test('one that failed is told for a week, and never one the person stopped', () => {
  const all = [job('gone', {status: 'error'}), job('old', {status: 'error', at: ago(9)}), job('mine', {status: 'canceled', canceledBy: 'self'}), job('admins', {status: 'canceled', canceledBy: 'admin'})];
  expect(ids(failedOf(all, NOW))).toEqual(['gone', 'admins']);
});

test('ready: the newest first, a show once, and it leaves when it is watched', () => {
  const ep = (n: number, over: object = {}) => ready(`e${n}`, {type: 'show', title: 'Show', label: `Show S1 E${n}`, imdbId: 'tt-show', showId: 'show1', season: 1, episode: n, ...over});
  const all = [ready('film', {doneAt: ago(2)}), ep(2), ep(1, {doneAt: ago(0.1)}), ready('seen'), ready('ancient', {doneAt: ago(40)})];
  const list = readyOf(all, {'lib-seen': {finished: true}} as never, NOW);
  expect(list.map(r => [r.title, r.type, r.id, r.mark, r.job.id])).toEqual([
    ['Show', 'show', 'show1', '2 episodes', 'e1'],
    ['film', 'movie', 'lib-film', expect.stringMatching(/^On /), 'film'],
  ]);
  // the first one watched: the next one is what a press plays
  expect(readyOf(all, {'lib-seen': {finished: true}, 'lib-e1': {finished: true}} as never, NOW)[0]).toMatchObject({mark: 'S1 E2', job: {id: 'e2'}});
});

test('the line in Settings counts what stands on the page, and nothing else', () => {
  const all = [job('now'), ready('film'), ready('seen'), ready('ancient', {doneAt: ago(40)}), ready('byItself', {smart: true}), job('gone', {status: 'error'}), job('mine', {status: 'canceled', canceledBy: 'self'})];
  expect(pageLine(all, {'lib-seen': {finished: true}} as never, NOW)).toBe('1 on the way, 1 ready, 1 not found');
  expect(pageLine([ready('ancient', {doneAt: ago(40)}), job('mine', {status: 'canceled', canceledBy: 'self'})], undefined, NOW)).toBe('');
});
