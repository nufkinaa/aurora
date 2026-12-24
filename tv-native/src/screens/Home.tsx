// Home: something Aurora suggests, large, then what you are in the middle of, then the shelves.
//
// It opens with the focus on the first card of Continue Watching, so to go on is one press; the suggestion is
// one press up. (Nothing begun: it opens on the suggestion's Play.) The large picture never follows the focus:
// it is what Aurora suggests, and goes on to the next by itself while nobody touches the remote.
//
// One column holds the words of the first screen and every shelf, and slides (AuroraSlideColumnView.kt)
// so the focused shelf rests in view; the picture lies behind it, stands still and fades. The first
// screen: HomeHero.tsx; which title is on it: useSuggestion.ts; the shelves: useHome.ts.
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, BackHandler, StyleSheet, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Column, {ColumnApi} from '../components/Column';
import {makeFilm, useQuietTrailer} from '../components/HeroTrailer';
import {GAP, Going, HeroArt, HeroWords} from '../components/HomeHero';
import NavRail, {askWhoElse} from '../components/NavRail';
import Row, {RowApi, shelfGeom} from '../components/Row';
import {Empty, ErrorState} from '../components/States';
import {getAuthMode, HeroItem, HomeRow, PartySummary} from '../api';
import {useApp} from '../AppContext';
import {artForget, artIdle, limits as artLimits} from '../artPrefetch';
import {emptyHomeLine} from '../browseCopy';
import {heroArt, logoArt, prefetchable} from '../cardArt';
import {noteOwnFocusMove, pressMovedFocus, railOpen, requestRailOpen, useFocusFallback, useIsLive, useTVKeys} from '../focus';
import {colRowId, columnTargets, EST_SHELF_H, EST_WIDE_H, homeHeroH, Layout, layoutOf, restOffset, visibleBetween} from '../homeLayout';
import {lookOf} from '../homeLook';
import {itemKey, Look} from '../homeMerge';
import {useHomeScreenLinks} from '../homeScreen';
import {markLaunch} from '../homeSnapshot';
import {isShowAll, withShowAll} from '../householdRecs';
import {makeLead} from '../lead';
import {copyOf, imdbOf} from '../leadWords';
import {defer} from '../motion';
import {RootStackParamList} from '../navigation';
import {canNavigate} from '../navLock';
import {listable} from '../myList';
import {useMe} from '../navSection';
import {openItem, pageOf} from '../openItem';
import {titleParams} from '../pageAhead';
import {openPeek, overlayOpen} from '../overlay';
import {resolvePartyRoute} from '../party';
import {glance, measureOnce} from '../perfTier';
import {warmStart} from '../playback/ahead';
import {warmItem, warmSections} from '../prefetch';
import {overHome} from '../remote/open';
import {restWindow} from '../rowWindow';
import {homeUsable} from '../telemetry';
import {showToast} from '../toast';
import theme, {useTvMetrics} from '../theme';
import {CONTINUE} from '../turns';
import {track} from '../usage';
import {useHome} from '../useHome';
import {useParties} from '../useParties';
import {useRouteShown} from '../useRouteShown';
import {useSuggestion} from '../useSuggestion';
import {useUpdateOffer} from '../useUpdateOffer';

const {colors, spacing} = theme;
const NO_ROWS: HomeRow[] = [];
const rowsOf = (rows: HomeRow[] | undefined) => (rows ? rows.filter(r => r.items.length) : NO_ROWS);

let columnLinks = 0;

type Focus = {requestTVFocus?: () => void} | null;

// The one button of a Home that still loads. It has the focus as it appears: an OK meant for "Try again", or for a
// face in "Who's watching?", is not for it. Where leaving signs this TV out, it asks first, as the menu does.
const MEANT_MS = 700;
function SwitchProfile({name, leave, ref}: {name?: string; leave: () => void; ref: React.Ref<unknown>}) {
  const meant = useRef(false);
  useEffect(() => {
    const t = setTimeout(() => (meant.current = true), MEANT_MS);
    return () => clearTimeout(t);
  }, []);
  const press = () => {
    if (!meant.current) return;
    if (getAuthMode() === 'closed') askWhoElse(name, leave);
    else leave();
  };
  return <Btn uiId="home.switchprofile" ref={ref} label="Switch profile" hasTVPreferredFocus edgeLeft onPress={press} />;
}

export default function Home({navigation}: NativeStackScreenProps<RootStackParamList, 'Home'>) {
  const {profileId, switchProfile} = useApp();
  const me = useMe(profileId);
  const emptyLine = emptyHomeLine(me?.kids?.maxAge ?? null);
  const {width, height, safeBottom} = useTvMetrics();
  const heroH = homeHeroH(height, GAP);
  // Pushed screens freeze rendering, not timers: everything below that waits asks this first.
  const live = useIsLive();
  const lookNow = useRef<() => Look & {still?: boolean}>(() => ({}));
  const {data, audience, asOf, begun, error, retry, remove, viewMoved} = useHome(profileId, live, lookNow);
  useUpdateOffer(live);
  const parties = useParties(live, profileId);
  useRouteShown(data !== null);
  // Home's door, where it opens and where Back and a lost focus lead: the first card of Continue Watching, or
  // the suggestion's Play. (While there is nothing yet: Switch profile.)
  const playBtn = useRef<Focus>(null);
  const waiting = useRef<Focus>(null);
  const shelf = useRef<RowApi | null>(null);
  const below = useRef((): boolean => true); // the door is the shelf
  const door = useRef<Focus>({requestTVFocus: () => (waiting.current || (below.current() && shelf.current) || playBtn.current)?.requestTVFocus?.()});
  useFocusFallback(door);
  useEffect(() => {
    if (data) warmSections();
  }, [data]);
  // judge the box once Home has had a few seconds to settle (perfTier.ts)
  useEffect(() => {
    if (!live) return;
    let enough = () => {};
    let left = () => {};
    const first = setTimeout(() => (enough = glance()), 2000);
    const t = setTimeout(() => (left = measureOnce()), 5000);
    return () => {
      clearTimeout(first);
      clearTimeout(t);
      enough();
      left();
    };
  }, [live]);

  const rows = useMemo(() => rowsOf(data?.rows), [data]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const opening = useRef(true); // the shelves come on for the first time (or after an error)
  if (!rows.length) opening.current = true;
  useEffect(() => {
    if (rows.length) opening.current = false;
  }, [rows]);

  // ---- opening things --------------------------------------------------------------------------------------
  const player = useCallback(
    (id: string, title: string, epTitle?: string) => {
      if (canNavigate(navigation)) navigation.push('Player', {id, title, epTitle});
    },
    [navigation],
  );
  const open = useCallback((item: HeroItem) => openItem(navigation, item), [navigation]);
  const play = useCallback(
    (item: HeroItem) => {
      const copy = copyOf(item);
      if (copy) player(copy, item.title);
      else openItem(navigation, item);
    },
    [navigation, player],
  );
  const openPage = useCallback(
    (item: HeroItem) => {
      if (!canNavigate(navigation)) return;
      const page: HeroItem = item.showId && item.type !== 'show' ? {id: item.showId, title: item.showTitle || item.title, type: 'show', imdbId: item.imdbId} : item;
      navigation.push('Detail', titleParams(page));
    },
    [navigation],
  );
  const openHousehold = useCallback(
    (item: HeroItem) => {
      if (!isShowAll(item)) openItem(navigation, item);
      else if (canNavigate(navigation)) navigation.push('Household', undefined);
    },
    [navigation],
  );
  const join = useCallback(
    async (p: PartySummary) => {
      const route = await resolvePartyRoute(p.code);
      if (!route) return showToast('That watch party has ended');
      if (!canNavigate(navigation)) return;
      track('feat', {f: 'party_join'});
      navigation.push('Player', {...route, party: p.code});
    },
    [navigation],
  );
  // A press on one of Aurora's entries on the TV's own home screen. A downloaded episode goes straight
  // in even when the entry does not say which show it belongs to.
  useHomeScreenLinks(
    useCallback(
      (action: 'play' | 'detail', item: HeroItem) => {
        const loose = !item.type && !item.showId && item.season != null && item.episode != null && !String(item.id).startsWith('torrent|');
        overHome(() => {
          if (action !== 'play') openItem(navigation, item);
          else if (loose) player(item.id, `${item.showTitle || item.title} \u00b7 S${item.season} E${item.episode}`, item.title && !/^Episode \d+$/.test(item.title) ? item.title : undefined);
          else play(item);
        }, action === 'play' ? item.id : undefined);
      },
      [navigation, play, player],
    ),
    // (asked for while Home still draws, so the player does not wait a round trip for it)
    useCallback(
      (action: 'play' | 'detail', item: HeroItem) => {
        if (action !== 'play' || item.source === 'stream' || item.type === 'show' || String(item.id).startsWith('torrent|')) return;
        if (profileId) warmStart(item.id, profileId, item.progress);
      },
      [profileId],
    ),
  );

  // ---- the suggestion on the first screen ----------------------------------------------------------------------
  const film = useRef(makeFilm()).current; // its trailer, in its picture
  const focusRow = useRef(-1); // the shelf that has the focus; -1: the first screen's buttons
  // It may stand elsewhere in a new answer (Continue Watching came in above it, or came to its end).
  const focusId = useRef('');
  if (focusRow.current >= 0) focusRow.current = rows.findIndex(r => r.id === focusId.current);
  const onButtons = useRef(false);
  const untouched = useRef(true); // since Home came on
  useLayoutEffect(() => {
    if (live) untouched.current = true;
  }, [live]);
  const inView = () => focusRow.current < 1 && !railOpen() && !overlayOpen();
  const toDoor = useCallback(() => {
    noteOwnFocusMove();
    if (below.current() && shelf.current) shelf.current.first();
    else door.current?.requestTVFocus?.();
  }, []);
  const toFirst = useRef(false);
  const {lead, start, stop, plays, another, others, dismiss, undo} = useSuggestion({
    profileId,
    data,
    audience,
    asOf,
    live,
    may: () => inView() && !film.get(),
    soon: i => artIdle('lead', () => [heroArt(i), logoArt(imdbOf(i))]),
    played: begun,
    // what they have just seen a part of is the first thing to go on with
    began: () => void (toFirst.current = untouched.current && focusRow.current < 0),
    again: left => {
      if (!left || overlayOpen() || railOpen()) return;
      untouched.current = true;
      start();
      toDoor();
    },
  });
  below.current = () => rowsRef.current[0]?.id === CONTINUE || !lead.get();
  const opensBelow = useCallback(() => opening.current && below.current(), []);
  const opensAbove = useCallback(() => opening.current && !below.current(), []);
  useLayoutEffect(() => {
    if (toFirst.current) toDoor();
    toFirst.current = false;
  }, [rows, toDoor]);
  // the first card of Continue Watching is the newest thing, for as long as nobody has touched the remote
  const follows = useCallback(() => untouched.current && focusRow.current === 0, []);
  const going = useRef(makeLead()).current; // the card there that the ring rests on
  const beside = useMemo(() => <Going of={going} />, [going]);
  // what the newest answer says of it: back from an episode the card is about the next one
  const asNow = useCallback((item: HeroItem) => rowsRef.current[0]?.items.find(i => itemKey(i) === itemKey(item)) || item, []);
  useEffect(() => {
    const on = going.get();
    if (!on) return;
    going.put(asNow(on)); // (and one the ring is on its way to still comes)
    going.tell();
  }, [rows, going, asNow]);

  const watch = useCallback(
    (item: HeroItem) => {
      const copy = copyOf(item);
      if (copy) player(copy, item.title);
      else if (canNavigate(navigation)) navigation.push('Detail', {item, save: true}); // (its page gets it, and plays it)
      if (copy) plays(item, copy);
    },
    [navigation, player, plays],
  );
  const more = useCallback(
    (item: HeroItem) => openPeek(item, undefined, {lead: true, listed: listable(item), onAnother: others() ? () => another() : undefined, onDismiss: item.imdbId ? () => dismiss(item) : undefined}),
    [another, others, dismiss],
  );

  const endFilm = useQuietTrailer(film, {
    live,
    may: () => (inView() && (untouched.current || onButtons.current) ? lead.get() : null),
    there: () => (untouched.current || onButtons.current || railOpen()) && !overlayOpen(),
    gone: () => {
      if (!film.onButton || !playBtn.current?.requestTVFocus) return;
      noteOwnFocusMove();
      playBtn.current.requestTVFocus();
    },
  });
  useEffect(() => navigation.addListener('blur', () => endFilm(true)), [navigation, endFilm]);

  // ---- the column ----------------------------------------------------------------------------------------------
  const link = useRef(`home-${++columnLinks}`).current;
  const column = useRef<ColumnApi | null>(null);
  const travelled = useRef(0); // how far up it stands for what has focus, dp (it goes there by itself)
  const slide = useCallback((to: number) => void (travelled.current = to), []);
  // As measured: each shelf's top by its index, its height by its id (a re-read may reorder), the column's.
  const rowY = useRef<number[]>([]).current;
  const rowH = useRef(new Map<string, number>()).current;
  const colH = useRef(0);
  const measured = useCallback((): Layout => ({tops: rowY, h: rowsRef.current.map(r => rowH.get(r.id)!), viewportH: height}), [height, rowH, rowY]);
  const layoutNow = useCallback(
    (): Layout => layoutOf(rowY[0] ?? heroH, rowsRef.current.map(r => rowH.get(r.id) ?? (r.id === CONTINUE ? EST_WIDE_H : EST_SHELF_H)), height),
    [heroH, height, rowH, rowY],
  );
  const syncTargets = useCallback(() => {
    const L = measured();
    column.current?.setTargets(columnTargets(L, colH.current, spacing.pageY));
    if (focusRow.current >= 0) slide(restOffset(focusRow.current, L, colH.current, spacing.pageY) ?? travelled.current);
  }, [measured, slide]);
  useEffect(() => syncTargets(), [syncTargets]);

  // Shelves mounted: the last one's index. Two in the first commit (what the first screen shows), four a
  // frame later, then always three past the focused one; those above stay. Row windows its own cards.
  const [reach, setReach] = useState(1);
  const reachNow = useRef(reach);
  reachNow.current = reach;
  const count = rows.length;
  useEffect(() => {
    if (!count) return;
    const raf = requestAnimationFrame(() => defer(() => setReach(r => Math.max(r, 3))));
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count > 0]);

  const toRow = useCallback(
    (index: number) => {
      focusRow.current = index;
      focusId.current = rowsRef.current[index]?.id;
      const rest = restOffset(index, measured(), colH.current, spacing.pageY);
      if (rest == null) return;
      // Should never print: the slide brings in a shelf that is not mounted yet.
      // (adb logcat -s ReactNativeJS | grep "\[home\] behind")
      const v = visibleBetween(travelled.current, rest, layoutNow());
      if (v && v.to > reachNow.current) console.log(`[home] behind row=${index} visible=${v.from}..${v.to} mounted=0..${reachNow.current}`);
      slide(rest);
      defer(() => setReach(r => Math.max(r, index + 3)));
    },
    [layoutNow, measured, slide],
  );

  // ---- where focus is -----------------------------------------------------------------------------------------
  const lastCard = useRef(new Map<string, number>()).current; // by shelf id
  const focusKey = useRef<string | null>(null);
  lookNow.current = () => ({
    ...lookOf({
      rows,
      layout: layoutNow(),
      rest: travelled.current,
      lastCard,
      focusRow: focusRow.current,
      focusKey: rows[0]?.id === CONTINUE && follows() && !lastCard.get(CONTINUE) ? null : focusKey.current,
      geomOf: id => shelfGeom(id === CONTINUE, width),
    }),
    still: untouched.current,
  });
  const onCard = useCallback(
    (item: HeroItem, index: number) => {
      const row = rowsRef.current[index];
      const key = itemKey(item);
      const at = row ? row.items.findIndex(x => itemKey(x) === key) : -1;
      if (row && at >= 0) lastCard.set(row.id, at);
      focusKey.current = key;
      toRow(index);
      viewMoved();
      if (!item.cta) warmItem(item, row?.id === CONTINUE && copyOf(item) ? undefined : pageOf);
      if (row?.id === CONTINUE) going.aim(item, asNow);
      else going.set(null);
      // at rest: the first pictures of the shelf that is not mounted yet
      artIdle('shelves', () =>
        rowsRef.current.slice(index + 4, index + 4 + artLimits().shelves).flatMap(r => {
          const w = restWindow(r.items.length, shelfGeom(false, width));
          return r.items.slice(w.from, w.to).map(i => prefetchable(i));
        }),
      );
    },
    [asNow, going, lastCard, toRow, viewMoved, width],
  );
  useEffect(
    () => () => {
      artForget('shelves');
      artForget('lead');
    },
    [],
  );
  const holdsFocus = useCallback((index: number) => focusRow.current === index, []);

  // UP from the buttons opens the rail, as LEFT from the first one does.
  const onHero = useCallback(
    (on: boolean, own?: boolean) => {
      onButtons.current = on;
      if (!on) return;
      focusRow.current = -1;
      going.set(null);
      slide(0);
      viewMoved();
      // (what Play needs is read while focus rests there, as for a card)
      if (!own) warmItem(lead.get());
    },
    [going, lead, slide, viewMoved],
  );
  useTVKeys(
    useCallback((evt: {eventType: string}) => {
      if (evt.eventType !== 'focus' && evt.eventType !== 'blur') {
        untouched.current = false;
        stop();
      }
      // (not the press that only just arrived here from the shelf below)
      const top = lead.get() ? onButtons.current && focusRow.current < 0 : focusRow.current < 1;
      if (evt.eventType === 'up' && top && !pressMovedFocus()) requestRailOpen();
    }, [lead, stop]),
  );
  // Back from further down goes to the top, as in every list; from there it leaves.
  useEffect(() => {
    if (!live) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (focusRow.current < 1) return false;
      noteOwnFocusMove();
      door.current?.requestTVFocus?.();
      return true;
    });
    return () => sub.remove();
  }, [live]);

  const renderRow = (r: HomeRow, i: number) => (
    <View
      key={r.id}
      nativeID={colRowId(i)} // what the native column looks for
      collapsable={false}
      onLayout={e => {
        const {y, height: h} = e.nativeEvent.layout;
        rowY[i] = y;
        rowH.set(r.id, h);
        if (i === 0) {
          homeUsable();
          markLaunch('usable');
        }
        syncTargets();
      }}>
      <Row
        title={r.title}
        items={r.id === 'household' ? withShowAll(r.items, r.more) : r.items}
        caption={r.id === 'household'}
        onSelect={r.id === CONTINUE ? play : r.id === 'household' ? openHousehold : open}
        onItemFocus={onCard}
        rowIndex={i}
        wide={r.id === CONTINUE}
        onRemove={r.id === CONTINUE ? remove : undefined}
        holdsFocus={holdsFocus}
        api={i === 0 ? shelf : undefined}
        opens={i === 0 ? opensBelow : undefined}
        follows={i === 0 && r.id === CONTINUE ? follows : undefined}
        aside={r.id === CONTINUE ? beside : undefined}
      />
    </View>
  );

  if (!count) {
    // Every one of these holds a button: without a focused view no key reaches the app.
    return (
      <View style={styles.center}>
        {data ? (
          <Empty message={emptyLine.message} detail={emptyLine.detail} actionLabel="Try again" onAction={retry} />
        ) : error ? (
          <ErrorState message="Can't reach Aurora" detail="Check your connection, or give it a moment." onAction={retry} />
        ) : (
          <>
            <ActivityIndicator color={colors.text} size="large" />
            <SwitchProfile ref={waiting} name={me?.name} leave={switchProfile} />
          </>
        )}
        {/* (the key: a menu opened while the page loads stays open as it comes) */}
        <NavRail key="menu" active="home" />
      </View>
    );
  }
  return (
    <View style={styles.root}>
      <HeroArt lead={lead} link={link} film={film} heroH={heroH} />
      <Column
        style={styles.column}
        link={link}
        api={column}
        onReady={syncTargets}
        pointerEvents="box-none"
        onLayout={e => {
          colH.current = e.nativeEvent.layout.height;
          syncTargets();
        }}>
        <HeroWords lead={lead} heroH={heroH} profileId={profileId} film={film} playRef={playBtn} opens={opensAbove} onPlay={watch} onPage={openPage} onMore={more} undo={undo} onFocus={onHero} parties={parties} onJoin={join} />
        {rows.slice(0, reach + 1).map(renderRow)}
        <View style={{height: safeBottom}} />
      </Column>
      <NavRail key="menu" active="home" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg},
  column: {position: 'absolute', top: 0, left: 0, right: 0},
});
