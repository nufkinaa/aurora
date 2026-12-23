// A wall of posters, as long as it has to be: the page's head scrolls away with it, only the rows near
// the screen exist, and a row is made once (ten thousand titles cost what fifty do). The keys of its
// cells are their PLACES: another genre hands the cards on screen new titles instead of building new
// cards, and the focus stays where it is.
import React, {createContext, useCallback, useContext, useDeferredValue, useEffect, useImperativeHandle, useMemo, useRef} from 'react';
import {FlatList, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import Card, {CARD_H, CARD_W} from './Card';
import Skeleton from './Skeleton';
import type {HeroItem} from '../api';
import {artForget, artIdle, limits} from '../artPrefetch';
import {prefetchable} from '../cardArt';
import {atRightEdge, pressMovedFocus, railOpen, useListClaim, useTVKeys} from '../focus';
import {GAP, GridGroup, gridOf, GridRow, TITLE_H} from '../gridRows';
import {cardFocused} from '../holdHint';
import {useListFocus} from '../listFocus';
import {isLowRam} from '../perfTier';
import {pageOf} from '../openItem';
import {warmItem} from '../prefetch';
import theme, {useTvMetrics} from '../theme';
import {useArrived} from '../useArrived';

const {colors, fontSize, spacing} = theme;

// What the focused row keeps free above and below itself: with it a row rests whole on the screen with
// the whole row before it above, and the next one coming out of the dark at the foot.
const REST = 76;
// What is cut off melts at both ends. (The page's own name begins under the upper one: it is never dimmed.)
export const FADE = {start: 36, end: REST};
// Rows made before the first picture, then per step; and how many screens of them are kept.
const FIRST_ROWS = 3;
const BATCH_ROWS = 2;
const SCREENS = 11;
const SCREENS_LOW = 7;
// The next page is asked for with this many rows left: a held key passes fifteen a second.
const NEAR_END = 7;

export type GridHandle = {
  /** The first row and its first card. While there is none: the first one that comes takes the focus. */
  top: () => void;
  /** The start of the page. (For what stands low in its head: Android scrolls no further than to it.) */
  start: () => void;
  /** What comes next takes no focus: who asked for it stays where he is. */
  stay: () => void;
};

/** How many posters stand side by side, and what is between them. */
const useShape = () => {
  const {width} = useTvMetrics();
  const room = width - spacing.contentLeft - spacing.pageX;
  const cols = Math.max(3, Math.floor((room + 13) / (CARD_W + 13)));
  return {cols, gap: Math.min(20, Math.floor((room - cols * CARD_W) / (cols - 1)))};
};

type RowProps = {
  row: GridRow;
  // It begins in the dark at the foot of the first screen, or under it.
  below: boolean;
  gap: number;
  cols: number;
  dim?: boolean;
  claim: boolean;
  nodeAt: (index: number) => (n: View | null) => void;
  markOf?: (item: HeroItem) => string | null;
  onOpen: (item: HeroItem) => void;
  onFocus: (item: HeroItem, index: number) => void;
};
const Cards = React.memo(
  function CardsOfARow({row: now, below, gap, cols, dim, claim, nodeAt, markOf, onOpen, onFocus}: RowProps) {
    // Another list in the place of this one: the posters somebody sees come first, those under them right
    // after. (Only on the very same places: `nodeAt` knows a card by its place.)
    const later = useDeferredValue(below ? now : null);
    const row = below && later && later.from === now.from && later.items.length === now.items.length ? later : now;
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

// The page's head and foot change far more often than the posters (a letter typed, a page on its way, a panel):
// they are handed down past the list, which then has nothing to go through.
const Around = createContext<{head: React.ReactNode; headH: number; foot: React.ReactNode}>({head: null, headH: 0, foot: null});
const Head = () => {
  const {head, headH} = useContext(Around);
  return <View style={{height: headH}}>{head}</View>;
};
const Foot = () => useContext(Around).foot;

export default function Grid({
  ref,
  head,
  headH,
  groups,
  empty,
  foot,
  dim,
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

  const {height} = useTvMetrics();
  const firstRow = rows.find(r => r.items.length)?.items.length ?? 0;
  const {nodeAt, came, top} = useListFocus(firstRow, () => list.current?.scrollToOffset({offset: 0, animated: false}));

  const up = useRef(false); // the page was sent to its start, and may still be on its way
  const toStart = useCallback(() => {
    up.current = true;
    list.current?.scrollToOffset({offset: 0, animated: true});
  }, []);
  const now = useRef({rows, items, onEnd, firstRow, room: 0});
  now.current = {rows, items, onEnd, firstRow, room: height - headH - CARD_H - REST};
  useEffect(() => () => artForget('grid'), []);
  const screens = isLowRam() ? SCREENS_LOW : SCREENS;
  const arrived = useArrived();
  const onFocus = useCallback(
    (item: HeroItem, index: number) => {
      came(index);
      cardFocused();
      warmItem(item, pageOf);
      const row = up.current || index < now.current.firstRow ? now.current.rows.find(r => index < r.from + r.items.length) : null;
      if (row) {
        const least = Math.max(0, row.y - now.current.room); // (less far down the row stands in the dark at the foot)
        // the first row and the whole head go on the screen together: then the row brings the page's name back
        if (!least) toStart();
        // down again while the page still goes up: it would go all the way
        else if (up.current) list.current?.scrollToOffset({offset: least, animated: true});
        up.current = !least;
      }
      // the pictures a DOWN brings next, once the remote rests: the row below is in sight already, those
      // after it are made but not attached (removeClippedSubviews), and ask for nothing until they are
      artIdle('grid', () => {
        const from = (Math.floor(index / cols) + 2) * cols;
        return now.current.items.slice(from, from + limits().gridRows * cols).map(i => prefetchable(i));
      });
      if (index >= now.current.items.length - cols * NEAR_END) now.current.onEnd?.();
    },
    [came, toStart, cols],
  );

  useTVKeys(
    useCallback(
      evt => {
        if (evt.eventType === 'right' && onRight && atRightEdge() && !railOpen() && !pressMovedFocus(120)) onRight();
      },
      [onRight],
    ),
  );

  // The first card takes the focus as the posters come: with the page, and in the place of a button that was
  // pressed. (Decided as they come: a panel that closes later gives the focus back to where it was.)
  const takes = useRef<boolean | null>(null);
  const turn = useRef(0);
  if (items.length && takes.current === null) takes.current = claim;
  const claims = useListClaim(`grid${turn.current}`, items.length > 0);
  const claimFirst = !!takes.current && claims(0);
  useImperativeHandle(
    ref,
    () => ({
      top: () => {
        if (now.current.items.length) return top();
        takes.current = null;
        turn.current++;
      },
      start: toStart,
      stay: () => {
        takes.current = false;
      },
    }),
    [top, toStart],
  );
  const renderItem = useCallback(
    ({item: row}: {item: GridRow}) => (
      <Cards row={row} below={headH + row.y + REST > height} gap={gap} cols={cols} dim={dim} claim={claimFirst} nodeAt={nodeAt} markOf={markOf} onOpen={onOpen} onFocus={onFocus} />
    ),
    [headH, height, gap, cols, dim, claimFirst, nodeAt, markOf, onOpen, onFocus],
  );
  const layoutOf = useCallback(
    (data: ArrayLike<GridRow> | null | undefined, index: number) => ({index, length: data![index].h, offset: headH + data![index].y}),
    [headH],
  );

  return (
    <Around.Provider value={{head, headH, foot}}>
      <FlatList
        ref={list}
        data={rows}
        renderItem={renderItem}
        keyExtractor={placeOf}
        getItemLayout={layoutOf}
        ListHeaderComponent={Head}
        ListEmptyComponent={rows.length ? null : empty}
        ListFooterComponent={Foot}
        style={styles.list}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        fadingEdgeLength={FADE}
        initialNumToRender={FIRST_ROWS}
        maxToRenderPerBatch={BATCH_ROWS}
        // (what nobody sees yet is made once the page has come on)
        windowSize={arrived ? screens : 1}
        removeClippedSubviews
      />
    </Around.Provider>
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
  title: {height: TITLE_H, paddingTop: 10, paddingLeft: spacing.contentLeft, color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3},
});
