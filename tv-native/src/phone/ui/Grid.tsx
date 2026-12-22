// Posters that fill the page: three beside each other on a phone, more on a wider window. What stands
// above and under them scrolls along.
import React, {useCallback} from 'react';
import {FlatList, FlatListProps, StyleSheet, useWindowDimensions} from 'react-native';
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

type Props = {
  items: HeroItem[];
  onPress: (i: HeroItem) => void;
  onMenu?: (i: HeroItem) => void;
  tick?: boolean;
  /** the line under each name; without it posters have no words */
  words?: (i: HeroItem) => string | null;
  header?: React.ReactElement | null;
  footer?: React.ReactElement | null;
  empty?: React.ReactElement | null;
  onEndReached?: () => void;
  refreshControl?: FlatListProps<HeroItem>['refreshControl'];
  listRef?: React.Ref<FlatList<HeroItem>>;
  onScroll?: FlatListProps<HeroItem>['onScroll'];
  /** room at its foot, when it is not the dock's */
  bottom?: number;
};

export default function Grid({items, onPress, onMenu, tick, words, header, footer, empty, onEndReached, refreshControl, listRef, onScroll, bottom}: Props) {
  const {width} = useWindowDimensions();
  const {cols, gap, card} = gridOf(width);
  const dock = useDockSpace();
  const render = useCallback(
    ({item}: {item: HeroItem}) => <Card item={item} width={card} tick={tick} words={words && words(item)} onPress={onPress} onMenu={onMenu} />,
    [card, tick, words, onPress, onMenu],
  );
  return (
    <FlatList
      ref={listRef}
      key={`cols-${cols}`}
      data={items}
      numColumns={cols}
      keyExtractor={(i, n) => `${i.id || i.imdbId || i.title}-${n}`}
      renderItem={render}
      columnWrapperStyle={[s.row, {gap: gap.across, marginBottom: words ? gap.down + 8 : gap.down}]}
      contentContainerStyle={{paddingBottom: bottom ?? dock}}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
      ListEmptyComponent={empty}
      onEndReached={onEndReached}
      onEndReachedThreshold={1.2}
      initialNumToRender={cols * LISTS.gridRows}
      maxToRenderPerBatch={cols * 2}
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

const s = StyleSheet.create({row: {paddingHorizontal: space.page}});
