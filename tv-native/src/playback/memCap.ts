// The buffer of a TV with little memory. It stops growing at a share of the app's memory, and keeps some
// film behind the picture as well: on a very heavy film most of the share would lie behind, so there it
// keeps less behind and more ahead. A film light enough for it keeps more behind, so that ten seconds
// back (and the whole picture before them) is still there and nothing is fetched again.

/** What the player aims to have ahead. */
const AHEAD_TARGET_MS = 50000;
/** What must still fit ahead of a longer back buffer, where the film is half as heavy again as on average. */
const AHEAD_LEAST_MS = 30000;
const HEAVY = 1.5;

type CapTuning = {capHeapPct: number; capBackBufferMs: number; longBackMs: number};
type CapInput = {
  /** what Android gives the app, MB */
  memoryClassMb: number;
  /** the film's average rate: its file size / its length; 0 = unknown */
  bytesPerSec: number;
  /** the back buffer this TV keeps otherwise */
  backBufferMs: number;
};

export const lowRamBuffers = (t: CapTuning, i: CapInput): {heapShare: number; backBufferMs: number; capped: boolean} => {
  const heapShare = Math.max(0.1, Math.min(0.6, (t.capHeapPct || 45) / 100));
  const capBytes = (i.memoryClassMb > 0 ? i.memoryClassMb : 192) * 1048576 * heapShare;
  // the cap holds this film when what the player aims to keep (50 s ahead and
  // the back buffer) weighs more than the cap
  const capped = i.bytesPerSec > 0 && i.bytesPerSec * ((AHEAD_TARGET_MS + i.backBufferMs) / 1000) > capBytes;
  const room = i.bytesPerSec > 0 ? Math.round((capBytes / (i.bytesPerSec * HEAVY)) * 1000) - AHEAD_LEAST_MS : 0;
  const back = capped ? Math.min(i.backBufferMs, Math.max(0, t.capBackBufferMs)) : Math.max(i.backBufferMs, Math.min(room, t.longBackMs));
  return {heapShare, backBufferMs: back, capped};
};
