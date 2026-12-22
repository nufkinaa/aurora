// "From people you know": what others told you to watch, with their face and what they wrote; and what
// you sent, with what came of it. A title a line, so there is room for the words. Watching it, or "Not
// for me" (hold OK), takes it off.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Card, {FRAME_H, FRAME_W} from '../components/Card';
import Face from '../components/Face';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import {Empty, ErrorState} from '../components/States';
import Words from '../components/Words';
import {api, HeroItem, HouseholdPerson, HouseholdSentCard} from '../api';
import {useApp} from '../AppContext';
import {useListClaim} from '../focus';
import {householdChanged, noteShown, onHouseholdChanged} from '../householdLive';
import {fromLine, iso, ltr, WORDS} from '../householdRecs';
import {useListFocus} from '../listFocus';
import {canNavigate} from '../navLock';
import {goSection} from '../navSection';
import {RootStackParamList} from '../navigation';
import {warmItem} from '../prefetch';
import theme from '../theme';
import {track} from '../usage';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, radius, spacing} = theme;
const HEAD_H = 73 + 48 + 14;
const GAP = 24;
const LINE_H = FRAME_H + GAP;
const REST = 76; // (components/Grid.tsx)
const FACE = 28;
const WORDS_OF = [
  {id: 'got', label: WORDS.tabForYou},
  {id: 'sent', label: WORDS.tabSent},
];
const NOTHING = {
  got: {message: 'Nothing here yet', detail: 'When someone tells you to watch something, it waits for you here.'},
  sent: {message: 'You have not sent anything yet', detail: 'When you love something, send it to someone from its page.'},
};
const BECAME: Record<string, string> = {
  sent: 'has not looked yet',
  seen: 'has looked at it',
  added: 'has it in their list',
  watching: 'is watching it',
  watched: 'has watched it',
};

type Page = 'got' | 'sent';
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
    notes: [ltr([...to.slice(0, 4).map(t => `${iso(t.name)} ${BECAME[t.status] || BECAME.sent}`), ...(rest > 0 ? [`and ${rest} ${rest === 1 ? 'other' : 'others'}`] : [])].join(', '))],
  };
};

const Told = React.memo(function OneTitle({entry, faces, index, claim, nodeAt, onOpen, onFocus}: {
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
  const [page, setPage] = useState<Page>(route.params?.tab === 'sent' ? 'sent' : 'got');
  const [lists, setLists] = useState<{[P in Page]?: Entry[]}>({});
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const again = useCallback(() => setAsked(n => n + 1), []);
  const list = lists[page];
  useRouteShown(!!list);

  // Opening the page counts as having seen them all.
  useEffect(() => {
    track('feat', {f: 'hhrec-all'});
    api.householdSeen(profileId).then(r => r?.n && householdChanged(), () => {});
  }, [profileId]);
  useEffect(() => onHouseholdChanged(again), [again]);

  // Read again on every return: watching it, or adding it, takes a title off.
  useEffect(() => {
    if (!onTop) return;
    let live = true;
    setFailed(false);
    const got = page === 'got' ? api.household(profileId).then(r => (noteShown(r.items as never), (r.items || []).map(gotOf))) : api.householdSent(profileId).then(r => (r.items || []).map(sentOf));
    got.then(
      entries => live && setLists(l => ({...l, [page]: entries})),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [profileId, onTop, page, asked]);

  const [faces, setFaces] = useState<Map<string, HouseholdPerson>>(new Map());
  useEffect(() => {
    let live = true;
    api.recommendPeople(profileId, '', 'movie').then(r => live && setFaces(new Map(r.people.map(p => [p.id, p]))), () => {});
    return () => {
      live = false;
    };
  }, [profileId]);

  const flat = useRef<FlatList<Entry>>(null);
  const {nodeAt, at} = useListFocus(1, () => flat.current?.scrollToOffset({offset: 0, animated: false}));
  const claims = useListClaim('household', !!list?.length);
  const claimFirst = claims(0);
  const open = useCallback((item: HeroItem) => canNavigate(navigation) && navigation.push('Detail', {item}), [navigation]);
  const onFocus = useCallback(
    (item: HeroItem, index: number) => {
      at.current = index;
      warmItem(item);
    },
    [at],
  );
  const renderItem = useCallback(
    ({item, index}: {item: Entry; index: number}) => <Told entry={item} faces={faces} index={index} claim={claimFirst && index === 0} nodeAt={nodeAt} onOpen={open} onFocus={onFocus} />,
    [faces, claimFirst, nodeAt, open, onFocus],
  );

  const head = useMemo(
    () => (
      <View style={styles.head}>
        <PageHead title={WORDS.pageTitle} />
        <TVFocusGuideView autoFocus>
          <Words words={WORDS_OF} on={page} onPick={id => setPage(id as Page)} inset={spacing.contentLeft} uiId="household.tab" />
        </TVFocusGuideView>
      </View>
    ),
    [page],
  );
  const empty = list ? (
    <Empty {...NOTHING[page]} actionLabel="Find something" claimFocus={!lists[page === 'got' ? 'sent' : 'got']} onAction={() => goSection(navigation, 'home', 'movies')} />
  ) : failed ? (
    <ErrorState message="That did not come" detail="The server didn't answer." onAction={again} />
  ) : (
    <>
      {[0, 1, 2].map(i => (
        <View key={i} style={styles.told}>
          <View style={styles.ghost} />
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
        fadingEdgeLength={{start: 0, end: REST}}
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
  content: {paddingBottom: REST},
  told: {height: LINE_H, flexDirection: 'row', gap: 24, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX},
  words: {flex: 1, minWidth: 0, height: FRAME_H, justifyContent: 'center', gap: 4},
  title: {color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3},
  who: {flexDirection: 'row', alignItems: 'center', gap: 6},
  line: {flexShrink: 1, color: colors.textDim, fontSize: 16, lineHeight: 22, fontWeight: '600'},
  note: {color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: '500'},
  ghost: {width: FRAME_W, height: FRAME_H, borderRadius: radius.m, backgroundColor: 'rgba(226,222,255,0.055)'},
});
