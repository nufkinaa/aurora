// "From people you know": what others told you to watch, with their face and what they wrote; and what
// you sent, with what came of it. A title a line, so there is room for the words. Watching it, or "Not
// for me" (hold OK), takes it off.
import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Card, {FRAME_H, FRAME_W} from '../components/Card';
import Face from '../components/Face';
import {FADE} from '../components/Grid';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import Skeleton from '../components/Skeleton';
import {Empty, ErrorState} from '../components/States';
import Words from '../components/Words';
import type {HeroItem, HouseholdPerson, HouseholdSentCard} from '../api';
import {useApp} from '../AppContext';
import {fromLine, iso, ltr, WORDS} from '../householdRecs';
import {useListFocus} from '../listFocus';
import {canNavigate} from '../navLock';
import {goSection} from '../navSection';
import {RootStackParamList} from '../navigation';
import {pageOf} from '../openItem';
import {titleParams} from '../pageAhead';
import {warmItem} from '../prefetch';
import theme from '../theme';
import {became, Told, TOLD_NOTHING, TOLD_WORDS, useHousehold} from '../useHousehold';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, spacing} = theme;
const HEAD_H = 73 + 48 + 14;
const GAP = 24;
const LINE_H = FRAME_H + GAP;
const FACE = 28;
type Entry = {key: string; item: HeroItem; who: {id: string; name: string}[]; line: string; notes: string[]};

const gotOf = (item: HeroItem): Entry => {
  const from = item.hh?.from || [];
  const said = from.filter(f => f.note?.trim());
  return {
    key: item.hh?.key || item.id,
    item,
    who: from,
    line: ltr(fromLine([...new Set(from.map(f => f.name))].map(iso))),
    notes: said.slice(0, 2).map(f => (from.length > 1 ? ltr(`${iso(f.name)}: ${iso(f.note!.trim())}`) : f.note!.trim())),
  };
};
// (what you sent is no recommendation to you: no "Not for me" in its menu)
const sentOf = ({hh, ...item}: HouseholdSentCard): Entry => {
  const to = hh.to || [];
  const rest = to.length - 4;
  return {
    key: hh.key,
    item,
    who: to,
    line: '',
    notes: [ltr([...to.slice(0, 4).map(t => `${iso(t.name)} ${became(t)}`), ...(rest > 0 ? [`and ${rest} ${rest === 1 ? 'other' : 'others'}`] : [])].join(', '))],
  };
};

const Line = React.memo(function OneTitle({entry, faces, index, claim, nodeAt, onOpen, onFocus}: {
  entry: Entry;
  faces: Map<string, HouseholdPerson>;
  index: number;
  claim: boolean;
  nodeAt: (index: number) => (n: View | null) => void;
  onOpen: (item: HeroItem) => void;
  onFocus: (item: HeroItem, index: number) => void;
}) {
  const {item, who, line, notes} = entry;
  return (
    <View style={styles.told}>
      <Card frame item={item} index={index} ref={nodeAt(index)} edgeLeft hasTVPreferredFocus={claim} onPress={onOpen} onFocus={onFocus} />
      <View style={styles.words}>
        <Text style={styles.title} numberOfLines={1}>
          {ltr(iso(String(item.title || '')))}
        </Text>
        <View style={styles.who}>
          {who.slice(0, 3).map(p => {
            const f = faces.get(p.id);
            return <Face key={p.id} name={p.name} uri={f?.avatarImage} emoji={f?.avatar} color={f?.color} size={FACE} />;
          })}
          {line ? (
            <Text style={styles.line} numberOfLines={1}>
              {line}
            </Text>
          ) : null}
        </View>
        {notes.map((n, i) => (
          <Text key={i} style={line ? styles.note : styles.line} numberOfLines={notes.length > 1 ? 1 : 2}>
            {n}
          </Text>
        ))}
      </View>
    </View>
  );
});

export default function Household({route, navigation}: NativeStackScreenProps<RootStackParamList, 'Household'>) {
  const {profileId} = useApp();
  const onTop = useIsFocused();
  const {page, setPage, got, sent, failed, again, faces} = useHousehold(profileId, onTop, route.params?.tab);
  const list = useMemo(() => (page === 'got' ? got?.map(gotOf) : sent?.map(sentOf)), [page, got, sent]);
  useRouteShown(!!list);

  const flat = useRef<FlatList<Entry>>(null);
  const {nodeAt, came} = useListFocus(1, () => flat.current?.scrollToOffset({offset: 0, animated: false}));
  // The first line, or the button in its place, takes the focus as the page opens and after "Try again". Who
  // picks a tab stays on it.
  const takes = useRef(true);
  const claimFirst = takes.current;
  useEffect(() => {
    if (list?.length) takes.current = false;
  }, [list]);
  const open = useCallback((item: HeroItem) => canNavigate(navigation) && navigation.push('Detail', titleParams(item)), [navigation]);
  const onFocus = useCallback(
    (item: HeroItem, index: number) => {
      came(index);
      warmItem(item, pageOf);
      if (!index) flat.current?.scrollToOffset({offset: 0, animated: true}); // (the page's name comes back with it)
    },
    [came],
  );
  const renderItem = useCallback(
    ({item, index}: {item: Entry; index: number}) => <Line entry={item} faces={faces} index={index} claim={claimFirst && index === 0} nodeAt={nodeAt} onOpen={open} onFocus={onFocus} />,
    [faces, claimFirst, nodeAt, open, onFocus],
  );

  const pick = useCallback(
    (id: string) => {
      takes.current = false;
      setPage(id as Told);
    },
    [setPage],
  );
  const head = useMemo(
    () => (
      <View style={styles.head}>
        <PageHead title={WORDS.pageTitle} />
        <Words words={TOLD_WORDS} on={page} onPick={pick} inset={spacing.contentLeft} uiId="household.tab" />
      </View>
    ),
    [page, pick],
  );
  const retry = () => {
    takes.current = true;
    again();
  };
  const empty = list ? (
    <Empty {...TOLD_NOTHING[page]} actionLabel="Find something" claimFocus={takes.current} onAction={() => goSection(navigation, 'home', 'movies')} />
  ) : failed ? (
    <ErrorState message="Can't reach Aurora" detail="Check your connection, or give it a moment." onAction={retry} />
  ) : (
    <>
      {[0, 1, 2].map(i => (
        <View key={i} style={styles.told}>
          <Skeleton width={FRAME_W} height={FRAME_H} />
        </View>
      ))}
    </>
  );
  return (
    <View style={styles.root}>
      <FlatList
        ref={flat}
        data={list || []}
        renderItem={renderItem}
        keyExtractor={keyOf}
        getItemLayout={layoutOf}
        ListHeaderComponent={head}
        ListEmptyComponent={empty}
        style={styles.root}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        fadingEdgeLength={FADE}
        initialNumToRender={4}
        maxToRenderPerBatch={2}
        windowSize={5}
      />
      <NavRail active="home" />
    </View>
  );
}
const keyOf = (e: Entry) => e.key;
const layoutOf = (_: unknown, index: number) => ({index, length: LINE_H, offset: HEAD_H + index * LINE_H});

const styles = StyleSheet.create({
  root: {flex: 1},
  head: {height: HEAD_H},
  content: {paddingBottom: FADE.end},
  told: {height: LINE_H, flexDirection: 'row', gap: 24, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX},
  words: {flex: 1, minWidth: 0, height: FRAME_H, justifyContent: 'center', gap: 4},
  title: {color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3},
  who: {flexDirection: 'row', alignItems: 'center', gap: 6},
  line: {flexShrink: 1, color: colors.textDim, fontSize: 16, lineHeight: 22, fontWeight: '600'},
  note: {color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: '500'},
});
