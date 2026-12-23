// The gate that keeps a double press from opening a page twice: short, and it never stays shut because the
// clock was put back (a phone that sets its time after it was started, a time zone, somebody's hand).
import {canNavigate, navReady, navWait} from '../../src/navLock';

let now = 1_000_000;
beforeEach(() => jest.spyOn(Date, 'now').mockImplementation(() => now));
afterEach(() => jest.restoreAllMocks());

test('two presses in a row are one; a third of a second later the next one counts', () => {
  expect([navReady(), navReady(), navWait()]).toEqual([true, false, 350]);
  now += 349;
  expect(navReady()).toBe(false);
  now += 1;
  expect(navReady()).toBe(true);
});

test('a clock that is put back an hour does not lock the app for an hour', () => {
  now += 10_000;
  expect(navReady()).toBe(true);
  now -= 3_600_000;
  expect(navWait()).toBe(0);
  expect(canNavigate({isFocused: () => true})).toBe(true);
});
