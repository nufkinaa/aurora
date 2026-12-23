// A row of titles that runs to both sides of the screen.
import React, {memo, useCallback, useRef} from 'react';
import {FlatList, ListRenderItemInfo, StyleSheet, Text, View, ViewToken, useWindowDimensions} from 'react-native';
import Card, {cardWidth} from './Card';
import Tap from './Tap';
import {HeroItem} from '../../api';
import {itemKey} from '../../homeMerge';
import {LISTS} from '../lowEnd';
import {colors, space, type} from '../theme';

type Props = {
  title: string;
  /** stands in the title's place: somebody's face and name */
  heading?: React.ReactElement;
  items: HeroItem[];
  wide?: boolean;
  /** what somebody is in the middle of (wide): each says where they are, and until when it runs */
  going?: boolean;
  /** the line under each poster's name; without it posters have no words */
  words?: (i: HeroItem) => string | null;
  onPress: (i: HeroItem) => void;
  onMenu?: (i: HeroItem) => void;
  /** how far along each row the viewer sees, by `id` */
  seen?: Map<string, number>;
  id?: string;
  /** there is more than the row shows */
  onAll?: () => void;
  uiIdAll?: string;
};

function Shelf({title, heading, items, going, wide = going, words, onPress, onMenu, seen, id, onAll, uiIdAll}: Props) {
  const {width} = useWindowDimensions();
  const w = cardWidth(width, wide);
  const render = useCallback(
    ({item}: ListRenderItemInfo<HeroItem>) => <Card item={item} width={w} wide={wide} going={going} words={words && words(item)} onPress={onPress} onMenu={onMenu} />,
    [w, wide, going, words, onPress, onMenu],
  );
  const onCards = useRef(({viewableItems}: {viewableItems: ViewToken<HeroItem>[]}) => {
    if (id) seen?.set(id, Math.max(0, ...viewableItems.map(v => (v.index ?? -1) + 1)));
  }).current;
  return (
    <View style={s.row}>
      <View style={s.head}>
        {heading || (
          <Text style={[type.row, s.title]} accessibilityRole="header">
            {title}
          </Text>
        )}
        {onAll ? (
          <Tap uiId={uiIdAll} flat hitSlop={12} onPress={onAll} accessibilityRole="button" accessibilityLabel={`See all, ${title}`} style={s.all}>
            <Text style={[type.buttonSmall, s.allWord]}>See all</Text>
          </Tap>
        ) : null}
      </View>
      <FlatList
        horizontal
        data={items}
        renderItem={render}
        keyExtractor={(i, n) => itemKey(i) || String(n)}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.cards}
        ItemSeparatorComponent={Gap}
        initialNumToRender={LISTS.shelfInitial}
        maxToRenderPerBatch={4}
        windowSize={LISTS.shelfWindow}
        getItemLayout={(_, i) => ({length: w + space.gap, offset: space.page + i * (w + space.gap), index: i})}
        onViewableItemsChanged={onCards}
        viewabilityConfig={SEEN}
        overScrollMode="never"
      />
    </View>
  );
}
export default memo(Shelf);

const SEEN = {itemVisiblePercentThreshold: 5};
const Gap = () => <View style={s.gap} />;

const s = StyleSheet.create({
  row: {marginBottom: space.row},
  head: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.page, marginBottom: 6},
  title: {flexShrink: 1},
  all: {marginLeft: 14, borderRadius: 8},
  allWord: {color: colors.textFaint},
  cards: {paddingHorizontal: space.page, paddingTop: 6, paddingBottom: 16},
  gap: {width: space.gap},
});
