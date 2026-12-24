// A few words in the watched line's own light, green to violet: each letter has the colour of its place.
import React from 'react';
import {StyleProp, Text, TextStyle} from 'react-native';
import {track} from '../theme';

const part = (hex: string, i: number) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
/** The light at `p`, 0 to 1. */
export const litAt = (p: number) => {
  const i = Math.max(1, track.stops.findIndex(x => x >= p));
  const k = (p - track.stops[i - 1]) / (track.stops[i] - track.stops[i - 1]);
  return `rgb(${[0, 1, 2].map(c => Math.round(part(track.colors[i - 1], c) * (1 - k) + part(track.colors[i], c) * k)).join(',')})`;
};

export default function Lit({children, style}: {children: string; style?: StyleProp<TextStyle>}) {
  return (
    <Text style={style} numberOfLines={1}>
      {[...children].map((c, i) => (
        <Text key={i} style={{color: litAt(i / Math.max(1, children.length - 1))}}>
          {c}
        </Text>
      ))}
    </Text>
  );
}
