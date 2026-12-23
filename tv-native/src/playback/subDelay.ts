// The person's own shift of a subtitle file, kept on this device for each title and each file: files are
// timed for different releases, so what puts one right is wrong for the next.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const SUB_DELAY_KEY = 'aurora.subDelay';
export const MAX_ENTRIES = 300;
export const MAX_DELAY_SEC = 600;

// (seconds, and what the server had done to the lines they were chosen over; without that: not known)
type Kept = number | [number, string];
type DelayMap = Record<string, Kept>;
const secOf = (v: unknown) => roundDelay((Array.isArray(v) ? v[0] : v) as number);

export const delayKey = (itemId: string, trackUrl: string) => `${itemId}|${trackUrl}`;

export const roundDelay = (v: number): number => {
  if (!Number.isFinite(v)) return 0;
  const r = Math.round(v * 10) / 10;
  const c = Math.max(-MAX_DELAY_SEC, Math.min(MAX_DELAY_SEC, r));
  return Object.is(c, -0) ? 0 : c;
};

export const readDelays = (raw: unknown): DelayMap => {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const entries = Object.entries(obj as Record<string, unknown>).filter(([k, v]) => k.includes('|') && secOf(v) !== 0);
  return Object.fromEntries(entries.slice(-MAX_ENTRIES).map(([k, v]) => [k, Array.isArray(v) ? [secOf(v), String(v[1])] : secOf(v)]));
};

/** Set: moved to the end (the latest), removed when 0, the oldest dropped past MAX_ENTRIES. */
export const withDelay = (map: DelayMap, key: string, seconds: number, over?: string): DelayMap => {
  const v = roundDelay(seconds);
  const out: DelayMap = {};
  for (const [k, old] of Object.entries(map)) if (k !== key) out[k] = old;
  if (v !== 0) out[key] = over == null ? v : [v, over];
  const keys = Object.keys(out);
  if (keys.length <= MAX_ENTRIES) return out;
  const keep: DelayMap = {};
  for (const k of keys.slice(-MAX_ENTRIES)) keep[k] = out[k];
  return keep;
};

const forItem = <T>(map: DelayMap, itemId: string, of: (v: Kept) => T | undefined): Record<string, T> => {
  const prefix = `${itemId}|`;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(map)) {
    const is = of(v);
    if (k.startsWith(prefix) && is !== undefined) out[k.slice(prefix.length)] = is;
  }
  return out;
};
/** This title's delays, by track url, and what they were chosen over. */
export const delaysForItem = (map: DelayMap, itemId: string) => forItem(map, itemId, secOf);
export const oversForItem = (map: DelayMap, itemId: string) => forItem(map, itemId, v => (Array.isArray(v) ? v[1] : undefined));

// Written one after the other, so two quick nudges never land out of order.
let chain: Promise<unknown> = Promise.resolve();

export const loadDelays = async (): Promise<DelayMap> => {
  try {
    return readDelays(await AsyncStorage.getItem(SUB_DELAY_KEY));
  } catch {
    return {};
  }
};

export const saveDelay = (itemId: string, trackUrl: string, seconds: number, over?: string): Promise<void> => {
  const next = chain.then(async () => {
    try {
      const map = await loadDelays();
      await AsyncStorage.setItem(SUB_DELAY_KEY, JSON.stringify(withDelay(map, delayKey(itemId, trackUrl), seconds, over)));
    } catch {}
  });
  chain = next;
  return next;
};
