// "On this device", on the Downloads page and on the page there is without a server: the words over the posters,
// how much room is left, and what can be done with one.
import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {ProfileState} from '../../api';
import {closeOverlay, openPanel} from '../../overlay';
import Btn from '../ui/Btn';
import type {Group} from '../ui/Grid';
import Menu from '../ui/Menu';
import Track from '../ui/Track';
import {size, space, type} from '../theme';
import {code, HereItem, isDone} from './hereRules';
import {copyName, fmtSize} from './rules';
import {freeSpace, removeOffline, Saved} from './store';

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

/** What can be done with one besides opening its page. */
export const menuHere = (i: HereItem, play: Play) => {
  const one = i.eps.length === 1;
  openPanel(
    <Menu
      title={one ? copyName(i.next) : i.title}
      onClose={closeOverlay}
      lines={[
        {icon: 'play', label: one ? 'Play' : `Play ${code(i.next)}`, uiId: 'saved.play', onPress: () => play(i.next)},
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

const s = StyleSheet.create({
  head: {paddingHorizontal: space.page, paddingTop: 14, paddingBottom: 18},
  title: {flexDirection: 'row', alignItems: 'center', minHeight: size.tap},
  grow: {flex: 1},
  clear: {marginRight: -12},
  track: {marginTop: 4, marginBottom: 9},
});
