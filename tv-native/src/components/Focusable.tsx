// The one focusable primitive every screen uses. The focused element MUST be obvious from
// the sofa: a bright ring, a slight scale, sometimes a wash or an overlay.
//
// On the TV it is a native view (AuroraFocusableView.kt), which answers the key in the
// frame Android moved focus, with no JS on the path and no React render per move. It also
// keeps the rule that at most ONE ring is lit, whatever blur events Android drops.
//
// On the phone (the shared Player's popups) it is a Pressable: the native one answers the
// remote's OK only, a finger's tap did nothing on it.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  ViewStyle,
  StyleProp,
  View,
} from 'react-native';
import {noteEdges, noteFocus, noteFocusLost} from '../focus';
import {uiHit} from '../telemetry'; // [analytics]
import {isPhone} from '../formFactor';
import AuroraFocusable, {Commands, FocusChangeEvent} from '../specs/AuroraFocusableNativeComponent';
import theme, {EASE} from '../theme';

const {colors, radius, focus} = theme;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

// The default ring is WHITE. Violet is `.btn-primary:focus` only (Play, Stream). Both
// carry a dark drop shadow: it separates a focused element from whatever it sits on, which
// is what makes a white ring work on a white fill. `light` holds the ring off a light fill
// with a page-coloured gap.
const LIGHT_GAP = 3;
const LIGHT_RING = focus.borderWidth + 1;
const TOKEN_SHADOW = '0 10px 24px rgba(0,0,0,0.5)';

// Ring colour, per the two tokens above.
type FocusRing = 'white' | 'violet' | 'none';
const RING_COLOR: Record<FocusRing, string> = {
  white: colors.focusRing,
  violet: colors.accent,
  none: 'transparent',
};

type Props = {
  children?: React.ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  // Background wash shown while focused (list rows, tiles).
  highlightColor?: string;
  hasTVPreferredFocus?: boolean;
  round?: boolean; // pill vs rounded-rect focus ring
  // 'violet' belongs only to the primary buttons; 'none' is for elements that signal focus
  // another way (a white fill, a background change).
  ring?: FocusRing;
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
  // Ring geometry for a card (2dp, a little lighter). The reserved border stays 3dp either
  // way, so nothing reflows.
  ringWidth?: number;
  ringColor?: string;
  // Take this element out of the d-pad's reach without unmounting it (the rail while it
  // slides out: focus must not wander into a row that is about to unmount).
  focusDisabled?: boolean;
  // Long-press OK.
  onLongPress?: () => void;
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
  // Its node has `requestTVFocus()`, on both apps.
  ref?: React.Ref<View>;
};

// ---- the phone ---------------------------------------------------------------

// Only one ring can be lit: lighting one clears the other, so a dropped blur leaves none behind.
const rings = new Map<object, () => void>();
let litRing: object | null = null;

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

const run = (anim: Animated.Value, spring: Animated.Value, toValue: 0 | 1) => {
  // (isInteraction false: nothing here waits for interactions to be idle)
  Animated.timing(anim, {toValue, duration: focus.duration, easing: EASE, useNativeDriver: true, isInteraction: false}).start();
  Animated.spring(spring, {toValue, ...focus.spring, useNativeDriver: true, isInteraction: false}).start();
};

function TouchFocusable({
  children: plain,
  invert,
  onPress,
  style,
  highlightColor,
  hasTVPreferredFocus,
  round,
  light,
  noScale,
  scaleTo,
  ring: ringProp = 'white',
  shadow,
  accessibilityLabel,
  focusOverlay: overlay,
  ringWidth,
  ringColor,
  focusDisabled,
  onLongPress,
  edgeLeft,
  edgeRight,
  onFocusChange,
  uiId,
  ref,
}: Props) {
  const anim = useRef(new Animated.Value(0)).current;
  const springAnim = useRef(new Animated.Value(0)).current;
  const me = useRef({}).current;
  const lit = useRef(false);
  const node = useRef<{requestTVFocus?: () => void} | null>(null);
  // Never nulled: React detaches the ref BEFORE it runs a deleted subtree's cleanups, and
  // the cleanup below has to name the node that went.
  const lastNode = useRef<{requestTVFocus?: () => void} | null>(null);
  const setRef = useCallback(
    (n: never) => {
      node.current = n;
      if (n) lastNode.current = n;
      if (typeof ref === 'function') ref(n);
      else if (ref) (ref as React.MutableRefObject<unknown>).current = n;
    },
    [ref],
  );

  useEffect(() => {
    rings.set(me, () => {
      if (!lit.current) return;
      lit.current = false;
      run(anim, springAnim, 0);
    });
    return () => {
      rings.delete(me);
      if (litRing === me) litRing = null;
      noteFocusLost(lastNode.current);
    };
  }, [me, anim, springAnim]);

  // Fabric re-applies `hasTVPreferredFocus` at unpredictable times (react-native-tvos#670)
  // and yanks focus back, so the prop is only forwarded until this element has been focused
  // once, or for a short grace window.
  const [disarmed, setDisarmed] = useState(false);
  const wantsFocus = !!hasTVPreferredFocus && !disarmed;
  useEffect(() => {
    if (!wantsFocus) return;
    const t = setTimeout(() => setDisarmed(true), 600);
    return () => clearTimeout(t);
  }, [wantsFocus]);

  const flat = StyleSheet.flatten([styles.base, round && {borderRadius: radius.pill}, style]) as ViewStyle;
  const ring = invert ? 'none' : ringProp;
  const children = invert ? invert(colors.text) : plain;
  const focusOverlay = invert ? <White style={flat}>{invert(colors.bg)}</White> : overlay;
  const ringRadius = (flat.borderRadius as number) ?? radius.m;
  const to = scaleTo ?? focus.scale;
  // (past 1, so the spring's overshoot is not clipped)
  const scale = useMemo(() => springAnim.interpolate({inputRange: [0, 1, 2], outputRange: [1, to, to * 2 - 1]}), [springAnim, to]);

  return (
    <AnimatedPressable
      ref={setRef as never}
      {...(focusDisabled ? ({focusable: false, isTVSelectable: false} as object) : null)}
      hasTVPreferredFocus={wantsFocus}
      accessibilityLabel={accessibilityLabel}
      onPress={
        uiId && onPress
          ? () => {
              uiHit(uiId);
              onPress();
            }
          : onPress
      }
      onLongPress={onLongPress}
      onFocus={() => {
        if (litRing && litRing !== me) rings.get(litRing)?.();
        litRing = me;
        lit.current = true;
        noteFocus(node.current, !!edgeLeft, !!edgeRight);
        run(anim, springAnim, 1);
        if (hasTVPreferredFocus) setDisarmed(true);
        onFocusChange?.(true);
      }}
      onBlur={() => {
        if (litRing === me) litRing = null;
        rings.get(me)?.();
        onFocusChange?.(false);
      }}
      style={[
        styles.base,
        round && {borderRadius: radius.pill},
        style,
        !noScale && {transform: [{scale}]},
      ]}>
      {highlightColor ? (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, {backgroundColor: highlightColor, borderRadius: ringRadius, opacity: anim}]}
        />
      ) : null}
      {children}
      {focusOverlay ? (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {opacity: anim}]}>
          {focusOverlay}
        </Animated.View>
      ) : null}
      {light ? (
        <>
          <Animated.View pointerEvents="none" style={[styles.lightGap, {borderRadius: ringRadius + LIGHT_GAP, opacity: anim}]} />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.lightRing,
              {borderRadius: ringRadius + LIGHT_GAP + LIGHT_RING, opacity: anim, borderColor: RING_COLOR[ring === 'none' ? 'white' : ring]},
            ]}
          />
        </>
      ) : ring === 'none' ? null : (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.ring,
            {borderRadius: ringRadius, opacity: anim, borderColor: RING_COLOR[ring]},
            ringWidth != null ? {borderWidth: ringWidth} : null,
            ringColor ? {borderColor: ringColor} : null,
            shadow ? {boxShadow: shadow} : null,
          ]}
        />
      )}
    </AnimatedPressable>
  );
}

// ---- the TV --------------------------------------------------------------------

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
    offsetX: nums[0] ?? 0,
    offsetY: nums[1] ?? 0,
    blur: nums[2] ?? 0,
    spread: nums[3] ?? 0,
    color: colorParts.join(' ') || 'black',
  };
};
const shadows = new Map<string, ReturnType<typeof readShadow>>(); // (a handful, asked for by every button there is)
const shadowOf = (s: string) => {
  let sh = shadows.get(s);
  if (!sh) shadows.set(s, (sh = readShadow(s)));
  return sh;
};

function NativeFocusable({
  children: plain,
  invert,
  onPress,
  style,
  highlightColor,
  hasTVPreferredFocus,
  round,
  light,
  noScale,
  scaleTo,
  ring: ringProp = 'white',
  shadow,
  accessibilityLabel,
  focusOverlay: overlay,
  ringWidth,
  ringColor,
  focusDisabled,
  onLongPress,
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
  if (!facade.current) {
    facade.current = {
      requestTVFocus: () => {
        if (host.current) Commands.requestTVFocus(host.current);
      },
      // (focus.ts focusedBox: where what has the focus stands)
      measureInWindow: then => host.current?.measureInWindow(then),
      // (what findNodeHandle reads: a focus guide can be given this as its destination)
      get _nativeTag() {
        return (host.current as {__nativeTag?: number} | null)?.__nativeTag;
      },
    };
  }
  const setRef = useCallback(
    (n: React.ElementRef<typeof AuroraFocusable> | null) => {
      host.current = n;
      const out = n ? (facade.current as unknown as View) : null;
      if (typeof ref === 'function') ref(out);
      else if (ref) (ref as React.MutableRefObject<View | null>).current = out;
    },
    [ref],
  );
  // The unmounting cell may hold focus, and Android hands that focus nowhere: say so.
  useEffect(() => {
    const node = facade.current;
    return () => noteFocusLost(node);
  }, []);

  const flat = StyleSheet.flatten([styles.base, round && {borderRadius: radius.pill}, style]) as ViewStyle;
  const ring = invert ? 'none' : ringProp;
  const children = invert ? invert(colors.text) : plain;
  const focusOverlay = invert ? <White style={flat}>{invert(colors.bg)}</White> : overlay;
  const ringRadius = (flat.borderRadius as number) ?? radius.m;
  const sh = shadowOf(shadow ?? TOKEN_SHADOW);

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
      ringKind={ring}
      ringWidth={ringWidth ?? focus.borderWidth}
      ringColor={ringColor ?? RING_COLOR[ring]}
      ringRadius={ringRadius}
      shadowOffsetX={sh.offsetX}
      shadowOffsetY={sh.offsetY}
      shadowBlur={sh.blur}
      shadowSpread={sh.spread}
      shadowColor={sh.color}
      light={!!light}
      lightRingColor={RING_COLOR[ring === 'none' ? 'white' : ring]}
      lightGapColor={colors.bg}
      highlightColor={highlightColor}
      scaleTo={scaleTo ?? focus.scale}
      noScale={!!noScale}
      holdLeft={!!holdLeft}
      focusDisabled={!!focusDisabled}
      preferredFocus={!!hasTVPreferredFocus}
      hasPress={!!onPress}
      hasLongPress={!!onLongPress}
      onFocusChange={handleFocusChange}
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

const Focusable: (props: Props) => React.ReactElement = isPhone() ? TouchFocusable : NativeFocusable;
export default Focusable;

const styles = StyleSheet.create({
  // The transparent border reserves the ring's thickness, so focus never reflows.
  base: {
    borderWidth: focus.borderWidth,
    borderColor: 'transparent',
    borderRadius: radius.m,
  },
  white: {position: 'absolute', backgroundColor: colors.white, borderColor: 'transparent'},
  // Inset 0, on the reserved border. (Negative insets drew only the horizontal strokes of
  // a very wide element.)
  ring: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderWidth: focus.borderWidth,
    borderColor: colors.focusRing,
    boxShadow: TOKEN_SHADOW,
  },
  // Light-fill variant: the gap, then the ring, both OUTSIDE the element's box.
  lightGap: {
    position: 'absolute',
    top: -LIGHT_GAP,
    left: -LIGHT_GAP,
    right: -LIGHT_GAP,
    bottom: -LIGHT_GAP,
    borderWidth: LIGHT_GAP,
    borderColor: colors.bg,
  },
  lightRing: {
    position: 'absolute',
    top: -(LIGHT_GAP + LIGHT_RING),
    left: -(LIGHT_GAP + LIGHT_RING),
    right: -(LIGHT_GAP + LIGHT_RING),
    bottom: -(LIGHT_GAP + LIGHT_RING),
    borderWidth: LIGHT_RING,
    borderColor: colors.focusRing,
    boxShadow: TOKEN_SHADOW,
  },
});
