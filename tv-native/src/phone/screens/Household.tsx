// "From people you know": what others told you to watch, with their faces and what they wrote; and what
// you sent, with what came of it (../../useHousehold.ts).
import React, {useCallback} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import {RouteProp, useIsFocused, useRoute} from '@react-navigation/native';
import type {HeroItem, HouseholdPerson, HouseholdSentCard} from '../../api';
import {useApp} from '../../AppContext';
import {fromLine, fromRight, iso, ltr, WORDS} from '../../householdRecs';
import {canNavigate} from '../../navLock';
import type {RootStackParamList} from '../../navigation';
import {openItem} from '../../openItem';
import {openPeek} from '../../overlay';
import {became, TOLD_NOTHING, TOLD_WORDS, useHousehold} from '../../useHousehold';
import {useRouteShown} from '../../useRouteShown';
import {usePNav} from '../nav';
import Bone from '../ui/Bone';
import Card from '../ui/Card';
import {useDockSpace} from '../ui/Dock';
import Empty from '../ui/Empty';
import Face from '../ui/Face';
import Head from '../ui/Head';
import Top, {useTop} from '../ui/Top';
import Words from '../ui/Words';
import {useSides} from '../ui/sides';
import {colors, radius, space, type} from '../theme';

const FACE = 38;
const COLUMN = 300; // a card is never narrower
const words = TOLD_WORDS.map(w => ({key: w.id, label: w.label}));
type Entry = HeroItem | HouseholdSentCard;

export default function Household() {
  const nav = usePNav();
  const route = useRoute<RouteProp<RootStackParamList, 'Household'>>();
  const {profileId} = useApp();
  const {page, setPage, list, failed, again, faces} = useHousehold(profileId, useIsFocused(), route.params?.tab);
  useRouteShown(!!list || !!failed);
  const top = useTop();
  const dock = useDockSpace();
  const inner = useSides().width - space.page * 2;
  const cols = Math.max(1, Math.floor((inner + GAP) / (COLUMN + GAP)));
  const width = Math.floor((inner - GAP * (cols - 1)) / cols);
  const open = useCallback((i: HeroItem) => openItem(nav, i), [nav]);
  const render = useCallback(({item}: {item: Entry}) => (page === 'got' ? <Got item={item} width={width} faces={faces} onPress={open} /> : <Sent item={item as HouseholdSentCard} width={width} onPress={open} />), [page, width, faces, open]);

  return (
    <View style={s.root}>
      <FlatList
        key={`${page}${cols}`}
        data={list || []}
        numColumns={cols}
        keyExtractor={(i, n) => i.hh?.key || `${n}`}
        renderItem={render}
        columnWrapperStyle={cols > 1 ? s.row : undefined}
        contentContainerStyle={[s.list, {paddingBottom: dock}]}
        onScroll={top.onScroll}
        scrollEventThrottle={32}
        showsVerticalScrollIndicator={false}
        initialNumToRender={3}
        windowSize={5}
        ListHeaderComponent={
          <View style={s.head}>
            <Head title={WORDS.pageTitle}>
              <Words words={words} value={page} onChange={setPage} uiId="household.tab" style={s.words} />
            </Head>
          </View>
        }
        ListEmptyComponent={
          failed ? (
            <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', uiId: 'household.retry', onPress: again}} />
          ) : list ? (
            <Empty
              title={TOLD_NOTHING[page].message}
              text={TOLD_NOTHING[page].detail}
              action={{label: 'Find something', uiId: 'mylist.browse', onPress: () => canNavigate(nav as never) && nav.push('Browse', {kind: 'movie'})}}
            />
          ) : (
            <View style={s.waiting}>
              {[0, 1, 2].map(i => (
                <Bone key={i} w={width} h={(width * 9) / 16} r={radius.picture} />
              ))}
            </View>
          )
        }
      />
      <Top bar={top} title={WORDS.pageTitle} />
    </View>
  );
}

type Props = {item: Entry; width: number; onPress: (i: HeroItem) => void};

function Got({item, width, faces, onPress}: Props & {faces: Map<string, HouseholdPerson>}) {
  const from = item.hh && 'from' in item.hh ? item.hh.from : [];
  const notes = from.filter(f => f.note?.trim()).slice(0, 2);
  return (
    <View style={{width}}>
      <Card item={{...item, hh: {...item.hh!, unseen: false}} as HeroItem} width={width} wide words={ltr(fromLine([...new Set(from.map(f => f.name))].map(iso)))} onPress={onPress} onMenu={openPeek} />
      <View style={[s.faces, {top: (width * 9) / 16 - FACE - 11}]} pointerEvents="none">
        {from.slice(0, 3).map((p, i) => (
          <View key={p.id} style={[s.face, i > 0 && s.over]}>
            <Face who={faces.get(p.id) || p} size={FACE} />
          </View>
        ))}
      </View>
      {notes.map(f => (
        <Text key={f.id} style={[type.body, s.note, fromRight(f.note!) && s.right]}>
          {f.note!.trim()}
          {from.length > 1 ? <Text style={s.by}>{`  ${iso(f.name)}`}</Text> : null}
        </Text>
      ))}
    </View>
  );
}

// (what you sent is no recommendation to you: no "Not for me" in its menu)
function Sent({item: {hh, ...item}, width, onPress}: Props & {item: HouseholdSentCard}) {
  const [first, ...others] = [...hh.to.slice(0, 4).map(p => ltr(`${iso(p.name)} ${became(p)}`)), ...(hh.to.length > 4 ? [`and ${hh.to.length - 4} ${hh.to.length === 5 ? 'other' : 'others'}`] : [])];
  return (
    <View style={{width}}>
      <Card item={item as HeroItem} width={width} wide words={first} onPress={onPress} onMenu={openPeek} />
      {others.map((l, i) => (
        <Text key={i} style={type.small}>
          {l}
        </Text>
      ))}
    </View>
  );
}

const GAP = 24;
const s = StyleSheet.create({
  root: {flex: 1},
  list: {paddingHorizontal: space.page, gap: GAP},
  row: {gap: GAP},
  head: {marginHorizontal: -space.page, marginBottom: 4 - GAP},
  words: {marginHorizontal: -space.page, marginTop: 6, marginBottom: -6},
  waiting: {gap: GAP},
  faces: {position: 'absolute', left: 11, flexDirection: 'row'},
  face: {borderRadius: FACE / 3.6 + 2, borderWidth: 2, borderColor: colors.bg, backgroundColor: colors.bg, margin: -2},
  over: {marginLeft: -11},
  note: {marginTop: 6},
  right: {textAlign: 'right'},
  by: {color: colors.textFaint},
});
