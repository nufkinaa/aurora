// My List: what comes out next, then what was saved. A show with a new episode leads; what was watched
// to the end stands at the bottom (listOrder.ts).
import React, {useCallback, useMemo, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Grid, {GridHandle, GridWaiting} from '../components/Grid';
import Line from '../components/Line';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import Sheet from '../components/Sheet';
import Soon, {SOON_H} from '../components/Soon';
import {Empty, ErrorState} from '../components/States';
import type {HeroItem} from '../api';
import {useApp} from '../AppContext';
import type {CalendarEntry} from '../calendar';
import {afterFocusLeaves, useIsLive} from '../focus';
import {LIST_KINDS, LIST_SORTS, ListView, saysOfList, soonDays, sorts} from '../listOrder';
import {canNavigate} from '../navLock';
import {goSection} from '../navSection';
import {RootStackParamList} from '../navigation';
import {openItem} from '../openItem';
import {lotsOf, useMyList} from '../useMyList';
import {useRouteShown} from '../useRouteShown';

const HEAD_H = 73 + 10;
const markOf = (i: HeroItem & {newEpisode?: boolean}) => (i.newEpisode ? 'New episode' : null);

export default function MyList({navigation}: NativeStackScreenProps<RootStackParamList, 'MyList'>) {
  const {profileId} = useApp();
  const {data, failed, read, view: pick, setView} = useMyList(profileId, useIsLive());
  useRouteShown(!!data);
  const grid = useRef<GridHandle>(null);

  const days = useMemo(() => soonDays(data?.cal ?? null), [data?.cal]);
  const groups = useMemo(() => {
    if (!data) return [];
    const {next, seen} = lotsOf(data, pick);
    return [{items: next}, {title: 'Watched', items: seen}];
  }, [data, pick]);

  const open = useCallback((i: HeroItem) => openItem(navigation, i), [navigation]);
  const openEntry = useCallback((e: CalendarEntry) => openItem(navigation, e.item), [navigation]);
  const openCalendar = useCallback(() => {
    if (canNavigate(navigation)) navigation.push('Calendar');
  }, [navigation]);

  const toStart = useCallback((on: boolean) => on && grid.current?.start(), []);

  // ---- the panel ----
  const [panel, setPanel] = useState(false);
  const openPanel = useCallback(() => setPanel(true), []);
  const closePanel = useCallback(() => setPanel(false), []);
  const change = (patch: Partial<ListView>) => {
    closePanel();
    afterFocusLeaves(() => {
      grid.current?.top();
      setView(patch);
    });
  };

  const all = () => {
    grid.current?.top();
    setView({kind: null});
  };

  const total = data?.items.length ?? 0;
  const sortable = sorts(total, pick);
  // (nothing in the next days: the calendar still has its way in)
  const bare = !!data && !days.length;
  const empty = failed ? (
    <ErrorState message="Can't reach Aurora" detail="Check your connection, or give it a moment." onAction={read} />
  ) : !data ? (
    <GridWaiting />
  ) : !total ? (
    <Empty message="Nothing saved yet" detail="Add what you want to watch, and it waits for you here." actionLabel="Find something" onAction={() => goSection(navigation, 'list', 'movies')} />
  ) : (
    <Empty message={pick.kind === 'show' ? 'No shows on your list' : 'No movies on your list'} actionLabel="Show all" onAction={all} />
  );

  return (
    <View style={styles.root}>
      <Grid
        ref={grid}
        head={
          <>
            <PageHead title="My List" fact={saysOfList(pick)}>
              {bare ? <Btn uiId="mylist.calendar" small label="Calendar" icon="calendar" edgeLeft onPress={openCalendar} /> : null}
              {sortable ? <Btn uiId="browse.sort.open" small label="" icon="sliders" edgeLeft={!bare} onPress={openPanel} /> : null}
            </PageHead>
            <View style={styles.air} />
            {days.length ? <Soon days={days} onOpen={openEntry} onCalendar={openCalendar} onFocusChange={toStart} /> : null}
          </>
        }
        headH={HEAD_H + (days.length ? SOON_H : 0)}
        groups={groups}
        empty={empty}
        markOf={markOf}
        onOpen={open}
        onRight={sortable ? openPanel : undefined}
      />
      <NavRail active="list" disabled={panel} />
      {panel ? (
        <Sheet title="My List" onClose={closePanel}>
          {LIST_SORTS.map(s => (
            <Line key={s.id} label={s.label} on={pick.sort === s.id} focus={pick.sort === s.id} uiId="browse.option.pick" onPress={() => change({sort: s.id})} />
          ))}
          <View style={styles.gap} />
          {LIST_KINDS.map(k => (
            <Line key={k.id} label={k.label} on={pick.kind === k.id} uiId="browse.option.pick" onPress={() => change({kind: pick.kind === k.id ? null : k.id})} />
          ))}
        </Sheet>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  air: {height: 10},
  gap: {height: 14},
});
