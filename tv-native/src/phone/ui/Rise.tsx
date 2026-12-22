// The sky that moves while something is on its way: the light comes up from behind the edge. Soft shapes
// drawn once and moved by the native side; it is still where a phone is slow or motion is turned off.
import React, {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, Easing, StyleSheet, View} from 'react-native';
import {LOW_END} from '../lowEnd';

// where each stands, its light, how long it takes to lean over
const RAYS = [
  {left: '-10%', rgb: '70,240,166', ms: 7000},
  {left: '9%', rgb: '67,211,196', ms: 8200},
  {left: '27%', rgb: '80,170,240', ms: 6400},
  {left: '46%', rgb: '111,141,255', ms: 9000},
  {left: '64%', rgb: '165,107,255', ms: 7600},
] as const;

function Ray({left, rgb, ms, still}: (typeof RAYS)[number] & {still: boolean}) {
  const at = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    if (still) return;
    const to = (v: number) => Animated.timing(at, {toValue: v, duration: ms, easing: Easing.inOut(Easing.quad), useNativeDriver: true, isInteraction: false});
    const loop = Animated.loop(Animated.sequence([to(1), to(0)]));
    loop.start();
    return () => loop.stop();
  }, [at, ms, still]);
  const lean = (a: number | string, b: number | string) => at.interpolate({inputRange: [0, 1], outputRange: [a, b] as number[]});
  return (
    <Animated.View
      style={[
        s.ray,
        {left, experimental_backgroundImage: `radial-gradient(ellipse 50% 100% at 50% 100%, rgba(${rgb},0.62), rgba(${rgb},0.26) 45%, rgba(${rgb},0) 100%)`},
        {opacity: lean(0.45, 0.95), transform: [{translateX: lean(-14, 14)}, {scaleY: lean(0.74, 1.08)}, {skewX: lean('-7deg', '7deg')}]},
      ]}
    />
  );
}

export default function Rise() {
  const [still, setStill] = useState(LOW_END);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(on => on && setStill(true), () => {});
  }, []);
  return (
    <View pointerEvents="none" style={s.sky}>
      {RAYS.map(r => (
        <Ray key={r.rgb} {...r} still={still} />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  sky: {position: 'absolute', left: 0, right: 0, bottom: 0, height: '52%'},
  ray: {position: 'absolute', bottom: 0, width: '46%', height: '100%', transformOrigin: '50% 100%'},
});
