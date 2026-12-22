// A wall of posters, as long as it has to be: the page's head scrolls away with it, only the rows near
// the screen exist, and a row is made once (ten thousand titles cost what fifty do). The keys of its
// cells are their PLACES: another genre hands the cards on screen new titles instead of building new
// cards, and the focus stays where it is.
import React, {useCallback, useEffect, useImperativeHandle, useMemo, useRef} from 'react';
import {BackHandler, FlatList, StyleSheet, Text, TVFocusGuideView, useWindowDimensions, View} from 'react-native';
import Card, {CARD_H, CARD_W} from './Card';
import Skeleton from './Skeleton';
import type {HeroItem} from '../api';
import {artForget, artIdle, limits} from '../artPrefetch';
import {prefetchable} from '../cardArt';
import {atRightEdge, focusJustMoved, noteOwnFocusMove, pressMovedFocus, railOpen, useFocusFallback, useIsLive, useListClaim, useTVKeys} from '../focus';
import {GAP, GridGroup, gridOf, GridRow, TITLE_H} from '../gridRows';
import {isLowRam} from '../perfTier';
import {warmItem} from '../prefetch';
import theme from '../theme';

const {colors, fontSize, spacing} = theme;

// What the focused row keeps free above and below itself: with it a row rests whole on the screen with
// the whole row before it above, and the next one coming out of the dark at the foot.
const REST = 76;
const FADE = {start: 0, end: REST};
// Rows made before the first picture, then per step; and how many screens of them are kept.
const FIRST_ROWS = 3;
const BATCH_ROWS = 2;
const SCREENS = 11;
const SCREENS_LOW = 7;
const ROWS_PER_SCREEN = 2.7;
const NEAR_END = 3;

export type GridHandle = {
  /** The first row and its first card. */
  top: () => void;
};
type Node = {requestTVFocus?: () => void} | null;

/** How many posters stand side by side, and what is between them. */
const useShape = () => {
  const {width} = useWindowDimensions();
  const room = width - spacing.contentLeft - spacing.pageX;
  const cols = Math.max(3, Math.floor((room + 13) / (CARD_W + 13)));
  return {cols, gap: Math.min(20, Math.floor((room - cols * CARD_W) / (cols - 1)))};
};

type RowProps = {
  row: GridRow;
  gap: number;
  cols: number;
  dim?: boolean;
  tick?: boolean;
  claim: boolean;
  nodeAt: (index: number) => (n: View | null) => void;
  markOf?: (item: HeroItem) => string | null;
  onOpen: (item: HeroItem) => void;
  onFocus: (item: HeroItem, index: number) => void;
};
const Cards = React.memo(
  function CardsOfARow({row, gap, cols, dim, tick, claim, nodeAt, markOf, onOpen, onFocus}: RowProps) {
    if (row.title != null) return <Text style={styles.title}>{row.title}</Text>;
    return (
      // (LEFT and RIGHT end at the row's ends: there they belong to the rail and to the page's panel)
      <TVFocusGuideView trapFocusLeft trapFocusRight style={[styles.row, {gap}, dim && styles.dim]}>
        {row.items.map((item, i) => (
          <Card
            key={i}
            item={item}
            index={row.from + i}
            ref={nodeAt(row.from + i)}
            onPress={onOpen}
            onFocus={onFocus}
            tick={tick && item.source !== 'stream'}
            mark={markOf?.(item)}
            edgeLeft={i === 0}
            edgeRight={i === cols - 1 || i === row.items.length - 1}
            hasTVPreferredFocus={claim && row.from + i === 0}
          />
        ))}
      </TVFocusGuideView>
    );
  },
  (a, b) => {
    for (const k of Object.keys(b) as (keyof RowProps)[]) if (k !== 'row' && a[k] !== b[k]) return false;
    return a.row.title === b.row.title && a.row.from === b.row.from && a.row.items.length === b.row.items.length && a.row.items.every((x, i) => x === b.row.items[i]);
  },
);

export default function Grid({
  ref,
  head,
  headH,
  groups,
  empty,
  foot,
  dim,
  tick,
  claim = true,
  markOf,
  onOpen,
  onRight,
  onEnd,
}: {
  ref?: React.Ref<GridHandle>;
  // The top of the page and its height: it scrolls with the posters.
  head: React.ReactElement;
  headH: number;
  groups: GridGroup[];
  // In place of the posters.
  empty?: React.ReactElement | null;
  // Under them.
  foot?: React.ReactElement | null;
  // These are the last answer's; the next one is on its way.
  dim?: boolean;
  tick?: boolean;
  // The first card takes the focus as the first posters appear.
  claim?: boolean;
  markOf?: (item: HeroItem) => string | null;
  onOpen: (item: HeroItem) => void;
  // RIGHT from the end of a row.
  onRight?: () => void;
  // A few rows are left.
  onEnd?: () => void;
}) {
  const {cols, gap} = useShape();
  const {rows, items} = useMemo(() => gridOf(groups, cols), [groups, cols]);
  const list = useRef<FlatList<GridRow>>(null);

  // the cards that are mounted, by place
  const nodes = useRef(new Map<number, Node>()).current;
  const setters = useRef(new Map<number, (n: View | null) => void>()).current;
  const nodeAt = useCallback(
    (index: number) => {
      let fn = setters.get(index);
      if (!fn) {
        fn = n => {
          if (n) nodes.set(index, n as unknown as Node);
          else nodes.delete(index);
        };
        setters.set(index, fn);
      }
      return fn;
    },
    [nodes, setters],
  );
  const at = useRef(0);
  // Focus was lost (its card went): the nearest one that is there.
  const nearest = useMemo(
    () => ({
      get current(): Node {
        for (let i = at.current; i >= 0; i--) {
          const n = nodes.get(i);
          if (n) return n;
        }
        return null;
      },
    }),
    [nodes],
  );
  useFocusFallback(nearest as React.RefObject<Node>);

  const top = useCallback(() => {
    list.current?.scrollToOffset({offset: 0, animated: false});
    noteOwnFocusMove();
    nodes.get(0)?.requestTVFocus?.();
  }, [nodes]);
  useImperativeHandle(ref, () => ({top}), [top]);

  // Back from below the first row goes to the top; from there it leaves.
  const live = useIsLive();
  const firstRow = rows.find(r => r.items.length)?.items.length ?? 0;
  useEffect(() => {
    if (!live) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (at.current < firstRow) return false;
      top();
      return true;
    });
    return () => sub.remove();
  }, [live, firstRow, top]);

  const now = useRef({items, onEnd});
  now.current = {items, onEnd};
  useEffect(() => () => artForget('grid'), []);
  const screens = isLowRam() ? SCREENS_LOW : SCREENS;
  const onFocus = useCallback(
    (item: HeroItem, index: number) => {
      at.current = index;
      warmItem(item);
      // the pictures below what is mounted, once the remote rests
      artIdle('grid', () => {
        const from = (Math.floor(index / cols) + 2 + Math.round(((screens - 1) / 2) * ROWS_PER_SCREEN)) * cols;
        return now.current.items.slice(from, from + limits().gridRows * cols).map(i => prefetchable(i));
      });
      if (index >= now.current.items.length - cols * NEAR_END) now.current.onEnd?.();
    },
    [cols, screens],
  );

  useTVKeys(
    useCallback(
      evt => {
        if (evt.eventType === 'right' && onRight && atRightEdge() && !railOpen() && !focusJustMoved(120) && !pressMovedFocus()) onRight();
      },
      [onRight],
    ),
  );

  const claims = useListClaim('grid', claim && items.length > 0);
  const claimFirst = claims(0);
  const renderItem = useCallback(
    ({item: row}: {item: GridRow}) => (
      <Cards row={row} gap={gap} cols={cols} dim={dim} tick={tick} claim={claimFirst} nodeAt={nodeAt} markOf={markOf} onOpen={onOpen} onFocus={onFocus} />
    ),
    [gap, cols, dim, tick, claimFirst, nodeAt, markOf, onOpen, onFocus],
  );
  const layoutOf = useCallback(
    (data: ArrayLike<GridRow> | null | undefined, index: number) => ({index, length: data![index].h, offset: headH + data![index].y}),
    [headH],
  );

  return (
    <FlatList
      ref={list}
      data={rows}
      renderItem={renderItem}
      keyExtractor={placeOf}
      getItemLayout={layoutOf}
      ListHeaderComponent={<View style={{height: headH}}>{head}</View>}
      ListEmptyComponent={empty}
      ListFooterComponent={foot}
      style={styles.list}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      fadingEdgeLength={FADE}
      initialNumToRender={FIRST_ROWS}
      maxToRenderPerBatch={BATCH_ROWS}
      windowSize={screens}
      removeClippedSubviews
    />
  );
}
const placeOf = (row: GridRow) => row.key;

/** The places of posters that are on their way. */
export function GridWaiting() {
  const {cols, gap} = useShape();
  return (
    <>
      {[0, 1].map(r => (
        <View key={r} style={[styles.row, {gap}]}>
          {Array.from({length: cols}, (_, i) => (
            <Skeleton key={i} />
          ))}
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  list: {flex: 1},
  content: {paddingBottom: REST},
  row: {flexDirection: 'row', height: CARD_H + GAP, paddingLeft: spacing.contentLeft},
  dim: {opacity: 0.35},
  title: {height: TITLE_H, paddingTop: 14, paddingLeft: spacing.contentLeft, color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3},
});
