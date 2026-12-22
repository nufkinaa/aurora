// What lies over every screen: the panels opened through overlay.ts (one at a time) and the toasts.
import React, {useEffect, useRef} from 'react';
import {Animated, Linking, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {closeOverlay, useOverlay} from '../overlay';
import {dropToast, useToasts} from '../toast';
import ChooseSheet from './offline/ChooseSheet';
import {PILL_LIFT, usePillShown} from './offline/reach';
import SizeSheet from './offline/SizeSheet';
import {TV_BAR} from './remote/TvBar';
import ChildModeSheet from './sheets/ChildModeSheet';
import RecommendSheet from './sheets/RecommendSheet';
import ReplaceSheet from './sheets/ReplaceSheet';
import {JoinPartySheet, ReportSheet} from './sheets/SmallSheets';
import TitleMenu from './sheets/TitleMenu';
import UpdateSheet from './sheets/UpdateSheet';
import XraySheet from './sheets/XraySheet';
import {useDockHeight} from './ui/Dock';
import Menu from './ui/Menu';
import Tap from './ui/Tap';
import {colors, EASE, edge, motion, radius, size, type} from './theme';

/** `film`: a player is on show (no dock under the toasts). `tvBar`: the bar of a playing TV is. */
export default function PhoneOverlays({film, tvBar}: {film: boolean; tvBar: boolean}) {
  return (
    <>
      <Panels />
      <UpdateSheet />
      <SizeSheet />
      <ChooseSheet />
      <Toasts film={film} tvBar={tvBar} />
    </>
  );
}

function Panels() {
  const o = useOverlay();
  // a trailer: YouTube's app plays it, or the browser
  useEffect(() => {
    if (o?.kind !== 'trailer') return;
    const id = o.ids[0];
    closeOverlay();
    const web = id ? `https://www.youtube.com/watch?v=${id}` : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${o.title} ${o.year || ''} trailer`)}`;
    Linking.openURL(id ? `vnd.youtube:${id}` : web).catch(() => Linking.openURL(web).catch(() => {}));
  }, [o]);
  switch (o?.kind) {
    case 'peek':
      return <TitleMenu item={o.item} onRemove={o.onRemove} removeLabel={o.removeLabel} lead={o.lead} />;
    case 'actions':
      return (
        <Menu
          title={o.title}
          note={[o.sub, o.body].filter(Boolean).join('\n') || null}
          onClose={closeOverlay}
          lines={o.items.map(i => ({label: i.label, sub: i.tag, danger: i.danger, uiId: i.uiId || 'actions.pick', onPress: i.onPress}))}
        />
      );
    case 'choose':
      return (
        <Menu
          title={o.title}
          note={o.sub}
          onClose={closeOverlay}
          lines={o.options.map(c => ({label: c.label, sub: [c.sub, c.value].filter(Boolean).join(' · ') || null, chosen: c.id === o.value, uiId: 'actions.pick', onPress: () => o.onPick(c.id)}))}
        />
      );
    case 'panel':
      return o.panel;
    case 'xray':
      return <XraySheet query={o.query} title={o.title} onClose={after(o.onClose)} />;
    case 'replace':
      return <ReplaceSheet libraryId={o.libraryId} title={o.title} context={o.context} onClose={after(o.onClose)} />;
    case 'recommend':
      return <RecommendSheet title={o.title} imdbId={o.imdbId || null} onClose={closeOverlay} />;
    case 'join':
      return <JoinPartySheet onClose={closeOverlay} />;
    case 'childMode':
      return <ChildModeSheet onClose={closeOverlay} />;
    case 'report':
      return <ReportSheet hint={o.hint} onClose={closeOverlay} />;
    default:
      return null;
  }
}
const after = (then?: () => void) => () => {
  closeOverlay();
  then?.();
};

function Toasts({film, tvBar}: {film: boolean; tvBar: boolean}) {
  const list = useToasts();
  const insets = useSafeAreaInsets();
  const dock = useDockHeight();
  // (above what already stands there: the line that says there is no connection, the bar of a TV)
  const lift = (usePillShown() ? PILL_LIFT : 0) + (tvBar ? TV_BAR : 0);
  return (
    <View pointerEvents="box-none" style={[s.toasts, {bottom: film ? insets.bottom + 24 : dock + 24 + lift}]}>
      {list.map(t => (
        <Toast key={t.id} {...t} />
      ))}
    </View>
  );
}

function Toast({id, text, action}: ReturnType<typeof useToasts>[number]) {
  const up = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(up, {toValue: 1, duration: motion.in, easing: EASE, useNativeDriver: true}).start();
  }, [up]);
  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      pointerEvents={action ? 'auto' : 'none'}
      style={[s.toast, {opacity: up, transform: [{translateY: up.interpolate({inputRange: [0, 1], outputRange: [16, 0]})}]}]}>
      <Text style={[type.body, s.words]}>{text}</Text>
      {action ? (
        <Tap
          uiId="toast.action"
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={() => {
            dropToast(id);
            action.onPress();
          }}
          style={s.act}>
          <Text style={[type.button, s.actWord]}>{action.label}</Text>
        </Tap>
      ) : null}
    </Animated.View>
  );
}

const s = StyleSheet.create({
  toasts: {position: 'absolute', left: 14, right: 14, alignItems: 'center', gap: 8},
  toast: {maxWidth: 520, minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 11, paddingHorizontal: 18, borderRadius: radius.button, backgroundColor: colors.toast, elevation: 12, ...edge},
  words: {flexShrink: 1, color: colors.text, fontWeight: '600', lineHeight: 22},
  act: {minHeight: size.tap, justifyContent: 'center', paddingHorizontal: 10, marginVertical: -8, marginRight: -8},
  actWord: {color: colors.good, fontWeight: '700'},
});
