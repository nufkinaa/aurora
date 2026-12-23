// Watch together, from a title's page: who is coming is asked first (the website's twin: askTogether in
// recommend.js). Whoever is marked sees it at once; a link reaches everybody else.
import React, {useCallback, useMemo, useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import type {HouseholdPerson} from '../../api';
import {useAskable} from '../../askIn';
import {askLabel, TitleLike} from '../../householdRecs';
import {closeOverlay} from '../../overlay';
import {rootNav} from '../../rootNav';
import {MANY} from '../../title/share';
import {track} from '../../usage';
import {phoneNative} from '../native';
import Btn from '../ui/Btn';
import Sheet from '../ui/Sheet';
import {type} from '../theme';
import Hand, {Closer} from './Hand';
import {One, Waiting, Way} from './RecommendSheet';

/** `start`: the party with these people in it; `link`: one that starts with its link. */
export default function AskSheet({title, start, link}: {title: TitleLike; start: (to: string[]) => void; link: () => void}) {
  const hand: Closer = useRef(null);
  const {people, rows} = useAskable(rootNav().profileId!, title);
  const {height} = useWindowDimensions();
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set());
  const mark = useCallback((p: HouseholdPerson) => {
    phoneNative.haptic('tick');
    setOn(s => new Set(s.has(p.id) ? [...s].filter(x => x !== p.id) : [...s, p.id]));
  }, []);
  const names = useMemo(() => (people || []).filter(p => on.has(p.id)).map(p => p.name), [people, on]);
  const go = () => {
    track('feat', {f: 'party_ask'});
    hand.current?.(() => start([...on]));
  };
  return (
    <Sheet
      title="Watch together"
      sub="They see it at once, on their Home or on their phone."
      scroll={false}
      pad={0}
      onClose={closeOverlay}
      footer={people?.length ? <Btn primary label={askLabel(names)} uiId="party.ask.send" disabled={!on.size} onPress={go} /> : null}>
      <Hand to={hand} />
      <FlatList
        data={rows}
        extraData={on}
        keyExtractor={r => r.key}
        style={(people || []).length >= MANY ? {height: height * 0.62} : s.list}
        contentContainerStyle={s.in}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        windowSize={7}
        ListHeaderComponent={<Way icon="link" label="Start with a link" uiId="party.ask.link" onPress={() => hand.current?.(link)} />}
        ListEmptyComponent={people ? null : <Waiting />}
        renderItem={({item: r}) =>
          r.p ? <One p={r.p} line={r.p.line} on={on.has(r.p.id)} uiId="party.ask.person" onPress={mark} /> : <View><Text style={[type.small, s.head]}>{r.head}</Text></View>
        }
      />
    </Sheet>
  );
}

const s = StyleSheet.create({
  list: {flexGrow: 0, flexShrink: 1},
  in: {paddingHorizontal: 20, paddingBottom: 10},
  head: {marginTop: 14, marginBottom: 2},
});
