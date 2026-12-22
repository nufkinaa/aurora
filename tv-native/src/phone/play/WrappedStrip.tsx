// Wrapped season's strip on the phone's Home (under the greeting, above the
// shelves): Aurora's own night with the story's curtain hung in it, a gold
// star, "Your 2026 Wrapped is ready" / "See your year". One glint crosses it
// when it first shows — once, on the native driver — and then it is still:
// Home is a list that scrolls, and nothing on it should keep drawing.
// When it is shown at all: ../../wrappedSeason.ts.
import React, {useEffect} from 'react';
import {Animated, Image, StyleSheet, Text, View} from 'react-native';
import Tap from '../ui/Tap';
import {tween, useCalm, useValue} from '../../play/anim';
import {CURTAIN_SRC} from '../../play/Sky';
import {Star} from '../../play/Star';
import {PLAY} from '../../play/tokens';
import {GUTTER} from '../old/theme';
import {WRAPPED_SHORTCUT} from '../../wrappedSeason';
import {AURORA, GOLDFILL} from './ui';

export default function WrappedStrip({onPress}: {onPress: () => void}) {
  const calm = useCalm();
  const glint = useValue(0);
  useEffect(() => {
    if (calm) return;
    const a = tween(glint, 1, 1100, {delay: 700});
    a.start();
    return () => a.stop();
  }, [calm, glint]);
  return (
    <Tap uiId="home.wrapped" flat onPress={onPress} accessibilityRole="button" accessibilityLabel={`${WRAPPED_SHORTCUT.title}. ${WRAPPED_SHORTCUT.sub}.`} style={st.strip} testID="home-wrapped">
      <Image source={CURTAIN_SRC} fadeDuration={0} resizeMode="stretch" style={st.curtain} />
      <View style={st.line} />
      <View style={st.medal}>
        <Star size={20} color={PLAY.goldInk} />
      </View>
      <View style={st.words}>
        <Text style={st.title} numberOfLines={1}>
          {WRAPPED_SHORTCUT.title}
        </Text>
        <Text style={st.sub} numberOfLines={1}>
          {WRAPPED_SHORTCUT.sub}
        </Text>
      </View>
      <Text style={st.go}>›</Text>
      {calm ? null : (
        <Animated.View
          pointerEvents="none"
          style={[st.glint, {opacity: glint.interpolate({inputRange: [0, 0.1, 0.9, 1], outputRange: [0, 1, 1, 0]}), transform: [{translateX: glint.interpolate({inputRange: [0, 1], outputRange: [-120, 460]})}, {skewX: '-18deg'}]}]}
        />
      )}
    </Tap>
  );
}

const st = StyleSheet.create({
  strip: {
    marginHorizontal: GUTTER,
    marginTop: 14,
    marginBottom: 4,
    height: 68,
    borderRadius: 22,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    backgroundColor: PLAY.night1,
    experimental_backgroundImage: 'linear-gradient(120deg, #120e34 0%, #080a1d 55%, #04141c 100%)',
    borderWidth: 1,
    borderColor: 'rgba(255,209,102,0.38)',
  },
  curtain: {position: 'absolute', left: 0, right: 0, top: -30, width: '100%', height: 130, tintColor: PLAY.green, opacity: 0.5},
  line: {position: 'absolute', left: 0, right: 0, top: 0, height: 2, backgroundColor: PLAY.green, experimental_backgroundImage: AURORA},
  medal: {width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: PLAY.gold, experimental_backgroundImage: GOLDFILL},
  words: {flex: 1},
  title: {color: PLAY.ink, fontSize: 16.5, lineHeight: 21, fontWeight: '900', letterSpacing: -0.2},
  sub: {color: PLAY.gold, fontSize: 13.5, lineHeight: 18, fontWeight: '800'},
  go: {color: PLAY.gold, fontSize: 26, lineHeight: 28, fontWeight: '900', marginRight: 2},
  glint: {position: 'absolute', top: 0, bottom: 0, left: 0, width: 70, experimental_backgroundImage: 'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,242,194,0.3) 50%, rgba(255,255,255,0) 100%)'},
});
