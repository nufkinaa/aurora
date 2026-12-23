// Streaming round 3: the server's tuning for
// the native player's numbers, and a D-pad tap that seeks at once when that
// part is loaded.
import {applyTuning, TUNING_DEFAULTS} from '../../src/playback/tuning';
import {
  COMMIT_PAUSE_MS,
  scrubAlreadyThere,
  scrubClosed,
  scrubCommitDue,
  scrubCommitTarget,
  scrubHoldStart,
  scrubRelease,
  scrubTap,
  heldSince,
  tapLoaded,
  TAP_STEP_S,
} from '../../src/playback/scrubAccel';

describe('the tuning', () => {
  test('this build: window 1.5 s, fast start on 1 s, an 8 s silent-body limit, the real buffer, taps at once', () => {
    expect(TUNING_DEFAULTS).toMatchObject({seekWindowMs: 1500, fastStartMs: 1000, fastStartRatioPct: 150, bodyTimeoutMs: 8000, realBuffer: true, tapSeekNow: true, bufferCap: true});
  });
  test('the server turns each off (0 / false), or tunes it inside its range', () => {
    const off = applyTuning({seekWindowMs: 0, fastStartMs: 0, bodyTimeoutMs: 0, realBuffer: false, tapSeekNow: false, bufferCap: false});
    expect(off).toMatchObject({seekWindowMs: 0, fastStartMs: 0, bodyTimeoutMs: 0, realBuffer: false, tapSeekNow: false, bufferCap: false});
    expect(applyTuning({seekWindowMs: 800, fastStartMs: 1500, bodyTimeoutMs: 6000})).toMatchObject({seekWindowMs: 800, fastStartMs: 1500, bodyTimeoutMs: 6000});
  });
  test('anything odd keeps this build\'s value', () => {
    const t = applyTuning({seekWindowMs: 9000, fastStartMs: -5, bodyTimeoutMs: 'x', realBuffer: 1, tapSeekNow: 'yes'});
    expect(t).toMatchObject({seekWindowMs: 1500, fastStartMs: 1000, fastStartRatioPct: 150, bodyTimeoutMs: 8000, realBuffer: true, tapSeekNow: true});
  });
  test('an older server (only the round-2 keys) leaves the round-3 numbers on', () => {
    const t = applyTuning({startBufferMs: 2500, rebufferMs: 5000, resumeAtSource: true, resumeOnKey: true, seekSnapMs: 0});
    expect(t).toMatchObject({startBufferMs: 2500, seekWindowMs: 1500, fastStartMs: 1000});
  });
});

describe('a tap seeks at once when that part is loaded', () => {
  const margin = 2.5; // the seek window (1.5 s) and a second
  test('forward, inside the buffer with room to spare', () => {
    expect(tapLoaded(110, 100, 160, margin)).toBe(true);
    expect(tapLoaded(157.5, 100, 160, margin)).toBe(true);
  });
  test('not past the buffered edge less the margin', () => {
    expect(tapLoaded(158, 100, 160, margin)).toBe(false);
    expect(tapLoaded(110, 100, 105, margin)).toBe(false);
  });
  test('backwards as far as the film is still there', () => {
    expect(tapLoaded(90, 100, 160, margin)).toBe(false); // (not said how far)
    expect(tapLoaded(90, 100, 160, margin, 85)).toBe(true);
    expect(tapLoaded(84, 100, 160, margin, 85)).toBe(false);
    expect(tapLoaded(100.2, 100, 160, margin, 85)).toBe(false);
  });
  test('…which is where it was opened, or a whole picture inside what the player keeps', () => {
    expect(heldSince(0, 100, 25)).toBe(85);
    expect(heldSince(95, 100, 25)).toBe(95);
    expect(heldSince(0, 100, 10)).toBe(100); // (ten seconds kept: a tap back is never sure)
  });
  test('nothing known: no', () => {
    expect(tapLoaded(NaN, 100, 160, margin)).toBe(false);
    expect(tapLoaded(110, 100, NaN, margin)).toBe(false);
  });
  test('the session after taps that sought: its commit has nothing to do while the marker is still there', () => {
    const c = (now: number) => ({now, position: 100, duration: 3000});
    let s = scrubTap(scrubClosed(), 1, c(0));
    s = {...s, sought: s.target}; // the player sought at once
    expect(scrubCommitDue(s, COMMIT_PAUSE_MS)).toBe(true);
    expect(scrubAlreadyThere(s, scrubCommitTarget(s, COMMIT_PAUSE_MS) as number)).toBe(true);
    // a second tap moved it: the commit seeks
    s = scrubTap(s, 1, c(200));
    expect(s.target).toBe(100 + 2 * TAP_STEP_S);
    expect(s.sought).toBe(110); // (the field survives the session's steps)
    expect(scrubAlreadyThere(s, scrubCommitTarget(s, 200 + COMMIT_PAUSE_MS) as number)).toBe(false);
  });
  test('a hold is as before: no seek until its release and the pause', () => {
    const c = (now: number) => ({now, position: 100, duration: 3000});
    let s = scrubHoldStart(scrubClosed(), 1, c(0));
    expect(s.sought).toBeUndefined();
    s = scrubRelease(s, 1500);
    expect(scrubCommitDue(s, 1500 + COMMIT_PAUSE_MS - 1)).toBe(false);
    expect(scrubCommitDue(s, 1500 + COMMIT_PAUSE_MS)).toBe(true);
    expect(scrubAlreadyThere(s, scrubCommitTarget(s, 1500 + COMMIT_PAUSE_MS) as number)).toBe(false);
  });
});
