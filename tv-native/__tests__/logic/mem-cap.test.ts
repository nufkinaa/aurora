// The low-RAM TV's buffer under its memory cap (src/playback/memCap.ts; streaming round 3).
import {lowRamBuffers} from '../../src/playback/memCap';
import {applyTuning, TUNING_DEFAULTS} from '../../src/playback/tuning';

const MI_TV = {memoryClassMb: 256, backBufferMs: 10000};
const longBackMs = 25000;
const mbit = (m: number) => (m * 1e6) / 8; // bytes per second

describe('the cap on a low-RAM TV', () => {
  test('a normal film is never held, and ten seconds back of it stays loaded', () => {
    const t = {capHeapPct: 45, capBackBufferMs: 5000, longBackMs};
    for (const rate of [2.5, 4.4, 8, 11]) {
      const r = lowRamBuffers(t, {...MI_TV, bytesPerSec: mbit(rate)});
      expect(r.capped).toBe(false);
      expect(r.backBufferMs).toBe(25000);
    }
    // a heavier one keeps what fits behind half a minute ahead, never less than before
    expect(lowRamBuffers(t, {...MI_TV, bytesPerSec: mbit(12.5)}).backBufferMs).toBeGreaterThan(18000);
    expect(lowRamBuffers(t, {...MI_TV, bytesPerSec: mbit(12.5)}).backBufferMs).toBeLessThan(25000);
    expect(lowRamBuffers(t, {...MI_TV, bytesPerSec: mbit(16)}).backBufferMs).toBeLessThan(11000);
    expect(lowRamBuffers(t, {...MI_TV, bytesPerSec: 0}).backBufferMs).toBe(10000);
  });
  test('a 40 Mbit/s film is held: its back buffer is the tuned one', () => {
    const r = lowRamBuffers({capHeapPct: 30, capBackBufferMs: 5000, longBackMs}, {...MI_TV, bytesPerSec: mbit(40)});
    expect(r.capped).toBe(true);
    expect(r.backBufferMs).toBe(5000);
    expect(r.heapShare).toBeCloseTo(0.3);
  });
  test('the share of the heap is tuned, within 10..60 %', () => {
    expect(lowRamBuffers({capHeapPct: 45, capBackBufferMs: 10000, longBackMs}, {...MI_TV, bytesPerSec: 0}).heapShare).toBeCloseTo(0.45);
    expect(lowRamBuffers({capHeapPct: 90, capBackBufferMs: 10000, longBackMs}, {...MI_TV, bytesPerSec: 0}).heapShare).toBeCloseTo(0.6);
  });
  test('the back buffer is never made LONGER than the TV keeps; an unknown rate is never held', () => {
    expect(lowRamBuffers({capHeapPct: 30, capBackBufferMs: 30000, longBackMs}, {...MI_TV, bytesPerSec: mbit(40)}).backBufferMs).toBe(10000);
    expect(lowRamBuffers({capHeapPct: 30, capBackBufferMs: 0, longBackMs}, {...MI_TV, bytesPerSec: 0}).capped).toBe(false);
  });
  test('a smaller heap class holds sooner', () => {
    expect(lowRamBuffers({capHeapPct: 30, capBackBufferMs: 5000, longBackMs}, {memoryClassMb: 128, backBufferMs: 10000, bytesPerSec: mbit(8)}).capped).toBe(true);
  });
  test('the tuning keys and their ranges', () => {
    expect(TUNING_DEFAULTS).toMatchObject({capHeapPct: 45, capBackBufferMs: 10000});
    expect(applyTuning({capHeapPct: 45, capBackBufferMs: 5000})).toMatchObject({capHeapPct: 45, capBackBufferMs: 5000});
    expect(applyTuning({capHeapPct: 80, capBackBufferMs: -1})).toMatchObject({capHeapPct: 45, capBackBufferMs: 10000});
  });
});
