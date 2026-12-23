// "Fill up for a trip": how long, and this phone gets what you are watching and what is on your list.
import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {api, getActiveProfile, Item} from '../../api';
import {closeOverlay, openPanel} from '../../overlay';
import {showToast} from '../../toast';
import Bone from '../ui/Bone';
import Line from '../ui/Line';
import Sheet, {useCloseSheet} from '../ui/Sheet';
import {size, type} from '../theme';
import {choose} from './choose';
import {batchOf} from './news';
import {fmtSize} from './rules';
import {freeSpace, offlineFor, offlinePrefs, saveSeveral} from './store';
import {heldOf, LENGTHS, names, offers, SHOWS, SPARE, TripRow, unknownIds, wanted} from './tripRules';

const showOf = (id: string, profileId: string) => api.item(id, profileId).catch(() => null);
async function look(profileId: string): Promise<TripRow[]> {
  const [lib, state, list] = await Promise.all([api.library(), api.state(profileId), api.watchlist(profileId).catch(() => ({items: []}))]);
  const {progress} = state;
  const all = [...lib.movies, ...lib.shows];
  const asked = await Promise.all(unknownIds(progress, new Set(all.map(i => i.id))).map(async id => ({id, showId: (await showOf(id, profileId))?.showId})));
  const middle = new Map<string, number>();
  for (const e of asked) if (e.showId && !middle.has(e.showId)) middle.set(e.showId, progress[e.id].updatedAt || 0);
  const going = await Promise.all([...middle].slice(0, SHOWS).map(async ([id, at]) => ({show: await showOf(id, profileId), at})));
  let shows = 0;
  const held = heldOf(list.items, all).filter(i => i.type !== 'show' || (!middle.has(i.id) && ++shows <= SHOWS));
  return wanted({
    movies: lib.movies,
    progress,
    going: going.filter((g): g is {show: Item; at: number} => !!g.show),
    list: (await Promise.all(held.map(i => (i.type === 'show' ? showOf(i.id, profileId) : i)))).filter((i): i is Item => !!i),
    have: id => (offlineFor(id)?.state || 'failed') !== 'failed',
  });
}

const go = async (rows: TripRow[]) => {
  try {
    batchOf((await saveSeveral(rows, choose)) || [], 'title');
  } catch {
    showToast("That didn't work. Try again.");
  }
};

type Found = {rows: TripRow[]; free: number; room: number} | 'failed' | null;
function Lengths() {
  const [found, setFound] = useState<Found>(null);
  const close = useCloseSheet();
  useEffect(() => {
    let on = true;
    Promise.all([look(getActiveProfile() || ''), freeSpace()]).then(
      ([rows, free]) => on && setFound({rows, free, room: free ? Math.max(0, free - SPARE) : Infinity}),
      () => on && setFound('failed'),
    );
    return () => {
      on = false;
    };
  }, []);
  if (!found)
    return (
      <View accessibilityLabel="Looking at what you're watching">
        {LENGTHS.map(l => (
          <View key={l.label} style={s.wait}>
            <Text style={type.name}>{l.label}</Text>
            <Bone w="62%" h={13} />
          </View>
        ))}
      </View>
    );
  if (found === 'failed') return <Text style={[type.body, s.note]}>Aurora didn't answer. Try again in a moment.</Text>;
  const known = offlinePrefs().quality;
  const list = offers(found.rows, found.room, known === 'ask' ? '720' : known);
  if (!list.length)
    return <Text style={[type.body, s.note]}>{found.rows.length ? `There is room for ${fmtSize(found.free)} on this device. That is too little for a trip.` : "Everything you're watching is already here. Add movies and shows to My List, and they come along."}</Text>;
  return (
    <>
      {list.map(l => (
        <Line key={l.label} last uiId="downloads.trip.go" label={l.label} sub={names(l.rows)} value={l.bytes ? fmtSize(l.bytes) : null} onPress={() => close(() => go(l.rows))} />
      ))}
    </>
  );
}

export const openTrip = () =>
  openPanel(
    <Sheet title="Fill up for a trip" sub="What you're watching and what's on your list, onto this device." onClose={closeOverlay}>
      <Lengths />
    </Sheet>,
  );

const s = StyleSheet.create({
  wait: {minHeight: size.line, justifyContent: 'center', gap: 7},
  note: {paddingVertical: 14},
});
