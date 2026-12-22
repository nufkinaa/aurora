// A TV is on and plays nothing: what they were watching, there with one press.
import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {api, HeroItem} from '../../api';
import {colors, radius, type} from '../theme';
import Pic, {wideArt} from '../ui/Pic';
import Tap from '../ui/Tap';
import Track from '../ui/Track';
import {Device, playOn} from './controller';
import {goingAt, idleHint, idleItems} from './remoteRules';

const THUMB = {width: 112, height: 63};

function Row({it, d}: {it: HeroItem; d: Device}) {
  const [busy, setBusy] = useState(false);
  const at = goingAt(it);
  const long = it.progress?.duration || it.duration || 0;
  const name = it.showTitle || it.title;
  const place = it.showId && it.season != null && it.episode != null ? `S${it.season} E${it.episode}` : '';
  const go = async () => {
    setBusy(true);
    await playOn(d, it, {position: at});
    setBusy(false);
  };
  return (
    <Tap
      flat
      hitSlop={0}
      uiId="remote.play"
      accessibilityRole="button"
      accessibilityLabel={`Play ${[name, place].filter(Boolean).join(', ')} on ${d.name}`}
      accessibilityState={{busy}}
      disabled={busy}
      onPress={go}
      style={[s.row, busy && s.busy]}>
      <View style={s.thumb}>
        <Pic from={wideArt(it)} width={THUMB.width} radius={radius.small} />
        {at > 0 && long ? (
          <View style={s.at}>
            <Track share={at / long} />
          </View>
        ) : null}
      </View>
      <View style={s.words}>
        <Text style={type.name} numberOfLines={2}>
          {name}
        </Text>
        {place ? <Text style={type.small}>{place}</Text> : null}
      </View>
    </Tap>
  );
}

export default function Idle({d, profileId, side}: {d: Device; profileId: string; side: number}) {
  const [items, setItems] = useState<HeroItem[]>([]);
  useEffect(() => {
    let live = true;
    api
      .home(profileId)
      .then(h => live && setItems(idleItems(h.rows)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [profileId]);
  return (
    <ScrollView contentContainerStyle={{paddingHorizontal: side, paddingTop: 20, paddingBottom: 12}} showsVerticalScrollIndicator={false}>
      <Text style={s.title} accessibilityRole="header">
        Nothing is playing
      </Text>
      <Text style={[type.body, s.hint]}>{idleHint(d)}</Text>
      {items.map(it => (
        <Row key={it.id} it={it} d={d} />
      ))}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  title: {...type.sheet, fontSize: 26, lineHeight: 31, letterSpacing: -0.75},
  hint: {marginTop: 6, marginBottom: 14},
  row: {flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 10},
  busy: {opacity: 0.5},
  thumb: {...THUMB, borderRadius: radius.small, overflow: 'hidden', backgroundColor: colors.picture},
  at: {position: 'absolute', left: 7, right: 7, bottom: 7},
  words: {flex: 1, minWidth: 0},
});
