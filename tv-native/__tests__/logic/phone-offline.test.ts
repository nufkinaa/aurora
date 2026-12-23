// The phone's own copies: which size and sound, where one stands in words, where one begins, what is watched,
// what stands on the page, which episodes are offered, what goes along on a trip (src/phone/offline/).
import type {HeroItem, Item, Progress} from '../../src/api';
import {bytesAt, ChooseRow, fitting, preTicked, standing, takesOf, tickable, underName, usualSecs, usualTakes} from '../../src/phone/offline/chooseRules';
import {hereOf} from '../../src/phone/offline/hereRules';
import {CLOCKS_APART_MS, defaultSound, fmtSize, fromSaver, markOf, markWords, nextSaved, noteOf, pickOption, resumeFrom, roomFor, sizeRows, soundLabel} from '../../src/phone/offline/rules';
import {Copy, currentVolume, hasChoice, isWatched, readNext, smartCandidates, Volume, volumeName} from '../../src/phone/offline/storage';
import type {Saved} from '../../src/phone/offline/store';
import {heldOf, names, offers, plan, unknownIds, wanted} from '../../src/phone/offline/tripRules';

const GB = 1024 ** 3;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 11, 12);
const copy = (id: string, o: Partial<Saved> = {}) => ({id, profileId: 'p1', title: id, state: 'done', sizeBytes: GB, duration: 2700, at: NOW, savedAt: NOW, ...o} as Saved);
const ep = (n: number, o: Partial<Saved> = {}) => copy(`e${n}`, {showId: 's', showTitle: 'Show', season: 1, episode: n, ...o});

describe('the size', () => {
  const options = [
    {quality: 'original', sizeBytes: 4 * GB},
    {quality: '720', sizeBytes: GB},
    {quality: '480', sizeBytes: GB / 2},
  ];
  test('the one chosen once, the nearest smaller, else the smallest; ask asks', () => {
    expect(pickOption(options, 'ask')).toBeNull();
    expect(pickOption(options, '720')?.quality).toBe('720');
    expect(pickOption(options, '1080')?.quality).toBe('720');
    expect(pickOption(options.slice(1), 'original')?.quality).toBe('720');
    expect(pickOption([{quality: '720', sizeBytes: 1}], '480')?.quality).toBe('720');
    expect(pickOption([], '720')).toBeNull();
    // (a smaller picture that takes more room than the film itself helps nobody)
    expect(pickOption([{quality: 'original', sizeBytes: GB}, {quality: '720', sizeBytes: 1.1 * GB}], '720')?.quality).toBe('original');
  });
  test('the question: every size with its room; none when there is nothing to choose', () => {
    expect(sizeRows(options).map(r => [r.label, r.size])).toEqual([
      ['Best', '4.0 GB'],
      ['Good', '1.0 GB'],
      ['Smaller', '512 MB'],
    ]);
    expect(sizeRows(options, 3)[0].size).toBe('12 GB');
    expect(sizeRows([options[2]])).toEqual([]);
  });
  test('room: the size and 5% to spare; unknown free space never blocks', () => {
    expect([roomFor(1000, 2000), roomFor(1000, 1040), roomFor(1000, 0)]).toEqual([true, false, true]);
  });
});

test("the sound: the person's own, else the original language, else the first; commentary never", () => {
  const sounds = [
    {index: 0, language: 'eng', channels: 6},
    {index: 1, language: 'heb', channels: 2},
    {index: 2, language: 'eng', commentary: true},
    {index: 3, language: 'fre'},
  ];
  expect(defaultSound(sounds, 'iw', null)).toBe(1);
  expect(defaultSound(sounds, null, 'fr')).toBe(3);
  expect(defaultSound(sounds, 'ja', 'fr')).toBe(3);
  expect(defaultSound(sounds, null, null)).toBe(0);
  expect(sounds.map(soundLabel)).toEqual(['English · 5.1', 'Hebrew', 'English · commentary', 'French']);
  expect(soundLabel({index: 4, language: 'und', title: 'Director'})).toBe('Director');
  expect(soundLabel({index: 4})).toBe('Sound 5');
});

describe('where one stands', () => {
  test("the phone's own saver (OfflineSaver.kt): every state it reports", () => {
    expect(fromSaver({key: 'k', state: 'running', bytes: 50, total: 200, speed: 10})).toMatchObject({state: 'saving', pct: 0.25, waitingWifi: false, eta: 15});
    expect(fromSaver({key: 'k', state: 'queued', bytes: 0, total: 0}).state).toBe('queued');
    expect(fromSaver({key: 'k', state: 'queued', bytes: 10, total: 100}).state).toBe('saving'); // (a part is here)
    expect(fromSaver({key: 'k', state: 'retrying', bytes: 10, total: 100}).state).toBe('retrying');
    expect(fromSaver({key: 'k', state: 'wifi', bytes: 10, total: 100})).toMatchObject({state: 'saving', waitingWifi: true});
    expect(fromSaver({key: 'k', state: 'paused', pausedBy: 'you', bytes: 10, total: 100})).toMatchObject({state: 'paused', why: 'user', pct: 0.1});
    expect(fromSaver({key: 'k', state: 'paused', pausedBy: 'offline'}).why).toBe('offline');
    expect(fromSaver({key: 'k', state: 'failed', error: 'no room'}).error).toBe('no room');
    expect(fromSaver({key: 'k', state: 'gone'}).state).toBe('gone');
  });
  test('in words', () => {
    expect(markWords(markOf(null))).toBe('Download');
    expect(markWords(markOf({state: 'saving'}), 0.42)).toBe('42%');
    expect(markWords(markOf({state: 'done'}))).toBe('On this device');
    expect(noteOf({state: 'saving', eta: 7800})).toBe('2h 10m left');
    expect(noteOf({state: 'saving', eta: 20})).toBe('Less than a minute left');
    expect(noteOf({state: 'saving'})).toBe('Coming onto this device');
    expect(noteOf({state: 'saving', waitingWifi: true})).toBe('Waiting for Wi-Fi');
    expect(noteOf({state: 'queued'})).toBe('Waiting');
    expect(noteOf({state: 'preparing', made: 0})).toBe('Getting ready');
    expect(noteOf({state: 'preparing', made: 0.404, pct: 0})).toBe('Getting ready, 40%');
    expect(noteOf({state: 'failed', error: 'no room'})).toBe('Not enough room on this device');
    expect(noteOf({state: 'failed', error: 'HTTP 500'})).toBe("It didn't download");
  });
});

test("where one begins: its own spot, or the server's when that is clearly newer", () => {
  const c = {position: 300, positionAt: NOW};
  expect(resumeFrom(c, {position: 900, updatedAt: NOW + CLOCKS_APART_MS + 1000}).position).toBe(900);
  expect(resumeFrom(c, {position: 900, updatedAt: NOW + 30 * 1000}).position).toBe(300); // (two clocks)
  expect(resumeFrom({position: 300}, {position: 900, updatedAt: NOW}).position).toBe(300); // (an old copy knows no time)
  expect(resumeFrom(c, {position: 900, finished: true, updatedAt: NOW + 10 * CLOCKS_APART_MS}).position).toBe(300);
  expect(resumeFrom(c, {position: 8, updatedAt: NOW + 10 * CLOCKS_APART_MS}).position).toBe(300);
  expect(resumeFrom({}, null).position).toBe(0);
  // never played here: where they were on the server, whenever that was
  expect(resumeFrom({}, {position: 1033, updatedAt: NOW - 10 * CLOCKS_APART_MS})).toEqual({position: 1033, updatedAt: NOW - 10 * CLOCKS_APART_MS});
  expect(resumeFrom({position: 0}, {position: 1033, finished: true}).position).toBe(0);
  // it goes with the time of the spot it took
  expect(resumeFrom(c, {position: 900, updatedAt: NOW + 10 * CLOCKS_APART_MS}).updatedAt).toBe(NOW + 10 * CLOCKS_APART_MS);
  expect(resumeFrom(c, null).updatedAt).toBe(c.positionAt);
});

test('the next one among the copies', () => {
  const [a, b, c] = [ep(1), ep(3), ep(1, {id: 'n', season: 2})];
  const all = [a, b, c, ep(2, {state: 'saving'}), ep(2, {id: 'o', showId: 'other'})];
  expect(nextSaved(all, a)).toBe(b);
  expect(nextSaved(all, b)).toBe(c);
  expect(nextSaved(all, c)).toBeNull();
  expect(nextSaved(all, copy('film'))).toBeNull();
});

describe('where copies live', () => {
  const phone: Volume = {path: '/phone', free: 9 * GB, total: 64 * GB, removable: false, primary: true, mounted: true};
  const sd: Volume = {path: '/sd', free: 30 * GB, total: 32 * GB, removable: true, primary: false, mounted: true};
  test('the chosen card while it is there; the phone when it is taken out', () => {
    expect([volumeName(phone), volumeName(sd, 1)]).toEqual(['This phone', 'SD card']);
    expect(currentVolume([phone, sd], sd.path)).toBe(sd);
    expect(currentVolume([phone, {...sd, mounted: false}], sd.path)).toBe(phone);
    expect(currentVolume([phone, sd], null)).toBe(phone);
    expect([hasChoice([phone]), hasChoice([phone, sd]), hasChoice([phone, {...sd, mounted: false}])]).toEqual([false, true, false]);
  });
});

test('watched: finished here, or past 95 %', () => {
  expect(isWatched(copy('a', {finishedAt: NOW}))).toBe(true);
  expect(isWatched(copy('a', {position: 2600}))).toBe(true);
  expect(isWatched(copy('a', {position: 2500}))).toBe(false);
});

describe('what is on this device', () => {
  test('one poster a title; in the middle of first, then unwatched, then watched', () => {
    const list = hereOf([copy('seen', {finishedAt: NOW}), copy('new', {savedAt: NOW - DAY}), ep(3), ep(1, {finishedAt: NOW}), ep(2), copy('going', {position: 900, savedAt: NOW - 9 * DAY}), ep(4, {state: 'saving'})]);
    expect(list.map(i => i.title)).toEqual(['going', 'Show', 'new', 'seen']);
    expect(list.map(i => i.mark)).toEqual(['30 min left · 1.0 GB', '3 episodes · 3.0 GB', '1.0 GB', 'Watched · 1.0 GB']);
    expect(list[1]).toMatchObject({id: 's', type: 'show', next: {id: 'e2'}});
    expect(list[1].eps.map(e => e.id)).toEqual(['e1', 'e2', 'e3']);
  });
  test('watched on the TV since counts too', () => {
    expect(hereOf([copy('film')], {film: {finished: true}})[0].mark).toBe('Watched · 1.0 GB');
  });
});

describe('the next episode, by itself', () => {
  const since = NOW - DAY;
  test('only for an episode finished after it was turned on, once each', () => {
    const all: Copy[] = [ep(1, {finishedAt: NOW - 2 * DAY}), ep(2, {finishedAt: NOW - 1000}), ep(3, {position: 100}), copy('film', {finishedAt: NOW}), ep(5, {profileId: 'p2', finishedAt: NOW}), ep(6, {state: 'saving', finishedAt: NOW})];
    expect(smartCandidates(all, 'p1', since, new Set()).map(c => c.id)).toEqual(['e2']);
    expect(smartCandidates(all, 'p1', since, new Set(['e2']))).toEqual([]);
    expect(smartCandidates(all, 'p1', since, new Set(['e2']), {e3: {position: 2650, duration: 2700, updatedAt: NOW}}).map(c => c.id)).toEqual(['e3']);
    expect(smartCandidates(all, 'p1', since, new Set(['e2']), {e3: {position: 2650, duration: 2700, updatedAt: NOW - 2 * DAY}})).toEqual([]);
  });
  test("the server's answer: one it has, one to wait for, or nothing", () => {
    expect(readNext({next: {kind: 'library', id: 'ab12', season: 1, episode: 2}})).toEqual({kind: 'library', id: 'ab12'});
    expect(readNext({next: {kind: 'stream', imdbId: 'tt1', season: 2, episode: 1, title: 'Pilot'}})).toEqual({kind: 'stream', imdbId: 'tt1', season: 2, episode: 1, title: 'Pilot'});
    expect([readNext({next: null}), readNext(null), readNext({next: {kind: 'stream'}})]).toEqual([null, null, null]);
  });
});

describe('choosing episodes', () => {
  const row = (e: number, o: Partial<ChooseRow> = {}): ChooseRow => ({key: `1x${e}`, season: 1, episode: e, title: `Ep ${e}`, libId: `L${e}`, duration: 2700, sizeBytes: GB, st: 'ready', ...o});
  test('where each one stands, and which can be ticked', () => {
    const at = (o: object) => standing({here: false, job: false, wish: false, onServer: false, ...o});
    const all = [at({here: true, onServer: true}), at({job: true, onServer: true}), at({wish: true}), at({onServer: true}), at({})];
    expect(all).toEqual(['saved', 'saving', 'wished', 'ready', 'later']);
    expect(all.map(st => tickable({st}))).toEqual([false, false, false, true, true]);
  });
  test('ticked: the next three that can come and are not seen, from the one to watch', () => {
    const rows = [row(1, {seen: true}), row(2, {st: 'saved'}), row(3), row(4), row(5, {st: 'later', libId: null}), row(6)];
    expect(preTicked(rows, {season: 1, episode: 2})).toEqual({season: 1, keys: ['1x3', '1x4', '1x5']});
    expect(preTicked(rows, {season: 1, episode: 4}).keys).toEqual(['1x4', '1x5', '1x6']);
    expect(preTicked(rows).keys).toEqual(['1x3', '1x4', '1x5']);
  });
  test('the room: the file itself, or what its length comes to', () => {
    expect(bytesAt(row(1), usualTakes('original'))).toBe(GB);
    expect(Math.round(bytesAt(row(1), usualTakes('720')) / 1024 ** 2)).toBe(717); // (2228 kbit/s, 45 minutes)
    expect(bytesAt({duration: 0}, usualTakes('480'), 2700)).toBeGreaterThan(0);
    expect(bytesAt(row(1, {sizeBytes: GB / 4}), usualTakes('720'))).toBe(GB / 4);
    expect(usualSecs([{duration: 0}, {duration: 2600}, {duration: 2700}, {duration: 3000}])).toBe(2700);
  });
  test('a file this phone cannot play takes what its copy takes, however small the file is', () => {
    const made = [{quality: '1080', sizeBytes: 1.2 * GB}, {quality: '720', sizeBytes: 0.6 * GB}];
    const small = row(1, {sizeBytes: GB / 3});
    expect(bytesAt(small, takesOf(made, 'original', 2700)!)).toBeCloseTo(1.2 * GB, -2);
    expect(bytesAt(small, takesOf(made, '720', 2700)!)).toBeCloseTo(0.6 * GB, -2);
    const withFile = [{quality: 'original', sizeBytes: GB / 3, whole: true}, ...made];
    expect([takesOf(withFile, 'original', 2700), takesOf(withFile, '720', 2700)]).toEqual([{own: true, rate: 0}, {own: true, rate: 0}]);
    expect(takesOf([], '720', 2700)).toBeNull();
  });
  test('only as many come ticked as there is room for, and the first one always', () => {
    const three = [row(1), row(2), row(3)];
    const at = (free: number) => fitting(three, r => r.sizeBytes!, free).map(r => r.episode);
    expect([at(10 * GB), at(2.2 * GB), at(0.5 * GB), at(0)]).toEqual([[1, 2, 3], [1, 2], [1], [1, 2, 3]]);
  });
  test('what a line says', () => {
    expect([row(1), row(1, {seen: true}), row(1, {st: 'saved'}), row(1, {st: 'saving', word: '42%'}), row(1, {st: 'later'}), row(1, {st: 'later', aired: false})].map(underName)).toEqual([
      '45 min',
      '45 min · Watched',
      'On this device',
      '42%',
      "Downloads when it's ready",
      "Downloads when it's out",
    ]);
  });
});

describe('a trip', () => {
  const film = (id: string, o: Partial<Item> = {}) => ({id, type: 'movie', title: id, duration: 7200, sizeBytes: 2 * GB, addedAt: 1, ...o} as Item);
  const show = (id: string, n: number) => ({id, type: 'show', title: id, seasons: [{number: 1, episodes: Array.from({length: n}, (_, i) => ({id: `${id}${i + 1}`, season: 1, episode: i + 1, duration: 3600, sizeBytes: GB}))}]} as Item);
  const told = (o: Record<string, Partial<Progress>>) => o as Record<string, Progress>;
  const progress = told({mid: {position: 3600, updatedAt: 9}, a2: {position: 1800, updatedAt: 8}, a1: {finished: true, updatedAt: 7}, old: {finished: true, updatedAt: 1}});
  const rows = wanted({movies: [film('mid'), film('old'), film('new')], progress, going: [{show: show('a', 5), at: 8}], list: [show('b', 6), film('listed'), film('old')], have: id => id === 'a3'});
  test('what is being watched, one of each and round again; then My List; then something new', () => {
    expect(rows.map(r => r.id)).toEqual(['mid', 'a2', 'a4', 'a5', 'b1', 'b2', 'listed', 'new']);
    expect(rows[0]).toMatchObject({secs: 3600, full: 7200}); // (half of it is left)
  });
  test('as much as fills the time and fits', () => {
    expect(plan(rows, 120, Infinity, 'original').rows.map(r => r.id)).toEqual(['mid', 'a2', 'a4']);
    expect(plan(rows, 300, 3.5 * GB, 'original').rows.map(r => r.id)).toEqual(['mid', 'a2']);
    expect(plan(rows, 120, 0, 'original').rows).toEqual([]);
  });
  test('a longer one that brings nothing more is not offered', () => {
    expect(offers(rows, Infinity, 'original').map(o => o.label)).toEqual(['2 hours', '5 hours', 'A week']);
    expect(offers(rows.slice(0, 2), Infinity, 'original').map(o => o.label)).toEqual(['2 hours']);
  });
  test('its names', () => {
    expect(names([{name: 'Silo'}, {name: 'Silo'}, {name: 'Arrival'}])).toBe('Silo and Arrival');
    expect(names(['A', 'B', 'C', 'D'].map(name => ({name})))).toBe('A, B and 2 more');
  });
  test('whom to ask about, and what the server has of My List', () => {
    expect(unknownIds(told({abcdef1: {updatedAt: 1}, abcdef2: {updatedAt: 5}, tt123456: {updatedAt: 9}, abcdef3: {}}), new Set(['abcdef3']))).toEqual(['abcdef2', 'abcdef1']);
    const [a, b] = [film('one', {imdbId: 'tt1'}), film('two')];
    expect(heldOf([{id: 'x', imdbId: 'tt1'}, {id: 'two'}, {id: 'gone'}] as HeroItem[], [a, b])).toEqual([a, b]);
  });
});

test('a size in words', () => {
  expect([fmtSize(0.4 * GB), fmtSize(2.34 * GB), fmtSize(42.4 * GB)]).toEqual(['410 MB', '2.3 GB', '42 GB']);
});
