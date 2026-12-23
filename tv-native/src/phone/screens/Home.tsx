// Home: one title carries it, the one you are in the middle of, then the rows. What is on it and how a
// new answer gets there without moving anything: ../../useHome.ts.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, ListRenderItemInfo, RefreshControl, StyleSheet, View, ViewToken, useWindowDimensions} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {useIsFocused} from '@react-navigation/native';
import {HeroItem, HomeRow, PartySummary} from '../../api';
import {useApp} from '../../AppContext';
import {itemKey, Look} from '../../homeMerge';
import {markLaunch} from '../../homeSnapshot';
import {leadWords} from '../../leadWords';
import {lengthWords} from '../../when';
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
import {nextOf, picksOf, useTurns} from '../../turns';
import {useWrappedShortcut} from '../../wrappedSeason';
import {CONTINUE, openOn, Turn} from '../homeLead';
import {LISTS} from '../lowEnd';
import {pushPhone, usePNav} from '../nav';
import {onReselect, useTab} from '../tabs';
import Bone, {BoneShelf} from '../ui/Bone';
import Btn from '../ui/Btn';
import {useDockSpace} from '../ui/Dock';
import Empty from '../ui/Empty';
import Hero, {heroArt, useHeroHeight, useSideways} from '../ui/Hero';
import Note from '../ui/Note';
import Shelf from '../ui/Shelf';
import Top, {useBarBottom, useTop} from '../ui/Top';
import {useSides} from '../ui/sides';
import {colors, radius, size, space} from '../theme';

const fromWhom = (i: HeroItem) => i.meta || null; // "From Dana"
const isFile = (i: HeroItem) => i.type === 'movie' && i.source !== 'stream' && !!i.id && !String(i.id).startsWith('torrent|');

export default function Home() {
  const {profileId} = useApp();
  const nav = usePNav();
  const me = useMe(profileId);
  const focused = useIsFocused();
  const live = useTab() === 'home' && focused;
  const {height} = useWindowDimensions();
  const heroH = useHeroHeight();
  const barBottom = useBarBottom();
  const dock = useDockSpace();
  const top = useTop();
  const sideways = useSideways();
  const sides = useSides();
  const list = useRef<FlatList<HomeRow>>(null);

  // ---- what the viewer sees now, for the merge ----
  const y = useRef(0);
  const touched = useRef(false);
  const rowsSeen = useRef<string[]>([]);
  const cardsSeen = useRef(new Map<string, number>()).current;
  const rowsRef = useRef<HomeRow[]>([]);
  const look = useRef<() => Look>(() => ({
    rows: rowsSeen.current.map(id => ({id, from: 0, to: cardsSeen.get(id) ?? 3})),
    above: rowsSeen.current.length ? Math.max(0, rowsRef.current.findIndex(r => r.id === rowsSeen.current[0])) : 0,
    heroVisible: y.current < heroH,
  }));
  const {data, error, retry, pull, remove, viewMoved} = useHome(profileId, live, look);
  const parties = useParties(live, profileId);

  // The title on show stays as long as somebody looks at it; another one takes over only before the page
  // has been touched, or once it is out of sight.
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!live) touched.current = false;
  }, [live]);
  const [turn, setTurn] = useState<Turn | null>(null);
  const page = useMemo(() => {
    if (!data) return null;
    const o = openOn(data, touched.current && y.current < height * 0.7 ? shown.current : null, turn);
    shown.current = itemKey(o.lead || o.pick) || null;
    return o;
  }, [data, height, turn]);
  // While nobody touches the page it goes on to a few titles picked for them, and back (turns.ts).
  const {stop, meant} = useTurns({
    live,
    next: () => (data && y.current < 40 ? nextOf(picksOf(data), page?.pick !== page?.own ? itemKey(page?.pick) || null : null, itemKey(page?.own)) : undefined),
    now: () => page?.lead || page?.pick || null,
    soon: i => artNow([heroArt(i)]),
    go: i => setTurn({to: i && itemKey(i)}),
  });
  rowsRef.current = data?.rows || [];

  useEffect(() => onReselect(t => t === 'home' && list.current?.scrollToOffset({offset: 0, animated: true})), []);
  useEffect(() => {
    if (data) requestAnimationFrame(() => markLaunch('usable'));
  }, [!!data]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- presses ----
  const play = useCallback(
    (i: HeroItem) => {
      const copy = isFile(i) ? i.id : i.type === 'movie' ? i.inLibrary : null;
      const opens = leadWords(i).opens;
      if (!copy && !opens) return openItem(nav, i); // (it asks canNavigate itself, and that answers yes once)
      if (!canNavigate(nav as never)) return;
      if (copy) nav.push('Player', {id: copy, title: i.title});
      else nav.push('Detail', {item: i, save: !!i.seriesKey});
    },
    [nav],
  );
  const openPage = (i: HeroItem) => canNavigate(nav as never) && nav.push('Detail', {item: i.showId && i.type !== 'show' ? {id: i.showId, title: i.showTitle || i.title, type: 'show', imdbId: i.imdbId} : i});
  const open = useCallback((i: HeroItem) => openItem(nav, i), [nav]);
  const letGo = useCallback((i: HeroItem) => remove(i, true), [remove]);
  const menu = useCallback((i: HeroItem) => openPeek(i), []);
  const menuOfReady = useCallback((i: HeroItem) => openPeek(i, x => void takeOffReady(profileId, x, householdChanged)), [profileId]);
  const menuOfMine = useCallback((i: HeroItem) => openPeek(i, letGo, {removeLabel: 'Remove from this row'}), [letGo]);
  const menuOfLead = (i: HeroItem) =>
    openPeek(
      i,
      i === page?.lead
        ? x => {
            touched.current = false;
            letGo(x);
          }
        : undefined,
      {removeLabel: 'Stop watching this', lead: true},
    );
  const join = async (p: PartySummary) => {
    const r = await resolvePartyRoute(p.code);
    if (!r) return showToast('That watch party has ended');
    if (canNavigate(nav as never)) nav.push('Player', {...r, party: p.code});
  };
  const all = useCallback(() => pushPhone('Household'), []);
  const [pulled, setPulled] = useState(false);
  const refresh = () => {
    setPulled(true);
    touched.current = false;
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
          wide={r.id === CONTINUE}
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

  if (!page) {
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
  const first = page.lead || page.pick;
  const nothing = !first && !page.rows.length;
  return (
    <View
      style={s.root}
      onTouchStart={() => {
        touched.current = true;
        stop();
      }}>
      <FlatList
        ref={list}
        data={page.rows}
        renderItem={row}
        keyExtractor={r => r.id}
        ListHeaderComponent={
          <>
            {first ? <First item={first} mine={!!page.lead} onPlay={i => play(meant(i))} onPage={i => openPage(meant(i))} onMore={i => menuOfLead(meant(i))} /> : null}
            {nothing ? (
              <Empty
                title={me?.kids ? 'Nothing for this age yet' : 'Nothing here yet'}
                text={me?.kids ? 'Titles that fit appear here by themselves.' : 'Movies and shows appear here as soon as they are in the library.'}
                style={{paddingTop: barBottom}}
              />
            ) : (
              <View style={{height: first ? 22 : barBottom + 20}} />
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
              <Btn label="Help me choose" uiId="home.choose" onPress={() => pushPhone('Pick')} />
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

/** The title that carries the page. `mine`: you are in the middle of it; else it is a suggestion. */
function First({item, mine, onPlay, onPage, onMore}: {item: HeroItem; mine: boolean; onPlay: (i: HeroItem) => void; onPage: (i: HeroItem) => void; onMore: (i: HeroItem) => void}) {
  const w = leadWords(item);
  const episode = item.season != null && item.episode != null;
  const about = !mine && ['Picked for you', item.rating ? {score: item.rating} : null, item.year ? String(item.year) : null, item.duration ? lengthWords(item.duration) : item.genres?.[0]];
  return (
    <Hero
      item={item}
      share={w.share}
      facts={about || undefined}
      small={mine ? (episode ? w.small : [item.year, item.genres?.[0]].filter(Boolean).join(' · ')) : null}
      big={mine ? w.big : null}
      ends={w.left}
      story={mine ? null : item.synopsis}>
      <Btn primary wide icon={w.act === 'Have a look' ? undefined : 'play'} label={w.act} uiId="home.hero.play" onPress={() => onPlay(item)} />
      {mine && w.page ? <Btn label={w.page} uiId="home.hero.details" onPress={() => onPage(item)} /> : null}
      <Btn icon="more" says="More" uiId="home.hero.more" onPress={() => onMore(item)} />
    </Hero>
  );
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
  const h = useHeroHeight();
  return (
    <View importantForAccessibility="no-hide-descendants">
      <View style={[s.outline, {height: h}]}>
        <Bone w={270} h={84} />
        <Bone w={150} h={26} r={9} />
        <Bone w="100%" h={size.button} r={radius.button} />
      </View>
      <View style={{height: 22}} />
      <BoneShelf wide />
      <BoneShelf />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  choose: {alignItems: 'center', paddingHorizontal: space.page, paddingTop: 8, paddingBottom: 40},
  outline: {justifyContent: 'flex-end', alignItems: 'center', gap: 18, paddingHorizontal: space.page, paddingBottom: size.bend + 40},
});
