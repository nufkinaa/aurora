import React, {useEffect, useState} from 'react';
import {Animated, StyleProp, StyleSheet, Text, ViewStyle} from 'react-native';
import {EASE_IN, SPRING, tween, useTimers, useValue} from './anim';
import {Star} from './Star';
import {PLAY, T} from './tokens';

// A remark that pops in, holds and leaves ("A pattern is showing: Comedy").
// `say.n` tells one remark from the next; the same remark is never replayed.
// Calm: it is there, still, for the same time.
export function Pill({say, calm = false, style}: {say: {text: string; n: number} | null; calm?: boolean; style?: StyleProp<ViewStyle>}) {
  const [shown, setShown] = useState<{text: string; n: number} | null>(null);
  const inV = useValue(0);
  const outV = useValue(0);
  const timers = useTimers();
  const n = say ? say.n : 0;
  const text = say ? say.text : '';
  useEffect(() => {
    if (!n || !text) {
      setShown(null);
      return;
    }
    setShown({text, n});
    const off = timers.after(T.pillIn + T.pillHold + T.pillOut, () => setShown(null));
    outV.setValue(0);
    if (calm) {
      inV.setValue(1);
      return off;
    }
    inV.setValue(0);
    const a = tween(inV, 1, T.pillIn, {easing: SPRING});
    const b = tween(outV, 1, T.pillOut, {delay: T.pillIn + T.pillHold, easing: EASE_IN});
    a.start();
    b.start();
    return () => {
      off();
      a.stop();
      b.stop();
    };
    // (the remark's number is its identity; the words come with it)
  }, [n, text, calm, inV, outV, timers]);
  if (!shown) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        style,
        {
          opacity: outV.interpolate({inputRange: [0, 1], outputRange: [1, 0]}),
          transform: [{translateY: outV.interpolate({inputRange: [0, 1], outputRange: [0, -8]})}],
        },
      ]}>
      <Animated.View
        style={[
          styles.pill,
          {
            opacity: inV.interpolate({inputRange: [0, 0.4, 1], outputRange: [0, 1, 1], extrapolate: 'clamp'}),
            transform: [{scale: inV.interpolate({inputRange: [0, 1], outputRange: [0.7, 1]})}],
          },
        ]}>
        <Star size={14} color={PLAY.gold} />
        <Text style={styles.pillText} numberOfLines={1}>
          {shown.text}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'center',
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: PLAY.pill,
    borderWidth: 1,
    borderColor: PLAY.line,
  },
  pillText: {color: PLAY.ink, fontSize: 15, lineHeight: 21, fontWeight: '800', includeFontPadding: false},
});
