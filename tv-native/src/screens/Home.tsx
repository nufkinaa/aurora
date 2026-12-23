// Home: the title you are in the middle of, then the shelves.
//
// One column holds the words of the first screen and every shelf, and slides (AuroraSlideColumnView.kt)
// so the focused shelf rests in view; the picture lies behind it, stands still and fades. The first
// shelf drives the first screen (HomeHero.tsx). What is on it: useHome.ts.
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, BackHandler, StyleSheet, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Column, {ColumnApi} from '../components/Column';
import {makeFilm, useQuietTrailer} from '../components/HeroTrailer';
import {HeroArt, HeroWords, makeLead} from '../components/HomeHero';
import NavRail, {askWhoElse} from '../components/NavRail';
import Row, {shelfGeom} from '../components/Row';
import {Empty, ErrorState} from '../components/States';
import {getAuthMode, HeroItem, HomeRow, PartySummary} from '../api';
import {useApp} from '../AppContext';
import {artForget, artIdle, limits as artLimits} from '../artPrefetch';
import {emptyHomeLine} from '../browseCopy';
import {heroArt, prefetchable} from '../cardArt';
import {noteOwnFocusMove, pressMovedFocus, railOpen, requestRailOpen, useFocusFallback, useIsLive, useTVKeys} from '../focus';
import {colRowId, columnTargets, EST_SHELF_H, EST_WIDE_H, Layout, layoutOf, restOffset, visibleBetween} from '../homeLayout';
import {lookOf} from '../homeLook';
import {itemKey, Look} from '../homeMerge';
import {useHomeScreenLinks} from '../homeScreen';
import {markLaunch} from '../homeSnapshot';
import {isShowAll, withShowAll} from '../householdRecs';
import {defer} from '../motion';
import {RootStackParamList} from '../navigation';
import {canNavigate} from '../navLock';
import {useMe} from '../navSection';
import {openItem, pageOf} from '../openItem';
import {titleParams} from '../pageAhead';
import {openPeek, overlayOpen} from '../overlay';
import {resolvePartyRoute} from '../party';
import {measureOnce} from '../perfTier';
import {warmStart} from '../playback/ahead';
import {warmItem, warmSections} from '../prefetch';
import {overHome} from '../remote/open';
import {restWindow} from '../rowWindow';
import {homeUsable} from '../telemetry';
import {showToast} from '../toast';
import theme, {useTvMetrics} from '../theme';
import {nextOf, picksOf, stays, useTurns} from '../turns';
import {track} from '../usage';
import {useHome} from '../useHome';
import {useParties} from '../useParties';
import {useRouteShown} from '../useRouteShown';
import {useUpdateOffer} from '../useUpdateOffer';

const {colors, spacing} = theme;
const CONTINUE = 'continue';
const NO_ROWS: HomeRow[] = [];
const rowsOf = (rows: HomeRow[] | undefined) => (rows ? rows.filter(r => r.items.length) : NO_ROWS);

let columnLinks = 0;

/** A film with a copy on disk starts from Continue Watching; a show or a title that is not here opens its page. */
const copyOf = (item: HeroItem) => (item.type !== 'movie' || String(item.id).startsWith('torrent|') ? null : item.source !== 'stream' ? item.id : item.inLibrary);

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
  const {width, height, heroH, safeBottom} = useTvMetrics();
  // Pushed screens freeze rendering, not timers: everything below that waits asks this first.
  const live = useIsLive();
  const lookNow = useRef<() => Look>(() => ({}));
  const {data, error, retry, remove, viewMoved} = useHome(profileId, live, lookNow);
  useUpdateOffer(live);
  const parties = useParties(live, profileId);
  useRouteShown(data !== null);
  // Where focus goes when it is lost: the first button of whatever state shows.
  const escape = useRef<{requestTVFocus?: () => void} | null>(null);
  useFocusFallback(escape);
  useEffect(() => {
    if (data) warmSections();
  }, [data]);
  // judge the box once Home has had a few seconds to settle (perfTier.ts)
  useEffect(() => {
    if (!live) return;
    let left = () => {};
    const t = setTimeout(() => (left = measureOnce()), 5000);
    return () => {
      clearTimeout(t);
      left();
    };
  }, [live]);

  const rows = useMemo(() => rowsOf(data?.rows), [data]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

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

  // ---- the title on the first screen ---------------------------------------------------------------------------
  const lead = useRef(makeLead()).current;
  const film = useRef(makeFilm()).current; // the trailer of one that is suggested, in its picture
  // The first shelf's title focus was last on, else its first. (Set before the paint, so the first frame
  // with shelves has it too.)
  const leadKey = useRef<string | null>(null);
  const firstItems = rows[0]?.items;
  const own = useCallback((): HeroItem | null => (firstItems && (firstItems.find(i => itemKey(i) === leadKey.current) || firstItems.find(i => !i.cta))) || null, [firstItems]);
  // While nobody touches the remote it goes on to a few titles picked for them, and back (turns.ts).
  const onButtons = useRef(false); // focus is on one of the first screen's
  const mayTurn = useRef(false); // and on one that every title has
  const picks = useMemo(() => picksOf(data), [data]);
  const turnedTo = useRef<HeroItem | null>(null); // the pick on show
  if (!lead.get()) lead.set(own()); // (as Home is made, before anybody listens: a Home made ahead is whole)
  useLayoutEffect(() => {
    turnedTo.current = stays(turnedTo.current, data);
    lead.set(turnedTo.current || own());
  }, [own, data, lead]);
  const {stop, meant} = useTurns({
    live,
    next: () => (mayTurn.current && !railOpen() && !film.get()?.on ? nextOf(picks, turnedTo.current && itemKey(turnedTo.current), itemKey(own())) : undefined),
    now: lead.get,
    soon: i => artIdle('lead', () => [heroArt(i)]),
    go: i => {
      turnedTo.current = i;
      lead.set(i || own());
    },
  });

  const picked = useCallback((i: HeroItem) => i === turnedTo.current || picks.includes(i), [picks]);
  const endFilm = useQuietTrailer(film, {
    live,
    may: () => {
      const i = lead.get();
      return i && mayTurn.current && !railOpen() && !overlayOpen() && picked(i) ? i : null;
    },
    there: () => (onButtons.current || railOpen()) && !overlayOpen(),
    gone: () => {
      if (!film.onButton || !escape.current?.requestTVFocus) return;
      noteOwnFocusMove();
      escape.current.requestTVFocus();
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
  const focusRow = useRef(-1); // the shelf focus is on; -1: the first screen's buttons
  // It may stand elsewhere in a new answer (Continue Watching above it came to its end).
  const focusId = useRef('');
  if (focusRow.current >= 0) focusRow.current = rows.findIndex(r => r.id === focusId.current);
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
  lookNow.current = () =>
    lookOf({
      rows,
      layout: layoutNow(),
      rest: travelled.current,
      lastCard,
      focusRow: focusRow.current,
      focusKey: focusKey.current,
      geomOf: id => shelfGeom(id === CONTINUE, width),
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
      if (index === 0 && !item.cta) {
        leadKey.current = key;
        turnedTo.current = null;
        lead.aim(item);
        artIdle('lead', () => row.items.slice(at + 1, at + (artLimits().row > 2 ? 3 : 2)).map(heroArt));
      }
      // at rest: the first pictures of the shelf that is not mounted yet
      artIdle('shelves', () =>
        rowsRef.current.slice(index + 4, index + 4 + artLimits().shelves).flatMap(r => {
          const w = restWindow(r.items.length, shelfGeom(false, width));
          return r.items.slice(w.from, w.to).map(i => prefetchable(i));
        }),
      );
    },
    [lastCard, lead, toRow, viewMoved, width],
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
      mayTurn.current = on && !own;
      if (!on) return;
      focusRow.current = -1;
      slide(0);
      viewMoved();
      // (what Play needs is read while focus rests on it, as for a card)
      if (!own) warmItem(lead.get());
    },
    [lead, slide, viewMoved],
  );
  useTVKeys(
    useCallback((evt: {eventType: string}) => {
      if (evt.eventType !== 'focus' && evt.eventType !== 'blur') stop();
      // (not the press that only just arrived here from the shelf below)
      if (evt.eventType === 'up' && onButtons.current && focusRow.current < 0 && !pressMovedFocus()) requestRailOpen();
    }, [stop]),
  );
  // Back from further down goes to the top, as in every list; from there it leaves.
  useEffect(() => {
    if (!live) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (focusRow.current < 1 || !escape.current?.requestTVFocus) return false;
      noteOwnFocusMove();
      escape.current.requestTVFocus();
      return true;
    });
    return () => sub.remove();
  }, [live]);
  const more = useCallback((item: HeroItem) => openPeek(item, rowsRef.current[0]?.id === CONTINUE && rowsRef.current[0].items.includes(item) ? remove : undefined), [remove]);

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
            <SwitchProfile ref={escape} name={me?.name} leave={switchProfile} />
          </>
        )}
        {/* (the key: a menu opened while the page loads stays open as it comes) */}
        <NavRail key="menu" active="home" />
      </View>
    );
  }
  return (
    <View style={styles.root}>
      <HeroArt lead={lead} link={link} film={film} />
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
        <HeroWords lead={lead} film={film} picked={picked} meant={meant} playRef={escape} onPlay={play} onPage={openPage} onMore={more} onFocus={onHero} parties={parties} onJoin={join} />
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
