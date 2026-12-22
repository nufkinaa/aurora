// Is Aurora in reach? The socket says so; when it has been closed for a few seconds, the phone's own network
// says which it is: this phone has no line, or the server does not answer. One watcher for the whole app.
import {useSyncExternalStore} from 'react';
import {AppState, NativeModules} from 'react-native';
import type {HeroItem} from '../../api';
import {isOpen} from '../../realtime';

const AFTER_MS = 4000;
const EVERY_MS = 1500;
type Away = 'line' | 'server' | null;
export const awayWords = (why: Away) => (why === 'line' ? 'No connection' : "Can't reach Aurora. Trying again.");

const N = (NativeModules as {AuroraOffline?: {network(): Promise<string>}}).AuroraOffline;
let away: Away = null;
let since = Date.now(); // seen open, or not looked at before
let timer: ReturnType<typeof setInterval> | null = null;
const subs = new Set<() => void>();
async function look() {
  if (isOpen()) since = Date.now();
  const gone = Date.now() - since >= AFTER_MS;
  const now: Away = !gone ? null : (await N?.network().catch(() => 'other')) === 'none' ? 'line' : 'server';
  if (now === away) return;
  away = now;
  for (const fn of [...subs]) fn();
}
// (a phone that was put away comes back with its socket closed: a moment to open it again)
AppState.addEventListener('change', s => {
  if (s === 'active') since = Date.now();
});
const watch = (fn: () => void) => {
  subs.add(fn);
  if (!timer) {
    since = Date.now();
    timer = setInterval(look, EVERY_MS);
  }
  return () => {
    subs.delete(fn);
    if (subs.size || !timer) return;
    clearInterval(timer);
    timer = null;
  };
};
export const useAway = (): Away => useSyncExternalStore(watch, () => away);
export const useNoConnection = () => useAway() !== null;

// ---- what cannot play now rests ----
let here: (i: HeroItem) => boolean = () => true;
/** Which titles are on this phone (store.ts). */
export const knowHere = (fn: typeof here) => {
  here = fn;
};
export const useRests = (i: HeroItem): boolean => useSyncExternalStore(watch, () => away !== null && !here(i));

// ---- the line is on show: a toast stands above it ----
/** Its height, and what is under and over it. */
export const PILL_LIFT = 58;
let shown = false;
const shownSubs = new Set<() => void>();
export const setPillShown = (on: boolean) => {
  if (on === shown) return;
  shown = on;
  for (const fn of [...shownSubs]) fn();
};
export const usePillShown = () =>
  useSyncExternalStore(
    fn => {
      shownSubs.add(fn);
      return () => shownSubs.delete(fn);
    },
    () => shown,
  );
