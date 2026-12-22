// The person's own shift of a subtitle file, kept on this device for each title and each file: files are
// timed for different releases, so what puts one right is wrong for the next.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const SUB_DELAY_KEY = 'aurora.subDelay';
export const MAX_ENTRIES = 300;
export const MAX_DELAY_SEC = 600;

type DelayMap = Record<string, number>;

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
  const entries = Object.entries(obj as Record<string, unknown>).filter(
    ([k, v]) => k.includes('|') && typeof v === 'number' && Number.isFinite(v) && roundDelay(v) !== 0,
  ) as [string, number][];
  return Object.fromEntries(entries.slice(-MAX_ENTRIES).map(([k, v]) => [k, roundDelay(v)]));
};

/** Set: moved to the end (the latest), removed when 0, the oldest dropped past MAX_ENTRIES. */
export const withDelay = (map: DelayMap, key: string, seconds: number): DelayMap => {
  const v = roundDelay(seconds);
  const out: DelayMap = {};
  for (const [k, old] of Object.entries(map)) if (k !== key) out[k] = old;
  if (v !== 0) out[key] = v;
  const keys = Object.keys(out);
  if (keys.length <= MAX_ENTRIES) return out;
  const keep: DelayMap = {};
  for (const k of keys.slice(-MAX_ENTRIES)) keep[k] = out[k];
  return keep;
};

/** This title's delays, by track url. */
export const delaysForItem = (map: DelayMap, itemId: string): Record<string, number> => {
  const prefix = `${itemId}|`;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(map)) if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
  return out;
};

// Written one after the other, so two quick nudges never land out of order.
let chain: Promise<unknown> = Promise.resolve();

export const loadDelays = async (): Promise<DelayMap> => {
  try {
    return readDelays(await AsyncStorage.getItem(SUB_DELAY_KEY));
  } catch {
    return {};
  }
};

export const saveDelay = (itemId: string, trackUrl: string, seconds: number): Promise<void> => {
  const next = chain.then(async () => {
    try {
      const map = await loadDelays();
      await AsyncStorage.setItem(SUB_DELAY_KEY, JSON.stringify(withDelay(map, delayKey(itemId, trackUrl), seconds)));
    } catch {}
  });
  chain = next;
  return next;
};
