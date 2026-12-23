// A person as a circle: their picture, the character they chose, or the first letters of their name.
import React, {useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import {artSrc, ImgSource} from '../api';
import CharacterPic, {characterOf} from '../character';
import theme from '../theme';

const initials = (name: string) => name.split(/\s+/).map(w => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();

export default function Face({name, uri, emoji, color, size = 40, alive}: {name: string; uri?: string | null; emoji?: string | null; color?: string | null; size?: number; alive?: boolean}) {
  const [broken, setBroken] = useState<string | null>(null); // the address that did not load (another one may)
  const pic = uri && uri !== broken ? artSrc(uri, size) : null;
  const art = pic ? null : characterOf(emoji);
  const ground = pic ? null : color || art?.colour;
  return (
    <View style={[styles.face, {width: size, height: size, borderRadius: size / 2}, !!ground && {backgroundColor: ground}]}>
      {art ? <CharacterPic of={art} size={size} alive={alive} /> : <Text style={[styles.letters, {fontSize: Math.round(size * (emoji ? 0.5 : 0.36))}]}>{emoji || initials(name)}</Text>}
      {pic && pic.src ? (
        <Image
          source={pic.src as ImgSource}
          style={{position: 'absolute', width: size, height: size}}
          resizeMode="cover"
          resizeMethod={pic.sized ? 'auto' : 'resize'}
          fadeDuration={0}
          onError={() => setBroken(uri as string)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  face: {backgroundColor: '#2a2744', alignItems: 'center', justifyContent: 'center', overflow: 'hidden'},
  letters: {color: theme.colors.text, fontWeight: '700'},
});
