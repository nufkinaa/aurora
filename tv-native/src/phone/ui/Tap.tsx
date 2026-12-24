// Everything a finger presses. It gives a little under the finger; a line in a list (`flat`) lights up
// instead. Its press is counted (`uiId`), never what it was pressed on.
import React, {useRef} from 'react';
import {Animated, GestureResponderEvent, Pressable, PressableProps, StyleProp, StyleSheet, View, ViewStyle} from 'react-native';
import {uiHit} from '../../telemetry';
import {trail} from '../../trail';
import {colors, EASE, motion, radius} from '../theme';

type Props = Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>;
  /** how small it gets under the finger */
  give?: number;
  flat?: boolean;
  /** its light reaches a little past both ends: a line whose words start at the page's edge */
  wide?: boolean;
  /** the control's name in src/lib/tel/vocab.js */
  uiId?: string;
  children?: React.ReactNode;
};

const Giving = Animated.createAnimatedComponent(Pressable);

export default function Tap({style, give = 0.965, flat, wide, uiId, children, onPress, onPressIn, onPressOut, ...rest}: Props) {
  const held = useRef<Animated.Value | null>(null);
  if (!held.current) held.current = new Animated.Value(0);
  const to = (v: number) => Animated.timing(held.current!, {toValue: v, duration: v ? motion.press : motion.out, easing: EASE, useNativeDriver: true}).start();
  const label = rest.accessibilityLabel;
  const since = useRef(0);
  const down = (e: GestureResponderEvent) => {
    since.current = e.nativeEvent.timestamp;
    onPressIn?.(e);
  };
  const press = onPress
    ? (e: GestureResponderEvent) => {
        // (the timer of a hold runs late while Aurora is busy, and a film began to play: the finger's own clock is right)
        if (rest.onLongPress && e.nativeEvent.timestamp - since.current >= (rest.delayLongPress ?? 500)) return rest.onLongPress(e);
        if (uiId) uiHit(uiId, 'touch');
        else if (label) trail('tap', {r: 'button', l: String(label).slice(0, 40)});
        onPress(e);
      }
    : undefined;
  if (flat)
    return (
      <Pressable hitSlop={4} {...rest} onPress={press} onPressIn={down} onPressOut={onPressOut} style={({pressed}) => [style, pressed && !wide && LIT]}>
        {wide
          ? ({pressed}) => (
              <>
                {pressed ? <View style={[LIT, WIDE]} /> : null}
                {children}
              </>
            )
          : children}
      </Pressable>
    );
  return (
    <Giving
      hitSlop={4}
      {...rest}
      onPress={press}
      onPressIn={(e: GestureResponderEvent) => {
        to(1);
        down(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        to(0);
        onPressOut?.(e);
      }}
      style={[style, {transform: [{scale: held.current.interpolate({inputRange: [0, 1], outputRange: [1, give]})}]}]}>
      {children}
    </Giving>
  );
}

const LIT = {backgroundColor: colors.fillStrong};
const WIDE = {...StyleSheet.absoluteFill, left: -12, right: -12, borderRadius: radius.picture} as const;
