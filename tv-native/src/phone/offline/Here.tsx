// "On this device", on the Downloads page and on the page there is without a server: the posters, how much room
// is left, a show's episodes one by one, and taking them off again.
import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {ProfileState} from '../../api';
import {closeOverlay, openPanel} from '../../overlay';
import Btn, {IconBtn} from '../ui/Btn';
import type {Group} from '../ui/Grid';
import Menu from '../ui/Menu';
import Sheet, {useCloseSheet} from '../ui/Sheet';
import Tap from '../ui/Tap';
import Track from '../ui/Track';
import {radius, size, space, type} from '../theme';
import {code, factsOf, HereItem, isDone} from './hereRules';
import {copyName, fmtSize} from './rules';
import {freeSpace, keepOffline, leaving, removeOffline, Saved, useOfflineOf} from './store';

type Told = ProfileState['progress'] | undefined;
type Play = (c: Saved) => void;

export function hereGroup(items: HereItem[], room: {free: number; watched: Saved[]}): Group {
  return {key: 'here', items, head: items.length ? <HereHead items={items} {...room} /> : null};
}
/** The words over what is on this phone, and what is coming onto it (`children`). */
export function HereHead({items, free, watched, children}: {items: HereItem[]; free: number; watched: Saved[]; children?: React.ReactNode}) {
  const bytes = items.reduce((n, i) => n + i.eps.reduce((m, e) => m + (e.sizeBytes || 0), 0), 0);
  const n = watched.length;
  return (
    <View style={s.head}>
      <View style={s.title}>
        <Text style={[type.row, s.grow]} accessibilityRole="header">
          On this device
        </Text>
        {n ? <Btn small quiet uiId="downloads.clearwatched" label={`Remove ${n} watched`} onPress={() => removeOffline(watched, `Removed ${n} watched`)} style={s.clear} /> : null}
      </View>
      {items.length ? (
        <>
          {free ? <Track share={bytes / (bytes + free)} style={s.track} /> : null}
          <Text style={type.small}>{`${fmtSize(bytes)} used${free ? `, room for ${fmtSize(free)}` : ''}`}</Text>
        </>
      ) : null}
      {children}
    </View>
  );
}
/** The room on the phone, looked at again when a copy came or went. */
export function useFree(copies: number) {
  const [free, setFree] = useState(0);
  useEffect(() => {
    freeSpace().then(setFree);
  }, [copies]);
  return free;
}
export const watchedOf = (items: HereItem[], told?: Told) => items.flatMap(i => i.eps.filter(e => isDone(e, told)));

/** A press on a poster: a film or a single episode plays, a show opens its episodes. */
export const openHere = (i: HereItem, play: Play, told?: Told) => (i.eps.length > 1 ? openPanel(<Episodes item={i} play={play} told={told} />) : play(i.next));
export const menuHere = (i: HereItem, play: Play, told?: Told) => {
  const one = i.eps.length === 1;
  openPanel(
    <Menu
      title={one ? copyName(i.next) : i.title}
      onClose={closeOverlay}
      lines={[
        {icon: 'play', label: one ? 'Play' : `Play ${code(i.next)}`, uiId: 'saved.play', onPress: () => play(i.next)},
        !one && {icon: 'episodes', label: 'Episodes', uiId: 'saved.episodes', onPress: () => openHere(i, play, told)},
        {
          icon: 'trash',
          label: one ? 'Remove from this device' : 'Remove them all',
          uiId: 'saved.remove',
          onPress: () => removeOffline(i.eps, one ? undefined : `Removed ${i.eps.length} episodes of ${i.title}`),
        },
      ]}
    />,
  );
};

/** One that is taken off stays in its line, with Undo, until it is really gone. */
function Episodes({item, play, told}: {item: HereItem; play: Play; told?: Told}) {
  const here = new Set(useOfflineOf(item.next.profileId).map(c => c.id));
  const left = item.eps.filter(e => here.has(e.id) || leaving(e));
  return (
    <Sheet title={item.title} sub="On this device" onClose={closeOverlay}>
      {left.map(e => (
        <Episode key={e.id} c={e} out={!here.has(e.id)} facts={factsOf(e, told)} play={play} />
      ))}
      {left.length ? null : <Gone />}
    </Sheet>
  );
}
function Gone() {
  const close = useCloseSheet();
  useEffect(() => close(), [close]);
  return null;
}
function Episode({c, out, facts, play}: {c: Saved; out: boolean; facts: string; play: Play}) {
  const close = useCloseSheet();
  const name = `${code(c)}${c.title && c.title !== c.showTitle ? ` · ${c.title}` : ''}`;
  return (
    <View style={s.line}>
      <Tap flat uiId="saved.play" hitSlop={0} disabled={out} accessibilityRole="button" accessibilityLabel={`Play ${name}, ${facts}`} onPress={() => close(() => play(c))} style={[s.go, out && s.out]}>
        <Text style={type.name} numberOfLines={2}>
          {name}
        </Text>
        <Text style={type.small}>{out ? 'Removed' : facts}</Text>
      </Tap>
      {out ? (
        <Btn small quiet label="Undo" onPress={() => keepOffline([c])} />
      ) : (
        <IconBtn icon="close" small says={`Remove ${code(c)}`} uiId="saved.remove" onPress={() => removeOffline([c], null)} />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  head: {paddingHorizontal: space.page, paddingTop: 14, paddingBottom: 18},
  title: {flexDirection: 'row', alignItems: 'center', minHeight: size.tap},
  grow: {flex: 1},
  clear: {marginRight: -12},
  track: {marginTop: 4, marginBottom: 9},
  line: {flexDirection: 'row', alignItems: 'center', gap: 4, marginHorizontal: -10},
  go: {flex: 1, minHeight: 64, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 10, borderRadius: radius.button, overflow: 'hidden'},
  out: {opacity: 0.5},
});
