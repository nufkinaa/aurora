// A setting changed while the server is still busy with the one before (src/personSync.ts): what is on the
// screen, what the profile ends up with, and what this box remembers.
const store: Map<string, string> = require('./async-storage-stub').__store;
const storage = require('./async-storage-stub').default;

import {_memoInternals, api, setBaseUrl} from '../../src/api';
import * as sync from '../../src/personSync';
import {autoPick} from '../../src/playback/subTracks';
import {loadPrefs, savePrefs} from '../../src/storage';
import {queue, resetXhr, sent} from './fake-xhr';

const {_personInternals, enterPerson, leavePerson, onPersonPrefs, personNow, refreshPerson, setPersonPref} = sync;
type Said = Record<string, unknown>;
type Ask = {id: string; prefs?: Said; answer: (() => void) | null; drop: () => void};
const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise<void>(r => setImmediate(() => r())); // (a timer of 0 ms is 15 ms on Windows)
};
const record = (id = 'p1') => JSON.parse(store.get(`aurora.person.${id}`)!);

// A server that answers when the test says so. It writes and reads as the request gets there, as the real one.
let server: Record<string, Said>;
let reads: Ask[];
let writes: Ask[];
beforeEach(async () => {
  store.clear();
  _personInternals.reset();
  server = {p1: {}, p2: {}};
  reads = [];
  writes = [];
  const later = (list: Ask[], ask: Omit<Ask, 'answer' | 'drop'>, act: () => unknown) =>
    new Promise((done, fail) => {
      const said = act();
      list.push({...ask, answer: () => done(said), drop: () => fail(new Error('down'))});
    });
  jest.spyOn(api, 'profiles').mockImplementation((() => later(reads, {id: ''}, () => Object.entries(server).map(([id, prefs]) => ({id, prefs: {...prefs}})))) as never);
  jest.spyOn(api, 'updateProfile').mockImplementation(((id: string, {prefs}: {prefs: Said}) =>
    later(writes, {id, prefs}, () => {
      Object.assign(server[id], prefs);
      return {id, prefs: {...server[id]}};
    })) as never);
  enterPerson('p1');
  await flush();
  reads.shift()!.answer!();
  await flush();
});
afterEach(() => jest.restoreAllMocks());
const answer = async (list: Ask[]) => {
  list.shift()!.answer!();
  await flush();
};

test('Off, On and Off again at once: the profile and the screen end on the last one, whichever answer is late', async () => {
  setPersonPref('autoplayNext', false);
  setPersonPref('autoplayNext', true);
  setPersonPref('autoplayNext', false);
  await flush();
  while (writes.length) {
    writes.pop()!.answer!(); // (the newest first: the older ones are late)
    await flush();
    expect(personNow()!.autoplayNext).toBe(false);
  }
  expect(server.p1).toEqual({autoplayNext: false});
  expect(record()).toMatchObject({v: {autoplayNext: false}, dirty: []});
});

test('pressed as Settings opens: the answer from before the press does not put the old one back', async () => {
  server.p1 = {skipIntros: false};
  refreshPerson(); // the page opens, and asks
  await flush();
  setPersonPref('skipIntros', true);
  await flush();
  if (writes.length) await answer(writes);
  await answer(reads);
  expect(personNow()!.skipIntros).toBe(true);
  while (writes.length) await answer(writes);
  expect(server.p1).toEqual({skipIntros: true});
  expect(personNow()!.skipIntros).toBe(true);
});

test('changed on the phone while this TV is asking: it asks once more', async () => {
  refreshPerson();
  await flush();
  server.p1 = {subLang: 'he'};
  ((sync as {personChanged?: () => void}).personChanged || refreshPerson)(); // `profile_updated`
  await flush();
  while (reads.length) await answer(reads);
  expect(personNow()!.subLang).toBe('he');
});

test('what a write is answered with is remembered whole: the next press leaves the other settings alone', async () => {
  server.p1 = {subLang: 'he'}; // (changed on the phone; the word of it never came)
  setPersonPref('autoplayNext', false);
  await flush();
  await answer(writes);
  expect(personNow()!.subLang).toBe('he');
  setPersonPref('autoplayNext', true);
  expect(personNow()!.subLang).toBe('he');
  expect(record().v.subLang).toBe('he');
});

test('the profile is left before the answer: what arrived is not sent again another day', async () => {
  setPersonPref('usageStats', false);
  await flush();
  leavePerson();
  enterPerson('p2');
  await flush();
  await answer(writes);
  expect(record()).toMatchObject({v: {usageStats: false}, dirty: []});
  expect(personNow()!.usageStats).toBe(true);
});

test('left and back before the answer: it does not undo what was chosen since', async () => {
  setPersonPref('usageStats', false);
  await flush();
  const late = writes.shift()!;
  leavePerson();
  enterPerson('p1');
  await flush();
  await answer(reads);
  await answer(writes); // (still owed as far as this box knew: sent again)
  setPersonPref('skipIntros', true);
  await flush();
  late.answer!();
  await flush();
  expect(personNow()).toMatchObject({usageStats: false, skipIntros: true});
  expect(record()).toMatchObject({v: {usageStats: false, skipIntros: true}, dirty: ['skipIntros']});
});

test('a write that waits its turn is not sent as the next person', async () => {
  setPersonPref('usageStats', false);
  await flush();
  setPersonPref('subLang', 'he');
  leavePerson();
  enterPerson('p2');
  await flush();
  await answer(writes);
  expect(writes).toEqual([]);
  expect(record()).toMatchObject({v: {subLang: 'he'}, dirty: ['subLang']}); // (still owed: sent when they are back)
});

test('several settings in one press are one write to the profile, and one repaint', async () => {
  const seen = jest.fn();
  onPersonPrefs(seen);
  sync.setPersonPrefs({subBg: 'box', subOpacity: 50, nightMode: true});
  await flush();
  expect(writes.map(w => w.prefs)).toEqual([{subBg: 'box', subOpacity: 50, nightMode: true}]);
  await answer(writes);
  expect(seen).toHaveBeenCalledTimes(1);
});

describe('subtitles once picked by hand in the player, and then Settings', () => {
  const tracks = ['English', 'Hebrew'].map(label => ({label, url: label}));
  // The next film, as the player starts it (parts/subtitles.ts), after `subPick` and then `chosen` in Settings.
  const nextFilm = async (subPick: string, chosen: Parameters<typeof setPersonPref> | (() => void)) => {
    server.p1 = {subPick};
    await savePrefs({lastSubSet: true, lastSubLang: subPick === 'off' ? null : subPick, lastSubProfile: 'p1'});
    if (typeof chosen === 'function') chosen();
    else setPersonPref(...chosen);
    await flush();
    await answer(typeof chosen === 'function' ? reads : writes);
    const {index} = autoPick(tracks, await loadPrefs(), 'p1', server.p1.subPick as string | null);
    return index < 0 ? 'off' : tracks[index].label;
  };
  test('another language is that language', async () => {
    expect(await nextFilm('en', ['subLang', 'he'])).toBe('Hebrew');
  });
  test('off is off, on is on', async () => {
    expect(await nextFilm('en', ['subsDefault', false])).toBe('off');
    expect(await nextFilm('off', ['subsDefault', true])).toBe('English');
  });
  test('said on another device it holds here too', async () => {
    const onThePhone = () => {
      server.p1 = {subLang: 'he', subPick: null};
      refreshPerson();
    };
    expect(await nextFilm('en', onThePhone)).toBe('Hebrew');
  });
  test('any other setting leaves them', async () => {
    expect(await nextFilm('he', ['subSize', 'XL'])).toBe('Hebrew');
  });
});

test('surround sound switched, here or on the phone: a movie whose page was just open is asked for again', async () => {
  resetXhr();
  _memoInternals.clear();
  setBaseUrl('http://tv.test');
  const how = (audio: string) => ({status: 200, body: JSON.stringify({id: 'm1', videoUrl: '/m1', play: {v: 1, mode: 'direct', audio}})});
  queue(how('passthrough'), how('decode'), how('passthrough'));
  await api.item('m1', 'p1'); // (its page)
  setPersonPref('subSize', 'L');
  await expect(api.itemToPlay('m1', 'p1')).resolves.toMatchObject({play: {audio: 'passthrough'}});
  expect(sent).toHaveLength(1);
  setPersonPref('surround', 'stereo');
  await expect(api.itemToPlay('m1', 'p1')).resolves.toMatchObject({play: {audio: 'decode'}});
  await flush();
  while (writes.length) await answer(writes);
  server.p1.surround = 'auto';
  refreshPerson();
  await flush();
  await answer(reads);
  await expect(api.itemToPlay('m1', 'p1')).resolves.toMatchObject({play: {audio: 'passthrough'}});
});

test('nothing changed is nothing written to the box', async () => {
  setPersonPref('subLang', 'he');
  await flush();
  await answer(writes);
  const wrote = jest.spyOn(storage, 'setItem');
  refreshPerson();
  await flush();
  await answer(reads);
  leavePerson();
  enterPerson('p1');
  await flush();
  await answer(reads);
  expect(personNow()!.subLang).toBe('he');
  expect(wrote).not.toHaveBeenCalled();
});

test('a page that was open all the while saves its own setting, not its old copy of the others', async () => {
  const old = await loadPrefs();
  await savePrefs({...old, lastSubSet: true, lastSubLang: 'he'}); // the player, meanwhile
  await savePrefs({downloadNotices: false} as never);
  expect(await loadPrefs()).toMatchObject({lastSubSet: true, lastSubLang: 'he', downloadNotices: false, cueSize: 'M'});
});
