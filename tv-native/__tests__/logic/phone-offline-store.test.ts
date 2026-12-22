// A copy on its way onto the phone, with a phone's saver that is only pretended (src/phone/offline/store.ts):
// it lands once, and one that is asked for again during its Undo is not taken away with the old one.
import {NativeModules} from 'react-native';
import type {Saved} from '../../src/phone/offline/store';

const files = new Set<string>();
let done = false;
let small = 0;
(NativeModules as Record<string, unknown>).AuroraOffline = {
  save: async (key: string, _u: string, _h: object, name: string) => (files.add(name), {key, file: name}),
  saves: async (keys: string[]) => keys.map(key => ({key, state: done ? 'done' : 'running', bytes: 1, total: 2, whole: done})),
  pauseSave: async () => true,
  stopSave: async () => true,
  // (slow: the saver is asked again while the subtitles are still coming)
  fetchSmall: async () => new Promise(r => setTimeout(() => r(`small${++small}`), 1500)),
  remove: async (f: string) => files.delete(f),
  space: async () => ({free: 1e12, used: 0}),
  volumes: async () => [],
  setVolume: async () => null,
};
const {api, setActiveProfile} = require('../../src/api') as typeof import('../../src/api');
const store = require('../../src/phone/offline/store') as typeof import('../../src/phone/offline/store');

const film = {id: 'f1', title: 'Arrival', duration: 6900, subtitles: [{label: 'English', url: '/s.vtt'}]};
const best = async () => ({size: 'original' as const, sound: null});
const later = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
let news: {kind: string; it?: Saved}[] = [];
beforeAll(() => {
  Object.assign(api, {
    offlineOptions: async () => ({options: [{quality: 'original', sizeBytes: 100}], audio: []}),
    offlinePrepare: async () => ({state: 'ready', url: '/f.mp4', sizeBytes: 100}),
  });
  setActiveProfile('p1');
  store.onOfflineNews(n => news.push(n));
});

test('it lands once, however often the saver says it is whole', async () => {
  expect(await store.saveOffline(film, best)).toBe('started');
  done = true;
  await later(1800);
  store.carryOn(); // (the app came back to the front meanwhile)
  await later(3400);
  expect(store.offlineFor('f1')).toMatchObject({state: 'done', subs: [{label: 'English', file: 'small1'}]});
  expect(news.filter(n => n.kind === 'landed')).toHaveLength(1);
}, 15000);

test('taken off, and brought back', () => {
  const had = store.offlineFor('f1')!;
  store.removeOffline('f1', null);
  expect(store.offlineFor('f1')).toBeNull();
  store.keepOffline([had]);
  expect(store.offlineFor('f1')).toMatchObject({state: 'done'});
  store.removeOffline('f1', null);
});

test('asked for again during the Undo: the new copy stays', async () => {
  news = [];
  expect(await store.saveOffline(film, best)).toBe('started');
  await later(store.UNDO_MS + 1500);
  expect(store.offlineFor('f1')).toMatchObject({state: 'done'});
  expect(files.size).toBe(1);
}, 15000);
