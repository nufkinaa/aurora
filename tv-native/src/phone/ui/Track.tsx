// How far: the colours belong to the whole track, and as much of it is shown as has been watched.
import React from 'react';
import {StyleProp, StyleSheet, View, ViewStyle} from 'react-native';
import {ramp, size} from '../theme';

/** `point`: a light where they are. */
export default function Track({share, style, point}: {share: number; style?: StyleProp<ViewStyle>; point?: boolean}) {
  const part = Math.min(1, Math.max(0, share));
  const line = (
    <View style={[s.track, !point && style]}>
      <View style={[s.done, {width: `${part * 100}%`}]}>{part > 0 ? <View style={[s.colours, {width: `${100 / part}%`}]} /> : null}</View>
    </View>
  );
  if (!point) return line;
  return (
    <View style={style}>
      {line}
      <View style={[s.point, {left: `${part * 100}%`}]} pointerEvents="none" />
    </View>
  );
}
const GLOW = 34;

const s = StyleSheet.create({
  track: {height: size.track, borderRadius: size.track, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.26)'},
  point: {position: 'absolute', top: (size.track - GLOW) / 2, width: GLOW, height: GLOW, marginLeft: -GLOW / 2, experimental_backgroundImage: 'radial-gradient(circle closest-side at 50% 50%, #ffffff 0%, #ffffff 13%, rgba(214,230,255,0.55) 22%, rgba(150,190,255,0.2) 45%, rgba(150,190,255,0) 70%)'},
  done: {height: '100%', borderRadius: size.track, overflow: 'hidden'},
  colours: {height: '100%', experimental_backgroundImage: ramp.track},
});
