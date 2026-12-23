// The Hebrew track the server translates by AI, arriving while the film plays, and when the way back
// from a matched timing is offered (playback/resync.ts, subTracks.ts).
import {bestTrackIndex, langOf} from '../../src/lang';
import {autoPick, buildTracks, followPick, PickPrefs} from '../../src/playback/subTracks';
import {
  aiPending,
  mergeSubInfo,
  ORIGINAL_TIMING,
  resyncMode,
  SubTiming,
  undoable,
} from '../../src/playback/resync';

const P = (o: Partial<PickPrefs> = {}): PickPrefs => ({
  subsDefault: true,
  subLang: 'he',
  lastSubSet: false,
  lastSubLang: null,
  lastSubLabel: null,
  lastSubProfile: null,
  ...o,
});

describe('Not in time?', () => {
  const own = (timing: SubTiming | null | undefined) => undoable('audio', {url: '/stream/subtitle/en', timing});
  test('a library track is matched to the sound; a stream’s, or a file of this device, is loaded again', () => {
    expect(resyncMode({isTorrent: false, url: '/stream/subtitle/abc'})).toBe('audio');
    expect(resyncMode({isTorrent: true, url: '/stream/torrent/x/0/sub'})).toBe('reload');
    expect(resyncMode({isTorrent: false, url: 'file:///sdcard/x.srt'})).toBe('reload');
  });
  test('the file’s own timing is offered when the track is served moved — by a Fix timing or by the server’s own check', () => {
    expect(own({verdict: 'moved', by: 'audio', resync: true})).toBe(true);
    expect(own({verdict: 'moved', by: 'audio'})).toBe(true); // the background, sure of it
    expect(own({verdict: 'parts', by: 'audio'})).toBe(true);
    expect(own({verdict: 'moved', by: 'track'})).toBe(true);
    for (const v of ['in-time', 'unmatched', 'original']) expect(own({verdict: v})).toBe(false);
    expect(own(null)).toBe(false);
    expect(own(undefined)).toBe(false);
    expect(undoable('reload', {url: '/stream/torrent/x/0/sub', timing: {verdict: 'moved'}})).toBe(false);
  });
  test('one inside the film: the server’s own check leaves it as it is, a Fix timing moves it', () => {
    const inside = (timing: SubTiming) => undoable('audio', {url: '/stream/embedded/f1/0', timing});
    expect(inside({verdict: 'moved', by: 'audio', words: 'Moved 1.0 s later'})).toBe(false);
    expect(inside({verdict: 'parts', by: 'audio'})).toBe(false);
    expect(inside({verdict: 'moved', by: 'audio', resync: true})).toBe(true);
  });
  test('after the way back the track reads as the original, and the row goes away', () => {
    expect(ORIGINAL_TIMING.verdict).toBe('original');
    expect(own(ORIGINAL_TIMING)).toBe(false);
  });
});

describe('the Hebrew track translated with AI', () => {
  const english = {label: 'English', url: '/stream/subtitle/en', lang: 'en'};
  const ai = {label: 'עברית (AI)', url: '/stream/subtitle/ai', lang: 'he', ai: true};

  test('the fetch’s answer: said only while one is being translated and there is nothing else', () => {
    expect(aiPending({tracks: [], ai: 'translating'})).toBeTruthy();
    expect(aiPending({tracks: [], ai: 'queued'})).toBeTruthy();
    expect(aiPending({tracks: []})).toBeNull();
    expect(aiPending({tracks: [english], ai: 'translating'})).toBeNull();
    expect(aiPending(null)).toBeNull();
  });
  test('its name is the server’s, the same everywhere, and it IS Hebrew to the auto pick', () => {
    const tracks = buildTracks([english, ai]);
    expect(tracks.map(t => t.label)).toEqual(['English', 'עברית (AI)']);
    expect(langOf(ai)).toBe('he');
    // (an older server without the lang tag: the label alone says Hebrew)
    expect(langOf({label: 'עברית (AI)'})).toBe('he');
  });
  test('it arrives mid-film (subtitle_sync): added at the end, the menu keys unchanged, and the waiting pick switches it on', () => {
    const before = [english];
    const p0 = autoPick(buildTracks(before), P(), 'me');
    // nothing in Hebrew yet: the first track, waiting for Hebrew
    expect(p0.index).toBe(0);
    expect(p0.upgradeTo).toBe('he');
    const merged = mergeSubInfo(before, [english, ai]);
    expect(merged.map(t => t.url)).toEqual(['/stream/subtitle/en', '/stream/subtitle/ai']);
    const tracks = buildTracks(merged);
    expect(tracks[0].key).toBe('English');
    const p1 = autoPick(tracks, P(), 'me');
    expect(tracks[p1.index].label).toBe('עברית (AI)');
    const step = followPick({first: false, cur: 'English', curUsable: true, pickKey: tracks[p1.index].key});
    expect(step).toEqual({change: true, key: 'עברית (AI)', announce: true});
  });
  test('a remembered pick of another language, or "off", is not overruled by it', () => {
    const tracks = buildTracks([english, ai]);
    expect(autoPick(tracks, P(), 'me', 'en').index).toBe(0);
    expect(autoPick(tracks, P(), 'me', 'off').index).toBe(-1);
  });
  test('a person’s Hebrew file listed before it is the one picked (the server lists the AI track after them)', () => {
    const he = {label: 'Hebrew', url: '/stream/subtitle/he', lang: 'he'};
    expect(bestTrackIndex([english, he, ai], 'he')).toBe(1);
  });
});
