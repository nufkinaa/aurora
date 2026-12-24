// The one focusable primitive every screen of the TV uses. The focused element MUST be obvious
// from the sofa: a bright ring, a slight scale, sometimes an overlay.
//
// It is a native view (AuroraFocusableView.kt), which answers the key in the frame Android
// moved focus, with no JS on the path and no React render per move. It also keeps the rule
// that at most ONE ring is lit, whatever blur events Android drops. The phone has its own
// (phone/ui/Tap.tsx): this one answers the remote's OK, not a finger.
import React, {useCallback, useEffect, useRef} from 'react';
import {StyleSheet, ViewStyle, StyleProp, View} from 'react-native';
import {noteEdges, noteFocus, noteFocusLost} from '../focus';
import {uiHit} from '../telemetry'; // [analytics]
import AuroraFocusable, {Commands, FocusChangeEvent} from '../specs/AuroraFocusableNativeComponent';
import theme from '../theme';

const {colors, radius, focus} = theme;

type Props = {
  children?: React.ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  hasTVPreferredFocus?: boolean;
  round?: boolean; // pill vs rounded-rect focus ring
  // White, with a dark drop shadow: that separates it from whatever it sits on, a white fill too.
  // 'none' is for elements that signal focus another way (a white fill, a background change).
  ring?: 'white' | 'none';
  // Hold the ring off the element's edge with a page-coloured gap: needed on a light fill.
  light?: boolean;
  // Opt out of the focus scale: for anything the width of the screen, where even a small
  // ratio is tens of dp and lands on its neighbours.
  noScale?: boolean;
  // Per-element focus scale (a card 1.055, a full-width row 1.01).
  scaleTo?: number;
  // Override the ring's drop shadow: `<x> <y> <blur> <color>`.
  shadow?: string;
  accessibilityLabel?: string;
  // Content that fades in with the ring, drawn OVER the children. A prop, so that no caller
  // needs a setState per keypress for it.
  focusOverlay?: React.ReactNode;
  // The element turns white when focused (buttons, rows, tabs): its content, drawn once in the
  // light ink and once in the dark one on white, which fades in with the focus. No render per move.
  // Use it in place of `children`; there is no ring then.
  invert?: (ink: string) => React.ReactNode;
  // Take this element out of the d-pad's reach without unmounting it (the rail while it
  // slides out: focus must not wander into a row that is about to unmount).
  focusDisabled?: boolean;
  // Long-press OK.
  onLongPress?: () => void;
  // OK goes down on it: something may be made ready for the press, which is when it comes up.
  onDown?: () => void;
  // The leftmost focusable of its band: LEFT from it opens the nav rail. Written to
  // focus.ts on every focus, by every Focusable, and when it changes meanwhile: it cannot go stale.
  edgeLeft?: boolean;
  // LEFT from this element must not MOVE focus (nextFocusLeft = itself), so that the press
  // reaches the rail's handler. For an edge element whose page geometry would hand LEFT to
  // something down-left of it. Pair with edgeLeft.
  holdLeft?: boolean;
  // The mirror: rightmost focusable of its band, so RIGHT from it can open a
  // right-hand panel (Browse's filters). Written the same way.
  edgeRight?: boolean;
  onFocusChange?: (focused: boolean) => void;
  // [analytics] Which control this is, from the fixed list in docs/analytics.md
  // ("detail.play"). A press is then COUNTED (a counter increment — nothing is
  // stored or sent at press time); without it nothing happens at all.
  uiId?: string;
  // Its node has `requestTVFocus()`.
  ref?: React.Ref<View>;
};

// The white copy of an inverting element, over its whole box (the border included). It has the look and
// the inner layout of the element, and none of what places the element among its neighbours.
const OUTER = /^(margin|min|max|width$|height$|flex(Grow|Shrink|Basis)?$|alignSelf|aspectRatio|boxShadow|borderColor|opacity|transform)/;
const White = ({style, children}: {style: ViewStyle; children: React.ReactNode}) => {
  const inner = Object.fromEntries(Object.entries(style).filter(([k]) => !OUTER.test(k))) as ViewStyle;
  const out = -((style.borderWidth as number) || 0);
  return <View style={[inner, styles.white, roomForWords(inner), {top: out, left: out, right: out, bottom: out}]}>{children}</View>;
};

/**
 * The element is as wide as its words, and its white copy takes that width from it: a rounding error
 * short, and the last word would end in dots. So the copy's own padding gives way a little, on both
 * sides where the words stand in the middle.
 */
export const roomForWords = (s: ViewStyle): ViewStyle => {
  const at = (side: 'paddingLeft' | 'paddingRight') => Number(s[side] ?? s.paddingHorizontal ?? s.padding ?? 0);
  const middle = (s.flexDirection === 'row' ? s.justifyContent : s.alignItems) === 'center';
  const less = (n: number) => Math.max(0, n - 1);
  return middle ? {paddingLeft: less(at('paddingLeft')), paddingRight: less(at('paddingRight'))} : {paddingRight: less(at('paddingRight'))};
};

type Box = (x: number, y: number, width: number, height: number) => void;
type FocusNode = {requestTVFocus: () => void; measureInWindow: (then: Box) => void; readonly _nativeTag?: number};

// `<offsetX> <offsetY> <blur> <color>`, lengths in dp with an optional `px`.
const readShadow = (s: string) => {
  const parts = s.trim().split(/\s+/);
  const nums: number[] = [];
  const colorParts: string[] = [];
  for (const p of parts) {
    const n = /^-?\d*\.?\d+(px)?$/.test(p) ? parseFloat(p) : NaN;
    if (!Number.isNaN(n) && colorParts.length === 0) nums.push(n);
    else colorParts.push(p);
  }
  return {
    shadowOffsetX: nums[0] || undefined,
    shadowOffsetY: nums[1] ?? 0,
    shadowBlur: nums[2] ?? 0,
    shadowSpread: nums[3] || undefined,
    shadowColor: colorParts.join(' ') || 'black',
  };
};
const shadows = new Map<string, ReturnType<typeof readShadow>>(); // (a handful, asked for by every card there is)
const shadowOf = (s: string) => {
  let sh = shadows.get(s);
  if (!sh) shadows.set(s, (sh = readShadow(s)));
  return sh;
};
// Only what is not the spec's default crosses to native.
const but = <T,>(v: T, usual: T) => (v === usual ? undefined : v);

export default function Focusable({
  children: plain,
  invert,
  onPress,
  style,
  hasTVPreferredFocus,
  round,
  light,
  noScale,
  scaleTo,
  ring: ringProp = 'white',
  shadow,
  accessibilityLabel,
  focusOverlay: overlay,
  focusDisabled,
  onLongPress,
  onDown,
  edgeLeft,
  holdLeft,
  edgeRight,
  onFocusChange,
  uiId,
  ref,
}: Props) {
  const host = useRef<React.ElementRef<typeof AuroraFocusable> | null>(null);
  // One stable object per instance, so focus.ts's identity checks
  // (`node !== held`) behave as they do with a host instance.
  const facade = useRef<FocusNode | null>(null);
  const tag = useRef<number | undefined>(undefined);
  if (!facade.current) {
    facade.current = {
      requestTVFocus: () => {
        if (host.current) Commands.requestTVFocus(host.current);
      },
      // (focus.ts focusedBox: where what has the focus stands)
      measureInWindow: then => host.current?.measureInWindow(then),
      // (what findNodeHandle reads: a focus guide can be given this as its destination. It stays when the view
      // is gone: a guide passes over one it does not find, but one without a number ends the app)
      get _nativeTag() {
        return tag.current;
      },
    };
  }
  const setRef = useCallback(
    (n: React.ElementRef<typeof AuroraFocusable> | null) => {
      host.current = n;
      if (n) tag.current = (n as {__nativeTag?: number}).__nativeTag;
      const out = n ? (facade.current as unknown as View) : null;
      if (typeof ref === 'function') ref(out);
      else if (ref) (ref as React.MutableRefObject<View | null>).current = out;
    },
    [ref],
  );
  // The unmounting cell may hold the focus: say so.
  useEffect(() => {
    const node = facade.current;
    return () => noteFocusLost(node);
  }, []);

  const flat = StyleSheet.flatten([styles.base, round && {borderRadius: radius.pill}, style]) as ViewStyle;
  const ring = invert ? 'none' : ringProp;
  const children = invert ? invert(colors.text) : plain;
  const focusOverlay = invert ? <White style={flat}>{invert(colors.bg)}</White> : overlay;
  const ringRadius = (flat.borderRadius as number) ?? radius.m;

  const handleFocusChange = useCallback(
    (e: {nativeEvent: FocusChangeEvent}) => {
      const {focused} = e.nativeEvent;
      if (focused) noteFocus(facade.current, !!edgeLeft, !!edgeRight);
      onFocusChange?.(focused);
    },
    [edgeLeft, edgeRight, onFocusChange],
  );
  useEffect(() => noteEdges(facade.current, !!edgeLeft, !!edgeRight), [edgeLeft, edgeRight]);
  const handlePress = useCallback(() => {
    if (uiId && onPress) uiHit(uiId); // [analytics]
    onPress?.();
  }, [onPress, uiId]);
  const handleLongPress = useCallback(() => onLongPress?.(), [onLongPress]);

  return (
    <AuroraFocusable
      ref={setRef}
      style={[styles.base, round && {borderRadius: radius.pill}, style]}
      accessibilityLabel={accessibilityLabel}
      ringKind={but(ring, 'white')}
      ringRadius={but(ringRadius, radius.m)}
      {...(shadow ? shadowOf(shadow) : null)}
      light={but(!!light, false)}
      scaleTo={scaleTo}
      noScale={but(!!noScale, false)}
      holdLeft={but(!!holdLeft, false)}
      focusDisabled={but(!!focusDisabled, false)}
      preferredFocus={but(!!hasTVPreferredFocus, false)}
      hasPress={but(!!onPress, true)}
      hasLongPress={but(!!onLongPress, false)}
      onFocusChange={handleFocusChange}
      onDown={onDown}
      onPress={handlePress}
      onLongPress={handleLongPress}>
      {children}
      {focusOverlay ? (
        // The native view finds this child by its nativeID and drives its alpha.
        <View nativeID="aurora:overlay" pointerEvents="none" style={StyleSheet.absoluteFill}>
          {focusOverlay}
        </View>
      ) : null}
    </AuroraFocusable>
  );
}

const styles = StyleSheet.create({
  // The transparent border reserves the ring's thickness, so focus never reflows.
  base: {
    borderWidth: focus.borderWidth,
    borderColor: 'transparent',
    borderRadius: radius.m,
  },
  white: {position: 'absolute', backgroundColor: colors.white, borderColor: 'transparent'},
});
