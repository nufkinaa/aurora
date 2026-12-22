// What the player's parts are made of.
//   Key      a white drawing over the film with no box round it: what a finger presses
//   Arrive   something that comes up into its place, and is simply gone
//   Shown    something that fades with the controls, and cannot be pressed while it is away
//   GlassBtn a word on glass over the picture
import React, {useEffect, useRef} from 'react';
import {Animated, StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import Icon, {IconName} from '../ui/Icon';
import Tap from '../ui/Tap';
import {colors, EASE, FIXED, motion, radius, size, type} from '../theme';
import {FADE, FILL, GLASS, KEY, KEY_ICON, ON_FILM} from './look';

type KeyProps = {icon: IconName; says: string; onPress: () => void; uiId?: string; box?: number; draw?: number; on?: boolean; children?: React.ReactNode; style?: StyleProp<ViewStyle>};
export const Key = ({icon, says, onPress, uiId, box = KEY, draw = KEY_ICON, on, children, style}: KeyProps) => (
  <Tap give={0.9} uiId={uiId} hitSlop={0} accessibilityRole="button" accessibilityLabel={says} accessibilityState={on === undefined ? undefined : {selected: on}} onPress={onPress} style={[s.key, {minWidth: box, height: box}, on && s.on, style]}>
    <Icon name={icon} size={draw} color="#ffffff" />
    {children}
  </Tap>
);

export function Arrive({children, style, from = 14, side}: {children: React.ReactNode; style?: StyleProp<ViewStyle>; from?: number; /** in from the right */ side?: boolean}) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(a, {toValue: 1, duration: motion.in, easing: EASE, useNativeDriver: true}).start();
  }, [a]);
  const move = a.interpolate({inputRange: [0, 1], outputRange: [from, 0]});
  return <Animated.View style={[style, {opacity: a.interpolate({inputRange: [0, 0.6, 1], outputRange: [0, 1, 1]}), transform: [side ? {translateX: move} : {translateY: move}]}]}>{children}</Animated.View>;
}

export function Shown({on, children, style}: {on: boolean; children: React.ReactNode; style?: StyleProp<ViewStyle>}) {
  const a = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(a, {toValue: on ? 1 : 0, duration: on ? FADE.in : FADE.out, useNativeDriver: true}).start();
  }, [a, on]);
  return (
    <Animated.View style={[style, {opacity: a}]} pointerEvents={on ? 'box-none' : 'none'} importantForAccessibility={on ? 'auto' : 'no-hide-descendants'}>
      {children}
    </Animated.View>
  );
}

export const GlassBtn = ({label, icon, uiId, says, onPress, style}: {label: string; icon?: IconName; uiId?: string; says?: string; onPress: () => void; style?: StyleProp<ViewStyle>}) => (
  <Tap uiId={uiId} accessibilityRole="button" accessibilityLabel={says || label} onPress={onPress} style={[GLASS, s.glass, style]}>
    {icon ? <Icon name={icon} size={20} color={colors.text} /> : null}
    <Text style={type.button} numberOfLines={1} maxFontSizeMultiplier={FIXED}>
      {label}
    </Text>
  </Tap>
);

/** A word to press on glass that is already there. */
export const Word = ({label, uiId, quiet, tight, onPress}: {label: string; uiId?: string; quiet?: boolean; /** one of a row */ tight?: boolean; onPress: () => void}) => (
  <Tap uiId={uiId} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[s.word, quiet ? s.quiet : s.fill, tight && s.tight]}>
    <Text style={[type.button, quiet && s.dim]} numberOfLines={1} maxFontSizeMultiplier={FIXED}>
      {label}
    </Text>
  </Tap>
);

/** The words of a wait, on the picture. */
export const OnFilm = ({children, lines = 2, style}: {children: React.ReactNode; lines?: number; style?: StyleProp<ViewStyle>}) => (
  <View style={style} pointerEvents="none">
    <Text style={[type.name, ON_FILM, s.middle]} numberOfLines={lines}>
      {children}
    </Text>
  </View>
);

const s = StyleSheet.create({
  key: {borderRadius: 16, alignItems: 'center', justifyContent: 'center', flexDirection: 'row'},
  on: {backgroundColor: 'rgba(226,222,255,0.18)'},
  glass: {minHeight: 50, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10},
  word: {minHeight: 48, paddingHorizontal: 15, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center'},
  fill: {backgroundColor: FILL},
  quiet: {minHeight: size.tap, paddingHorizontal: 10},
  tight: {paddingHorizontal: 11},
  dim: {color: colors.textDim},
  middle: {textAlign: 'center'},
});
