// The light along a title: a line lit as far as you are. It is uncovered, not stretched: the same place
// of a film always has the same colour. Moved with transforms only, so a glide costs no layout.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, StyleSheet, View} from 'react-native';
import theme from '../../theme';

const {track} = theme;
const COLORS = `linear-gradient(90deg, ${track.colors.map((c, i) => `${c} ${track.stops[i] * 100}%`).join(', ')})`;

type Shift = number | Animated.AnimatedInterpolation<number>;
const Lit = ({width, height, out, back}: {width: number; height: number; out: Shift; back: Shift}) => (
  <View style={[styles.ground, {width, height, borderRadius: height / 2}]}>
    <Animated.View style={[styles.window, {width, height, transform: [{translateX: out}]}]}>
      <Animated.View style={[styles.light, {width, height, transform: [{translateX: back}]}]} />
    </Animated.View>
  </View>
);

export function Light({share, width, height}: {share: number; width: number; height: number}) {
  const rest = width * (1 - Math.max(0, Math.min(1, share || 0)));
  return <Lit width={width} height={height} out={-rest} back={rest} />;
}

/** Lit as far as `x`, which moves by itself (0 to `width`). */
export const LightTo = ({x, width, height}: {x: Animated.Value; width: number; height: number}) => (
  <Lit
    width={width}
    height={height}
    out={x.interpolate({inputRange: [0, width], outputRange: [-width, 0]})}
    back={x.interpolate({inputRange: [0, width], outputRange: [width, 0]})}
  />
);

/** Fills in `seconds`; stands still while `hold`. */
export function CountLight({seconds, width, height, hold}: {seconds: number; width: number; height: number; hold?: boolean}) {
  const a = useRef(new Animated.Value(0)).current;
  const at = useRef(0);
  const [whole] = useState(Math.max(1, seconds));
  useEffect(() => {
    if (hold) return;
    Animated.timing(a, {toValue: 1, duration: (1 - at.current) * whole * 1000, easing: Easing.linear, useNativeDriver: true, isInteraction: false}).start();
    return () => a.stopAnimation(v => void (at.current = v));
  }, [a, whole, hold]);
  return (
    <Lit
      width={width}
      height={height}
      out={a.interpolate({inputRange: [0, 1], outputRange: [-width, 0]})}
      back={a.interpolate({inputRange: [0, 1], outputRange: [width, 0]})}
    />
  );
}

/** Something is on its way: a short light that travels along the line. */
export function Travelling({width, height}: {width: number; height: number}) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const run = Animated.loop(Animated.timing(a, {toValue: 1, duration: 2200, easing: Easing.inOut(Easing.quad), useNativeDriver: true, isInteraction: false}));
    run.start();
    return () => run.stop();
  }, [a]);
  const long = Math.round(width * 0.22);
  const x = a.interpolate({inputRange: [0, 1], outputRange: [-long, width]});
  return (
    <View style={[styles.ground, {width, height, borderRadius: height / 2}]}>
      <Animated.View style={[styles.window, {width: long, height, borderRadius: height / 2, transform: [{translateX: x}]}]}>
        <Animated.View style={[styles.light, {width, height, transform: [{translateX: Animated.multiply(x, -1)}]}]} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  ground: {backgroundColor: 'rgba(226,222,255,0.24)', overflow: 'hidden'},
  window: {position: 'absolute', left: 0, top: 0, overflow: 'hidden'},
  light: {position: 'absolute', left: 0, top: 0, experimental_backgroundImage: COLORS},
});
