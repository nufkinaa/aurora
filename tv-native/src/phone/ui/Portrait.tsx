// Somebody who makes films: their photo, over the first letter of their name until it is there.
import React, {useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import {artSrc} from './Pic';
import {colors, type} from '../theme';

export default function Portrait({name, photo, size, round}: {name: string; photo?: string | null; size: number; round?: boolean}) {
  const [bad, setBad] = useState<string | null>(null);
  const {src} = artSrc(photo && photo !== bad ? photo : null, size);
  const radius = round ? size / 2 : size / 3.6;
  return (
    <View style={[s.box, {width: size, height: size, borderRadius: radius}]} importantForAccessibility="no-hide-descendants">
      <Text style={[type.sheet, {fontSize: size * 0.36, lineHeight: size * 0.5}, s.letter]} allowFontScaling={false}>
        {name.trim().charAt(0)}
      </Text>
      {src ? <Image source={src} style={[StyleSheet.absoluteFill, {borderRadius: radius}]} resizeMode="cover" fadeDuration={0} onError={() => setBad(photo || null)} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  box: {alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: colors.picture},
  letter: {color: colors.textDim},
});
