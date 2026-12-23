// Play on a file that has gone (src/playback/parts/gone.ts): the same title's file of now, or which title it was
// and the way to get it again. And what came, taken off Home's "Ready to watch" (src/useMyDownloads.ts).
const mockApi = {
  itemToPlay: jest.fn(),
  item: jest.fn(),
  myDownloads: jest.fn(),
  downloadDismiss: jest.fn(async () => ({ok: true})),
};
jest.mock('../../src/api', () => ({api: new Proxy({}, {get: (_, k) => (mockApi as Record<string, unknown>)[k as string]})}));
const mockToast = jest.fn();
jest.mock('../../src/toast', () => ({showToast: (...a: unknown[]) => mockToast(...a)}));
jest.mock('../../src/realtime', () => ({isOpen: () => true, onMessage: () => () => {}}));
jest.mock('../../src/overlay', () => ({}));
jest.mock('../../src/authFlow', () => ({}));
jest.mock('../../src/navLock', () => ({}));

import {goneErr, itemOf, whyNot} from '../../src/playback/parts/gone';
import {takeOffReady} from '../../src/useMyDownloads';

const gone = (now: string | null) => Object.assign(new Error('Not found'), {status: 404, gone: {was: null, now}});
beforeEach(() => jest.clearAllMocks());

test('the title has another file now: that one plays, but a party watches one file', async () => {
  mockApi.itemToPlay.mockImplementation(async (id: string) => {
    if (id === 'old') throw gone('new');
    return {id};
  });
  expect(await itemOf('old', 'p1', false)).toEqual({id: 'new'});
  await expect(itemOf('old', 'p1', true)).rejects.toThrow('Not found');
  mockApi.itemToPlay.mockRejectedValue(gone(null));
  await expect(itemOf('old', 'p1', false)).rejects.toThrow('Not found');
});

test('it has none: said by name, with the title to get again', () => {
  expect(goneErr({imdbId: 'tt1', type: 'show', title: 'Night Ferry', season: 1, episode: 2})).toEqual({
    title: "Night Ferry S1 E2 isn't on Aurora any more",
    retry: false,
    again: {id: 'tt1', imdbId: 'tt1', type: 'show', title: 'Night Ferry', season: 1, episode: 2, source: 'stream'},
  });
  expect(goneErr({imdbId: null, type: 'movie', title: 'Home video'}).again).toBeUndefined();
});

test('a film that does not play is asked about once more, past what is kept', async () => {
  mockApi.item.mockResolvedValueOnce({id: 'film'});
  expect(await whyNot('film', 'p1')).toBeNull();
  mockApi.item.mockRejectedValueOnce(Object.assign(new Error('no line'), {status: 0}));
  expect(await whyNot('film', 'p1')).toBeNull();
  mockApi.item.mockRejectedValueOnce(Object.assign(new Error('Not found'), {status: 404, gone: {was: {imdbId: 'tt1', type: 'movie', title: 'Heat'}, now: null}}));
  expect(await whyNot('film', 'p1')).toMatchObject({title: "Heat isn't on Aurora any more", retry: false});
  expect(mockApi.item).toHaveBeenLastCalledWith('film', 'p1', true);
});

test('taken off "Ready to watch": a show with every episode that came, and Undo brings them back', async () => {
  const j = (id: string, over: object) => ({id, mine: true, status: 'done', ...over});
  mockApi.myDownloads.mockResolvedValue([j('1', {showId: 's', libraryId: 'e1'}), j('2', {showId: 's', libraryId: 'e2'}), j('3', {libraryId: 'film'}), j('4', {showId: 's', status: 'downloading'}), j('5', {showId: 's', libraryId: 'e3', mine: false})]);
  const changed = jest.fn();
  await takeOffReady('p1', {id: 's'}, changed);
  expect(mockApi.downloadDismiss.mock.calls).toEqual([['1', 'p1', false], ['2', 'p1', false]]);
  expect(changed.mock.calls).toEqual([[]]); // (whoever is told takes what it is handed for the question which cards go)
  const [words, , way] = mockToast.mock.calls[0];
  expect([words, way.label]).toEqual(['Removed', 'Undo']);
  mockApi.downloadDismiss.mockClear();
  await way.onPress();
  expect(mockApi.downloadDismiss.mock.calls).toEqual([['1', 'p1', true], ['2', 'p1', true]]);
});
