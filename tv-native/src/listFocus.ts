// Where the focus is in a long list: the cells that are mounted, by place; the nearest one when the
// focused one goes; and Back, which from below the first row goes to the top, and from there leaves.
import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {BackHandler, View} from 'react-native';
import {noteOwnFocusMove, passFocus, useFocusFallback, useIsLive} from './focus';
import {onMove} from './settle';

type Node = {requestTVFocus?: () => void} | null;

/** `firstRow`: how many cells stand in it. `toStart` scrolls there, without moving. A cell that has the focus
 *  calls `came` with its place. */
export function useListFocus(firstRow: number, toStart: () => void) {
  const nodes = useRef(new Map<number, Node>()).current;
  const setters = useRef(new Map<number, (n: View | null) => void>()).current;
  const nodeAt = useCallback(
    (index: number) => {
      let fn = setters.get(index);
      if (!fn) {
        fn = n => {
          if (n) return void nodes.set(index, n as unknown as Node);
          passFocus(nodes.get(index), () => nearest.current);
          nodes.delete(index);
        };
        setters.set(index, fn);
      }
      return fn;
    },
    [nodes, setters], // eslint-disable-line react-hooks/exhaustive-deps -- `nearest` never changes
  );
  const at = useRef(0);
  if (!firstRow) at.current = 0; // (nothing in it: the next one begins at its beginning)
  const first = useRef(firstRow);
  first.current = firstRow;
  const above = useRef(false); // the focus went up from the first row, to the page's head
  const has = useRef<Node>(null);
  const came = useCallback(
    (index: number) => {
      at.current = index;
      has.current = nodes.get(index) ?? null;
      above.current = false;
    },
    [nodes],
  );
  // (it has another place when cells came or went before it)
  const find = useCallback(() => {
    for (const [i, n] of nodes) if (n === has.current) at.current = i;
    return at.current;
  }, [nodes]);
  const nearest = useMemo(
    () => ({
      get current(): Node {
        for (let i = find(); i >= 0; i--) {
          const n = nodes.get(i);
          if (n) return n;
        }
        return null;
      },
    }),
    [nodes, find],
  );
  useFocusFallback(nearest as React.RefObject<Node>);

  const start = useRef(toStart);
  start.current = toStart;
  const top = useCallback(() => {
    start.current();
    noteOwnFocusMove();
    nodes.get(0)?.requestTVFocus?.();
  }, [nodes]);
  const live = useIsLive();
  // (heard from once while the page is up: who asks last is asked first, and a panel over the page asked later)
  useEffect(() => {
    if (!live) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!nodes.size || above.current || find() < first.current) return false; // (an empty list has no top to go to)
      top();
      return true;
    });
    const off = onMove(() => {
      above.current = above.current || at.current < first.current;
    });
    return () => {
      sub.remove();
      off();
    };
  }, [live, nodes, find, top]);
  return {nodeAt, at, came, top};
}
