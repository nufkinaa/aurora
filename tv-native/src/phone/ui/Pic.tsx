// A picture that fills its box, asked for at the width it is drawn. `from`: where to try, best first;
// when none of them answers, the title's name stands in.
import React, {useState} from 'react';
import {Image, ImageStyle, PixelRatio, StyleProp, StyleSheet, Text, View} from 'react-native';
import {ART_LADDER, artSrc as sized, HeroItem} from '../../api';
import {lyingPictures, otherPoster} from '../../cardArt';
import {initials} from '../../initials';
import {imdbOf, nameOf} from '../../leadWords';
import {FADE_MS} from '../lowEnd';
import {colors, type} from '../theme';

/** Never asked for wider than the server's widest: past that a phone would fetch the original itself. */
export const artSrc = (path: string | null | undefined, dp: number): ReturnType<typeof sized> => (path?.startsWith('file:') ? {src: {uri: path}, sized: true} : sized(path, Math.min(dp, Math.floor(ART_LADDER[ART_LADDER.length - 1] / PixelRatio.get()))));

const SMALL = 64;
const HUB = 'https://images.metahub.space';
type From = (string | null | undefined)[];
/** A title's landscape picture. */
export const wideArt = (i: HeroItem): From => lyingPictures(i);
/** A title's poster. */
export const posterArt = (i: HeroItem): From => [i.cover || i.poster, otherPoster({imdbId: imdbOf(i), type: i.type, title: nameOf(i), year: i.year})];
export const logoArt = (imdb: string) => `${HUB}/logo/medium/${imdb}/img`;

type Props = {
  from: From;
  /** how wide it is drawn */
  width: number;
  /** the title, for when there is no picture (a small one has room for its first letters) */
  name?: string;
  radius?: number;
  /** the hairline round it, when it has corners of its own */
  rim?: boolean;
  style?: StyleProp<ImageStyle>;
};

export default function Pic({from, width, name, radius = 0, rim = radius > 0, style}: Props) {
  const tries = from.filter((p): p is string => !!p);
  const [at, setAt] = useState({of: tries[0], n: 0});
  const n = at.of === tries[0] ? at.n : 0;
  const {src} = artSrc(tries[n], width);
  if (!src && !name) return null;
  return (
    <>
      {src ? (
        <Image source={src} style={[StyleSheet.absoluteFill, {borderRadius: radius}, style]} resizeMode="cover" fadeDuration={FADE_MS} onError={() => setAt({of: tries[0], n: n + 1})} />
      ) : (
        <View style={[StyleSheet.absoluteFill, s.none, width < SMALL && s.close]}>
          <Text style={[type.name, s.name]} numberOfLines={4} allowFontScaling={width >= SMALL}>
            {width < SMALL ? initials(name!) : name}
          </Text>
        </View>
      )}
      {rim ? <View style={[StyleSheet.absoluteFill, s.rim, {borderRadius: radius}]} pointerEvents="none" /> : null}
    </>
  );
}

const s = StyleSheet.create({
  rim: {borderWidth: 1, borderColor: colors.rim},
  none: {alignItems: 'center', justifyContent: 'center', padding: 10},
  close: {padding: 0},
  name: {color: colors.textDim, textAlign: 'center'},
});
