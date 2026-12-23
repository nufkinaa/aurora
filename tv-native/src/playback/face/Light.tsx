// The light along a title: a line lit as far as you are. It is uncovered, not stretched: the same place
// of a film always has the same colour. Moved with transforms only, so a glide costs no layout.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, StyleSheet, View} from 'react-native';
import theme from '../../theme';

const {track} = theme;
const COLORS = `linear-gradient(90deg, ${track.colors.map((c, i) => `${c} ${track.stops[i] * 100}%`).join(', ')})`;

/** How far something is, 0 to 1: drawn there, or a value that Android moves it by. */
export type Far = number | Animated.Value;
type Shift = number | Animated.AnimatedInterpolation<number>;
/** A shift between two places; what is before `a` or past `b` stands at the end. */
export const along = (x: Far, from: number, to: number, a = 0, b = 1): Shift =>
  typeof x === 'number'
    ? from + Math.max(0, Math.min(1, (x - a) / (b - a))) * (to - from)
    : x.interpolate({inputRange: [a, b], outputRange: [from, to], extrapolate: 'clamp'});

/** Where nothing moves, a view of the plain kind: it is there sooner. */
export const boxOf = (x: Far) => (typeof x === 'number' ? View : Animated.View) as typeof Animated.View;

export const Light = React.memo(({share, width, height}: {share: Far; width: number; height: number}) => {
  const Box = boxOf(share);
  return (
    <View style={[styles.ground, {width, height, borderRadius: height / 2}]}>
      <Box collapsable={false} style={[styles.window, {width, height, transform: [{translateX: along(share, -width, 0)}]}]}>
        <Box collapsable={false} style={[styles.light, {width, height, transform: [{translateX: along(share, width, 0)}]}]} />
      </Box>
    </View>
  );
});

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
  return <Light share={a} width={width} height={height} />;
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
