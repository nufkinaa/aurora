// Home: the title you are in the middle of, then the shelves.
//
// One column holds the words of the first screen and every shelf, and slides (AuroraSlideColumnView.kt)
// so the focused shelf rests in view; the picture lies behind it, stands still and fades. The first
// shelf drives the first screen (HomeHero.tsx). What is on it: useHome.ts.
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import {heroArt, HeroArt, HeroWords, makeLead} from '../components/HomeHero';
import NavRail from '../components/NavRail';
import Row, {shelfGeom} from '../components/Row';
import {Empty, ErrorState} from '../components/States';
import {Star} from '../play/Star';
import AuroraSlideColumn, {Commands as ColumnCommands} from '../specs/AuroraSlideColumnNativeComponent';
import {api, HeroItem, HomeRow, PartySummary} from '../api';
import {useApp} from '../AppContext';
import {artForget, artIdle, limits as artLimits} from '../artPrefetch';
import {emptyHomeLine} from '../browseCopy';
import {prefetchable} from '../cardArt';
import {pressMovedFocus, requestRailOpen, useFocusFallback, useIsLive, useTVKeys} from '../focus';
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
import {openItem} from '../openItem';
import {openPeek} from '../overlay';
import {resolvePartyRoute} from '../party';
import {measureOnce} from '../perfTier';
import {warmItem, warmSections} from '../prefetch';
import {restWindow} from '../rowWindow';
import {homeUsable} from '../telemetry';
import theme, {useTvMetrics} from '../theme';
import {track} from '../usage';
import {useHome} from '../useHome';
import {useParties} from '../useParties';
import {useRouteShown} from '../useRouteShown';
import {useUpdateOffer} from '../useUpdateOffer';
import {useWrappedShortcut, WRAPPED_SHORTCUT} from '../wrappedSeason';

const {colors, spacing} = theme;
const CONTINUE = 'continue';
const NO_ROWS: HomeRow[] = [];
const rowsOf = (rows: HomeRow[] | undefined) => (rows ? rows.filter(r => r.items.length) : NO_ROWS);

type ColumnApi = {setTargets: (next: number[]) => void; slideTo: (to: number) => void};
// The sliding column. It starts its slide natively, inside the focus change, to the resting place Home
// measured for that shelf. `targets` is this wrapper's own state: a layout event does not re-render Home.
function Column({
  api: out,
  onReady,
  ...rest
}: {api: React.RefObject<ColumnApi | null>; onReady: () => void} & Omit<React.ComponentProps<typeof AuroraSlideColumn>, 'targets'>) {
  const [targets, setTargets] = useState<number[]>([]);
  const host = useRef<React.ElementRef<typeof AuroraSlideColumn> | null>(null);
  // (in the layout phase: a passive effect came after the first onLayout events)
  useLayoutEffect(() => {
    out.current = {
      setTargets: next => setTargets(prev => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next)),
      slideTo: to => host.current && ColumnCommands.slideTo(host.current, to),
    };
    onReady();
    return () => {
      out.current = null;
    };
  }, [out, onReady]);
  return <AuroraSlideColumn ref={host} targets={targets} {...rest} />;
}
let columnLinks = 0;

export default function Home({navigation}: NativeStackScreenProps<RootStackParamList, 'Home'>) {
  const {profileId, switchProfile} = useApp();
  const emptyLine = emptyHomeLine(useMe(profileId)?.kids?.maxAge ?? null);
  const {width, height, heroH, safeBottom} = useTvMetrics();
  // Pushed screens freeze rendering, not timers: everything below that waits asks this first.
  const live = useIsLive();
  const lookNow = useRef<() => Look>(() => ({}));
  const {data, error, retry, remove, viewMoved} = useHome(profileId, live, lookNow);
  useUpdateOffer(live);
  const parties = useParties(live);
  const wrapped = useWrappedShortcut();
  useRouteShown(data !== null);
  // Where focus goes when it is lost: the first button of whatever state shows.
  const escape = useRef(null);
  useFocusFallback(escape);
  useEffect(() => {
    if (data) warmSections();
  }, [data]);
  // judge the box once Home has had a few seconds to settle (perfTier.ts)
  useEffect(() => {
    if (!live) return;
    const t = setTimeout(measureOnce, 5000);
    return () => clearTimeout(t);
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
  /** A film with a copy on disk starts; a show or a title that is not here opens its page. */
  const play = useCallback(
    (item: HeroItem) => {
      const copy = item.type !== 'movie' || String(item.id).startsWith('torrent|') ? null : item.source !== 'stream' ? item.id : item.inLibrary;
      if (copy) player(copy, item.title);
      else openItem(navigation, item);
    },
    [navigation, player],
  );
  const openPage = useCallback(
    (item: HeroItem) => {
      if (!canNavigate(navigation)) return;
      const page: HeroItem = item.showId && item.type !== 'show' ? {id: item.showId, title: item.showTitle || item.title, type: 'show', imdbId: item.imdbId} : item;
      navigation.push('Detail', {item: page});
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
      if (!route || !canNavigate(navigation)) return;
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
        if (action !== 'play') openItem(navigation, item);
        else if (loose) player(item.id, `${item.showTitle || item.title} \u00b7 S${item.season} E${item.episode}`, item.title && !/^Episode \d+$/.test(item.title) ? item.title : undefined);
        else play(item);
      },
      [navigation, play, player],
    ),
    // (asked for while Home still draws, so the player does not wait a round trip for it)
    useCallback(
      (action: 'play' | 'detail', item: HeroItem) => {
        if (action !== 'play' || item.source === 'stream' || item.type === 'show' || String(item.id).startsWith('torrent|')) return;
        api.item(item.id, profileId || undefined).catch(() => {});
        api.keyframes(item.id).catch(() => {});
      },
      [profileId],
    ),
  );

  // ---- the title on the first screen ---------------------------------------------------------------------------
  const lead = useRef(makeLead()).current;
  // The first shelf's title focus was last on, else its first. (Set before the paint, so the first frame
  // with shelves has it too.)
  const leadKey = useRef<string | null>(null);
  const firstItems = rows[0]?.items;
  useLayoutEffect(() => {
    lead.set((firstItems && (firstItems.find(i => itemKey(i) === leadKey.current) || firstItems.find(i => !i.cta))) || null);
  }, [firstItems, lead]);

  // ---- the column ----------------------------------------------------------------------------------------------
  const link = useRef(`home-${++columnLinks}`).current;
  const column = useRef<ColumnApi | null>(null);
  const travelled = useRef(0); // how far up the column was last sent, dp
  const slide = useCallback((to: number) => {
    if (to === travelled.current) return;
    travelled.current = to;
    // (it has usually started already, inside the focus change, and ignores the same target)
    column.current?.slideTo(0 - to);
  }, []);
  // As measured: each shelf's top by its index, its height by its id (a re-read may reorder), the column's.
  const rowY = useRef<number[]>([]).current;
  const rowH = useRef(new Map<string, number>()).current;
  const colH = useRef(0);
  const measured = useCallback((): Layout => ({tops: rowY, h: rowsRef.current.map(r => rowH.get(r.id)!), viewportH: height}), [height, rowH, rowY]);
  const layoutNow = useCallback(
    (): Layout => layoutOf(rowY[0] ?? heroH, rowsRef.current.map(r => rowH.get(r.id) ?? (r.id === CONTINUE ? EST_WIDE_H : EST_SHELF_H)), height),
    [heroH, height, rowH, rowY],
  );
  const syncTargets = useCallback(() => column.current?.setTargets(columnTargets(measured(), colH.current, spacing.pageY)), [measured]);
  useEffect(() => syncTargets(), [syncTargets]);

  // Shelves mounted: the last one's index. Two in the first commit (what the first screen shows), four a
  // frame later, then always three past the focused one; those above stay. Row windows its own cards.
  const [reach, setReach] = useState(1);
  const reachNow = useRef(reach);
  reachNow.current = reach;
  const settling = useRef(false); // the column is still shorter than its usual first height
  const count = rows.length;
  useEffect(() => {
    if (!count) return;
    settling.current = count > 2;
    const raf = requestAnimationFrame(() => defer(() => setReach(r => Math.max(r, 3))));
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count > 0]);

  const focusRow = useRef(-1); // -1: the first screen's buttons
  const toRow = useCallback(
    (index: number) => {
      focusRow.current = index;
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
      if (!item.cta) warmItem(item);
      if (index === 0 && !item.cta) {
        leadKey.current = key;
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
  const onButtons = useRef(false);
  const onHero = useCallback(
    (on: boolean) => {
      onButtons.current = on;
      if (!on) return;
      focusRow.current = -1;
      slide(0);
      viewMoved();
    },
    [slide, viewMoved],
  );
  useTVKeys(
    useCallback((evt: {eventType: string}) => {
      // (not the press that only just arrived here from the shelf below)
      if (evt.eventType === 'up' && onButtons.current && focusRow.current < 0 && !pressMovedFocus()) requestRailOpen();
    }, []),
  );
  const more = useCallback((item: HeroItem) => openPeek(item, rowsRef.current[0]?.id === CONTINUE ? remove : undefined), [remove]);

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
        holdsFocus={r.id === CONTINUE ? holdsFocus : undefined}
      />
    </View>
  );

  if (!count) {
    // Every one of these holds a button: without a focused view no key reaches the app.
    return (
      <View style={styles.center}>
        {error ? (
          <ErrorState message="Could not load Home" detail={error} onAction={retry} />
        ) : data ? (
          <Empty message={emptyLine.message} detail={emptyLine.detail} actionLabel="Try again" onAction={retry} />
        ) : (
          <>
            <ActivityIndicator color={colors.text} size="large" />
            <Btn uiId="home.switchprofile" ref={escape} label="Switch profile" hasTVPreferredFocus edgeLeft onPress={switchProfile} />
          </>
        )}
        <NavRail active="home" />
      </View>
    );
  }
  return (
    <View style={styles.root}>
      <HeroArt lead={lead} link={link} />
      <Column
        style={styles.column}
        link={link}
        api={column}
        onReady={syncTargets}
        pointerEvents="box-none"
        onLayout={e => {
          const h = e.nativeEvent.layout.height;
          const grew = h > colH.current;
          colH.current = h;
          syncTargets();
          // its usual height now: a shelf focused while it was short goes to where it belongs
          if (settling.current && grew && reach >= 3) {
            settling.current = false;
            if (focusRow.current >= 0) toRow(focusRow.current);
          }
        }}>
        <HeroWords lead={lead} playRef={escape} onPlay={play} onPage={openPage} onMore={more} onFocus={onHero} parties={parties} onJoin={join}>
          {wrapped ? (
            <Btn uiId="home.wrapped" leading={<Star size={16} color={colors.star} />} label={WRAPPED_SHORTCUT.key} onFocusChange={onHero} onPress={() => navigation.push('Wrapped')} />
          ) : null}
        </HeroWords>
        {rows.slice(0, reach + 1).map(renderRow)}
        <View style={{height: safeBottom}} />
      </Column>
      <NavRail active="home" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg},
  column: {position: 'absolute', top: 0, left: 0, right: 0},
});
