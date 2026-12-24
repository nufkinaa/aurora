// The bar at the top of a page: Aurora's mark on a tab, Back on a page that was opened. It lies over the
// picture, turns into a calm sheet once the page moves, leaves while one reads down and is back the
// moment one turns. The page gives its scroll to `useTop()`; nothing renders while it moves.
import React, {useState} from 'react';
import {Animated, Image, NativeScrollEvent, NativeSyntheticEvent, StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {IconBtn} from './Btn';
import Tap from './Tap';
import {useSides} from './sides';
import {setTab} from '../tabs';
import {colors, EASE, motion, ramp, size, space, type} from '../theme';

const MARK = require('../assets/icon.png');
const MOVED = 40;
const AWAY = 360;
const TURN = 8;
const FADE_BELOW = 10; // (a page name stands right under the bar)
const OVER_BELOW = 44; // (a picture does)

type State = {
  moved: Animated.Value;
  away: Animated.Value;
  onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
};

/** What a page and its bar share: `<Top bar={top} />`, `onScroll={top.onScroll} scrollEventThrottle={32}`. */
export function useTop(): State {
  const [state] = useState<State>(() => {
    const moved = new Animated.Value(0);
    const away = new Animated.Value(0);
    const at = {moved: false, away: false, y: 0};
    const go = (v: Animated.Value, on: boolean) => Animated.timing(v, {toValue: on ? 1 : 0, duration: motion.screen, easing: EASE, useNativeDriver: true}).start();
    return {
      moved,
      away,
      onScroll: e => {
        const y = Math.max(0, e.nativeEvent.contentOffset.y);
        if (y > MOVED !== at.moved) go(moved, (at.moved = !at.moved));
        if (Math.abs(y - at.y) < TURN) return;
        const gone = y > at.y && y > AWAY;
        at.y = y;
        if (gone !== at.away) go(away, (at.away = gone));
      },
    };
  });
  return state;
}

/** How far down the bar reaches. */
export const useBarBottom = () => useSafeAreaInsets().top + size.bar;

type Props = {
  bar?: State;
  /** a page that was opened: its name, once it has scrolled out of sight */
  title?: string;
  /** a title's picture lies behind it */
  over?: boolean;
  /** no bar, only the shade behind the clock: a page lying on its side needs the height */
  bare?: boolean;
  /** at the bar's end */
  right?: React.ReactNode;
};

export default function Top({bar, title, over, bare, right}: Props) {
  const nav = useNavigation();
  const insets = useSafeAreaInsets();
  const {out} = useSides();
  const h = insets.top + size.bar;
  const opened = nav.canGoBack();
  const slide = bar && {transform: [{translateY: bar.away.interpolate({inputRange: [0, 1], outputRange: [0, -(h + 1)]})}]};
  const clock = bar ? <Animated.View pointerEvents="none" style={[s.clock, {height: insets.top * 1.3, opacity: bare ? bar.moved : bar.away}, out]} /> : null;
  if (bare) return clock;
  return (
    <>
      {clock}
      <Animated.View pointerEvents="box-none" style={[s.bar, {height: h, paddingTop: insets.top}, slide]}>
        <Animated.View pointerEvents="none" style={[s.fade, over ? [s.over, {height: h + OVER_BELOW}] : {height: h + FADE_BELOW}, out, bar && {opacity: bar.moved.interpolate({inputRange: [0, 1], outputRange: [1, 0]})}]} />
        {bar ? <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, s.sheet, out, {opacity: bar.moved}]} /> : null}
        {opened ? (
          <IconBtn icon="back" says="Back" color={colors.text} onPress={() => nav.canGoBack() && nav.goBack()} style={s.back} />
        ) : (
          <Tap uiId="nav.home" accessibilityRole="button" accessibilityLabel="Aurora, Home" onPress={() => setTab('home')} style={s.brand}>
            <Image source={MARK} style={s.mark} fadeDuration={0} />
            <Text style={s.name} allowFontScaling={false}>
              Aurora
            </Text>
          </Tap>
        )}
        {opened && title && bar ? (
          <Animated.Text style={[type.name, s.title, {opacity: bar.moved}]} numberOfLines={1} importantForAccessibility="no">
            {title}
          </Animated.Text>
        ) : (
          <View style={s.gap} pointerEvents="none" />
        )}
        {right}
      </Animated.View>
    </>
  );
}

const s = StyleSheet.create({
  bar: {position: 'absolute', zIndex: 10, top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.page},
  clock: {position: 'absolute', zIndex: 9, top: 0, left: 0, right: 0, experimental_backgroundImage: ramp.clock},
  fade: {position: 'absolute', top: 0, left: 0, right: 0, experimental_backgroundImage: ramp.top},
  over: {experimental_backgroundImage: ramp.over},
  sheet: {backgroundColor: colors.bar, borderBottomWidth: 1, borderBottomColor: colors.line},
  brand: {flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: size.tap},
  mark: {width: 28, height: 28, borderRadius: 7},
  name: {color: colors.text, fontSize: 17, lineHeight: 24, fontWeight: '700', letterSpacing: -0.25},
  back: {marginLeft: -13},
  title: {flex: 1},
  gap: {flex: 1},
});
