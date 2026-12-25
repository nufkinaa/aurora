// A copy on its way onto the phone, with a phone's saver that is only pretended (src/phone/offline/store.ts):
// it lands once, and one that is asked for again during its Undo is not taken away with the old one.
import {NativeModules} from 'react-native';
import type {Saved} from '../../src/phone/offline/store';

const mockUndo: {press: () => void} = {press: () => {}};
jest.mock('../../src/toast', () => ({showToast: (_w: string, _ms: number, a?: {onPress: () => void}) => void (a && (mockUndo.press = a.onPress))}));

const files = new Set<string>();
const gone: string[] = [];
let done = false;
let small = 0;
let refuse = false;
jest.mock('../../src/realtime', () => ({...jest.requireActual('../../src/realtime'), isOpen: () => true}));
let free = 1e12;
(NativeModules as Record<string, unknown>).AuroraOffline = {
  save: async (key: string, _u: string, _h: object, name: string) => (files.add(name), {key, file: name}),
  saves: async (keys: string[]) => keys.map(key => ({key, state: done ? 'done' : 'running', bytes: 1, total: 2, whole: done})),
  pauseSave: async () => true,
  stopSave: async () => true,
  // (slow: the saver is asked again while the subtitles are still coming)
  fetchSmall: async () => (refuse ? null : new Promise(r => setTimeout(() => r(`small${++small}`), 1500))),
  remove: async (f: string) => (gone.push(f), files.delete(f)),
  space: async () => ({free, used: 0}),
  volumes: async () => [],
  setVolume: async () => null,
};
const {api, setActiveProfile, ApiError} = require('../../src/api') as typeof import('../../src/api');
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
  store.removeOffline('f1');
  expect(store.offlineFor('f1')).toBeNull();
  mockUndo.press();
  expect(store.offlineFor('f1')).toMatchObject({state: 'done'});
  store.removeOffline('f1');
});

test('asked for again during the Undo: the new copy stays', async () => {
  news = [];
  expect(await store.saveOffline(film, best)).toBe('started');
  await later(store.UNDO_MS + 1500);
  expect(store.offlineFor('f1')).toMatchObject({state: 'done'});
  expect(files.size).toBe(1);
}, 15000);

test('the size they always take does not fit: asked again with the room there is; none fits: said at once', async () => {
  const GB = 1024 ** 3;
  Object.assign(api, {offlineOptions: async () => ({options: [{quality: 'original', sizeBytes: 9 * GB}, {quality: '720', sizeBytes: 1.7 * GB}, {quality: '480', sizeBytes: 0.8 * GB}], audio: []})});
  const asked: {size: unknown; free?: number}[] = [];
  const answers = [{size: 'original' as const, sound: null}, {size: '480' as const, sound: null}];
  const chooser = async (o: {size: unknown; free?: number}) => (asked.push({size: o.size, free: o.free}), answers[asked.length - 1]);
  free = GB;
  expect(await store.saveOffline({...film, id: 'f2'}, chooser)).toBe('started');
  expect(asked).toEqual([{size: null, free: undefined}, {size: null, free: GB}]);
  expect(store.offlineFor('f2')).toMatchObject({quality: '480'});
  news = [];
  free = 1e8;
  expect(await store.saveOffline({...film, id: 'f3'}, best)).toBe('failed');
  expect(news[0]).toMatchObject({kind: 'failed', it: {error: 'no room'}});
  store.removeOffline('f2');
  free = 1e12;
});

test("the film's own file: kept under its own name, with every sound; no language is asked for", async () => {
  const whole = {ext: 'mkv', tracks: [{index: 0, language: 'heb'}, {index: 1, language: 'eng'}], play: {mode: 'direct'}};
  const asked: string[] = [];
  Object.assign(api, {
    offlineOptions: async () => ({options: [{quality: 'original', sizeBytes: 100, whole: true}], audio: whole.tracks}),
    offlinePrepare: async (_id: string, q: string) => (asked.push(q), {state: 'ready', url: '/stream/video/f4', sizeBytes: 100, direct: true, whole}),
  });
  store.setLanguages(() => ({read: 'he'}));
  store.setOfflinePrefs({quality: 'original'});
  expect(await store.saveOffline({...film, id: 'f4', originalLanguage: 'en'}, async () => null)).toBe('started');
  expect(asked).toEqual(['original']);
  expect(store.offlineFor('f4')).toMatchObject({audio: 1, whole, file: expect.stringMatching(/\.mkv$/)});
  store.removeOffline('f4');
});

test('half of it is here and the server now makes another file: that half goes, or the two would be one broken film', async () => {
  done = false;
  let url = '/offline/file/f5?q=original';
  let refused = false;
  let trouble = false;
  Object.assign(api, {
    item: async () => ({...film, id: 'f5'}),
    offlineOptions: async () => ({options: [...(refused ? [] : [{quality: 'original', sizeBytes: 100}]), {quality: '1080', sizeBytes: 50}], audio: []}),
    offlinePrepare: async (_id: string, q: string) => (trouble || (refused && q === 'original') ? {state: 'error', error: 'not here'} : {state: 'ready', url: q === 'original' ? url : '/offline/file/f5?q=1080', sizeBytes: 100}),
  });
  const here = () => store.offlineFor('f5')!;
  const again = async () => {
    await store.pauseOffline('f5');
    gone.length = 0;
    await store.resumeOffline('f5');
    await later(30);
  };
  expect(await store.saveOffline({...film, id: 'f5'}, best)).toBe('started');
  const {file} = here();
  await again();
  expect(gone).toEqual([]); // (the same file: it carries on)
  url = '/offline/file/f5?q=original~a0~full';
  await again();
  expect(gone).toEqual([file]);
  expect(here()).toMatchObject({state: 'saving', from: `${url}|100`});
  // the server has some trouble of its own: what is here stays
  trouble = true;
  await again();
  expect(gone).toEqual([]);
  expect(here()).toMatchObject({state: 'failed', quality: 'original', file});
  trouble = false;
  await store.resumeOffline('f5');
  await later(30);
  // no longer given to this phone at all: the best that is
  refused = true;
  await again();
  expect(gone).toEqual([file]);
  expect(here()).toMatchObject({state: 'saving', quality: '1080', error: null});
  store.removeOffline('f5');
});

test("the film's drive does not answer while the server makes the copy: it is asked again, and lands", async () => {
  done = false;
  const answers: (() => object)[] = [
    () => { throw new ApiError(503, 'The drive this is on is not answering.'); },
    () => ({state: 'ready', url: '/f.mp4', sizeBytes: 100}),
  ];
  Object.assign(api, {
    offlineOptions: async () => ({options: [{quality: 'original', sizeBytes: 100}], audio: []}),
    offlinePrepare: async () => ({state: 'working', progress: 0.1}),
    offlineStatus: async () => answers.shift()!(),
  });
  expect(await store.saveOffline({...film, id: 'f7'}, best)).toBe('started');
  expect(answers).toHaveLength(0);
  expect(store.offlineFor('f7')).toMatchObject({state: 'saving'});
  store.removeOffline('f7');
}, 15000);

test('Stop on one that was paused while the server was still making it: the server hears of it, and only then', async () => {
  const told: unknown[][] = [];
  Object.assign(api, {
    offlineOptions: async () => ({options: [{quality: '720', sizeBytes: 100}], audio: [{index: 0, language: 'jpn'}, {index: 1, language: 'eng'}]}),
    offlinePrepare: async () => ({state: 'working', progress: 0.1}),
    offlineStatus: async () => ({state: 'working', progress: 0.2}),
    offlineCancel: async (id: string, q: string, _d: object, audio: number) => (told.push([id, q, audio]), {}),
  });
  const saving = store.saveOffline({...film, id: 'f6', originalLanguage: 'en'}, best);
  await later(30);
  expect(store.offlineFor('f6')).toMatchObject({state: 'preparing', audio: 1});
  await store.pauseOffline('f6');
  expect(told).toEqual([]);
  await store.cancelOffline('f6');
  await later(30);
  expect(told).toEqual([['f6', '720', 1]]);
  expect(store.offlineFor('f6')).toBeNull();
  expect(await saving).toBe('stopped');
  Object.assign(api, {offlinePrepare: async () => ({state: 'ready', url: '/f.mp4', sizeBytes: 100})});
});

test('the line went as it landed: what did not come is asked for again when the server is there', async () => {
  done = true;
  Object.assign(api, {
    offlineOptions: async () => ({options: [{quality: 'original', sizeBytes: 100}], audio: []}),
    offlinePrepare: async () => ({state: 'ready', url: '/f.mp4', sizeBytes: 100}),
  });
  await store.saveOffline({...film, id: 'f9', cover: '/img/c'}, best);
  refuse = true;
  await later(1500);
  expect(store.offlineFor('f9')).toMatchObject({state: 'done', coverFile: null, subs: [{label: 'English', url: '/s.vtt'}]});
  refuse = false;
  await store.carryOn();
  expect(store.offlineFor('f9')).toMatchObject({coverFile: expect.stringMatching(/^small/), subs: [{label: 'English', file: expect.stringMatching(/^small/)}]});
  store.removeOffline('f9');
}, 15000);

test('in Children mode only what fits the age is shown, and nothing nobody knows an age of', async () => {
  const {saveKidsLock, clearKidsLock} = require('../../src/storage') as typeof import('../../src/storage');
  const ages: Record<string, number | null> = {cartoon: 0, thriller: 16, unknown: null};
  Object.assign(api, {offlineOptions: async (id: string) => ({options: [{quality: 'original', sizeBytes: 100}], audio: [], age: ages[id]})});
  const had = store.listOffline().map(c => c.id);
  for (const id of Object.keys(ages)) await store.saveOffline({...film, id}, best);
  const here = () => store.listOffline().map(c => c.id).filter(id => !had.includes(id)).sort();
  expect(here()).toEqual(['cartoon', 'thriller', 'unknown']);
  await saveKidsLock({id: 'p1', maxAge: 7});
  expect(here()).toEqual(['cartoon']);
  expect(store.offlineFor('thriller')).toBeNull();
  await saveKidsLock({id: 'p2', maxAge: 7}); // (somebody else's)
  expect(here()).toHaveLength(3);
  await clearKidsLock();
  expect(here()).toHaveLength(3);
});
