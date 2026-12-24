// The calendar, opened from My List's "Coming up": a month with the pictures of what comes out on its
// days, beside it the chosen day and the days after. The server makes the days and their words.
//   The day under the focus is the chosen one. OK goes into its titles, LEFT comes back to it.
//   The remote's rewind and fast-forward turn the month.
import React, {memo, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Image, ScrollView, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Focusable from '../components/Focusable';
import Icon from '../components/Icon';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import Skeleton from '../components/Skeleton';
import {Empty, ErrorState} from '../components/States';
import TitleLine from '../components/TitleLine';
import {artSrc, ImgSource} from '../api';
import {useApp} from '../AppContext';
import {Calendar as Cal, CalendarCell, CalendarEntry, CalendarGrid, CAL_WORDS, canPlay, cellLabel, cellOf, dayHere, dayName, firstPick, fromDay, hasGrid, loadCalendar, monthInfo, monthKeys, monthOf, monthOpens, monthPick, monthWeeks, waitsWord} from '../calendar';
import {useFocusFallback, useIsLive, useTVKeys} from '../focus';
import {goSection} from '../navSection';
import {RootStackParamList} from '../navigation';
import {openItem} from '../openItem';
import {playEntry} from '../playFrom';
import {registerProfileCache} from '../profileScope';
import {onMessage} from '../realtime';
import theme from '../theme';
import {track} from '../usage';
import {useRouteShown} from '../useRouteShown';

const {colors, radius, spacing} = theme;
const CELL_W = 64;
const CELL_H = 62;
const PIC_W = 36;
const GAP_X = 4;
const GAP_Y = 5;
const PICK_AFTER_MS = 110; // a held direction does not redraw the list for every day it passes
const MORE_MS = 8000;
type Node = {requestTVFocus?: () => void} | null;
type WithMonth = Cal & {grid: CalendarGrid};

// Back from a title: the same month and day. (Not on another day: then it opens on today.)
let lastPick: {day: string; today: string} | null = null;
// The last answer: opened again on the same day the month is there at once, and is read again behind it.
let kept: {who: string; cal: WithMonth} | null = null;
registerProfileCache('Calendar', () => {
  lastPick = kept = null;
});
const here = (who: string) => (kept?.who === who && kept.cal.today === dayHere() ? kept.cal : null);

export default function Calendar({navigation}: NativeStackScreenProps<RootStackParamList, 'Calendar'>) {
  const {profileId} = useApp();
  const live = useIsLive();
  const [cal, setCal] = useState(() => here(profileId));
  const [failed, setFailed] = useState(false);
  useRouteShown(!!cal || failed);
  useEffect(() => {
    track('feat', {f: 'calendar'});
  }, []);
  // Read on every return (a title's page may have asked for one of these); what is shown stays until then.
  const read = useCallback(() => {
    setFailed(false);
    return loadCalendar(profileId).then(
      c => {
        if (!hasGrid(c)) return setFailed(true);
        // (nothing new, as nearly always: nothing is drawn again)
        if (kept?.who !== profileId || JSON.stringify(c) !== JSON.stringify(kept.cal)) kept = {who: profileId, cal: c};
        setCal(kept.cal);
      },
      () => setFailed(true),
    );
  }, [profileId]);
  useEffect(() => {
    if (!live) return;
    read();
    return onMessage('welcome', read); // (the television slept, or the server was away: today may be another day)
  }, [live, read]);
  // "Still looking up the dates of 12 titles": every read finds a few more. Until one brings nothing new.
  useEffect(() => {
    if (!live || !cal?.pending) return;
    const t = setTimeout(read, MORE_MS);
    return () => clearTimeout(t);
  }, [live, cal, read]);

  const open = useCallback((e: CalendarEntry) => openItem(navigation, e.item), [navigation]);
  const play = useCallback((e: CalendarEntry) => void playEntry(navigation, profileId, e), [navigation, profileId]);

  return (
    <View style={styles.root}>
      {cal && cal.counts.titles ? (
        <Month key={cal.today} cal={cal} onOpen={open} onPlay={play} />
      ) : (
        <>
          <PageHead title="Calendar" />
          {cal ? (
            <Empty
              message="Nothing to wait for yet"
              detail="What is in My List, the shows you watch and the sequels of movies you watched show up here on the day they come out."
              actionLabel="Find something"
              onAction={() => goSection(navigation, 'list', 'shows')}
            />
          ) : failed ? (
            <ErrorState message="Can't reach Aurora" detail="Check your connection, or give it a moment." onAction={read} />
          ) : (
            <Waiting />
          )}
        </>
      )}
      <NavRail active="list" />
    </View>
  );
}

const Waiting = () => (
  <View style={[styles.left, styles.waiting]}>
    {[0, 1, 2, 3, 4].map(r => (
      <View key={r} style={styles.week}>
        {[0, 1, 2, 3, 4, 5, 6].map(c => (
          <View key={c} style={styles.cell}>
            {(r * 4 + c) % 5 ? null : (
              <View style={styles.pic}>
                <Skeleton width={PIC_W} height={PIC_W * 1.5} round={6} />
              </View>
            )}
          </View>
        ))}
      </View>
    ))}
  </View>
);

function Month({cal, onOpen, onPlay}: {cal: WithMonth; onOpen: (e: CalendarEntry) => void; onPlay: (e: CalendarEntry) => void}) {
  const {grid, today} = cal;
  const months = useMemo(() => monthKeys(grid), [grid]);
  const [pick, setPick] = useState(() => {
    const p = lastPick?.today === today && grid.byDay[lastPick.day] ? lastPick.day : firstPick(cal) || today;
    return months.includes(monthOf(p)) ? p : monthPick(grid, p, months.includes(monthOf(today)) ? monthOf(today) : months[0], today);
  });
  lastPick = {day: pick, today};
  const now = useRef(pick);
  now.current = pick;
  const shown = monthOf(pick);
  const at = months.indexOf(shown);
  const info = monthInfo(grid, shown);
  const weeks = useMemo(() => monthWeeks(shown, grid.weekStart).map(w => w.map(key => cellOf(grid, key, shown, today))), [shown, grid, today]);

  // ---- the day under the focus ----
  const dayRef = useRef<Node>(null);
  const firstTitle = useRef<Node>(null);
  useFocusFallback(dayRef);
  const inGrid = useRef(false);
  const inList = useRef(false);
  const claim = useRef(true); // (once: a day that takes the focus as it appears would pull it off an arrow)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rests = useRef<string | null>(null); // (the day that is about to be chosen)
  const settle = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = rests.current = null;
  };
  useEffect(() => settle, []);
  const onDay = useCallback((key: string, focused: boolean) => {
    if (!focused) return;
    claim.current = false;
    inGrid.current = true;
    inList.current = false;
    settle();
    if (key === now.current) return;
    rests.current = key;
    timer.current = setTimeout(() => {
      rests.current = null;
      setPick(key);
    }, PICK_AFTER_MS);
  }, []);
  const outside = useCallback((f: boolean) => {
    if (f) inGrid.current = inList.current = false;
  }, []);
  // (RIGHT before the day was chosen: it is chosen now, and its first title has the focus)
  const inTitles = useCallback((f: boolean) => {
    if (!f) return;
    inGrid.current = false;
    inList.current = true;
    const key = rests.current;
    if (!key) return;
    settle();
    setPick(key);
  }, []);
  const onPressDay = useCallback((key: string) => {
    settle();
    setPick(key);
    setTimeout(() => firstTitle.current?.requestTVFocus?.(), 0);
  }, []);

  // Another month opens on its first day that brings something (this one: today). `turned`: the chosen day takes
  // the focus.
  const turned = useRef(false);
  const turn = useCallback(
    (dir: -1 | 1) => {
      const to = months[months.indexOf(monthOf(now.current)) + dir];
      if (!to) return;
      settle();
      turned.current = inGrid.current;
      setPick(monthOpens(grid, now.current, to, today));
    },
    [months, grid, today],
  );
  // (its button goes, and Android would give the focus to the one beside it: "the month before")
  const goToday = () => {
    turned.current = true;
    setPick(today);
  };
  // (the day that held the focus is gone with its month: the new one takes it, and once more after
  // Android has handed it on by itself)
  useEffect(() => {
    if (!turned.current) return;
    turned.current = false;
    const take = () => dayRef.current?.requestTVFocus?.();
    take();
    const t = setTimeout(take, 150);
    return () => clearTimeout(t);
  }, [pick]);
  useTVKeys(
    useCallback(
      evt => {
        if (evt.eventType === 'fastForward') turn(1);
        else if (evt.eventType === 'rewind') turn(-1);
      },
      [turn],
    ),
  );

  return (
    <>
      <PageHead title={info?.month || ''} fact={info && info.year !== today.slice(0, 4) ? info.year : null}>
        {pick !== today && months.includes(monthOf(today)) ? <Btn uiId="calendar.today" small label={CAL_WORDS.today} onFocusChange={outside} onPress={goToday} /> : null}
        <Btn uiId="calendar.month" small label="" dim={at <= 0} leading={ink => <View style={styles.flip}><Icon name="arrow" size={18} color={ink} /></View>} onFocusChange={outside} onPress={() => turn(-1)} />
        <Btn uiId="calendar.month" small label="" dim={at >= months.length - 1} icon="arrow" onFocusChange={outside} onPress={() => turn(1)} />
      </PageHead>
      <View style={styles.body}>
        {/* (coming back lands on the day it was left from) */}
        <TVFocusGuideView autoFocus style={styles.left}>
          <View style={styles.week}>
            {grid.weekdays.map((w, i) => (
              <Text key={i} style={styles.weekday}>
                {w.short}
              </Text>
            ))}
          </View>
          {weeks.map((w, r) => (
            <View key={r} style={styles.week}>
              {w.map((c, i) => (
                <Day
                  key={i}
                  c={c}
                  chosen={c.key === pick}
                  edgeLeft={i === 0}
                  claim={claim.current && c.key === pick}
                  label={cellLabel(cal, c)}
                  dayRef={c.key === pick ? dayRef : undefined}
                  onFocus={onDay}
                  onPress={onPressDay}
                />
              ))}
            </View>
          ))}
        </TVFocusGuideView>
        <Titles cal={cal} pick={pick} first={firstTitle} inside={inList} onFocus={inTitles} onOpen={onOpen} onPlay={onPlay} />
      </View>
    </>
  );
}

const Day = memo(function CalendarDay({
  c,
  chosen,
  edgeLeft,
  claim,
  label,
  dayRef,
  onFocus,
  onPress,
}: {
  c: CalendarCell;
  chosen: boolean;
  edgeLeft: boolean;
  claim: boolean;
  label: string;
  dayRef?: React.Ref<Node>;
  onFocus: (key: string, focused: boolean) => void;
  onPress: (key: string) => void;
}) {
  const first = c.inMonth ? c.items[0] : null;
  const art = first ? artSrc(first.poster || first.item?.cover, PIC_W).src : null;
  const more = c.inMonth ? c.items.length - 1 : 0;
  return (
    <Focusable
      uiId="calendar.day"
      ref={dayRef as never}
      scaleTo={1.06}
      edgeLeft={edgeLeft}
      focusDisabled={!c.inMonth}
      hasTVPreferredFocus={claim}
      accessibilityLabel={label}
      onFocusChange={f => onFocus(c.key, f)}
      onPress={() => onPress(c.key)}
      style={[styles.cell, chosen && styles.chosen]}>
      <View style={[styles.num, c.today && styles.today]}>
        <Text style={[styles.numText, !c.inMonth ? styles.other : c.today ? styles.lit : first ? null : styles.quiet]}>{c.n}</Text>
      </View>
      {more > 0 ? <Text style={styles.more}>{`+${more}`}</Text> : null}
      {first ? <View style={[styles.pic, c.past && styles.past]}>{art ? <Image source={art as ImgSource} style={styles.art} fadeDuration={0} /> : null}</View> : null}
    </Focusable>
  );
});

type TitleActs = {onOpen: (e: CalendarEntry) => void; onPlay: (e: CalendarEntry) => void; onFocus: (f: boolean) => void};
/** The chosen day, and what comes after it. From day to day the lines that are in both lists stay: one made
 *  anew for every day the remote rests on was most of what a press here cost. */
const Titles = memo(function Titles({cal, pick, first, inside, onFocus, ...acts}: TitleActs & {cal: WithMonth; pick: string; first: React.RefObject<Node>; inside: React.RefObject<boolean>}) {
  const {grid} = cal;
  const days = useMemo(() => fromDay(grid, pick), [grid, pick]);
  const lines = days.flatMap(d => d.items.map((e, i) => ({e, key: `${d.key} ${e.key}`, head: i || d.key === pick ? null : dayName(grid, d.key)})));
  // RIGHT goes to the first title of a day, and then to the one it was left from.
  const [at, setAt] = useState({pick, been: false});
  if (at.pick !== pick) setAt({pick, been: false});
  const [node, setNode] = useState<Node>(null);
  const comesTo = useMemo(() => (node && !at.been ? [node as never] : []), [node, at]);
  const firstRef = useCallback(
    (n: Node) => {
      first.current = n;
      setNode(n);
    },
    [first],
  );
  const focused = useCallback(
    (f: boolean) => {
      if (f) setAt(was => (was.been ? was : {...was, been: true}));
      onFocus(f);
    },
    [onFocus],
  );
  const list = useRef<ScrollView>(null);
  useEffect(() => {
    list.current?.scrollTo({y: 0, animated: false});
    if (inside.current) first.current?.requestTVFocus?.();
  }, [pick, first, inside]);
  return (
    <TVFocusGuideView autoFocus trapFocusRight destinations={comesTo} style={styles.right}>
      <ScrollView ref={list} showsVerticalScrollIndicator={false} fadingEdgeLength={FADE} contentContainerStyle={styles.list}>
        <Text style={styles.day} numberOfLines={1}>
          {dayName(grid, pick)}
        </Text>
        {days[0].items.length ? null : <Text style={styles.nothing}>Nothing out on this day.</Text>}
        {lines.map(({e, key, head}, i) => (
          <Release key={key} e={e} head={head} lineRef={i ? undefined : firstRef} onFocus={focused} {...acts} />
        ))}
        {cal.empty.pending ? <Text style={styles.nothing}>{cal.empty.pending}</Text> : null}
      </ScrollView>
    </TVFocusGuideView>
  );
});

// (`head`: its day, over the first of a later one)
const Release = memo(function Release({e, head, lineRef, onOpen, onPlay, onFocus}: TitleActs & {e: CalendarEntry; head: string | null; lineRef?: React.Ref<Node>}) {
  const waits = waitsWord(e);
  return (
    <>
      {head ? (
        <Text style={[styles.day, styles.later]} numberOfLines={1}>
          {head}
        </Text>
      ) : null}
      <View style={styles.release}>
        <TitleLine
          ref={lineRef}
          title={e.title}
          titleLines={1}
          sub={waits || e.what}
          detail={waits ? null : e.detail?.replace(' · ', ', ')}
          poster={e.poster || e.item?.cover}
          picW={44}
          uiId="calendar.open"
          onFocusChange={onFocus}
          onPress={() => onOpen(e)}
        />
        {canPlay(e) || e.canSave ? <Btn uiId="calendar.play" small label="" icon="play" onFocusChange={onFocus} onPress={() => onPlay(e)} /> : null}
      </View>
    </>
  );
});

const FADE = {start: 0, end: 40};
const styles = StyleSheet.create({
  root: {flex: 1},
  flip: {transform: [{scaleX: -1}]},
  body: {flex: 1, flexDirection: 'row', gap: 26, paddingTop: 6, paddingLeft: spacing.contentLeft - 6, paddingRight: spacing.pageX},
  waiting: {marginTop: 6 + 24, marginLeft: spacing.contentLeft - 6},
  left: {width: CELL_W * 7 + GAP_X * 6},
  week: {flexDirection: 'row', gap: GAP_X, marginBottom: GAP_Y},
  weekday: {width: CELL_W, height: 19, paddingLeft: 6, color: colors.textFaint, fontSize: 14, lineHeight: 19, fontWeight: '600'},
  // the ring's 3 at the edge, 1 of air, then the number and the poster
  cell: {width: CELL_W, height: CELL_H, borderRadius: 10, borderWidth: 0},
  chosen: {backgroundColor: colors.line},
  num: {position: 'absolute', left: 3, top: 4, width: 20, height: 20, alignItems: 'center', justifyContent: 'center'},
  // (its radius beside its colour: Android first draws this view when it gets one, and forgets what it was told before)
  today: {backgroundColor: colors.accent, borderRadius: 10},
  numText: {color: colors.text, fontSize: 14, lineHeight: 18, fontWeight: '700'},
  lit: {color: colors.bg},
  quiet: {color: colors.textDim, fontWeight: '600'},
  other: {color: colors.textFaint, opacity: 0.5, fontWeight: '600'},
  more: {position: 'absolute', left: 5, bottom: 4, color: colors.textDim, fontSize: 14, lineHeight: 18, fontWeight: '600'},
  pic: {position: 'absolute', right: 4, top: 4, width: PIC_W, height: PIC_W * 1.5, borderRadius: 7, overflow: 'hidden', backgroundColor: colors.picture},
  past: {opacity: 0.45},
  art: {width: PIC_W, height: PIC_W * 1.5},
  right: {flex: 1, minWidth: 0},
  list: {paddingBottom: 40},
  day: {color: colors.text, fontSize: 17, lineHeight: 24, fontWeight: '700', paddingLeft: 6, paddingBottom: 4},
  later: {color: colors.textDim, paddingTop: 12},
  nothing: {color: colors.textDim, fontSize: 15, lineHeight: 21, paddingLeft: 6, paddingTop: 2},
  release: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 4, borderRadius: radius.m},
});
