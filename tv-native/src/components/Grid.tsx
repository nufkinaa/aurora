// A wall of posters, as long as it has to be: the page's head scrolls away with it, and only the rows
// near the focus exist. The row that is left behind becomes the next one ahead: its cards get new titles,
// none is made while a key is held (a FlatList made and dropped seven a row, and dropped frames with them).
// The keys of its cells are their PLACES: another genre hands the cards on screen new titles instead of
// building new cards, and the focus stays where it is.
import React, {useCallback, useDeferredValue, useEffect, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import Card, {CARD_H, CARD_W} from './Card';
import Skeleton from './Skeleton';
import type {HeroItem} from '../api';
import {artForget, artIdle, limits} from '../artPrefetch';
import {prefetchable} from '../cardArt';
import {atRightEdge, pressMovedFocus, railOpen, useListClaim, useTVKeys} from '../focus';
import {FIRST_ROWS, GAP, GridGroup, gridOf, GridRow, headingsRound, rowOf, rowSlots, rowsRound, TITLE_H} from '../gridRows';
import {cardFocused} from '../holdHint';
import {useListFocus} from '../listFocus';
import {isLowRam} from '../perfTier';
import {pageOf} from '../openItem';
import {warmItem} from '../prefetch';
import AuroraWall from '../specs/AuroraWallNativeComponent';
import theme, {useTvMetrics} from '../theme';
import {useArrived} from '../useArrived';

const {colors, fontSize, spacing} = theme;

// What the focused row keeps free above and below itself: with it a row rests whole on the screen with
// the whole row before it above, and the next one coming out of the dark at the foot.
const REST = 76;
// What is cut off melts at both ends. (The page's own name begins under the upper one: it is never dimmed.)
export const FADE = {start: 36, end: REST};
// How many rows are kept, half of them above the focus; and how soon one follows the other at the start.
const KEPT = 18;
const KEPT_LOW = 12;
const NEXT_ROW_MS = 32;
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
  top: number;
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
  function CardsOfARow({row, top, gap, cols, dim, claim, nodeAt, markOf, onOpen, onFocus}: RowProps) {
    if (row.title != null) return <Text style={[styles.title, {top}]}>{row.title}</Text>;
    return (
      // (LEFT and RIGHT end at the row's ends: there they belong to the rail and to the page's panel)
      <TVFocusGuideView trapFocusLeft trapFocusRight style={[styles.row, styles.placed, {top, gap}, dim && styles.dim]}>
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
  const list = useRef<ScrollView>(null);

  const {height} = useTvMetrics();
  const firstRow = rows.find(r => r.items.length)?.items.length ?? 0;
  const {nodeAt, came, top} = useListFocus(firstRow, () => list.current?.scrollTo({y: 0, animated: false}));

  const up = useRef(false); // the page was sent to its start, and may still be on its way
  const toStart = useCallback(() => {
    up.current = true;
    list.current?.scrollTo({y: 0, animated: true});
  }, []);
  const now = useRef({rows, items, onEnd, firstRow, room: 0});
  now.current = {rows, items, onEnd, firstRow, room: height - headH - CARD_H - REST};
  useEffect(() => () => artForget('grid'), []);

  // ---- the rows that exist ----
  const kept = isLowRam() ? KEPT_LOW : KEPT;
  const [row, setRow] = useState(0); // (the one in focus)
  const arrived = useArrived();
  // (what nobody sees yet is made once the page has come on, a row at a time)
  const [ahead, setAhead] = useState(FIRST_ROWS - 1);
  const none = !rows.length;
  useEffect(() => {
    if (none) setAhead(FIRST_ROWS - 1);
    else if (arrived && ahead < kept + FIRST_ROWS - 1) {
      const t = setTimeout(() => setAhead(n => n + 1), NEXT_ROW_MS);
      return () => clearTimeout(t);
    }
  }, [none, arrived, ahead, kept]);
  const {from, to} = rowsRound(rows.length, row, kept, ahead);
  const places = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows]);
  const titles = useMemo(() => headingsRound(rows, from, to), [rows, from, to]);
  const held = useRef<(string | null)[]>([]);
  const slots = useMemo(() => {
    held.current = rowSlots(held.current, rows, places, from, to, kept);
    return held.current.map(k => (k == null ? null : places.get(k)!));
  }, [rows, places, from, to, kept]);
  // Another list in the place of this one: the posters somebody sees come first, those under the first screen
  // right after. (Only on the very same places: `nodeAt` knows a card by its place.)
  const later = useDeferredValue(rows);

  const onFocus = useCallback(
    (item: HeroItem, index: number) => {
      came(index);
      cardFocused();
      warmItem(item, pageOf);
      const r = rowOf(now.current.rows, index);
      setRow(r);
      if (up.current || index < now.current.firstRow) {
        const least = Math.max(0, now.current.rows[r].y - now.current.room); // (less far down the row stands in the dark at the foot)
        // the first row and the whole head go on the screen together: then the row brings the page's name back
        if (!least) toStart();
        // down again while the page still goes up: it would go all the way
        else if (up.current) list.current?.scrollTo({y: least, animated: true});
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
  // (it is spent with the answer it came with; until the rows after it are made it stays said: taken back in the
  // second pass of the same answer, `later`, the card could come to the screen without it)
  const claimedFor = useRef<GridRow[] | null>(null);
  if (takes.current && claims(0)) claimedFor.current = rows;
  const claimFirst = !!takes.current && claimedFor.current === rows && ahead === FIRST_ROWS - 1;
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
  // The page's head and foot change far more often than the posters (a letter typed, a page on its way, a panel):
  // the wall is the same one then, and nothing in it is gone through.
  const wall = useMemo(() => {
    const last = rows[rows.length - 1];
    if (!last) return null;
    const cardsOf = (i: number, key: string) => {
      const was = later[i];
      const row = headH + rows[i].y + REST > height && was && was.key === rows[i].key && was.from === rows[i].from && was.items.length === rows[i].items.length ? was : rows[i];
      return <Cards key={key} row={row} top={headH + rows[i].y} gap={gap} cols={cols} dim={dim} claim={claimFirst} nodeAt={nodeAt} markOf={markOf} onOpen={onOpen} onFocus={onFocus} />;
    };
    return (
      // (from the page's top, not from under its head: places are rounded to pixels one by one, and in two
      // steps every other row stood one off)
      <AuroraWall removeClippedSubviews style={{marginTop: -headH, height: headH + last.y + last.h}}>
        {slots.map((i, slot) => (i == null ? null : cardsOf(i, `slot-${slot}`)))}
        {titles.map(i => cardsOf(i, rows[i].key))}
      </AuroraWall>
    );
  }, [rows, later, slots, titles, headH, height, gap, cols, dim, claimFirst, nodeAt, markOf, onOpen, onFocus]);

  return (
    <ScrollView ref={list} style={styles.list} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} fadingEdgeLength={FADE} removeClippedSubviews>
      {/* (one view: in pieces, those off the screen would be taken out, and could not have the focus back) */}
      <View collapsable={false} style={{height: headH}}>
        {head}
      </View>
      {wall || empty}
      {foot ? <View collapsable={false}>{foot}</View> : null}
    </ScrollView>
  );
}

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
  placed: {position: 'absolute', left: 0, right: 0},
  dim: {opacity: 0.35},
  title: {position: 'absolute', left: 0, right: 0, height: TITLE_H, paddingTop: 10, paddingLeft: spacing.contentLeft, color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', letterSpacing: -0.3},
});
