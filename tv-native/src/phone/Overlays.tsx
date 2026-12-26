// What lies over every screen: the panels opened through overlay.ts (one at a time) and the toasts.
import React, {useEffect, useRef} from 'react';
import {Animated, Linking, StyleSheet, Text, View} from 'react-native';
import {closeOverlay, useOverlay} from '../overlay';
import {dropToast, useToasts} from '../toast';
import {KEY, usePlace} from './player/look';
import ChildModeSheet from './sheets/ChildModeSheet';
import RecommendSheet from './sheets/RecommendSheet';
import ReplaceSheet from './sheets/ReplaceSheet';
import {JoinPartySheet, ReportSheet} from './sheets/SmallSheets';
import TitleMenu from './sheets/TitleMenu';
import UpdateSheet from './sheets/UpdateSheet';
import XraySheet from './sheets/XraySheet';
import {useDockHeight} from './ui/Dock';
import {useAboveDock} from './ui/foot';
import Menu from './ui/Menu';
import Tap from './ui/Tap';
import {colors, EASE, edge, motion, radius, size, type} from './theme';

/** `film`: a player is on show. A toast stands where the film's own news does, clear of the subtitles.
 *  `foot`: what a page without the dock leaves free below. */
export default function PhoneOverlays({film, foot}: {film?: boolean; foot?: number}) {
  return (
    <>
      <Panels />
      <UpdateSheet />
      <Toasts film={film} foot={foot} />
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
      return <TitleMenu {...o} />;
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
      return <XraySheet query={o.query} title={o.title} onDone={o.onClose} />;
    case 'replace':
      return <ReplaceSheet libraryId={o.libraryId} title={o.title} context={o.context} onClose={after(o.onClose)} />;
    case 'recommend':
      return <RecommendSheet title={o.title} imdbId={o.imdbId} />;
    case 'join':
      return <JoinPartySheet />;
    case 'childMode':
      return <ChildModeSheet onClose={closeOverlay} />;
    case 'report':
      return <ReportSheet hint={o.hint} />;
    default:
      return null;
  }
}
const after = (then?: () => void) => () => {
  closeOverlay();
  then?.();
};

function Toasts({film, foot}: {film?: boolean; foot?: number}) {
  const list = useToasts();
  const place = usePlace();
  const dock = useDockHeight();
  const above = useAboveDock();
  return (
    <View pointerEvents="box-none" style={[s.toasts, film ? {top: place.top + KEY + 8, left: place.side, right: place.side, alignItems: 'flex-start'} : {bottom: foot == null ? dock + 24 + above : foot + 24}]}>
      {list.map(t => (
        <Toast key={t.id} {...t} from={film ? -10 : 16} />
      ))}
    </View>
  );
}

function Toast({id, text, action, from}: ReturnType<typeof useToasts>[number] & {from: number}) {
  const up = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(up, {toValue: 1, duration: motion.in, easing: EASE, useNativeDriver: true}).start();
  }, [up]);
  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      pointerEvents={action ? 'auto' : 'none'}
      style={[s.toast, {opacity: up, transform: [{translateY: up.interpolate({inputRange: [0, 1], outputRange: [from, 0]})}]}]}>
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
