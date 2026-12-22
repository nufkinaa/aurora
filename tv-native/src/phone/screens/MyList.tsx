// My List on the phone — the website's list page: the sort and either/or
// chips (Unwatched · In progress · Watched, Films · Series, Downloaded ·
// Streamable) over the grid. The sorts and filters are the TV's, which are
// the site's (screens/MyList.tsx).
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {api, HeroItem, ProfileState} from '../../api';
import {useApp} from '../../AppContext';
import {openItem} from '../../openItem';
import {Filter, FILTERS, SORTS} from '../../listRules';
import {watchStateFor} from '../../watchState';
import {usePNav} from '../nav';
import Grid from '../ui/Grid';
import {ChipButton, PickerChip} from '../ui/Buttons';
import PageHead, {useSolidBar} from '../ui/PageHead';
import TopBar from '../ui/TopBar';
import {useTabBarSpace} from '../ui/TabBar';
import Sheet from '../ui/Sheet';
import ListRow from '../ui/Row';
import Icon from '../ui/Icon';
import Empty from '../ui/Empty';
import {onReselect, setTab} from '../tabs';
import {colors, GUTTER} from '../theme';

const PHONE_SORTS = SORTS.filter(s => s.id !== 'duration');

export default function MyList() {
  const bar = useSolidBar();
  const navigation = usePNav();
  const focused = useIsFocused();
  const {profileId} = useApp();
  const bottom = useTabBarSpace();
  const [items, setItems] = useState<HeroItem[] | null>(null);
  const [state, setState] = useState<ProfileState | null>(null);
  const [err, setErr] = useState('');
  const [sortId, setSortId] = useState('listed');
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [sortSheet, setSortSheet] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const listRef = useRef<any>(null);
  const load = useCallback(
    () =>
      Promise.all([api.watchlist(profileId), api.state(profileId).catch(() => null)])
        .then(([w, st]) => {
          setItems(w.items || []);
          if (st) setState(st);
          setErr('');
        })
        .catch(e => setErr(String(e?.message || "Couldn't load My List"))),
    [profileId],
  );
  useEffect(() => {
    if (focused) load();
  }, [focused, load]);
  useEffect(() => onReselect(t => t === 'list' && listRef.current?.scrollToOffset?.({offset: 0, animated: true})), []);
  const mark = useMemo(() => watchStateFor(state), [state]);
  // sorted once per list and sort: a filter keeps the order
  const sorted = useMemo(() => {
    const cmp = PHONE_SORTS.find(x => x.id === sortId)?.cmp;
    return cmp ? [...(items || [])].sort(cmp(mark)) : items || [];
  }, [items, sortId, mark]);
  const shown = useMemo(() => {
    let list = sorted;
    for (const [group, id] of Object.entries(picked)) {
      const f = FILTERS.find(x => x.group === group && x.id === id);
      if (f) list = list.filter(i => f.keep(i, mark(i)));
    }
    return list;
  }, [sorted, picked, mark]);
  const toggle = (f: Filter) => setPicked(p => (p[f.group] === f.id ? Object.fromEntries(Object.entries(p).filter(([g]) => g !== f.group)) : {...p, [f.group]: f.id}));
  const open = useCallback((it: HeroItem) => openItem(navigation, it), [navigation]);
  const sortLabel = PHONE_SORTS.find(x => x.id === sortId)?.label || 'Sort';
  const header = (
    <View>
      <PageHead title="My List" sub={items ? `${items.length} ${items.length === 1 ? 'title' : 'titles'}` : null} />
      {items && items.length ? (
        <>
        <View style={s.tools}>
          <PickerChip uiId="mylist.filter" label="Sort" value={sortLabel} onPress={() => setSortSheet(true)} />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tools}>
          {FILTERS.map(f => (
            <ChipButton uiId="mylist.filter" key={`${f.group}-${f.id}`} label={f.label} active={picked[f.group] === f.id} onPress={() => toggle(f)} />
          ))}
        </ScrollView>
        </>
      ) : null}
    </View>
  );
  return (
    <View style={s.root}>
      <Grid
        onScroll={bar.onScroll}
        listRef={listRef}
        items={shown}
        onPress={open}
        header={header}
        bottomPad={bottom + 16}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
            tintColor={colors.text}
            colors={[colors.accentStrong]}
            progressBackgroundColor="#1b1d36"
          />
        }
        empty={
          items === null ? null : (
            err ? (
              <Empty icon="bookmark" line={err} />
            ) : items.length ? (
              <Empty icon="bookmark" line="Nothing matches. Try fewer filters?" />
            ) : (
              <Empty icon="bookmark" title="My List is empty" line="Tap + on anything that catches your eye." action="Browse movies" actionIcon="film" uiId="phone.mylist.browse" onAction={() => setTab('movies')} />
            )
          )
        }
      />
      <TopBar solid={bar.solid} />
      <Sheet visible={sortSheet} onClose={() => setSortSheet(false)} title="Sort">
        {PHONE_SORTS.map(x => (
          <ListRow
            key={x.id}
            title={x.label}
            right={sortId === x.id ? <Icon name="check" size={22} color={colors.accent} /> : null}
            onPress={() => {
              setSortId(x.id);
              setSortSheet(false);
            }}
          />
        ))}
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  // .filter-bar.tools: 6 16 8, the chips 4 apart
  tools: {flexDirection: 'row', paddingHorizontal: GUTTER, paddingTop: 6, paddingBottom: 8, gap: 8},
});
