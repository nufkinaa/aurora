// Is Aurora in reach? The socket says so; when it has been closed for a few seconds, the phone's own network
// says which it is: this phone has no line, or the server does not answer. One watcher for the whole app.
import {useEffect, useState, useSyncExternalStore} from 'react';
import {AppState, NativeModules} from 'react-native';
import type {HeroItem} from '../../api';
import {isOpen} from '../../realtime';

const AFTER_MS = 4000;
const EVERY_MS = 1500;
const WAKES_MS = 900;
type Away = 'line' | 'server' | null;
export const awayWords = (why: Away) => (why === 'line' ? 'No connection' : "Can't reach Aurora. Trying again.");
/** The same over what is on this phone. 'gone': the server is there, and has the title no more. */
export type Why = Away | 'gone';
export const stillPlays = (why: Why) => `${why === 'line' ? 'No connection.' : why === 'gone' ? "The server doesn't have it any more." : "Can't reach Aurora."} What's on this device still plays.`;

const N = (NativeModules as {AuroraOffline?: {network(): Promise<string>}}).AuroraOffline;
const offLine = async () => (await N?.network().catch(() => 'other')) === 'none';
/** No line at all, looked at twice: one that is just waking up counts as one. */
export const noLine = async () => {
  if (!(await offLine())) return false;
  await new Promise<void>(r => setTimeout(r, WAKES_MS));
  return offLine();
};
let away: Away = null;
let since = Date.now(); // seen open, or not looked at before
let timer: ReturnType<typeof setInterval> | null = null;
const subs = new Set<() => void>();
async function look() {
  if (isOpen()) since = Date.now();
  const gone = Date.now() - since >= AFTER_MS;
  say(!gone ? null : (await offLine()) ? 'line' : 'server');
}
function say(now: Away) {
  if (now === away) return;
  away = now;
  for (const fn of [...subs]) fn();
}
/** The server has just answered: nothing says it is out of reach until the socket is open too. */
export const reached = () => {
  since = Date.now();
  say(null);
};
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
/** The same for a page whose question was not answered (`cut`): it need not wait until the watcher is sure. */
export function useWhy(cut: boolean): Away {
  const sure = useAway();
  const [now, setNow] = useState<Away>(null);
  const ask = cut && !sure;
  useEffect(() => {
    if (!ask) return;
    let on = true;
    offLine().then(none => on && setNow(none ? 'line' : 'server'));
    return () => {
      on = false;
    };
  }, [ask]);
  return sure || (cut ? now : null);
}

// ---- a page that says so itself: the line at the foot does not say it again ----
let pages = 0;
export const useSaysSo = (on: boolean) =>
  useEffect(() => {
    if (!on) return;
    const by = (n: number) => {
      pages += n;
      for (const fn of [...subs]) fn();
    };
    by(1);
    return () => by(-1);
  }, [on]);
export const useSaid = () => useSyncExternalStore(watch, () => pages > 0);

// ---- what cannot play now rests ----
let here: (i: HeroItem) => boolean = () => true;
/** Which titles are on this phone (store.ts). */
export const knowHere = (fn: typeof here) => {
  here = fn;
};
export const useRests = (i: HeroItem): boolean => useSyncExternalStore(watch, () => away !== null && !here(i));
