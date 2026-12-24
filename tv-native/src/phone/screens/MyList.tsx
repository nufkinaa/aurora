// My List: what comes out next, then what was saved. A show with a new episode leads; what was watched to
// the end lies folded at the foot (../../useMyList.ts). "Edit" picks several.
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {BackHandler, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import type {HeroItem} from '../../api';
import {useApp} from '../../AppContext';
import {LIST_KINDS, LIST_SORTS, ListView, saysOfList, SoonDay, soonDays, soonWhat, sorts} from '../../listOrder';
import {canNavigate} from '../../navLock';
import {openItem} from '../../openItem';
import {openPeek} from '../../overlay';
import {showToast} from '../../toast';
import {lotsOf, useMyList} from '../../useMyList';
import {phoneNative} from '../native';
import {usePNav} from '../nav';
import {onReselect, useTab} from '../tabs';
import Btn, {IconBtn} from '../ui/Btn';
import {useDockSpace} from '../ui/Dock';
import Empty from '../ui/Empty';
import Grid, {BoneGrid, Group, GridList} from '../ui/Grid';
import Head from '../ui/Head';
import Icon from '../ui/Icon';
import Menu from '../ui/Menu';
import Tap from '../ui/Tap';
import TitleLine from '../ui/TitleLine';
import Top, {useTop} from '../ui/Top';
import {colors, size, space, type} from '../theme';

const UNDO_MS = 6000;

export default function MyList() {
  const nav = usePNav();
  const {profileId} = useApp();
  const focused = useIsFocused();
  const tab = useTab();
  const {data, failed, read, view, setView, takeOff, putBack} = useMyList(profileId, focused && (tab === 'list' || nav.canGoBack()));
  const top = useTop();
  const dock = useDockSpace();
  const list = useRef<GridList>(null);
  useEffect(() => onReselect(t => t === 'list' && list.current?.scrollToOffset({offset: 0, animated: true})), []);

  const days = useMemo(() => soonDays(data?.cal ?? null), [data?.cal]);
  const {next, seen} = useMemo(() => (data ? lotsOf(data, view) : {next: [], seen: []}), [data, view]);
  const total = data?.items.length ?? 0;

  // ---- choosing several ----
  const [chosen, setChosen] = useState<Set<HeroItem> | null>(null);
  const editing = !!chosen;
  // (a layout effect: a tab put away is frozen, and Back would stay with it)
  useLayoutEffect(() => {
    if (!editing || !focused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setChosen(null);
      return true;
    });
    return () => sub.remove();
  }, [editing, focused]);
  const picked = useCallback((i: HeroItem) => !!chosen?.has(i), [chosen]);

  const remove = useCallback(
    async (items: HeroItem[]) => {
      setChosen(null);
      const undo = {label: 'Undo', onPress: () => putBack(items).catch(() => showToast('That did not work. Try again.'))};
      showToast(items.length > 1 ? `${items.length} titles off My List` : `${items[0].showTitle || items[0].title} is off My List`, UNDO_MS, undo);
      if (!(await takeOff(items))) showToast('That did not work. Try again.');
    },
    [takeOff, putBack],
  );
  const press = useCallback(
    (i: HeroItem) => {
      if (!editing) return openItem(nav, i);
      phoneNative.haptic('tick');
      setChosen(c => {
        const n = new Set(c);
        if (!n.delete(i)) n.add(i);
        return n;
      });
    },
    [editing, nav],
  );
  const menu = useCallback((i: HeroItem) => openPeek(i, x => remove([x]), {removeLabel: 'Remove from My List'}), [remove]);

  // ---- the page ----
  const [open, setOpen] = useState(false);
  const groups = useMemo(
    (): Group[] => [
      {key: 'next', items: next},
      ...(seen.length ? [{key: 'seen', items: open ? seen : [], quiet: true, head: <Fold open={open} onPress={() => setOpen(v => !v)} />}] : []),
    ],
    [next, seen, open],
  );
  const calendar = () => canNavigate(nav as never) && nav.push('Calendar', undefined);
  const find = () => canNavigate(nav as never) && nav.push('Browse', {kind: 'movie'});
  const nothing = failed ? (
    <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', uiId: 'mylist.retry', onPress: read}} />
  ) : !data ? (
    <BoneGrid />
  ) : !total ? (
    <Empty title="Nothing saved yet" text="Add what you want to watch, and it waits for you here." action={{label: 'Find something', uiId: 'mylist.browse', onPress: find}} />
  ) : next.length ? null : view.kind && !seen.length ? (
    <Empty small text={view.kind === 'show' ? 'No shows on your list.' : 'No movies on your list.'} />
  ) : (
    <Empty small text="You have watched everything here." other={{label: 'Find something new', uiId: 'mylist.browse', onPress: find}} />
  );
  return (
    <View style={s.root}>
      <Grid
        listRef={list}
        groups={groups}
        onPress={press}
        onMenu={menu}
        picked={editing ? picked : undefined}
        onScroll={top.onScroll}
        bottom={chosen?.size ? dock + size.button : dock}
        header={
          <>
            <Head
              title="My List"
              right={
                data ? (
                  <View style={s.tools}>
                    {!days.length && !editing ? <IconBtn icon="calendar" says="Calendar" uiId="mylist.calendar" onPress={calendar} /> : null}
                    {sorts(total, view) && !editing ? <SortAndFilter view={view} onChange={setView} /> : null}
                    {total ? <Btn quiet small label={editing ? 'Done' : 'Edit'} uiId="mylist.edit" onPress={() => setChosen(editing ? null : new Set())} style={s.edit} /> : null}
                  </View>
                ) : null
              }
            />
            {days.length && !editing ? (
              <Soon days={days} onOpen={i => openItem(nav, i)} onCalendar={calendar} />
            ) : null}
            {nothing}
          </>
        }
      />
      <Top bar={top} title="My List" />
      {chosen?.size ? (
        <View style={[s.bar, {bottom: dock - 8}]} pointerEvents="box-none">
          <Btn danger icon="trash" label={chosen.size > 1 ? `Remove ${chosen.size}` : 'Remove'} uiId="mylist.remove" onPress={() => remove([...chosen])} style={s.remove} />
        </View>
      ) : null}
    </View>
  );
}

function SortAndFilter({view, onChange}: {view: ListView; onChange: (v: Partial<ListView>) => void}) {
  const [up, setUp] = useState(false);
  const set = saysOfList(view);
  return (
    <>
      <IconBtn icon="sort" says={set ? `Sort and filter: ${set}` : 'Sort and filter'} uiId="browse.sort.open" color={set ? colors.accent : colors.text} onPress={() => setUp(true)} />
      <Menu
        visible={up}
        title="Sort and filter"
        onClose={() => setUp(false)}
        lines={[
          ...LIST_SORTS.map(o => ({label: o.label, chosen: o.id === view.sort, uiId: 'browse.option.pick', onPress: () => onChange({sort: o.id})})),
          '-',
          ...LIST_KINDS.map(k => ({label: k.label, chosen: k.id === view.kind, uiId: 'browse.option.pick', onPress: () => onChange({kind: view.kind === k.id ? null : k.id})})),
        ]}
      />
    </>
  );
}

/** The next days, each with what it brings; its name leads to the calendar. */
function Soon({days, onOpen, onCalendar}: {days: SoonDay[]; onOpen: (i: HeroItem) => void; onCalendar: () => void}) {
  return (
    <View style={s.soon}>
      <Tap uiId="mylist.calendar" accessibilityRole="link" accessibilityLabel="Coming up, open the calendar" onPress={onCalendar} style={s.soonHead}>
        <Text style={type.row}>Coming up</Text>
        <Icon name="chevronRight" size={19} color={colors.textFaint} />
      </Tap>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.days}>
        {days.map(d => (
          <View key={d.day}>
            <Text style={[type.small, s.day, d.label === 'Today' && s.today]}>{d.label}</Text>
            <View style={s.dayItems}>
              {d.items.map(e => (
                <TitleLine key={e.key} width={192} title={e.title} sub={soonWhat(e)} poster={e.poster || e.item?.cover} says={`${d.label}: ${e.title}, ${soonWhat(e)}`} uiId="calendar.open" onPress={() => onOpen(e.item)} onLongPress={() => openPeek(e.item)} />
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const Fold = ({open, onPress}: {open: boolean; onPress: () => void}) => (
  <Tap uiId="mylist.watched" accessibilityRole="button" accessibilityLabel="Watched" accessibilityState={{expanded: open}} onPress={onPress} style={s.fold}>
    <Text style={[type.row, s.foldWord]}>Watched</Text>
    <View style={open && s.turned}>
      <Icon name="chevronDown" size={20} color={colors.textFaint} />
    </View>
  </Tap>
);

const s = StyleSheet.create({
  root: {flex: 1},
  tools: {flexDirection: 'row', alignItems: 'center', marginRight: -12},
  // (as high as the icons it stands beside: they go while it says "Done", and the page would move)
  edit: {minHeight: size.iconButton},
  soon: {marginBottom: 18},
  soonHead: {flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, minHeight: size.tap, marginLeft: space.page},
  days: {gap: 22, paddingHorizontal: space.page, paddingBottom: 6},
  day: {marginBottom: 9, fontWeight: '600'},
  today: {color: colors.text},
  dayItems: {flexDirection: 'row', gap: 16},
  fold: {flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, minHeight: 48, marginTop: 6, marginBottom: 8, marginLeft: space.page},
  foldWord: {color: colors.textDim},
  turned: {transform: [{rotate: '180deg'}]},
  bar: {position: 'absolute', left: 0, right: 0, alignItems: 'center'},
  remove: {minWidth: 190, backgroundColor: colors.toast, elevation: 12},
});
