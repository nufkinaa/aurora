// Tabs are words: the one you are on is white. A row that is too long scrolls.
import React from 'react';
import {ScrollView, StyleProp, StyleSheet, Text, ViewStyle} from 'react-native';
import Tap from './Tap';
import {colors, FIXED, size, space} from '../theme';

type Word<T> = {key: T; label: string; says?: string};
type Props<T> = {words: Word<T>[]; value: T; onChange: (key: T) => void; uiId?: string; style?: StyleProp<ViewStyle>};

export default function Words<T extends string | number>({words, value, onChange, uiId, style}: Props<T>) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[s.scroller, style]} contentContainerStyle={s.row} accessibilityRole="tablist" keyboardShouldPersistTaps="handled">
      {words.map(w => {
        const on = w.key === value;
        return (
          <Tap
            key={String(w.key)}
            uiId={uiId}
            hitSlop={SLOP}
            accessibilityRole="tab"
            accessibilityState={{selected: on}}
            accessibilityLabel={w.says || w.label}
            onPress={() => onChange(w.key)}
            style={s.tab}>
            <Text style={[s.word, on && s.on]} maxFontSizeMultiplier={FIXED}>
              {w.label}
            </Text>
          </Tap>
        );
      })}
    </ScrollView>
  );
}

const SLOP = {left: 13, right: 13, top: 2, bottom: 2};
const s = StyleSheet.create({
  scroller: {flexGrow: 0},
  row: {gap: 26, paddingHorizontal: space.page, alignItems: 'center'},
  tab: {minHeight: size.tap, justifyContent: 'center'},
  word: {color: colors.textFaint, fontSize: 16.8, lineHeight: 24, fontWeight: '600'},
  on: {color: colors.primary, fontWeight: '700'},
});
