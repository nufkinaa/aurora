// A resume lands on a keyframe near its point: the player seeks exactly, and decodes every frame since
// the keyframe before it unseen, a tenth of a second for each second of film. Inside the leeway of "a
// few seconds before where you stopped" any second is as good as another; nothing unseen is skipped. A
// seek lands where it was sent, unless the server's tuning says otherwise.

/** A resume may land this much before its point… */
export const RESUME_BACK_S = 4;
/** …or this much after it (the point is 4 s before the saved second: still short of it). */
export const RESUME_FWD_S = 3.5;
/** The start waits this long for the list, at most. */
export const KEYS_WAIT_MS = 400;

/** The server's answer as ascending times, or null. */
export const readKeys = (answer: unknown): number[] | null => {
  if (!answer || typeof answer !== 'object') return null;
  const a = answer as {v?: unknown; keys?: unknown};
  if (Number(a.v) !== 1 || !Array.isArray(a.keys) || a.keys.length < 2) return null;
  const out: number[] = [];
  for (const k of a.keys) {
    if (typeof k !== 'number' || !isFinite(k) || k < 0) return null;
    if (out.length && k <= out[out.length - 1]) return null; // must ascend
    out.push(k);
  }
  return out;
};

/** The keyframe closest to `t` within [t - back, t + fwd], the earlier one on a tie; null for none. */
export const nearestKey = (keys: number[] | null, t: number, back: number, fwd: number): number | null => {
  if (!keys || !keys.length || !isFinite(t)) return null;
  // first key >= t - back (binary search)
  let lo = 0;
  let hi = keys.length;
  const from = t - back;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid] < from) lo = mid + 1;
    else hi = mid;
  }
  let best: number | null = null;
  for (let i = lo; i < keys.length && keys[i] <= t + fwd; i++) {
    if (best == null || Math.abs(keys[i] - t) < Math.abs(best - t)) best = keys[i];
  }
  return best;
};

export const resumeOnKey = (at: number, keys: number[] | null): number => {
  if (!(at > 0)) return at;
  const k = nearestKey(keys, at, RESUME_BACK_S, RESUME_FWD_S);
  return k != null && k > 0 ? k : at;
};

export const seekOnKey = (target: number, keys: number[] | null, snapS: number): number => {
  if (!(snapS > 0)) return target;
  const k = nearestKey(keys, target, snapS, snapS);
  return k != null ? k : target;
};
