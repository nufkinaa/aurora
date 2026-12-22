// The deck under the two real cards of a game: two plates, then one, then none as the cards run out
// (`left`: the cards still to answer, the top one included).
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {layerAt, platesOf} from './deck';
import {PLAY} from './tokens';

export function Plates({left, width, height, radius = 18}: {left: number; width: number; height: number; radius?: number}) {
  const n = platesOf(left);
  if (!n) return null;
  const a = layerAt(1, height);
  const b = layerAt(2, height);
  return (
    <>
      {n > 1 ? (
        <View
          pointerEvents="none"
          style={[styles.plate, {width, height, borderRadius: radius, backgroundColor: PLAY.plateLow, transform: [{translateY: b.translateY}, {scale: b.scale}]}]}
        />
      ) : null}
      <View
        pointerEvents="none"
        style={[styles.plate, {width, height, borderRadius: radius, backgroundColor: PLAY.plate, transform: [{translateY: a.translateY}, {scale: a.scale}]}]}
      />
    </>
  );
}

const styles = StyleSheet.create({
  plate: {position: 'absolute', left: 0, top: 0, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)'},
});
