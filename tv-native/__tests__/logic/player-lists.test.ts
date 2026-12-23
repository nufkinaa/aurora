// What the player's panels list, and when an intro is skipped by itself.
import {delayWords, langLines} from '../../src/playback/langLines';
import {buildTracks} from '../../src/playback/subTracks';
import {afterSkip, skipsAlone, withoutShow, withShow} from '../../src/playback/skipRules';

const sub = (label: string, lang: string, o: object = {}) => ({label, lang, url: `/stream/subtitle/${label}`, ...o});

describe('one line for each language', () => {
  const tracks = buildTracks([sub('English SDH', 'en', {sdh: true}), sub('English', 'en'), sub('French', 'fr'), sub('German', 'de'), sub('Spanish', 'es'), sub('Hebrew', 'he')] as never);
  test('the wanted one first, then the one that is on, then the house’s; the rest wait behind a word', () => {
    const l = langLines(tracks, {wanted: 'he', on: tracks[3].key});
    expect(l.near.map(x => x.name)).toEqual(['Hebrew', 'German', 'English']);
    expect(l.far.map(x => x.name).sort()).toEqual(['French', 'Spanish']);
  });
  test('the best file of a language stands first in its line', () => {
    const en = langLines(tracks, {wanted: 'en'}).near[0];
    expect(en.tracks.map(t => t.label)[0]).toBe('English');
    expect(en.tracks).toHaveLength(2);
  });
  test('of two alike, the one that is timed for this very file, in every language', () => {
    const two = (lang: string, name: string) => buildTracks([sub(name, lang), sub(`${name} 2`, lang, {star: true}), sub(`${name} Forced`, lang, {forced: true, star: true})] as never);
    for (const t of [two('fr', 'French'), two('he', 'Hebrew')]) {
      expect(langLines(t, {}).near[0].tracks.map(x => x.key)).toEqual([t[1].key, t[0].key, t[2].key]);
    }
  });
  test('few languages: all of them', () => {
    expect(langLines(tracks.slice(0, 4), {}).far).toEqual([]);
  });
  test('the shift in words', () => {
    expect(delayWords(0)).toBe('As it came');
    expect(delayWords(-1.5)).toBe('1.5 s earlier');
    expect(delayWords(0.5)).toBe('0.5 s later');
  });
});

describe('skipping an intro by itself', () => {
  const o = {kind: 'intro' as const, wanted: true, episode: 4, together: false, done: false, beforeSeenAt: 0, now: 1e12};
  test('only when wanted, never the first episode, never twice, never together', () => {
    expect(skipsAlone(o)).toBe(true);
    expect(skipsAlone({...o, wanted: false})).toBe(false);
    expect(skipsAlone({...o, episode: 1})).toBe(false);
    expect(skipsAlone({...o, done: true})).toBe(false);
    expect(skipsAlone({...o, together: true})).toBe(false);
  });
  test('a recap only when what it repeats was seen this week', () => {
    const day = 86400000;
    expect(skipsAlone({...o, kind: 'recap'})).toBe(false);
    expect(skipsAlone({...o, kind: 'recap', beforeSeenAt: o.now - 2 * day})).toBe(true);
    expect(skipsAlone({...o, kind: 'recap', beforeSeenAt: o.now - 9 * day})).toBe(false);
  });
  test('asked after two episodes of one show in a row, once', () => {
    const one = afterSkip(null, 'show', 'e1');
    expect(one.ask).toBe(false);
    expect(afterSkip(one.run, 'show', 'e1').ask).toBe(false);
    const two = afterSkip(one.run, 'show', 'e2');
    expect(two.ask).toBe(true);
    expect(afterSkip(two.run, 'show', 'e3').ask).toBe(false);
    expect(afterSkip(one.run, 'other', 'x1').ask).toBe(false);
  });
  test('the list of shows', () => {
    expect(withShow(['a', 'b'], 'b')).toEqual(['b', 'a']);
    expect(withoutShow(['a', 'b'], 'b')).toEqual(['a']);
    expect(withoutShow(undefined, 'b')).toEqual([]);
  });
});
