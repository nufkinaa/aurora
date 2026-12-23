// A page makes the functions of its buttons and lines anew every time it is drawn, and it is drawn for
// every answer that comes. They are no reason to draw a button again: it is given these instead, which
// stay the same and always do what the last ones given do.
import {useRef} from 'react';

type Fns = Record<string, ((...a: never[]) => unknown) | undefined>;

export function useSteady<T extends Fns>(fns: T): T {
  const now = useRef(fns);
  now.current = fns;
  const kept = useRef<Fns>({}).current;
  const out: Fns = {};
  for (const k of Object.keys(fns)) out[k] = fns[k] && (kept[k] ??= (...a) => now.current[k]?.(...a));
  return out as T;
}
