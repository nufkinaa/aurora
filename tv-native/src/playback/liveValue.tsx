// A value that changes many times a second (the marker while a held key glides): only what draws it is
// drawn again.
import React, {ReactNode, useSyncExternalStore} from 'react';

type LiveValue<T> = {
  get: () => T;
  set: (v: T) => void;
  subscribe: (fn: () => void) => () => void;
};

export function liveValue<T>(init: T): LiveValue<T> {
  let v = init;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set: next => {
      if (Object.is(next, v)) return;
      v = next;
      for (const fn of subs) fn();
    },
    subscribe: fn => {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
}

function useLive<T>(lv: LiveValue<T>): T {
  return useSyncExternalStore(lv.subscribe, lv.get, lv.get);
}

export function Live<T>({value, children}: {value: LiveValue<T>; children: (v: T) => ReactNode}) {
  const v = useLive(value);
  return <>{children(v)}</>;
}
