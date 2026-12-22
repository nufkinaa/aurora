// Aurora Play — the star, and the soft light that goes with it. Both are white
// baked pictures tinted where they are used (tools/gen_play_kit.py); the star
// is the website's own 24 x 24 path.
import React from 'react';
import {Image, ImageStyle, StyleProp} from 'react-native';
import theme from '../theme';

export const STAR_SRC = require('../assets/play-star.png');
export const GLOW_SRC = require('../assets/play-glow.png');

export function Star({size = 16, color = theme.colors.star, style}: {size?: number; color?: string; style?: StyleProp<ImageStyle>}) {
  return <Image source={STAR_SRC} fadeDuration={0} style={[{width: size, height: size, tintColor: color}, style]} />;
}
