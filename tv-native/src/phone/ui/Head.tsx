// What a page is called, under the bar: big, with a line under it when there is something to say.
import React from 'react';
import {StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import Tap from './Tap';
import {useBarBottom} from './Top';
import {colors, FIXED, space, type} from '../theme';

/** The page beside this one: its name in quiet ink, after or before the title. */
type Beside = {title: string; first?: boolean; uiId?: string; onPress: () => void};
type Props = {title: string; sub?: string | null; beside?: Beside; /** at the end of the title's line */ right?: React.ReactNode; children?: React.ReactNode};

export default function Head({title, sub, beside, right, children}: Props) {
  const {width, fontScale} = useWindowDimensions();
  // (in large letters, or on a very narrow screen, what stands beside the title goes under it when both do
  // not fit: "Downloads" would break in two)
  const under = (fontScale > 1.1 || width < 360) && !!right && !beside;
  const other = beside ? (
    <Tap uiId={beside.uiId} accessibilityRole="link" accessibilityLabel={beside.title} onPress={beside.onPress}>
      <Text style={[type.page, s.other]} maxFontSizeMultiplier={FIXED} numberOfLines={1}>
        {beside.title}
      </Text>
    </Tap>
  ) : null;
  return (
    <View style={[s.head, {paddingTop: useBarBottom() + 8}]}>
      <View style={[s.line, under && s.wrap]}>
        {beside?.first ? other : null}
        <Text style={[type.page, beside ? s.own : under ? s.whole : s.title]} accessibilityRole="header" maxFontSizeMultiplier={beside && FIXED}>
          {title}
        </Text>
        {beside && !beside.first ? other : null}
        {beside ? <View style={s.title} /> : null}
        {right}
      </View>
      {sub ? <Text style={[type.body, s.sub]}>{sub}</Text> : null}
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  head: {paddingHorizontal: space.page, paddingBottom: 14},
  line: {flexDirection: 'row', alignItems: 'center', gap: 14},
  wrap: {flexWrap: 'wrap', rowGap: 6},
  title: {flex: 1},
  // (no flexShrink: with both the layout takes its width as nothing, and the button always "fits" beside it)
  whole: {flexGrow: 1},
  own: {marginRight: 6},
  other: {color: colors.textFaint, marginRight: 6},
  sub: {marginTop: 6},
});
