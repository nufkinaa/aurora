// Who is in what is playing; a press says more about somebody (../../title/people.ts). `onDone`: the film may
// go on, which it does not while somebody is still read about, nor behind the page of a title of theirs.
import React, {useEffect, useRef} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {XrayPerson, XrayQuery} from '../../api';
import {useWhoIsIn} from '../../title/people';
import {closeOverlay, whenClosed} from '../../overlay';
import {currentRouteName} from '../../rootNav';
import {track} from '../../usage';
import Bone from '../ui/Bone';
import Portrait from '../ui/Portrait';
import Sheet from '../ui/Sheet';
import Tap from '../ui/Tap';
import {colors, type} from '../theme';
import Hand, {Closer} from './Hand';
import {openPerson} from './PersonSheet';

export default function XraySheet({query, title, onDone}: {query: XrayQuery; title: string; onDone?: () => void}) {
  const hand: Closer = useRef(null);
  const {data, groups, waiting, nobody} = useWhoIsIn(query);
  useEffect(() => track('feat', {f: 'xray'}), []);
  const further = useRef(false);
  const at = useRef(currentRouteName()).current;
  const about = (p: XrayPerson) => {
    further.current = true;
    hand.current?.(() => {
      openPerson(p, {of: query.imdbId || data?.imdbId, type: query.type || data?.type});
      whenClosed(() => setTimeout(() => currentRouteName() === at && onDone?.(), 60));
    });
  };
  const gone = () => {
    closeOverlay();
    if (!further.current) onDone?.();
  };
  return (
    <Sheet title="Who is in this" sub={title} onClose={gone}>
      <Hand to={hand} />
      {waiting
        ? [0, 1, 2, 3].map(i => (
            <View key={i} style={s.person}>
              <Bone w={44} h={44} />
              <Bone w={150} h={16} r={6} />
            </View>
          ))
        : null}
      {nobody ? <Text style={[type.body, s.none]}>Nobody knows yet who is in this one.</Text> : null}
      {groups.map(g => (
        <View key={g.title || 'cast'}>
          {g.title ? <Text style={[type.name, s.head]}>{g.title}</Text> : null}
          {g.people.map((p, i) => (
            <Tap key={`${p.name}${i}`} flat uiId="detail.xray" hitSlop={0} accessibilityRole="button" accessibilityLabel={[p.name, p.role || p.job].filter(Boolean).join(', ')} onPress={() => about(p)} style={s.person}>
              <Portrait name={p.name} photo={p.photo} size={44} />
              <View style={s.words}>
                <Text style={type.name}>{p.name}</Text>
                {p.role || p.job ? <Text style={type.small}>{p.role || p.job}</Text> : null}
              </View>
            </Tap>
          ))}
        </View>
      ))}
    </Sheet>
  );
}

const s = StyleSheet.create({
  person: {flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 62, paddingVertical: 8},
  words: {flex: 1, minWidth: 0},
  head: {color: colors.textDim, marginTop: 14, marginBottom: 2},
  none: {paddingVertical: 14},
});
