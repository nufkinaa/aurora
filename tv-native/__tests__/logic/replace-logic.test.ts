// "Problem with this copy? → Get another version" on the TV: the words and
// the small decisions (src/replaceLogic.ts), against the server's contract
// (src/media/replace.js, src/media/badreleases.js).
declare const __dirname: string;
import {
  REASONS,
  reasonsOf,
  replaceFace,
  replaceJobLine,
  replaceOffered,
  replaceReasonText,
  replaceAsksFirst,
  replaceRowText,
  replaceStatusText,
  replaceWho,
  sourcesError,
  addHeard,
  asksForNote,
  copyNote,
  copyReport,
  voiceNoteWords,
} from '../../src/replaceLogic';
import {VOICE_IDLE} from '../../src/voiceLogic';

const fs = require('fs');
const path = require('path');

test("the reasons' ids are the ones the server takes", () => {
  const src: string = fs.readFileSync(path.join(__dirname, '../../../src/media/badreleases.js'), 'utf8');
  const block = src.slice(src.indexOf('const REASONS = ['), src.indexOf('];', src.indexOf('const REASONS = [')));
  expect(REASONS.map(r => r.id)).toEqual([...block.matchAll(/\{ id: "([a-z]+)"/g)].map(m => m[1]));
});

test("a replacement's status line: the website's words, state by state", () => {
  expect(replaceStatusText({status: 'pending'})).toBe('Waiting for approval');
  expect(replaceStatusText({status: 'approved'})).toBe('Queued to download');
  expect(replaceStatusText({status: 'downloading', progress: 0})).toBe('Starting download…');
  expect(replaceStatusText({status: 'downloading'})).toBe('Starting download…');
  expect(replaceStatusText({status: 'downloading', progress: 0.454})).toBe('Downloading · 45%');
  expect(replaceStatusText({status: 'downloading', progress: 0.9, phase: 'copying'})).toBe('Almost there…');
  // finished and held back: says so, whatever the status
  expect(replaceStatusText({status: 'downloading', progress: 1, waiting: true})).toBe('Ready — it takes over once nobody is playing this copy.');
  expect(replaceStatusText({status: 'done'})).toBe('The new version is in.');
  expect(replaceStatusText({status: 'error'})).toBe('The download failed — your copy stays as it was.');
  expect(replaceStatusText({status: 'canceled'})).toBe('Cancelled — your copy stays as it was.');
  expect(replaceStatusText({status: 'declined'})).toBe('Cancelled — your copy stays as it was.');
  expect(replaceStatusText({status: 'something-new'})).toBe('');
  expect(replaceStatusText(null)).toBe('');
});

test('the reason line, and who may cancel', () => {
  expect(replaceReasonText({reasonLabel: 'Burned-in subtitles'})).toBe('Reason: Burned-in subtitles');
  expect(replaceReasonText({})).toBe('');
  expect(replaceWho({mine: true, by: 'Dor'})).toEqual({cancel: true, line: null});
  expect(replaceWho({mine: false, by: 'Dor'})).toEqual({cancel: false, line: 'Asked for by Dor'});
  expect(replaceWho({mine: false, by: '  '})).toEqual({cancel: false, line: null});
  expect(replaceWho(null)).toEqual({cancel: false, line: null});
});

test('which face the sheet shows', () => {
  // before the server answers: the reasons (focus lands on the first at once)
  expect(replaceFace(null)).toBe('reasons');
  // how the last try ended comes before the reasons, until it was answered
  const last = {status: 'canceled', line: 'You cancelled it — your copy stays as it was.'};
  expect(replaceFace({can: true, active: null, last})).toBe('ended');
  expect(replaceFace({can: true, active: null, last}, true)).toBe('reasons');
  expect(replaceFace({can: false, active: null, last})).toBe('refused');
  expect(replaceFace({can: false, active: {status: 'downloading'}, last})).toBe('active');
  expect(replaceFace({can: true, active: null})).toBe('reasons');
  expect(replaceFace({can: false, why: "A kids profile can't replace a copy.", code: 'kids', active: null})).toBe('refused');
  // one on its way wins over "can't" (the server says can:false, code busy, then)
  expect(replaceFace({can: false, code: 'busy', active: {status: 'downloading'}})).toBe('active');
});

test("the server's reasons when it sent them, else the five", () => {
  expect(reasonsOf(null)).toBe(REASONS);
  expect(reasonsOf({reasons: []})).toBe(REASONS);
  expect(reasonsOf({reasons: [{id: 'x', label: 'X'}]})).toEqual([{id: 'x', label: 'X'}]);
  expect(reasonsOf({reasons: [null as never, {id: 'y', label: 'Y'}]})).toEqual([{id: 'y', label: 'Y'}]);
});

test('a source row: quality, size, seeders, release; ★ BEST; Reported here', () => {
  const r = replaceRowText({quality: '1080p', sizeString: '2.1 GB', seeders: 45, release: 'Film.2020.1080p.BluRay', recommended: true});
  expect(r).toEqual({quality: '1080p', name: 'Film.2020.1080p.BluRay', meta: '1080p · 2.1 GB · 45 seeders', best: '★ BEST', warn: null, early: null, tags: []});
  const bad = replaceRowText({quality: '720p', sizeBytes: 900 * 1024 ** 2, seeders: 1, release: 'Film.HC', badHere: {reason: 'burned', label: 'Burned-in subtitles'}, cam: true, dubbed: true});
  expect(bad.meta).toBe('720p · 900 MB · 1 seeder');
  expect(bad.best).toBeNull();
  expect(bad.warn).toBe('Reported here: Burned-in subtitles');
  expect(bad.tags).toEqual(['Cam', 'Dub']);
  // the server's marks for what kind of copy it is (releasekind.js): its badge as a tag, its words as a line
  const ts = replaceRowText({quality: '1080p', release: 'Film.2026.HDTS.x264', cam: true, prerelease: 'telesync', badge: 'TS', warning: 'TS — recorded in a cinema', recommended: true});
  expect(ts.tags).toEqual(['TS']);
  expect(ts.early).toBe('TS — recorded in a cinema');
  expect(ts.best).toBeNull(); // never ★ on a pre-release copy, whatever an old server said
  expect(replaceAsksFirst({cam: true})).toBe(true);
  expect(replaceAsksFirst({hardsub: true})).toBe(false);
  expect(replaceAsksFirst({})).toBe(false);
  const hs = {quality: '1080p', release: 'Film.2020.KORSUB.1080p', hardsub: true, badge: 'BURNED-IN SUBS', warning: 'Subtitles burned into the picture', recommended: true};
  expect(replaceRowText(hs).tags).toEqual(['BURNED-IN SUBS']);
  expect(replaceRowText(hs).early).toBe('Subtitles burned into the picture');
  expect(replaceRowText(hs).best).toBe('★ BEST');
  // replacing a copy BECAUSE of burned-in subtitles: another such copy is never the ★
  expect(replaceRowText(hs, 'burned').best).toBeNull();
  expect(replaceRowText(hs, 'picture').best).toBe('★ BEST');
  // nothing known: still a row
  expect(replaceRowText({}).quality).toBe('SD');
  expect(replaceRowText({filename: 'film.mkv'}).name).toBe('film.mkv');
});

test("the source list's failure: the server's words, else the fallback", () => {
  expect(sourcesError(new Error('Torrent sources are off on this server.'))).toBe('Torrent sources are off on this server.');
  expect(sourcesError(new Error('502 /api/replace/abc/sources'))).toBe("Couldn't reach the source provider.");
  expect(sourcesError(null)).toBe("Couldn't reach the source provider.");
  expect(sourcesError(new Error(''))).toBe("Couldn't reach the source provider.");
});

test('offered on a library copy only — never a torrent stream, never a title not on disk', () => {
  expect(replaceOffered({libraryId: 'a1b2c3'})).toBe(true);
  expect(replaceOffered({libraryId: 'a1b2c3', isTorrent: true})).toBe(false);
  expect(replaceOffered({libraryId: 'torrent|abc|0'})).toBe(false);
  expect(replaceOffered({libraryId: null})).toBe(false);
  expect(replaceOffered({libraryId: undefined})).toBe(false);
});

test("hidden for a kids profile and while torrents are off (the website's canOfferReplace)", () => {
  expect(replaceOffered({libraryId: 'a1b2c3', kids: {maxAge: 12}})).toBe(false);
  expect(replaceOffered({libraryId: 'a1b2c3', kids: null})).toBe(true);
  expect(replaceOffered({libraryId: 'a1b2c3', kids: undefined, torrentsOff: false})).toBe(true);
  expect(replaceOffered({libraryId: 'a1b2c3', torrentsOff: true})).toBe(false);
  // all three places pass the gate (the profile's kids, the server's torrents switch)
  const read = (p: string): string => fs.readFileSync(path.join(__dirname, '../../src', p), 'utf8');
  const detail = read('screens/Detail.tsx');
  expect(detail).toContain('replaceOffered({libraryId: ownedMovieId, ...replaceGate})');
  expect(detail).toContain('replaceOffered({libraryId: ep.epId, ...replaceGateRef.current})');
  expect(detail).toContain('const replaceGate = {kids: me?.kids, torrentsOff};');
  expect(read('playback/parts/asks.ts')).toContain('isTorrent: p.isTorrent, kids: me?.kids, torrentsOff: off})');
});

test('My downloads: a replacement held back says so instead of its phase', () => {
  expect(replaceJobLine({status: 'downloading', replaceWait: true})).toBe('Ready — waiting for nobody to be playing the old copy');
  expect(replaceJobLine({status: 'downloading', replaceWait: false})).toBeNull();
  expect(replaceJobLine({status: 'downloading'})).toBeNull();
  // over (landed, failed, cancelled): its own line again
  expect(replaceJobLine({status: 'done', replaceWait: true})).toBeNull();
  expect(replaceJobLine({status: 'canceled', replaceWait: true})).toBeNull();
});

// ---- "Other": the person's words first (Jesse's report, 2026-11-08) ----
test('only Other asks for words; the five reasons are otherwise unchanged', () => {
  expect(REASONS.filter(r => asksForNote(r.id)).map(r => r.id)).toEqual(['other']);
  expect(asksForNote(null)).toBe(false);
});

test('the note: line breaks folded, cut at 300; heard words added after what is typed', () => {
  expect(copyNote('a\nb\tc')).toBe('a b c');
  expect(Array.from(copyNote('é'.repeat(400)))).toHaveLength(300);
  expect(addHeard('', '  the sound is late ')).toBe('the sound is late');
  expect(addHeard('Picture is fine. ', 'the sound is late')).toBe('Picture is fine. the sound is late');
  expect(addHeard('kept', '   ')).toBe('kept');
});

test("the report's text: the server's first line for a copy, then that nothing was asked for", () => {
  expect(copyReport({reasonLabel: 'Other', note: '  Freezes\n at 20 min '})).toBe('Problem with this copy: Other — Freezes at 20 min\nNo other version asked for — the copy stays.');
  // (that the server's line for a replacement starts the same way: test/save-watch-parity.test.js)
});

test("the microphone's word and line", () => {
  expect(voiceNoteWords(VOICE_IDLE)).toEqual({label: 'Say it', line: ''});
  expect(voiceNoteWords({...VOICE_IDLE, phase: 'listening'})).toEqual({label: 'Stop', line: 'Listening… say what is wrong'});
  expect(voiceNoteWords({...VOICE_IDLE, phase: 'listening', interim: 'it freezes'})).toEqual({label: 'Stop', line: '“it freezes”'});
  expect(voiceNoteWords({...VOICE_IDLE, phase: 'error', error: 'cancelled'})).toEqual({label: 'Say it', line: ''});
  expect(voiceNoteWords({...VOICE_IDLE, phase: 'error', error: 'no-speech'}).line).toMatch(/Didn't hear anything/);
});

describe('the copy Aurora takes by itself', () => {
  const {bestOther} = require('../../src/replaceLogic');
  const s = (name: string, more = {}) => ({release: name, ...more});
  test("the server's first choice, unless it has the trouble that was named", () => {
    expect(bestOther([s('a'), s('b', {recommended: true})], 'sound').release).toBe('b');
    expect(bestOther([s('a'), s('b', {recommended: true, hardsub: true})], 'burned').release).toBe('a');
  });
  test('never one that was tried, was bad here, is a cinema recording, dubbed or in another language', () => {
    const none = [s('t', {tried: {status: 'error'}}), s('b', {badHere: {label: 'x'}}), s('c', {cam: true}), s('d', {dubbed: true}), s('l', {langFit: 'other'})];
    expect(bestOther(none, 'language')).toBeNull();
  });
});
