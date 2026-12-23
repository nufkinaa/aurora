// A wall of posters, as long as it has to be: the page's head scrolls away with it, and only the rows
// near the focus exist. The row that is left behind becomes the next one ahead: its cards get new titles,
// none is made while a key is held (a FlatList made and dropped seven a row, and dropped frames with them).
// The keys of its cells are their PLACES: another genre hands the cards on screen new titles instead of
// building new cards, and the focus stays where it is.
import React, {useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import Card, {CARD_H, CARD_W} from './Card';
import Skeleton from './Skeleton';
import type {HeroItem} from '../api';
import {artForget, artIdle, limits} from '../artPrefetch';
import {prefetchable} from '../cardArt';
import {atRightEdge, focusJustMoved, pressMovedFocus, railOpen, useListClaim, useTVKeys} from '../focus';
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
const NEAR_END = 3;

export type GridHandle = {
  /** The first row and its first card. */
  top: () => void;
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
  const first = rows.find(r => r.items.length);
  // The first row and the whole head go on the screen together: then the row brings the page's name back.
  const headToo = !!first && headH + first.y + CARD_H + REST <= height;
  const {nodeAt, at, top} = useListFocus(first?.items.length ?? 0, () => list.current?.scrollTo({y: 0, animated: false}));
  useImperativeHandle(ref, () => ({top}), [top]);

  const now = useRef({rows, items, onEnd});
  now.current = {rows, items, onEnd};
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
  const last = rows[rows.length - 1];

  const onFocus = useCallback(
    (item: HeroItem, index: number) => {
      at.current = index;
      cardFocused();
      warmItem(item, pageOf);
      const r = rowOf(now.current.rows, index);
      setRow(r);
      if (headToo && index < cols) list.current?.scrollTo({y: 0, animated: true});
      // the pictures below what is mounted, once the remote rests
      artIdle('grid', () => {
        const next = now.current.rows[rowsRound(now.current.rows.length, r, kept, kept).to];
        return next ? now.current.items.slice(next.from, next.from + limits().gridRows * cols).map(i => prefetchable(i)) : [];
      });
      if (index >= now.current.items.length - cols * NEAR_END) now.current.onEnd?.();
    },
    [at, cols, kept, headToo],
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
  const cardsOf = (i: number, key: string) => (
    <Cards key={key} row={rows[i]} top={headH + rows[i].y} gap={gap} cols={cols} dim={dim} claim={claimFirst} nodeAt={nodeAt} markOf={markOf} onOpen={onOpen} onFocus={onFocus} />
  );

  return (
    <ScrollView ref={list} style={styles.list} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} fadingEdgeLength={FADE} removeClippedSubviews>
      {/* (one view: in pieces, those off the screen would be taken out, and could not have the focus back) */}
      <View collapsable={false} style={{height: headH}}>
        {head}
      </View>
      {/* (from the page's top, not from under its head: places are rounded to pixels one by one, and in two
          steps every other row stood one off) */}
      {last ? (
        <AuroraWall removeClippedSubviews style={{marginTop: -headH, height: headH + last.y + last.h}}>
          {slots.map((i, slot) => (i == null ? null : cardsOf(i, `slot-${slot}`)))}
          {titles.map(i => cardsOf(i, rows[i].key))}
        </AuroraWall>
      ) : (
        empty
      )}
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
