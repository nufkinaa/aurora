// A line and how far it is: the light's colours belong to the whole of it and are uncovered as it goes,
// with a dot where it is. Only transforms move, so it may follow a finger.
import React from 'react';
import {Animated, StyleSheet, View} from 'react-native';
import {ramp} from '../theme';

type Props = {
  /** 0 to 1 */
  x: Animated.Value;
  /** its length, once it is laid out */
  wide: number;
  height: number;
  dot: number;
  /** drawn in the line, under the light */
  under?: React.ReactNode;
  /** drawn in the line, over it */
  over?: React.ReactNode;
};

export default function LightLine({x, wide, height, dot, under, over}: Props) {
  const out = x.interpolate({inputRange: [0, 1], outputRange: [-wide, 0]});
  const back = x.interpolate({inputRange: [0, 1], outputRange: [wide, 0]});
  return (
    <>
      <View style={[s.line, {height, borderRadius: height}]} pointerEvents="none">
        {under}
        <Animated.View style={[s.whole, s.done, {transform: [{translateX: out}]}]}>
          <Animated.View style={[s.whole, s.light, {transform: [{translateX: back}]}]} />
        </Animated.View>
        {over}
      </View>
      {dot ? <Animated.View pointerEvents="none" style={[s.dot, {width: dot, height: dot, borderRadius: dot, transform: [{translateX: Animated.add(Animated.multiply(x, wide), -dot / 2)}]}]} /> : null}
    </>
  );
}

const s = StyleSheet.create({
  line: {overflow: 'hidden', backgroundColor: 'rgba(226,222,255,0.24)'},
  whole: {...StyleSheet.absoluteFill},
  done: {overflow: 'hidden'},
  light: {experimental_backgroundImage: ramp.track},
  dot: {position: 'absolute', left: 0, backgroundColor: '#ffffff', boxShadow: '0 1px 6px rgba(0,0,0,0.5)'},
});
