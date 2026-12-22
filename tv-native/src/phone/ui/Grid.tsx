// Posters that fill the page: three beside each other on a phone, more on a wider window. What stands
// above and under them scrolls along. Made for a library of many thousands: only the rows near the
// screen exist, and a row whose posters are the same is not drawn again.
import React, {memo, useCallback, useMemo, useState} from 'react';
import {FlatList, FlatListProps, StyleSheet, View, useWindowDimensions} from 'react-native';
import Bone from './Bone';
import Card from './Card';
import {useDockSpace} from './Dock';
import {HeroItem} from '../../api';
import {LISTS} from '../lowEnd';
import {space} from '../theme';

const gapOf = (window: number) => (window <= 760 ? {across: space.gap, down: space.gap} : {across: 18, down: 26});
export const gridColumns = (window: number) => {
  if (window <= 760) return 3;
  const {across} = gapOf(window);
  return Math.max(3, Math.floor((window - space.page * 2 + across) / ((window <= 1000 ? 146 : 168) + across)));
};
/** How wide a card of the grid is, and how far they stand apart. */
export const gridOf = (window: number) => {
  const cols = gridColumns(window);
  const gap = gapOf(window);
  return {cols, gap, card: Math.floor((window - space.page * 2 - gap.across * (cols - 1)) / cols)};
};

/** Titles under a heading of their own. */
export type Group = {
  key: string;
  items: HeroItem[];
  head?: React.ReactElement | null;
  /** one under the other, drawn like this, instead of posters */
  line?: (i: HeroItem) => React.ReactElement;
  /** over and done with: quieter */
  quiet?: boolean;
};
type Row = {key: string; head?: React.ReactElement; cards?: HeroItem[]; line?: React.ReactElement; quiet?: boolean};

type Props = {
  items?: HeroItem[];
  /** more than one lot of titles in one page */
  groups?: Group[];
  onPress: (i: HeroItem) => void;
  onMenu?: (i: HeroItem) => void;
  /** the line under each name; without it posters have no words */
  words?: (i: HeroItem) => string | null;
  /** and a "…" beside it */
  more?: boolean;
  /** choosing several: whether this one is chosen */
  picked?: (i: HeroItem) => boolean;
  /** it answers what was asked before; the next answer is on its way */
  dim?: boolean;
  header?: React.ReactElement | null;
  footer?: React.ReactElement | null;
  empty?: React.ReactElement | null;
  onEndReached?: () => void;
  refreshControl?: FlatListProps<Row>['refreshControl'];
  listRef?: React.Ref<GridList>;
  onScroll?: FlatListProps<Row>['onScroll'];
  /** room at its foot, when it is not the dock's */
  bottom?: number;
};
export type GridList = FlatList<Row>;

export default function Grid({items, groups, onPress, onMenu, words, more, picked, dim, header, footer, empty, onEndReached, refreshControl, listRef, onScroll, bottom}: Props) {
  const {width} = useWindowDimensions();
  const {cols, gap, card} = gridOf(width);
  const dock = useDockSpace();
  const [headH, setHeadH] = useState(0);
  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const g of groups || [{key: 'all', items: items || []} as Group]) {
      if (g.head) out.push({key: `${g.key}-head`, head: g.head});
      if (g.line) for (const [n, i] of g.items.entries()) out.push({key: `${g.key}-${n}`, line: g.line(i)});
      else for (let n = 0; n < g.items.length; n += cols) out.push({key: `${g.key}-${n}`, cards: g.items.slice(n, n + cols), quiet: g.quiet});
    }
    return out;
  }, [items, groups, cols]);
  const down = words ? gap.down + 8 : gap.down;
  const render = useCallback(
    ({item: r}: {item: Row}) =>
      r.head || r.line || (
        <View style={[s.row, {gap: gap.across, marginBottom: down}, dim ? s.dim : r.quiet && s.quiet]}>
          {r.cards!.map((i, n) => (
            <Card key={n} item={i} width={card} words={words && words(i)} more={more} picked={picked && picked(i)} onPress={onPress} onMenu={onMenu} />
          ))}
        </View>
      ),
    [card, gap.across, down, dim, words, more, picked, onPress, onMenu],
  );
  // (posters alone are all of one height: the list knows where every row is without drawing it)
  const length = Math.round(card * 1.5) + down;
  const known = !words && !groups;
  const at = useCallback((_: unknown, index: number) => ({length, offset: headH + length * index, index}), [length, headH]);
  return (
    <FlatList
      ref={listRef}
      data={rows}
      keyExtractor={r => r.key}
      renderItem={render}
      getItemLayout={known ? at : undefined}
      contentContainerStyle={{paddingBottom: bottom ?? dock}}
      ListHeaderComponent={header ? <View onLayout={e => setHeadH(e.nativeEvent.layout.height)}>{header}</View> : null}
      ListFooterComponent={footer}
      ListEmptyComponent={empty}
      onEndReached={onEndReached}
      onEndReachedThreshold={1.2}
      initialNumToRender={LISTS.gridRows}
      maxToRenderPerBatch={3}
      updateCellsBatchingPeriod={30}
      windowSize={LISTS.gridWindow}
      removeClippedSubviews
      refreshControl={refreshControl}
      onScroll={onScroll}
      scrollEventThrottle={32}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    />
  );
}

/** Posters that are on their way. */
export const BoneGrid = memo(function BoneGrid({rows = 4}: {rows?: number}) {
  const {width} = useWindowDimensions();
  const {cols, gap, card} = gridOf(width);
  return (
    <View importantForAccessibility="no-hide-descendants">
      {Array.from({length: rows}, (_, r) => (
        <View key={r} style={[s.row, {gap: gap.across, marginBottom: gap.down}]}>
          {Array.from({length: cols}, (_c, c) => (
            <Bone key={c} w={card} h={Math.round(card * 1.5)} />
          ))}
        </View>
      ))}
    </View>
  );
});

const s = StyleSheet.create({
  row: {flexDirection: 'row', paddingHorizontal: space.page},
  dim: {opacity: 0.34},
  quiet: {opacity: 0.72},
});
