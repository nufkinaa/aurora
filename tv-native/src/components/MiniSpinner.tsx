// The small waiting ring: an 18px ring with one bright quarter,
// one turn every 0.8s.
import React, {useEffect, useRef} from 'react';
import {Animated, Easing} from 'react-native';
import theme from '../theme';

const {colors} = theme;
const SIZE = 18;

export default function MiniSpinner() {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(t, {
        toValue: 1,
        duration: 800,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [t]);
  return (
    <Animated.View
      style={{
        width: SIZE,
        height: SIZE,
        borderRadius: SIZE / 2,
        borderWidth: 2,
        borderColor: 'rgba(255,255,255,0.2)',
        borderTopColor: colors.white,
        transform: [
          {rotate: t.interpolate({inputRange: [0, 1], outputRange: ['0deg', '360deg']})},
        ],
      }}
    />
  );
}
