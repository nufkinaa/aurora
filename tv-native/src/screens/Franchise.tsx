// A series of films and shows in order, as posters: one button plays the next one not seen, a press on a
// poster opens it. The order (as they came out, or as the story goes) is kept for this person on the server.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, AppState, FlatList, StyleSheet, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Card, {CARD_W} from '../components/Card';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import {ErrorState} from '../components/States';
import Words from '../components/Words';
import {api, FranchiseEntry, FranchiseOrderId, FranchisePage, HeroItem} from '../api';
import {useApp} from '../AppContext';
import {useFocusFallback, useIsLive} from '../focus';
import {entryItem, entryNumber, entryStateWord, firstFocusIndex, FR_WORDS, showOrderSwitch} from '../franchiseRules';
import {sameItem} from '../homeMerge';
import {RootStackParamList} from '../navigation';
import {canNavigate} from '../navLock';
import theme, {useTvMetrics} from '../theme';
import {showToast} from '../toast';
import {onHouseholdChanged} from '../householdLive';
import {useRouteShown} from '../useRouteShown';

const {colors, spacing, CLEARANCE} = theme;
type Poster = HeroItem & {entry: FranchiseEntry};
const posterOf = (entry: FranchiseEntry): Poster => {
  const n = entryNumber(entry);
  // (`showTitle`: its poster is looked for by the name alone, not by "1. Iron Man")
  return {...entryItem(entry), title: n ? `${n}. ${entry.title}` : entry.title, showTitle: entry.title, meta: entryStateWord(entry) || (n ? String(entry.year || '') : FR_WORDS.optional), entry};
};

export default function Franchise({route, navigation}: NativeStackScreenProps<RootStackParamList, 'Franchise'>) {
  const {id, name} = route.params;
  const {profileId} = useApp();
  const {width, safeBottom} = useTvMetrics();
  const cols = Math.max(3, Math.floor((width - spacing.contentLeft - spacing.pageX + spacing.md) / (CARD_W + spacing.md)));
  const [page, setPage] = useState<FranchisePage | null>(null);
  const [failed, setFailed] = useState(false);
  const [want, setWant] = useState<FranchiseOrderId | null>(null); // null: the person's own
  const [tries, setTries] = useState(0);
  useRouteShown(!!page || failed);

  // Read each time it is looked at: a film seen from here is marked when you are back.
  const live = useIsLive();
  useEffect(() => {
    if (!live) return;
    let on = true;
    setFailed(false);
    api.franchise(id, profileId, want).then(p => on && setPage(p), () => on && setFailed(true));
    return () => {
      on = false;
    };
  }, [id, profileId, want, tries, live]);
  // (or on a phone, while the app was put away with this open)
  useEffect(() => {
    if (!live) return;
    const sub = AppState.addEventListener('change', s => s === 'active' && setTries(n => n + 1));
    return () => sub.remove();
  }, [live]);
  // (or on another device, while this page stands open)
  useEffect(() => (live ? onHouseholdChanged(() => setTries(n => n + 1)) : undefined), [live]);
  const order = (o: string) => {
    api.franchiseSetOrder(id, profileId, o as FranchiseOrderId).catch(() => showToast("That didn't work. Try again."));
    setWant(o as FranchiseOrderId);
    setTries(n => n + 1); // (the same word again, when it did not work the first time)
  };

  const open = useCallback(
    (item: HeroItem) => {
      if (canNavigate(navigation)) navigation.push('Detail', {item: entryItem((item as Poster).entry)});
    },
    [navigation],
  );
  // (back from a title: what did not change is the same poster, and its card is not made again)
  const last = useRef<Poster[]>([]);
  const posters = useMemo(() => {
    const was = last.current;
    return (last.current = (page?.entries || []).map(posterOf).map((p, i) => (sameItem(was[i], p) ? was[i] : p)));
  }, [page]);
  const next = page?.entries[firstFocusIndex(page.entries)];
  const play = () => {
    if (!next || !canNavigate(navigation)) return;
    if (next.onServer && next.type === 'movie') navigation.push('Player', {id: next.onServer.id, title: next.title});
    else navigation.push('Detail', {item: entryItem(next), save: next.type === 'movie'});
  };
  const button = useRef(null);
  useFocusFallback(button);

  const render = useCallback(
    ({item, index}: {item: Poster; index: number}) => <Card item={item} index={index} caption noPeek onPress={open} edgeLeft={index % cols === 0} />,
    [open, cols],
  );
  return (
    <View style={styles.root}>
      <PageHead title={page?.name || name || ''} fact={page?.summary} />
      {page ? (
        <FlatList
          data={posters}
          key={cols}
          numColumns={cols}
          style={styles.list}
          fadingEdgeLength={28}
          keyExtractor={(p, i) => `${p.imdbId}${i}`}
          columnWrapperStyle={styles.row}
          contentContainerStyle={[styles.grid, {paddingBottom: CLEARANCE.below + safeBottom}]}
          // (these count rows)
          initialNumToRender={3}
          maxToRenderPerBatch={2}
          windowSize={11}
          removeClippedSubviews={false} // (a clipped head cannot be reached with UP)
          ListHeaderComponentStyle={styles.head}
          ListHeaderComponent={
            <>
              {next ? (
                <Btn
                  uiId={next.type === 'show' ? 'franchise.entry' : next.onServer ? 'franchise.play' : 'franchise.save'}
                  ref={button}
                  primary
                  icon={next.type === 'show' ? undefined : 'play'}
                  label={`${next.type === 'show' ? 'Open' : 'Play'} ${next.title}`}
                  hasTVPreferredFocus
                  edgeLeft
                  onPress={play}
                />
              ) : null}
              {showOrderSwitch(page.orders) ? <Words uiId="franchise.order" words={page.orders} on={page.order} onPick={order} edgeLeft={!next} inset={spacing.lg} /> : null}
            </>
          }
          renderItem={render}
        />
      ) : failed ? (
        <ErrorState message="Can't reach Aurora" detail="Check your connection, or give it a moment." onAction={() => setTries(n => n + 1)} />
      ) : (
        <ActivityIndicator color={colors.text} style={styles.wait} />
      )}
      <NavRail active="home" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  list: {flex: 1},
  wait: {flex: 1},
  head: {flexDirection: 'row', alignItems: 'center', marginBottom: spacing.xl},
  grid: {paddingTop: spacing.lg, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX},
  row: {gap: spacing.md, marginBottom: spacing.md},
});
