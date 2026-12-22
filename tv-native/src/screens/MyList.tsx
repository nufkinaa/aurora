// My List: what comes out next, then what was saved. A show with a new episode leads; what was watched
// to the end stands at the bottom (listOrder.ts).
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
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
import {api, HeroItem, ProfileState} from '../api';
import {useApp} from '../AppContext';
import {Calendar, CalendarEntry, loadComingUp} from '../calendar';
import {afterFocusLeaves, useIsLive} from '../focus';
import {onHouseholdChanged} from '../householdLive';
import {finishedOf, freshShows, LIST_KINDS, LIST_SORTS, ListView, ordered, saysOfList, soonDays, SORT_FROM} from '../listOrder';
import {onListChanged, sameTitle} from '../myList';
import {canNavigate} from '../navLock';
import {goSection} from '../navSection';
import {RootStackParamList} from '../navigation';
import {openItem} from '../openItem';
import {registerProfileCache} from '../profileScope';
import {useRouteShown} from '../useRouteShown';

const HEAD_H = 73 + 10;
// The first look waits this long for the days; later ones are there the next time.
const CALENDAR_WAIT = 2000;
const CALENDAR_KEPT = 10 * 60 * 1000;

type Data = {items: HeroItem[]; state: ProfileState | null; cal: Calendar | null; calAt: number};
// For this visit: the page is there at once, and read again behind it.
let kept: Data | null = null;
let view: ListView = {sort: 'added', kind: null};
registerProfileCache('MyList', () => {
  kept = null;
  view = {sort: 'added', kind: null};
});

function useMyList(profileId: string) {
  const [data, setData] = useState(kept);
  const [failed, setFailed] = useState(false);
  const live = useIsLive();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const show = useCallback((d: Data) => {
    kept = d;
    if (alive.current) setData(d);
  }, []);
  const read = useCallback(async () => {
    setFailed(false);
    const old = kept && Date.now() - kept.calAt < CALENDAR_KEPT ? kept.cal : null;
    const days = old ? Promise.resolve(old) : loadComingUp(profileId).catch(() => null);
    // (too late for this look: kept for the next one, nothing on screen moves)
    if (!old) days.then(cal => cal && kept && (kept = {...kept, cal, calAt: Date.now()}));
    try {
      const [list, state, now] = await Promise.all([
        api.watchlist(profileId),
        api.state(profileId).catch(() => null),
        kept ? null : Promise.race([days, new Promise<null>(r => setTimeout(() => r(null), CALENDAR_WAIT))]),
      ]);
      const was = kept || {cal: now, calAt: now ? Date.now() : 0};
      show({items: list.items || [], state, cal: was.cal, calAt: was.calAt});
    } catch {
      if (alive.current && !kept) setFailed(true);
    }
  }, [profileId, show]);
  // on every return: a title's page may have changed the list, or watched some of it
  useEffect(() => {
    if (live) read();
  }, [live, read]);
  useEffect(() => onHouseholdChanged(read), [read]);
  useEffect(
    () =>
      onListChanged((i, on) => {
        if (on || !kept) return void read();
        show({...kept, items: kept.items.filter(x => !sameTitle(x, i as HeroItem))});
      }),
    [read, show],
  );
  return {data, failed, read};
}

export default function MyList({navigation}: NativeStackScreenProps<RootStackParamList, 'MyList'>) {
  const {profileId} = useApp();
  const {data, failed, read} = useMyList(profileId);
  useRouteShown(!!data);
  const [pick, setPick] = useState(view);
  const grid = useRef<GridHandle>(null);

  const days = useMemo(() => soonDays(data?.cal ?? null), [data?.cal]);
  const fresh = useMemo(() => freshShows(data?.cal ?? null, data?.state ?? null), [data?.cal, data?.state]);
  const groups = useMemo(() => {
    if (!data) return [];
    const {next, seen} = ordered(data.items, pick, fresh, finishedOf(data.state));
    const progress = data.state?.progress || {};
    // how far a film is, on its poster
    const far = (i: HeroItem) => (i.type !== 'show' && progress[i.id] && !progress[i.id].finished ? {...i, progress: progress[i.id]} : i);
    return [{items: next.map(far)}, {title: 'Watched', items: seen}];
  }, [data, pick, fresh]);
  const markOf = useCallback((i: HeroItem) => (i.type === 'show' && i.imdbId && fresh.has(i.imdbId) ? 'New episode' : null), [fresh]);

  const open = useCallback((i: HeroItem) => openItem(navigation, i), [navigation]);
  const openEntry = useCallback((e: CalendarEntry) => openItem(navigation, e.item), [navigation]);
  const openCalendar = useCallback(() => {
    if (canNavigate(navigation)) navigation.push('Calendar');
  }, [navigation]);

  // ---- the panel ----
  const [panel, setPanel] = useState(false);
  const openPanel = useCallback(() => setPanel(true), []);
  const closePanel = useCallback(() => setPanel(false), []);
  const change = (patch: Partial<ListView>) => {
    closePanel();
    afterFocusLeaves(() => {
      grid.current?.top();
      setPick((view = {...pick, ...patch}));
    });
  };

  const total = data?.items.length ?? 0;
  const sortable = total >= SORT_FROM;
  const empty = failed ? (
    <ErrorState message="Your list did not come" detail="The server didn't answer. Nothing is lost." onAction={read} />
  ) : !data ? (
    <GridWaiting />
  ) : !total ? (
    <Empty message="Nothing saved yet" detail="Add what you want to watch, and it waits for you here." actionLabel="Find something" onAction={() => goSection(navigation, 'list', 'movies')} />
  ) : (
    <Empty message={pick.kind === 'show' ? 'No shows on your list' : 'No movies on your list'} actionLabel="Show all" onAction={() => setPick((view = {...pick, kind: null}))} />
  );

  return (
    <View style={styles.root}>
      <Grid
        ref={grid}
        head={
          <>
            <PageHead title="My List" fact={saysOfList(pick)}>
              {sortable ? <Btn uiId="browse.sort.open" small label="" icon="sliders" edgeLeft onPress={openPanel} /> : null}
            </PageHead>
            <View style={styles.air} />
            {days.length ? <Soon days={days} onOpen={openEntry} onCalendar={openCalendar} /> : null}
          </>
        }
        headH={HEAD_H + (days.length ? SOON_H : 0)}
        groups={groups}
        empty={empty}
        tick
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
