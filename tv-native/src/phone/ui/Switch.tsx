// On or off. It only shows it: the line it stands on is what is pressed (ui/Line.tsx `on`).
import React, {useEffect, useRef} from 'react';
import {Animated, StyleSheet, View} from 'react-native';
import {colors, EASE} from '../theme';

export default function Switch({on}: {on: boolean}) {
  const x = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(x, {toValue: on ? 1 : 0, duration: 240, easing: EASE, useNativeDriver: true}).start();
  }, [on, x]);
  return (
    <View style={s.track} importantForAccessibility="no-hide-descendants">
      <Animated.View style={[StyleSheet.absoluteFill, s.on, {opacity: x}]} />
      <Animated.View style={[s.knob, {transform: [{translateX: x.interpolate({inputRange: [0, 1], outputRange: [0, 21]})}]}]} />
    </View>
  );
}

const s = StyleSheet.create({
  track: {width: 52, height: 31, borderRadius: 16, padding: 3, backgroundColor: 'rgba(226,222,255,0.18)', overflow: 'hidden'},
  on: {backgroundColor: colors.on},
  knob: {width: 25, height: 25, borderRadius: 13, backgroundColor: '#ffffff'},
});
