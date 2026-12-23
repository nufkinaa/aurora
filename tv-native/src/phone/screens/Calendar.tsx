// The calendar: a month with the pictures of what comes out on its days, under it the chosen day and the
// days after. The server makes the days and their words (../../calendar.ts).
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {useApp} from '../../AppContext';
import {Calendar as Cal, CalendarEntry, CalendarGrid as Days, CAL_WORDS, canPlay, dayName, firstPick, fromDay, hasGrid, loadCalendar, monthInfo, monthKeys, monthOf, monthOpens, monthPick, waitsWord} from '../../calendar';
import {canNavigate} from '../../navLock';
import {openItem} from '../../openItem';
import {openPeek} from '../../overlay';
import {playEntry} from '../../playFrom';
import {registerProfileCache} from '../../profileScope';
import {onMessage} from '../../realtime';
import {track} from '../../usage';
import {useRouteShown} from '../../useRouteShown';
import {usePNav} from '../nav';
import Bone from '../ui/Bone';
import Btn, {IconBtn} from '../ui/Btn';
import CalendarGrid from '../ui/CalendarGrid';
import {useDockSpace} from '../ui/Dock';
import Empty from '../ui/Empty';
import Head from '../ui/Head';
import TitleLine from '../ui/TitleLine';
import Top, {useTop} from '../ui/Top';
import {colors, space, type} from '../theme';

type WithMonth = Cal & {grid: Days};
// Back from a title: the same day. (Not on another day: then it opens on today.)
let lastPick: {day: string; today: string} | null = null;
registerProfileCache('phone/Calendar', () => {
  lastPick = null;
});
const startOf = (cal: WithMonth) => {
  const months = monthKeys(cal.grid);
  const p = lastPick?.today === cal.today && cal.grid.byDay[lastPick.day] ? lastPick.day : firstPick(cal) || cal.today;
  return months.includes(monthOf(p)) ? p : monthPick(cal.grid, p, months.includes(monthOf(cal.today)) ? monthOf(cal.today) : months[0], cal.today);
};

export default function Calendar() {
  const nav = usePNav();
  const {profileId} = useApp();
  const focused = useIsFocused();
  const dock = useDockSpace();
  const top = useTop();
  const [cal, setCal] = useState<WithMonth | null>(null);
  const [failed, setFailed] = useState(false);
  const [pick, setPick] = useState('');
  useRouteShown(!!cal || failed);
  useEffect(() => {
    track('feat', {f: 'calendar'});
  }, []);
  // Read on every return: a title's page may have asked for one of these. What is shown stays until then.
  const read = useCallback(() => {
    setFailed(false);
    loadCalendar(profileId).then(
      c => {
        if (!hasGrid(c)) return setFailed(true);
        setCal(c);
        setPick(startOf(c));
      },
      () => setFailed(true),
    );
  }, [profileId]);
  useEffect(() => {
    if (!focused) return;
    read();
    return onMessage('welcome', read); // (the phone slept, or the server was away: today may be another day)
  }, [focused, read]);
  useEffect(() => {
    if (cal && pick) lastPick = {day: pick, today: cal.today};
  }, [cal, pick]);

  const page = useRef<ScrollView>(null);
  const daysAt = useRef(0);
  const now = useRef(pick);
  now.current = pick;
  const onDay = useCallback((key: string) => {
    // (the chosen day once more: to its titles)
    if (key === now.current) return page.current?.scrollTo({y: daysAt.current - 80, animated: true});
    setPick(key);
  }, []);

  if (!cal || !cal.counts.titles)
    return (
      <View style={s.root}>
        <Head title="Calendar" />
        {cal ? (
          <Empty
            title="Nothing to wait for yet"
            text="What is in My List, the shows you watch and the sequels of movies you watched show up here on the day they come out."
            action={{label: 'Find something', uiId: 'mylist.browse', onPress: () => canNavigate(nav as never) && nav.push('Browse', {kind: 'show'})}}
          />
        ) : failed ? (
          <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', uiId: 'calendar.retry', onPress: read}} />
        ) : (
          <Waiting />
        )}
        <Top bar={top} />
      </View>
    );

  const {grid, today} = cal;
  const months = monthKeys(grid);
  const month = monthOf(pick);
  const at = months.indexOf(month);
  const turn = (to: string | undefined) => to && setPick(monthOpens(grid, pick, to, today));
  const name = monthInfo(grid, month)?.month || '';
  return (
    <View style={s.root}>
      <ScrollView ref={page} onScroll={top.onScroll} scrollEventThrottle={32} showsVerticalScrollIndicator={false} contentContainerStyle={{paddingBottom: dock}}>
        <Head
          title={name}
          right={
            <View style={s.turn}>
              {pick !== today && months.includes(monthOf(today)) ? <Btn quiet small label={CAL_WORDS.today} uiId="calendar.today" onPress={() => setPick(today)} /> : null}
              <IconBtn icon="chevronLeft" says={CAL_WORDS.prev} color={colors.text} disabled={at <= 0} uiId="calendar.month" onPress={() => turn(months[at - 1])} />
              <IconBtn icon="chevronRight" says={CAL_WORDS.next} color={colors.text} disabled={at >= months.length - 1} uiId="calendar.month" onPress={() => turn(months[at + 1])} />
            </View>
          }
        />
        <CalendarGrid cal={cal} month={month} pick={pick} onDay={onDay} onMonth={turn} />
        <View style={s.days} onLayout={e => (daysAt.current = e.nativeEvent.layout.y)}>
          {fromDay(grid, pick).map((d, n) => (
            <View key={d.key} style={s.day}>
              <Text style={n ? s.later : s.chosen} accessibilityRole="header">
                {dayName(grid, d.key)}
              </Text>
              {d.items.length ? null : <Text style={type.body}>Nothing out on this day.</Text>}
              {d.items.map(e => (
                <Release key={e.key} e={e} onOpen={() => openItem(nav, e.item)} onPlay={() => playEntry(nav as never, profileId, e)} />
              ))}
            </View>
          ))}
          {cal.empty.pending ? <Text style={type.small}>{cal.empty.pending}</Text> : null}
        </View>
      </ScrollView>
      <Top bar={top} title={name} />
    </View>
  );
}

function Release({e, onOpen, onPlay}: {e: CalendarEntry; onOpen: () => void; onPlay: () => void}) {
  const waits = waitsWord(e);
  return (
    <TitleLine
      title={e.title}
      sub={waits || e.what}
      detail={waits ? null : e.detail}
      poster={e.poster || e.item?.cover}
      uiId="calendar.open"
      onPress={onOpen}
      onLongPress={() => openPeek(e.item)}
      right={canPlay(e) || e.canSave ? <Btn small icon="play" label="Play" says={`Play ${e.title}`} uiId="calendar.play" onPress={onPlay} /> : null}
    />
  );
}

const Waiting = () => (
  <View style={s.waiting} importantForAccessibility="no-hide-descendants">
    {[0, 1, 2, 3, 4].map(r => (
      <View key={r} style={s.bones}>
        {[0, 1, 2, 3, 4, 5, 6].map(c => (
          <View key={c} style={s.bone}>
            {(r * 4 + c) % 5 ? null : <Bone w={33} h={49} r={7} />}
          </View>
        ))}
      </View>
    ))}
  </View>
);

const s = StyleSheet.create({
  root: {flex: 1},
  turn: {flexDirection: 'row', alignItems: 'center', marginRight: -11},
  days: {paddingHorizontal: space.page, paddingTop: 24, gap: 26},
  day: {gap: 12},
  chosen: {...type.sheet, marginBottom: -2},
  later: {...type.menu, color: colors.textDim, marginBottom: -2},
  waiting: {paddingHorizontal: space.page - 8, paddingTop: 27},
  bones: {height: 83, flexDirection: 'row', alignItems: 'flex-end', borderTopWidth: 1, borderTopColor: colors.line},
  bone: {flex: 1, alignItems: 'center', paddingBottom: 5},
});
