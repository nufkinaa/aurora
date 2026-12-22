// A page's outline while its first answer is on the way: shapes where the pictures and words will
// stand, breathing together.
import React, {useEffect} from 'react';
import {Animated, StyleProp, View, ViewStyle, useWindowDimensions} from 'react-native';
import {cardWidth} from './Card';
import {colors, radius, space} from '../theme';

const breath = new Animated.Value(1);
let shown = 0;
let loop: Animated.CompositeAnimation | null = null;
const useBreath = () =>
  useEffect(() => {
    if (!shown++) {
      const to = (v: number) => Animated.timing(breath, {toValue: v, duration: 950, useNativeDriver: true, isInteraction: false});
      loop = Animated.loop(Animated.sequence([to(0.45), to(1)]));
      loop.start();
    }
    return () => {
      if (--shown) return;
      loop?.stop();
      breath.setValue(1);
    };
  }, []);

export default function Bone({w, h, r = radius.picture, style}: {w?: number | `${number}%`; h?: number; r?: number; style?: StyleProp<ViewStyle>}) {
  useBreath();
  return <Animated.View style={[{width: w, height: h, borderRadius: r, backgroundColor: colors.fillStrong, opacity: breath}, style]} />;
}

/** A row of titles that is not here yet. */
export function BoneShelf({wide}: {wide?: boolean}) {
  const {width} = useWindowDimensions();
  const w = cardWidth(width, wide);
  return (
    <View style={{marginBottom: space.row, overflow: 'hidden'}}>
      <Bone w={150} h={20} r={7} style={{marginLeft: space.page, marginBottom: 14}} />
      <View style={{flexDirection: 'row', gap: space.gap, marginLeft: space.page}}>
        {[0, 1, 2, 3].map(i => (
          <Bone key={i} w={w} h={Math.round(wide ? (w * 9) / 16 : w * 1.5)} />
        ))}
      </View>
    </View>
  );
}
