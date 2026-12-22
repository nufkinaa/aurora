// A title the server does not have yet, wanted on this phone (src/phone/offline/wishRules.ts, wishes.ts): and
// that one profile's wishes never show up in the next one's.
import type {OfflineWish} from '../../src/api';
import {wishBody, wishesToSave, wishFor, wishMessage, wishName, wishNote, wishOn} from '../../src/phone/offline/wishRules';

const W = (o: Partial<OfflineWish>): OfflineWish => ({id: 'w1', deviceId: 'me', scope: 'title', type: 'movie', imdbId: 'tt1', quality: '720', state: 'waiting', ...o});

test('which wish covers a title', () => {
  const list = [
    W({id: 'film', imdbId: 'tt1'}),
    W({id: 'ep', type: 'show', imdbId: 'tt2', season: 2, episode: 5}),
    W({id: 'season', type: 'show', imdbId: 'tt3', scope: 'season', season: 1}),
    W({id: 'show', type: 'show', imdbId: 'tt4', scope: 'show', season: null}),
    W({id: 'child', type: 'show', imdbId: 'tt3', season: 1, episode: 2, parentId: 'season', state: 'ready'}),
  ];
  expect(wishFor(list, {type: 'movie', imdbId: 'tt1'})?.id).toBe('film');
  expect(wishFor(list, {type: 'show', imdbId: 'tt2', season: 2, episode: 5})?.id).toBe('ep');
  expect(wishFor(list, {type: 'show', imdbId: 'tt2', season: 2, episode: 6})).toBeNull();
  expect(wishFor(list, {type: 'show', imdbId: 'tt3', season: 1, episode: 9})?.id).toBe('season');
  expect(wishFor(list, {type: 'show', imdbId: 'tt4', season: 7, episode: 1})?.id).toBe('show');
  expect([wishOn(W({state: 'failed'})), wishOn(W({})), wishOn(null)]).toEqual([false, true, false]);
});

test('the body the server takes', () => {
  expect(wishBody({type: 'show', imdbId: 'tt2', season: 2, episode: 5, title: 'Ep', showTitle: 'Show', jobId: 'j1'}, '720', {id: 'me', name: 'Pixel 9'}, {hevc: true, caps: 'c1'})).toEqual({
    deviceId: 'me',
    deviceName: 'Pixel 9',
    scope: 'title',
    type: 'show',
    imdbId: 'tt2',
    jobId: 'j1',
    season: 2,
    episode: 5,
    title: 'Ep',
    showTitle: 'Show',
    quality: '720',
    hevc: true,
    caps: 'c1',
  });
});

test('its name and what is said under it', () => {
  expect([W({title: 'Film'}), W({type: 'show', showTitle: 'Show', season: 2, episode: 5}), W({type: 'show', scope: 'season', showTitle: 'Show', season: 2})].map(wishName)).toEqual(['Film', 'Show S2 E5', 'Show']);
  expect([W({}), W({scope: 'show'}), W({state: 'failed'})].map(wishNote)).toEqual(["Downloads when it's ready", 'New episodes download by themselves', "It didn't download"]);
});

test('the ones to save now: ready, in the library, not on their way here', () => {
  const list = [W({id: 'a', state: 'ready', libraryId: 'L1'}), W({id: 'b', state: 'ready', libraryId: 'L2'}), W({id: 'c'}), W({id: 'd', state: 'ready', libraryId: null}), W({id: 'e', state: 'ready', libraryId: 'L3'})];
  expect(wishesToSave(list, id => (id === 'L2' ? 'moving' : null), new Set(['e'])).map(w => w.id)).toEqual(['a']);
});

test("the socket: only this device's", () => {
  const w = W({});
  expect(wishMessage({type: 'offline_wish', wish: w}, 'me')).toEqual({kind: 'upsert', wish: w});
  expect(wishMessage({type: 'offline_wish', wish: W({deviceId: 'other'})}, 'me')).toBeNull();
  expect(wishMessage({type: 'offline_wish_removed', id: 'x', deviceId: 'me'}, 'me')).toEqual({kind: 'remove', id: 'x'});
  expect(wishMessage({type: 'offline_wish_removed', id: 'x', deviceId: 'other'}, 'me')).toBeNull();
  expect(wishMessage(null, 'me')).toBeNull();
});

test('another profile comes in: nothing is asked before it is in, and an answer for the last one is dropped', async () => {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const apiMod = require('../../src/api');
  const w = require('../../src/phone/offline/wishes');
  require('../../src/remote/identity').loadDevice = async () => ({id: 'me', name: 'Phone'});
  const asked: string[] = [];
  let answer: ((v: {wishes: OfflineWish[]}) => void) | null = null;
  apiMod.api.offlineWishes = (pid: string) => {
    asked.push(pid);
    return new Promise(r => (answer = r));
  };
  const soon = () => new Promise<void>(r => setTimeout(r, 5));
  apiMod.setActiveProfile('p1');
  expect(await w.syncWishes()).toBe(0);
  expect(asked).toEqual([]);
  const stop = w.armWishes('p1');
  await soon();
  require('../../src/profileScope').clearProfileCaches();
  stop();
  apiMod.setActiveProfile(null);
  answer!({wishes: [W({id: 'first', profileId: 'p1'})]});
  await soon();
  expect(w.listWishes()).toEqual([]);
  apiMod.setActiveProfile('p2');
  const stop2 = w.armWishes('p2');
  await soon();
  expect(asked).toEqual(['p1', 'p2']);
  answer!({wishes: [W({id: 'second', profileId: 'p2'})]});
  await soon();
  expect(w.listWishes().map((x: OfflineWish) => x.id)).toEqual(['second']);
  stop2();
});
