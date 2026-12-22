// A panel over the film: from the foot of the screen when the phone is upright (the app's own sheet,
// without its shade, so the film stays in view), beside the film when it lies on its side. It stays up
// after a choice, because the answer is on the picture.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, BackHandler, ScrollView, StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import type {Session} from '../../playback/session';
import AuroraSheet from '../../specs/AuroraSheetNativeComponent';
import {colors, EASE, edge, FIXED, motion, radius, ramp, size, type} from '../theme';
import Icon, {IconName} from '../ui/Icon';
import Tap from '../ui/Tap';
import Words from '../ui/Words';
import type {Place} from './look';

const SHARE = 0.68; // of the screen's height, upright

/** A page of a panel that is not its first: Back goes one step. */
export const useBack = (on: boolean, back: () => void) => {
  const now = useRef(back);
  now.current = back;
  useEffect(() => {
    if (!on) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      now.current();
      return true;
    });
    return () => sub.remove();
  }, [on]);
};

type Props = {
  p: Session;
  place: Place;
  open: boolean;
  /** beside the film: as tall as it needs to be, not the whole height */
  low?: boolean;
  /** what is inside scrolls by itself */
  own?: boolean;
  wide?: number;
  onGone: () => void;
  children: React.ReactNode;
};
export default function Panel({p, place, open, low, own, wide, onGone, children}: Props) {
  const foot = place.safe.bottom + (place.wide ? 8 : 14);
  const inside = own ? (
    <View style={s.shrink}>{children}</View>
  ) : (
    <ScrollView style={s.shrink} contentContainerStyle={[s.body, {paddingBottom: foot}]} nestedScrollEnabled showsVerticalScrollIndicator={false} overScrollMode="never">
      {children}
    </ScrollView>
  );
  const gone = () => {
    if (p.s.panel) p.close(); // (pulled down, or tapped beside)
    onGone();
  };
  if (!place.wide)
    return (
      <AuroraSheet style={s.ground} open={open} scrim="transparent" onGone={gone}>
        <View style={[s.panel, s.up, {maxHeight: Math.round(place.height * SHARE)}]} accessibilityViewIsModal>
          <View style={s.grab} />
          {inside}
        </View>
      </AuroraSheet>
    );
  const width = Math.min(wide || place.panel, place.width - 2 * place.side);
  return (
    <Side open={open} width={width} onGone={onGone} style={[{width, top: place.safe.top + 8, bottom: 8, right: 8 + place.safe.right}, low && s.low]}>
      <View style={[s.panel, s.side, low ? s.shrink : s.whole]}>{inside}</View>
    </Side>
  );
}

const Side = ({open, width, onGone, style, children}: {open: boolean; width: number; onGone: () => void; style: StyleProp<ViewStyle>; children: React.ReactNode}) => {
  const a = useRef(new Animated.Value(0)).current;
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    Animated.timing(a, {toValue: open ? 1 : 0, duration: open ? motion.in : motion.out, easing: EASE, useNativeDriver: true}).start(({finished}) => {
      if (finished && !open) gone.current();
    });
  }, [a, open]);
  return (
    <Animated.View style={[s.beside, style, {transform: [{translateX: a.interpolate({inputRange: [0, 1], outputRange: [width + 60, 0]})}]}]} pointerEvents="box-none" accessibilityViewIsModal>
      {children}
    </Animated.View>
  );
};

/** Keeps a panel there while it leaves. */
export function Panels({p, place, render}: {p: Session; place: Place; render: (panel: NonNullable<Session['s']['panel']>, open: boolean, onGone: () => void) => React.ReactNode}) {
  const {panel} = p.s;
  const [last, setLast] = useState(panel);
  if (panel && panel !== last) setLast(panel);
  const [turned, setTurned] = useState(place.wide);
  // (turned while it leaves: the other kind has nothing to finish)
  if (turned !== place.wide) {
    setTurned(place.wide);
    if (!panel) setLast(null);
  }
  const at = panel || last;
  return at ? <>{render(at, !!panel, () => !p.s.panel && setLast(null))}</> : null;
}

// ---- what panels are made of ----------------------------------------------------------------------
export const Heads = ({children}: {children: string}) => (
  <Text style={[type.menu, s.head]} accessibilityRole="header">
    {children}
  </Text>
);
export const Said = ({children}: {children: React.ReactNode}) => <Text style={[type.body, s.said]}>{children}</Text>;
export const Rule = () => <View style={s.rule} />;

type PickProps = {label: string; sub?: string | null; icon?: IconName; /** the tick */ on?: boolean; /** one of several to choose from */ choice?: boolean; value?: string | null; uiId?: string; dim?: boolean; disabled?: boolean; onPress: () => void};
export const Pick = ({label, sub, icon, on, choice, value, uiId, dim, disabled, onPress}: PickProps) => (
  <Tap flat uiId={uiId} hitSlop={0} disabled={disabled} accessibilityRole={choice ? 'radio' : 'button'} accessibilityState={choice ? {checked: !!on} : {disabled: !!disabled}} accessibilityLabel={[label, value, sub].filter(Boolean).join(', ')} onPress={onPress} style={[s.line, dim && s.dimLine]}>
    <View style={s.mark}>{on ? <Icon name="check" size={21} color={colors.good} /> : icon ? <Icon name={icon} size={21} color={colors.textDim} /> : null}</View>
    <View style={s.words}>
      <Text style={[type.name, dim && s.dim]}>{label}</Text>
      {sub ? <Text style={type.small}>{sub}</Text> : null}
    </View>
    {value ? <Text style={type.body}>{value}</Text> : null}
  </Tap>
);

/** Its name, and under it the words to choose from. */
export function Row<T extends string>({title, words, on, uiId, onPick}: {title: string; words: {key: T; label: string}[]; on: T | ''; uiId: string; onPick: (key: T) => void}) {
  return (
    <View style={s.row} accessibilityLabel={title}>
      <Text style={[type.small, s.rowName]}>{title}</Text>
      <Words<T | ''> words={words} value={on} onChange={k => k && onPick(k)} uiId={uiId} style={s.rowWords} />
    </View>
  );
}

/** A small square button on a panel. */
export const Small = ({label, says, big, uiId, off, onPress}: {label: string; says?: string; big?: boolean; uiId?: string; off?: boolean; onPress: () => void}) => (
  <Tap uiId={uiId} disabled={off} accessibilityRole="button" accessibilityLabel={says || label} accessibilityState={{disabled: !!off}} onPress={onPress} style={[s.small, off && s.off]}>
    <Text style={[type.buttonSmall, big && s.bigger]} maxFontSizeMultiplier={FIXED}>
      {label}
    </Text>
  </Tap>
);

// from the edge of a panel to its words
export const IN = 23;
const s = StyleSheet.create({
  ground: {...StyleSheet.absoluteFill, justifyContent: 'flex-end'},
  panel: {overflow: 'hidden', backgroundColor: colors.panel, experimental_backgroundImage: ramp.panel, ...edge},
  up: {borderTopLeftRadius: radius.panel, borderTopRightRadius: radius.panel},
  side: {borderRadius: radius.panel},
  beside: {position: 'absolute'},
  low: {justifyContent: 'flex-end'},
  whole: {flex: 1},
  shrink: {flexGrow: 0, flexShrink: 1},
  body: {paddingTop: 10, paddingHorizontal: 10},
  grab: {alignSelf: 'center', width: 38, height: 5, borderRadius: 3, marginTop: 9, backgroundColor: 'rgba(226,222,255,0.28)'},
  head: {paddingHorizontal: IN - 10, paddingVertical: 8},
  said: {paddingHorizontal: IN - 10, paddingTop: 2, paddingBottom: 14},
  rule: {height: 1, marginVertical: 7, marginHorizontal: IN - 10, backgroundColor: colors.line},
  line: {minHeight: size.menuLine, paddingVertical: 6, paddingHorizontal: IN - 10, flexDirection: 'row', alignItems: 'center', gap: 13, borderRadius: radius.picture, overflow: 'hidden'},
  dimLine: {minHeight: size.tap, marginTop: -6},
  mark: {width: 21, alignItems: 'center'},
  words: {flex: 1, minWidth: 0},
  dim: {color: colors.textDim},
  row: {paddingTop: 8},
  rowName: {paddingHorizontal: IN - 10},
  // (its own row reaches the panel's edges: what does not fit is cut there, and can be drawn along)
  rowWords: {marginHorizontal: -10, marginLeft: IN - 10 - 18},
  small: {minWidth: 54, height: size.tap, paddingHorizontal: 14, borderRadius: radius.small, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.fillStrong},
  bigger: {fontSize: 20.5, lineHeight: 26},
  off: {opacity: 0.4},
});
