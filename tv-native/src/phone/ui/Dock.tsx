// The dock: five places at the foot of the screen, their words always there (four in Children mode, which
// has no Downloads). The light rests on the edge over the place you are in, slides to the one under the
// finger and comes back. Your face carries a ring while something you asked for is on its way, and a dot
// when something is new.
import React, {useCallback, useEffect, useRef} from 'react';
import {Animated, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {StackActions} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Circle} from 'react-native-svg';
import Face from './Face';
import Icon, {IconName} from './Icon';
import Tap from './Tap';
import {useApp} from '../../AppContext';
import {useMe} from '../../navSection';
import {navRef} from '../../rootNav';
import {phoneNative} from '../native';
import {useTvPlays} from '../remote/controller';
import {Arrivals, lookedAtDownloads, useArrivals} from '../arrivals';
import {placeOf, setTab, Tab, useTab} from '../tabs';
import {colors, EASE, motion, ramp, size} from '../theme';

const ALL: {tab: Tab; label: string; icon?: IconName; uiId: string}[] = [
  {tab: 'home', label: 'Home', icon: 'home', uiId: 'nav.home'},
  {tab: 'browse', label: 'Browse', icon: 'search', uiId: 'nav.search'},
  {tab: 'list', label: 'My List', icon: 'list', uiId: 'nav.mylist'},
  {tab: 'downloads', label: 'Downloads', icon: 'download', uiId: 'nav.downloads'},
  {tab: 'you', label: 'You', uiId: 'nav.you'},
];
const FEWER = ALL.filter(p => p.tab !== 'downloads');
const SIDE = 6;
const LINGERS = 420;

/** Its height: held sideways there is little of it to give, so the words stand beside the icons. */
const useDock = () => {
  const {width, height} = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const flat = width > height;
  return {width, flat, insets, h: (flat ? 50 : size.dock) + Math.max(insets.bottom, 8)};
};
/** The room a page leaves at its foot: the dock, and the bar of a TV that plays. */
export const useDockSpace = () => useDock().h + 24 + (useTvPlays() ? size.tvBar : 0);
export const useDockHeight = () => useDock().h;

export default function Dock({routes}: {/** the stack's screens, the tabs first */ routes: string[]}) {
  const {width, flat, insets, h} = useDock();
  const {profileId} = useApp();
  const me = useMe(profileId);
  const busy = useArrivals(profileId);
  const tab = useTab();
  const place = placeOf(tab, routes);
  const kids = !!me?.kids;
  const places = kids ? FEWER : ALL;
  const slot = (width - SIDE * 2 - insets.left - insets.right) / places.length;
  useEffect(() => {
    if (kids && tab === 'downloads') setTab('home');
  }, [kids, tab]);
  useEffect(() => {
    if (place !== 'downloads') return;
    lookedAtDownloads();
    return lookedAtDownloads; // (and what lands while one looks)
  }, [place]);

  // the light: only its place and its glow change
  const here = Math.max(0, places.findIndex(p => p.tab === place));
  const home = useRef(here); // (a press is over after the place has changed)
  home.current = here;
  const x = useRef(new Animated.Value(here)).current;
  const near = useRef(new Animated.Value(0)).current;
  const back = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const shine = useCallback(
    (i: number, glow: number) => {
      clearTimeout(back.current);
      Animated.parallel([
        Animated.timing(x, {toValue: i, duration: motion.in, easing: EASE, useNativeDriver: true}),
        Animated.timing(near, {toValue: glow, duration: motion.out, useNativeDriver: true}),
      ]).start();
    },
    [x, near],
  );
  useEffect(() => shine(here, 0), [here, shine]);
  const release = () => {
    clearTimeout(back.current);
    back.current = setTimeout(() => shine(home.current, 0), LINGERS);
  };

  const go = (t: Tab) => {
    phoneNative.haptic('tick');
    if (navRef.isReady() && navRef.canGoBack()) navRef.dispatch(StackActions.popToTop());
    setTab(t);
  };
  return (
    <View style={[s.dock, {height: h, paddingBottom: Math.max(insets.bottom, 8), paddingLeft: SIDE + insets.left, paddingRight: SIDE + insets.right}]} accessibilityRole="tablist">
      <View pointerEvents="none" style={s.edge} />
      <Animated.View pointerEvents="none" style={[s.light, {left: SIDE + insets.left, width: slot, transform: [{translateX: x.interpolate({inputRange: [0, 1], outputRange: [0, slot]})}]}]}>
        <View style={s.mark} />
        <Animated.View style={[s.pool, {opacity: near}]} />
      </Animated.View>
      {places.map((p, i) => {
        const on = p.tab === place;
        const ink = on ? colors.primary : QUIET;
        return (
          <Tap
            key={p.tab}
            uiId={p.uiId}
            give={0.94}
            hitSlop={0}
            accessibilityRole="tab"
            accessibilityState={{selected: on}}
            accessibilityLabel={p.tab === 'you' ? `You${me?.name ? `, ${me.name}` : ''}${busy.news ? ', something is new' : ''}` : p.label}
            onPressIn={() => shine(i, 1)}
            onPressOut={release}
            onPress={() => go(p.tab)}
            style={[s.place, flat && s.flat]}>
            {p.icon ? <Icon name={p.icon} size={24} color={ink} on={on} /> : <You who={me} on={on} busy={busy} />}
            <Text style={[s.word, {color: ink}]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
              {p.label}
            </Text>
          </Tap>
        );
      })}
    </View>
  );
}

const RING = 34;
const R = 15.9;
const ROUND = 2 * Math.PI * R;
function You({who, on, busy}: {who: ReturnType<typeof useMe>; on: boolean; busy: Arrivals}) {
  return (
    <View style={s.you}>
      {on ? <View style={s.here} /> : null}
      <Face who={who} size={26} />
      {busy.share !== null ? (
        <Svg width={RING} height={RING} style={s.ring} viewBox="0 0 34 34">
          <Circle cx={17} cy={17} r={R} fill="none" stroke="rgba(226,222,255,0.18)" strokeWidth={2.5} />
          <Circle cx={17} cy={17} r={R} fill="none" stroke={colors.accent} strokeWidth={2.5} strokeLinecap="round" strokeDasharray={[Math.max(0.03, busy.share) * ROUND, ROUND]} transform="rotate(-90 17 17)" />
        </Svg>
      ) : null}
      {busy.news ? <View style={s.dot} /> : null}
    </View>
  );
}

const QUIET = 'rgba(244,243,250,0.64)';
const s = StyleSheet.create({
  dock: {position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', overflow: 'hidden', backgroundColor: colors.bar},
  edge: {position: 'absolute', left: 0, right: 0, top: 0, height: 1, backgroundColor: colors.line},
  place: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4},
  flat: {flexDirection: 'row', gap: 8},
  word: {fontSize: 11.5, lineHeight: 15, fontWeight: '600'},
  light: {position: 'absolute', top: 0, bottom: 0, alignItems: 'center'},
  mark: {width: 26, height: 2, borderRadius: 2, experimental_backgroundImage: ramp.track},
  pool: {
    position: 'absolute',
    left: -6,
    right: -6,
    bottom: 0,
    height: 44,
    experimental_backgroundImage: 'radial-gradient(ellipse 50% 100% at 50% 100%, rgba(104,226,214,0.34) 0%, rgba(120,140,255,0.16) 52%, rgba(120,140,255,0) 78%)',
  },
  you: {width: 26, height: 26, marginVertical: -1},
  // the ring of white that says you are here
  here: {position: 'absolute', left: -2, top: -2, width: 30, height: 30, borderRadius: 11, backgroundColor: colors.primary},
  ring: {position: 'absolute', left: -4, top: -4},
  dot: {position: 'absolute', top: -3, right: -3, width: 11, height: 11, borderRadius: 6, backgroundColor: colors.good, borderWidth: 2, borderColor: colors.bg},
});
