// The low-RAM TV's buffer under its memory cap (streaming round 3).
//
// A 2 GB TV's player stops filling its buffer at a share of the app's heap
// class (react-native-video's maxHeapAllocationPercent; the Mi TV: 45 % of
// 256 MB = 115 MB). Behind the playhead it also keeps a back buffer (10 s on a
// low-RAM TV). On a normal film neither matters: 4.4 Mbit/s HEVC fills 120 s
// in ~66 MB. On a 40 Mbit/s film the cap is what decides: at 30 % it held only
// ~5.8 s ahead (10 s behind already weigh ~50 MB), at 45 % ~13.8 s. Two levers,
// both from the server's tuning: the cap's share of the heap (capHeapPct), and a shorter back buffer
// for a film the cap will hold (capBackBufferMs) — so more of the cap is film
// ahead. A film the cap never reaches keeps exactly the buffers it had.
//
// PURE: Player.tsx's bufferConfigFor reads it; the logic tests drive it.

/** The minimum buffer the player aims for ahead (BUFFER_CONFIG.minBufferMs). */
export const AHEAD_TARGET_MS = 50000;

export type CapTuning = {capHeapPct: number; capBackBufferMs: number};
export type CapInput = {
  /** the app's heap class, MB (ActivityManager.getMemoryClass) */
  memoryClassMb: number;
  /** the film's average rate: its file size / its length; 0 = unknown */
  bytesPerSec: number;
  /** the back buffer this TV keeps otherwise */
  backBufferMs: number;
};

/** The cap's share of the heap, and the back buffer, for one film on a low-RAM TV. */
export const lowRamBuffers = (t: CapTuning, i: CapInput): {heapShare: number; backBufferMs: number; capped: boolean} => {
  const heapShare = Math.max(0.1, Math.min(0.6, (t.capHeapPct || 45) / 100));
  const capBytes = (i.memoryClassMb > 0 ? i.memoryClassMb : 192) * 1048576 * heapShare;
  // the cap holds this film when what the player aims to keep (50 s ahead and
  // the back buffer) weighs more than the cap
  const capped = i.bytesPerSec > 0 && i.bytesPerSec * ((AHEAD_TARGET_MS + i.backBufferMs) / 1000) > capBytes;
  const back = capped ? Math.min(i.backBufferMs, Math.max(0, t.capBackBufferMs)) : i.backBufferMs;
  return {heapShare, backBufferMs: back, capped};
};
