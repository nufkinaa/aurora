// Settings' own small rules: one choice for the sound, the second subtitle language, when something was watched.
import {soundOf, soundPrefs, SOUNDS} from '../../src/audioFx';
import {readPerson} from '../../src/personPrefs';
import {sinceWords} from '../../src/when';

test('how a film sounds: one choice over the two switches', () => {
  for (const s of SOUNDS) expect(soundOf(soundPrefs(s.id))).toBe(s.id);
  // both on (from before it was one choice): the quieter one
  expect(soundOf({nightMode: true, dialogueBoost: true})).toBe('night');
});

test('the language after the first is one of the three, or none', () => {
  expect(readPerson({subLang2: 'en', skipIntros: true, tasteAsked: true})).toEqual({subLang2: 'en', skipIntros: true, tasteAsked: true});
  expect(readPerson({subLang2: 'any'})).toEqual({});
});

test('when it was watched', () => {
  const now = new Date(2026, 11, 22, 12).getTime();
  const ago = (days: number) => now - days * 86400000;
  expect(sinceWords(now - 60000, now)).toBe('just now');
  expect(sinceWords(now - 3 * 3600000, now)).toBe('today');
  expect(sinceWords(ago(1), now)).toBe('yesterday');
  expect(sinceWords(ago(3), now)).toBe('on Saturday');
  expect(sinceWords(ago(9), now)).toBe('last week');
  expect(sinceWords(ago(21), now)).toBe('3 weeks ago');
  expect(sinceWords(ago(90), now)).toBe('in September 2026');
});
