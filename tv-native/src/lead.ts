// The title that carries a page, beside the page and not in it: what draws it listens here, so another
// title re-renders the picture and the words and no shelf.
import type {HeroItem} from './api';
import {whenSettled} from './settle';

const REST_MS = 180;
export type Lead<T = HeroItem> = {
  get: () => T | null;
  subscribe: (fn: () => void) => () => void;
  /** This title, now. */
  set: (item: T | null) => void;
  /** This title, from within the drawing of the page itself; who listens already hears of it after that (`tell`). */
  put: (item: T | null) => void;
  tell: () => void;
  /** This title, once the remote has rested on it: a held key passes the others by. */
  aim: (item: T) => void;
};
export function makeLead<T = HeroItem>(): Lead<T> {
  let shown: T | null = null;
  let off: (() => void) | null = null;
  const subs = new Set<() => void>();
  const tell = () => {
    for (const fn of [...subs]) fn();
  };
  const set = (item: T | null) => {
    off?.();
    off = null;
    if (item === shown) return;
    shown = item;
    tell();
  };
  return {
    get: () => shown,
    set,
    put: item => void (shown = item),
    tell,
    subscribe: fn => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    aim: item => {
      off?.();
      off = item === shown ? null : whenSettled(() => set(item), REST_MS);
    },
  };
}
