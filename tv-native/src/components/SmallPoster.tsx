// The small poster at the head of a title's line: its own picture, then the server's other one. With
// neither, the first letters of the name: the name itself stands beside it, and would not be readable here.
import React, {useState} from 'react';
import {Image, StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import {artSrc, ImgSource} from '../api';
import {otherPoster} from '../cardArt';
import {initials} from '../initials';
import theme from '../theme';

type Of = {title: string; type?: string; imdbId?: string | null; year?: number | string | null};
export default function SmallPoster({of, picture, width, style}: {of: Of; picture?: string | null; width: number; style: StyleProp<ViewStyle>}) {
  const tries = [picture, otherPoster(of)].filter(Boolean) as string[];
  const [bad, setBad] = useState(0);
  const src = artSrc(tries[bad], width).src;
  return (
    <View style={[style, styles.box]}>
      {src ? (
        <Image key={bad} source={src as ImgSource} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0} onError={() => setBad(bad + 1)} />
      ) : (
        <Text style={[styles.letters, {fontSize: Math.round(width * 0.42)}]}>{initials(of.title)}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {alignItems: 'center', justifyContent: 'center'},
  letters: {color: theme.colors.textDim, fontWeight: '700'},
});
