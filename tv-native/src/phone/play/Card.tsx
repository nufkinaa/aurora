// The picture of a year, to share: 1080 by 1920, small on its page and sent at its full size. It stands on the
// same planet as the show, under the same light.
import React, {useMemo, useRef} from 'react';
import {findNodeHandle, Image, StyleSheet, Text, View} from 'react-native';
import {useValue} from '../../play/anim';
import {phoneLook} from '../../play/wrapped/look';
import Stage from '../../play/wrapped/Stage';
import {showToast} from '../../toast';
import {FAMILY} from '../../typeface';
import {phoneNative} from '../native';
import {colors} from '../theme';
import Pic from '../ui/Pic';
import type {CardWords} from './yearWords';

const NIGHT = require('../../assets/night.png');
const W = 1080;
const H = 1920;

type Props = {words: CardWords; byHour: number[] | undefined; width: number};
export type CardRef = React.RefObject<View | null>;

export default React.forwardRef<View, Props>(function Card({words: c, byHour, width}, ref) {
  const u = width / W;
  const whole = useValue(1);
  const look = useMemo(() => ({...phoneLook(width, H * u, 0, 0), crest: 1094 * u, fall: 96 * u, tall: 720 * u, sun: 0}), [width, u]);
  const text = (size: number, line: number, weight: '400' | '600' | '700', color: string = colors.text) => ({
    color,
    fontFamily: FAMILY,
    fontSize: size * u,
    lineHeight: line * u,
    fontWeight: weight,
    letterSpacing: -0.03 * size * u,
    textAlign: 'center' as const,
  });
  const one = {numberOfLines: 1, adjustsFontSizeToFit: true, allowFontScaling: false};
  return (
    <View ref={ref} collapsable={false} style={[s.card, {width, height: H * u}]} accessible accessibilityRole="image" accessibilityLabel={c.say}>
      <Image source={NIGHT} fadeDuration={0} style={[StyleSheet.absoluteFill, s.night]} resizeMode="cover" />
      <Stage at={whole} light={1} byHour={byHour} calm look={look} />
      <View style={[s.words, {top: 128 * u, paddingHorizontal: 92 * u}]}>
        <Text {...one} style={text(62, 78, '600')}>
          {c.who}
        </Text>
        <Text {...one} style={text(300, 330, '700')}>
          {c.value}
        </Text>
        <Text {...one} style={text(56, 72, '600')}>
          {c.unit}
        </Text>
      </View>
      <View style={[s.words, {top: 1236 * u, paddingHorizontal: 92 * u}]}>
        <Text {...one} style={text(88, 112, '700')}>
          {c.type}
        </Text>
        <Text allowFontScaling={false} numberOfLines={2} textBreakStrategy="balanced" style={[text(36, 50, '400', colors.textDim), {marginTop: 8 * u}]}>
          {c.verdict}
        </Text>
      </View>
      {c.top ? (
        <View style={[s.top, {left: 92 * u, right: 92 * u, top: 1526 * u, height: 264 * u, gap: 40 * u}]}>
          {c.top.poster ? (
            <View style={{width: 176 * u, height: 264 * u, borderRadius: 24 * u, overflow: 'hidden', backgroundColor: colors.picture}}>
              <Pic from={[c.top.poster]} width={176} />
            </View>
          ) : null}
          <View style={s.topWords}>
            <Text {...one} style={[text(32, 44, '400', colors.textDim), s.start]}>
              Watched the most
            </Text>
            <Text allowFontScaling={false} numberOfLines={2} style={[text(54, 62, '700'), s.start, {marginVertical: 6 * u}]}>
              {c.top.name}
            </Text>
            <Text {...one} style={[text(32, 44, '400', colors.textDim), s.start]}>
              {c.top.line}
            </Text>
          </View>
        </View>
      ) : null}
      <Text allowFontScaling={false} style={[text(30, 40, '600', colors.textFaint), s.words, {top: 1836 * u}]}>
        Aurora Wrapped
      </Text>
    </View>
  );
});

/** The picture and what sends it on: `ref` on the card, `send` on the press. */
export const useCard = (words: CardWords | null, year: number) => {
  const ref = useRef<View>(null);
  const send = async () => {
    const tag = findNodeHandle(ref.current);
    const sent = !!words && tag != null && (await phoneNative.shareView(tag, W, `aurora-wrapped-${year}.png`, 'Aurora Wrapped', words.share));
    if (!sent) showToast("The picture couldn't be shared.");
  };
  return {ref, send};
};

const s = StyleSheet.create({
  card: {backgroundColor: colors.bg, overflow: 'hidden'},
  night: {width: '100%', height: '100%'},
  words: {position: 'absolute', left: 0, right: 0},
  top: {position: 'absolute', flexDirection: 'row', alignItems: 'center'},
  topWords: {flex: 1, minWidth: 0},
  start: {textAlign: 'left'},
});
