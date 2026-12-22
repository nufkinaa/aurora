// How far: the colours belong to the whole track, and as much of it is shown as has been watched.
import React from 'react';
import {StyleProp, StyleSheet, View, ViewStyle} from 'react-native';
import {ramp, size} from '../theme';

export default function Track({share, style}: {share: number; style?: StyleProp<ViewStyle>}) {
  const part = Math.min(1, Math.max(0, share));
  return (
    <View style={[s.track, style]}>
      <View style={[s.done, {width: `${part * 100}%`}]}>{part > 0 ? <View style={[s.colours, {width: `${100 / part}%`}]} /> : null}</View>
    </View>
  );
}

const s = StyleSheet.create({
  track: {height: size.track, borderRadius: size.track, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.26)'},
  done: {height: '100%', borderRadius: size.track, overflow: 'hidden'},
  colours: {height: '100%', experimental_backgroundImage: ramp.track},
});
