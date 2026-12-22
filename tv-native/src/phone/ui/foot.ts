// What stands above the dock just now: the bar of a TV that is playing, the line that there is no
// connection. A page leaves room for it at its foot, and a toast or a button stands over it.
import {useEffect, useSyncExternalStore} from 'react';

const standing = new Map<string, number>();
const subs = new Set<() => void>();
const put = (who: string, height: number) => {
  if ((standing.get(who) || 0) === height) return;
  if (height) standing.set(who, height);
  else standing.delete(who);
  for (const fn of [...subs]) fn();
};
/** `height`: how much of the page it covers; 0 while it is not on show. */
export const useStands = (who: string, height: number) =>
  useEffect(() => {
    put(who, height);
    return () => put(who, 0);
  }, [who, height]);
const watch = (fn: () => void) => {
  subs.add(fn);
  return () => void subs.delete(fn);
};
const total = () => [...standing.values()].reduce((a, b) => a + b, 0);
export const useAboveDock = () => useSyncExternalStore(watch, total);
