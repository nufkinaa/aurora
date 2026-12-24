// The title that carries a page, beside the page and not in it: what draws it listens here, so another
// title re-renders the picture and the words and no shelf.
import type {HeroItem} from './api';
import {itemKey, MergeItem} from './homeMerge';
import {whenSettled} from './settle';

const REST_MS = 180;
const MEANT_MS = 450;
export type Lead<T = HeroItem> = {
  get: () => T | null;
  subscribe: (fn: () => void) => () => void;
  /** This title, now. `asked`: by a press, and the next press is for the new one. */
  set: (item: T | null, asked?: boolean) => void;
  /** This title, from within the drawing of the page itself; who listens already hears of it after that (`tell`). */
  put: (item: T | null) => void;
  tell: () => void;
  /** This title, once the remote has rested on it: a held key passes the others by. `asNow`: what is known of it by then. */
  aim: (item: T, asNow?: (item: T) => T) => void;
  /** The title a press was for: one in the very moment of a change was meant for the title that stood there. */
  meant: (item: T) => T;
};
export function makeLead<T = HeroItem>(): Lead<T> {
  let shown: T | null = null;
  let off: (() => void) | null = null;
  let was: {at: number; item: T | null} = {at: 0, item: null};
  const subs = new Set<() => void>();
  const tell = () => {
    for (const fn of [...subs]) fn();
  };
  const key = (item: T | null) => itemKey(item as MergeItem | null);
  const put = (item: T | null) => {
    if (key(item) !== key(shown)) was = {at: Date.now(), item: shown};
    shown = item;
  };
  const set = (item: T | null, asked = false) => {
    off?.();
    off = null;
    if (item === shown) return;
    put(item);
    if (asked) was.item = null;
    tell();
  };
  return {
    get: () => shown,
    set,
    put,
    meant: item => (Date.now() - was.at < MEANT_MS && was.item) || item,
    tell,
    subscribe: fn => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    aim: (item, asNow = i => i) => {
      off?.();
      off = item === shown ? null : whenSettled(() => set(asNow(item)), REST_MS);
    },
  };
}
