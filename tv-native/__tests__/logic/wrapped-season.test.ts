// Wrapped season (src/wrappedSeason.ts): the Home shortcut on the TV and the phone goes at
// midnight between 2026 and 2027 in Israel — one moment, kept in one place, read by both.
import {WRAPPED_SHORTCUT_ENDS, wrappedShortcutLeft, wrappedShortcutOn} from '../../src/wrappedSeason';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const fs = require('fs');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const path = require('path');

test('the end is 2027-01-01 00:00 in Asia/Jerusalem', () => {
  expect(WRAPPED_SHORTCUT_ENDS).toBe('2026-12-31T22:00:00Z');
  const end = new Date(WRAPPED_SHORTCUT_ENDS);
  const inIsrael = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23'}).format(end);
  expect(inIsrael).toBe('01/01/2027, 00:00:00');
});

test('shown until the last second of 2026 there, gone from the first of 2027', () => {
  const end = Date.parse(WRAPPED_SHORTCUT_ENDS);
  expect(wrappedShortcutOn(Date.parse('2026-12-02T20:00:00Z'))).toBe(true);
  expect(wrappedShortcutOn(end - 1)).toBe(true);
  expect(wrappedShortcutOn(end)).toBe(false);
  expect(wrappedShortcutOn(end + 1)).toBe(false);
  expect(wrappedShortcutOn(Date.parse('2027-06-01T00:00:00Z'))).toBe(false);
  expect(wrappedShortcutOn(NaN)).toBe(false);
  expect(wrappedShortcutLeft(end - 5000)).toBe(5000);
  expect(wrappedShortcutLeft(end + 5000)).toBe(0);
});

test('both Homes read it from the one place, and neither writes the date itself', () => {
  const src = (rel: string) => fs.readFileSync(path.join(__dirname, '../../src', rel), 'utf8') as string;
  for (const rel of ['screens/Home.tsx', 'phone/screens/Home.tsx']) {
    const s = src(rel);
    expect([rel, /useWrappedShortcut\(\)/.test(s)]).toEqual([rel, true]);
    expect([rel, /from '(\.\.\/)+wrappedSeason'/.test(s)]).toEqual([rel, true]);
  }
  for (const rel of ['screens/Home.tsx', 'phone/screens/Home.tsx', 'phone/play/WrappedStrip.tsx']) {
    expect([rel, /2026-12-31|2027-01-01T|Date\.parse\(/.test(src(rel))]).toEqual([rel, false]);
  }
});
