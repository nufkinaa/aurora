// Keeps the focused row of a scrolling page inside the TV's safe area
// (keepInView.ts has the why and the arithmetic).
//
// A page calls `useKeepInView(scrollRef)`, spreads `scrollProps` on its
// ScrollView and wraps its content in `<KeepInView.Provider value={reveal}>`.
// A row wraps its Focusable in `<RevealBox>` and calls the function `useReveal()`
// gives it when it gains focus. The box is a plain View, measured against the
// ScrollView's content — so it works the same whichever Focusable body draws
// the row (the native one hands out no host node to measure).
import React, {createContext, useCallback, useContext, useMemo, useRef} from 'react';
import {NativeScrollEvent, NativeSyntheticEvent, ScrollView, StyleProp, View, ViewStyle} from 'react-native';
import {keepInViewTarget} from '../keepInView';
import {useTvMetrics} from '../theme';

type Reveal = (box: View | null) => void;
const Ctx = createContext<Reveal | null>(null);

// 44 above: the safe inset and enough to keep a section's heading in the
// picture when its first row is focused. 30 below: the safe inset (27) and the
// ring's own reach.
const KEEP_TOP = 44;
const KEEP_BOTTOM = 30;

export function useKeepInView(scrollRef: React.RefObject<ScrollView | null>, top = KEEP_TOP, bottom = KEEP_BOTTOM) {
  const {height} = useTvMetrics();
  // where which list is: a page that puts another list in its place (Settings' groups) starts at 0 again
  const at = useRef<{list: ScrollView | null; y: number}>({list: null, y: 0});
  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      at.current = {list: scrollRef.current, y: e.nativeEvent.contentOffset.y};
    },
    [scrollRef],
  );
  const reveal = useCallback<Reveal>(
    box => {
      const sv = scrollRef.current as (ScrollView & {getInnerViewRef?: () => unknown}) | null;
      const inner = sv?.getInnerViewRef?.();
      if (!sv || !box || !inner) return;
      try {
        box.measureLayout(
          inner as never,
          (_x: number, y: number, _w: number, h: number) => {
            const cur = at.current.list === sv ? at.current.y : 0;
            const to = keepInViewTarget(cur, y, h, height, top, bottom);
            if (to != null) sv.scrollTo({y: to, animated: true});
          },
          () => {},
        );
      } catch {}
    },
    [scrollRef, height, top, bottom],
  );
  const scrollProps = useMemo(() => ({onScroll, scrollEventThrottle: 32}), [onScroll]);
  return {reveal, scrollProps};
}

export const KeepInViewProvider = Ctx.Provider;

/** For a row: `const [boxRef, onFocused] = useReveal()` — put boxRef on a RevealBox around
 *  the Focusable and call onFocused(true) from its onFocusChange. Outside a provider both do nothing. */
export function useReveal(): [React.RefObject<View | null>, (focused: boolean) => void] {
  const reveal = useContext(Ctx);
  const box = useRef<View | null>(null);
  const onFocused = useCallback(
    (focused: boolean) => {
      if (focused && reveal) reveal(box.current);
    },
    [reveal],
  );
  return [box, onFocused];
}

/** The measured box. `collapsable={false}`: Android would otherwise flatten a View that draws nothing. */
export function RevealBox({boxRef, style, children}: {boxRef: React.RefObject<View | null>; style?: StyleProp<ViewStyle>; children: React.ReactNode}) {
  return (
    <View ref={boxRef} collapsable={false} style={style}>
      {children}
    </View>
  );
}
