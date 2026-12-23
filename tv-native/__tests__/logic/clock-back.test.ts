// The TV's clock is put back while the app is open (it had guessed after a power cut, and found the time on the
// net): src/navLock.ts and src/settle.ts go on as before.
import {canNavigate, navWait} from '../../src/navLock';
import {isSettled, noteMove, whenSettled} from '../../src/settle';

const page = {isFocused: () => true};
beforeEach(() => jest.useFakeTimers({now: new Date('2026-12-23T12:00:00Z')}));
afterEach(() => jest.useRealTimers());

test('a page opens on the next press, and not once the clock has caught up', () => {
  expect(canNavigate(page)).toBe(true);
  expect(canNavigate(page)).toBe(false); // (the same press twice)
  jest.setSystemTime(new Date('2026-12-23T11:00:00Z'));
  jest.advanceTimersByTime(1000);
  expect(navWait()).toBe(0);
  expect(canNavigate(page)).toBe(true);
});

test('what waits for the remote to rest is still done', () => {
  noteMove();
  jest.setSystemTime(new Date('2026-12-23T10:00:00Z'));
  const done = jest.fn();
  whenSettled(done, 300);
  jest.advanceTimersByTime(1000);
  expect(done).toHaveBeenCalledTimes(1);
  expect(isSettled()).toBe(true);
});
