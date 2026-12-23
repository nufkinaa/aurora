// Where the focus is in a long list: the cells that are mounted, by place; the nearest one when the
// focused one goes; and Back, which from below the first row goes to the top, and from there leaves.
import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {BackHandler, View} from 'react-native';
import {noteOwnFocusMove, passFocus, useFocusFallback, useIsLive} from './focus';

type Node = {requestTVFocus?: () => void} | null;

/** `firstRow`: how many cells stand in it. `toStart` scrolls there, without moving. */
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
  const nearest = useMemo(
    () => ({
      get current(): Node {
        for (let i = at.current; i >= 0; i--) {
          const n = nodes.get(i);
          if (n) return n;
        }
        return null;
      },
    }),
    [nodes],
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
  useEffect(() => {
    if (!live) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!nodes.size || at.current < firstRow) return false; // (an empty list has no top to go to)
      top();
      return true;
    });
    return () => sub.remove();
  }, [live, firstRow, nodes, top]);
  return {nodeAt, at, top};
}
