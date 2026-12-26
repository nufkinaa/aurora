// Home: something Aurora suggests carries it, then what you are in the middle of, whole on the first screen,
// then the rows. Which suggestion: ../../useSuggestion.ts. How a new answer gets on the page without moving
// anything: ../../useHome.ts.
import React, {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {FlatList, ListRenderItemInfo, RefreshControl, StyleProp, StyleSheet, View, ViewStyle, ViewToken, useWindowDimensions} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {useIsFocused} from '@react-navigation/native';
import {HeroItem, HomeRow, PartySummary} from '../../api';
import {useApp} from '../../AppContext';
import type {Look} from '../../homeMerge';
import {markLaunch} from '../../homeSnapshot';
import type {Lead} from '../../lead';
import {copyOf, pickWords, playsAtOnce} from '../../leadWords';
import {listable} from '../../myList';
import {canNavigate} from '../../navLock';
import {useMe} from '../../navSection';
import {openItem} from '../../openItem';
import {openPeek} from '../../overlay';
import {resolvePartyRoute} from '../../party';
import {showToast} from '../../toast';
import {useHome} from '../../useHome';
import {householdChanged} from '../../householdLive';
import {takeOffReady} from '../../useMyDownloads';
import {useParties} from '../../useParties';
import {artNow} from '../../artPrefetch';
import {hereFacts} from '../../title/formats';
import {CONTINUE} from '../../turns';
import {useListed} from '../../useListed';
import {track} from '../../usage';
import {useSuggestion} from '../../useSuggestion';
import {useWrappedShortcut} from '../../wrappedSeason';
import {LISTS} from '../lowEnd';
import {pushPhone, usePNav} from '../nav';
import {onReselect, useTab} from '../tabs';
import Bone, {BoneShelf} from '../ui/Bone';
import Btn from '../ui/Btn';
import {useDockSpace} from '../ui/Dock';
import Empty from '../ui/Empty';
import Hero, {heroArt, HomeHero, nameArt, useHomeHero, useSideways} from '../ui/Hero';
import Note from '../ui/Note';
import Shelf from '../ui/Shelf';
import Top, {useBarBottom, useTop} from '../ui/Top';
import {useSides} from '../ui/sides';
import {colors, radius, size, space} from '../theme';

const fromWhom = (i: HeroItem) => i.meta || null; // "From Dana"
const GAP = 22; // under the large picture

export default function Home() {
  const {profileId} = useApp();
  const nav = usePNav();
  const me = useMe(profileId);
  const focused = useIsFocused();
  const live = useTab() === 'home' && focused;
  const going = useRef(false);
  const hero = useHomeHero();
  const barBottom = useBarBottom();
  const dock = useDockSpace();
  const top = useTop();
  const sideways = useSideways();
  const sides = useSides();
  const list = useRef<FlatList<HomeRow>>(null);

  // ---- what the viewer sees now, for the merge ----
  const y = useRef(0);
  const rowsSeen = useRef<string[]>([]);
  const cardsSeen = useRef(new Map<string, number>()).current;
  const rowsRef = useRef<HomeRow[]>([]);
  const look = useRef<() => Look>(() => ({
    rows: rowsSeen.current.map(id => ({id, from: 0, to: cardsSeen.get(id) ?? 3})),
    above: rowsSeen.current.length ? Math.max(0, rowsRef.current.findIndex(r => r.id === rowsSeen.current[0])) : 0,
    heroVisible: y.current < hero(going.current).h,
  }));
  const {data, audience, asOf, begun, error, retry, pull, remove, viewMoved} = useHome(profileId, live, look);
  const parties = useParties(live, profileId);

  const rows = useMemo(() => data?.rows.filter(r => r.items.length > 0) || [], [data]);
  rowsRef.current = rows;
  going.current = rows[0]?.id === CONTINUE;
  const {lead, stop, plays, another, others, dismiss} = useSuggestion({
    profileId,
    data,
    audience,
    asOf,
    live,
    may: () => y.current < 40,
    soon: i => artNow([heroArt(i), nameArt(i)]),
    played: begun,
  });
  const has = useSyncExternalStore(lead.subscribe, () => !!lead.get());

  useEffect(() => onReselect(t => t === 'home' && list.current?.scrollToOffset({offset: 0, animated: true})), []);
  useEffect(() => {
    if (data) requestAnimationFrame(() => markLaunch('usable'));
  }, [!!data]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- presses ----
  const play = useCallback(
    (i: HeroItem) => {
      const copy = copyOf(i);
      if (!copy && playsAtOnce(i)) return openItem(nav, i); // (it asks canNavigate itself, and that answers yes once)
      if (!canNavigate(nav as never)) return;
      if (copy) nav.push('Player', {id: copy, title: i.title});
      else nav.push('Detail', {item: i, save: !!i.seriesKey});
    },
    [nav],
  );
  // (a suggestion that is not here: its page gets it, and plays it)
  const watch = (i: HeroItem) => {
    if (!canNavigate(nav as never)) return;
    const copy = copyOf(i);
    if (copy) nav.push('Player', {id: copy, title: i.title});
    else nav.push('Detail', {item: i, save: true});
    if (copy) plays(i, copy);
  };
  const swiped = (by: 1 | -1) => {
    if (others()) track('feat', {f: 'hero-swipe'});
    another(by);
  };
  const openPage = (i: HeroItem) => canNavigate(nav as never) && nav.push('Detail', {item: i});
  const open = useCallback((i: HeroItem) => openItem(nav, i), [nav]);
  const letGo = useCallback((i: HeroItem) => remove(i, true), [remove]);
  const menu = useCallback((i: HeroItem) => openPeek(i), []);
  const menuOfReady = useCallback((i: HeroItem) => openPeek(i, x => void takeOffReady(profileId, x, householdChanged)), [profileId]);
  const menuOfMine = useCallback((i: HeroItem) => openPeek(i, letGo, {removeLabel: 'Remove from this row'}), [letGo]);
  const menuOfLead = (i: HeroItem) =>
    openPeek(i, undefined, {lead: true, listed: listable(i), onAnother: others() ? () => another() : undefined, onDismiss: i.imdbId ? () => dismiss(i) : undefined});
  const join = async (p: PartySummary) => {
    const r = await resolvePartyRoute(p.code);
    if (!r) return showToast('That watch party has ended');
    if (canNavigate(nav as never)) nav.push('Player', {...r, party: p.code});
  };
  const all = useCallback(() => pushPhone('Household'), []);
  const [pulled, setPulled] = useState(false);
  const refresh = () => {
    setPulled(true);
    pull().then(ok => {
      setPulled(false);
      if (!ok) showToast("Can't reach Aurora right now");
    });
  };

  // ---- the page ----
  const row = useCallback(
    ({item: r, index}: ListRenderItemInfo<HomeRow>) => (
      <>
        <Shelf
          title={r.title}
          items={r.items}
          going={r.id === CONTINUE}
          words={r.id === 'household' ? fromWhom : undefined}
          onPress={r.id === CONTINUE ? play : open}
          onMenu={r.id === CONTINUE ? menuOfMine : r.id === 'ready' ? menuOfReady : menu}
          id={r.id}
          seen={cardsSeen}
          onAll={r.id === 'household' && r.more ? all : undefined}
          uiIdAll="home.hh.all"
        />
        {index === 0 ? <YourYear profileId={profileId} /> : null}
      </>
    ),
    [play, open, menu, menuOfMine, menuOfReady, all, cardsSeen, profileId],
  );
  const onRows = useRef(({viewableItems}: {viewableItems: ViewToken<HomeRow>[]}) => {
    rowsSeen.current = viewableItems.map(v => v.item.id);
  }).current;

  if (!data) {
    return (
      <View style={s.root}>
        {error ? (
          <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', uiId: 'home.retry', onPress: retry}} style={{paddingTop: barBottom}} />
        ) : (
          <Outline />
        )}
        <Top bar={top} bare={sideways} />
      </View>
    );
  }
  const nothing = !has && !rows.length;
  return (
    <View style={s.root} onTouchStart={stop}>
      <FlatList
        ref={list}
        data={rows}
        renderItem={row}
        keyExtractor={r => r.id}
        ListHeaderComponent={
          <>
            {has ? <First lead={lead} room={hero(going.current)} profileId={profileId} onPlay={i => watch(lead.meant(i))} onPage={i => openPage(lead.meant(i))} onMore={i => menuOfLead(lead.meant(i))} onSwipe={swiped} /> : null}
            {nothing ? (
              <Empty
                title={me?.kids ? 'Nothing for this age yet' : 'Nothing here yet'}
                text={me?.kids ? 'Titles that fit appear here by themselves.' : 'Movies and shows appear here as soon as they are in the library.'}
                style={{paddingTop: barBottom}}
              />
            ) : (
              <View style={{height: has ? GAP : barBottom + 20}} />
            )}
            {parties
              .filter(p => p.code)
              .map(p => (
                <Note key={p.code} icon="people" text={p.mine ? `You are watching ${p.title} together` : `${p.host} is watching ${p.title}`} action="Join" uiId="home.party" onPress={() => join(p)} />
              ))}
          </>
        }
        ListFooterComponent={
          nothing ? null : (
            <View style={s.choose}>
              <Btn label="Help me choose" uiId="home.choose" style={s.choice} onPress={() => pushPhone('Pick')} />
              {me?.kids ? null : <Btn label="Choose together" uiId="home.together" style={s.choice} onPress={() => pushPhone('GroupPick')} />}
            </View>
          )
        }
        style={sides.list}
        contentContainerStyle={[{paddingBottom: dock}, sides.inList]}
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={refresh} progressViewOffset={barBottom} colors={[colors.primary]} progressBackgroundColor={colors.toast} />}
        onViewableItemsChanged={onRows}
        viewabilityConfig={SEEN}
        onScroll={e => {
          y.current = e.nativeEvent.contentOffset.y;
          top.onScroll(e);
        }}
        scrollEventThrottle={32}
        onScrollEndDrag={viewMoved}
        onMomentumScrollEnd={viewMoved}
        initialNumToRender={LISTS.homeInitial - 2}
        maxToRenderPerBatch={LISTS.homeBatch}
        windowSize={LISTS.homeWindow}
        showsVerticalScrollIndicator={false}
      />
      <Top bar={top} bare={sideways} />
    </View>
  );
}

const SEEN = {itemVisiblePercentThreshold: 5};

type Press = (i: HeroItem) => void;
/** The suggestion that carries the page. */
function First({lead, room, profileId, onPlay, onPage, onMore, onSwipe}: {lead: Lead; room: HomeHero; profileId: string; onPlay: Press; onPage: Press; onMore: Press; onSwipe: (by: 1 | -1) => void}) {
  const item = useSyncExternalStore(lead.subscribe, lead.get);
  const {width, fontScale} = useWindowDimensions();
  // the word Play always has room: Details gives way first, then it is its icon alone, then the squares are narrower
  const narrow = width < (fontScale > 1.1 ? 384 : 360);
  const slim = width < 340 && s.slim;
  if (!item) return null;
  const w = pickWords(item);
  return (
    <Hero item={item} height={room.h} low={room.low} why={w.why} facts={[w.score ? {score: w.score} : null, ...w.facts.slice(0, 2), ...hereFacts(item)]} story={room.story ? w.story : null} onSwipe={onSwipe}>
      <Btn primary wide icon="play" label="Play" uiId="home.hero.play" onPress={() => onPlay(item)} />
      <Btn label={narrow ? undefined : 'Details'} icon={narrow ? 'info' : undefined} says="Details" uiId="home.hero.details" style={narrow ? slim : width < 384 && s.close} onPress={() => onPage(item)} />
      {listable(item) ? <Listed item={item} lead={lead} profileId={profileId} style={slim} /> : null}
      <Btn icon="more" says="More" uiId="home.hero.more" style={slim} onPress={() => onMore(item)} />
    </Hero>
  );
}
function Listed({item, lead, profileId, style}: {item: HeroItem; lead: Lead; profileId: string; style: StyleProp<ViewStyle>}) {
  const {listed, toggle} = useListed(profileId, item);
  return <Btn icon={listed ? 'check' : 'plus'} says={listed ? 'Remove from My List' : 'Add to My List'} uiId="home.hero.mylist" style={style} onPress={() => lead.meant(item) === item && toggle()} />;
}

/** The year, until it is over, under the first row; it can be put away. */
function YourYear({profileId}: {profileId: string}) {
  const season = useWrappedShortcut();
  const key = `aurora.wrappedPromo.hidden.${profileId}`;
  const [away, setAway] = useState(true);
  useEffect(() => {
    if (season) AsyncStorage.getItem(key).then(v => setAway(v === '1'), () => {});
  }, [season, key]);
  if (!season || away) return null;
  const hide = () => {
    setAway(true);
    AsyncStorage.setItem(key, '1').catch(() => {});
  };
  return <Note icon="star" text="Your 2026 is ready" action="See it" uiId="home.wrapped" onPress={() => pushPhone('Wrapped')} onHide={hide} uiIdHide="home.wrapped.hide" />;
}

/** The page's own shape while the first answer is on its way (and while it is asked whether somebody is new: navigation.tsx). */
export function Outline() {
  const {h} = useHomeHero()(true);
  return (
    <View importantForAccessibility="no-hide-descendants">
      <View style={[s.outline, {height: h}]}>
        <Bone w={270} h={84} />
        <Bone w={150} h={26} r={9} />
        <Bone w="100%" h={size.button} r={radius.button} />
      </View>
      <View style={{height: GAP}} />
      <BoneShelf wide />
      <BoneShelf />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  close: {paddingHorizontal: 14},
  slim: {width: 46},
  choose: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, paddingHorizontal: space.page, paddingTop: 8, paddingBottom: 40},
  choice: {flexGrow: 1, maxWidth: 260, paddingHorizontal: 8}, // (the two side by side also on a small phone)
  outline: {justifyContent: 'flex-end', alignItems: 'center', gap: 18, paddingHorizontal: space.page, paddingBottom: size.bend + 40},
});
