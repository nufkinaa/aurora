// Tabs are words: the one you are on is white. A row that is too long scrolls, and keeps it in view.
import React, {useCallback, useEffect, useRef} from 'react';
import {ScrollView, StyleProp, StyleSheet, Text, ViewStyle} from 'react-native';
import Tap from './Tap';
import {colors, FIXED, size, space} from '../theme';

type Word<T> = {key: T; label: string; says?: string};
type Props<T> = {words: Word<T>[]; value: T; onChange: (key: T) => void; uiId?: string; /** they lie on a title's picture */ over?: boolean; style?: StyleProp<ViewStyle>};

export default function Words<T extends string | number>({words, value, onChange, uiId, over, style}: Props<T>) {
  const row = useRef<ScrollView>(null);
  const wide = useRef(0);
  const pressed = useRef(false); // (it glides after a press only; a page opens with it in place)
  const at = useRef(new Map<T, {x: number; w: number}>()).current;
  const frame = useRef(0);
  // (a frame later: words that have just come must stand on the screen first, or there is nowhere to scroll to)
  const centre = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const p = at.get(value);
      if (p && wide.current) row.current?.scrollTo({x: Math.max(0, p.x + p.w / 2 - wide.current / 2), animated: pressed.current});
    });
  }, [at, value]);
  useEffect(centre, [centre]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return (
    <ScrollView
      ref={row}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={[s.scroller, style]}
      contentContainerStyle={s.row}
      onLayout={e => {
        wide.current = e.nativeEvent.layout.width;
        centre();
      }}
      onContentSizeChange={centre}
      accessibilityRole="tablist"
      keyboardShouldPersistTaps="handled">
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
            onPress={() => {
              pressed.current = true;
              onChange(w.key);
            }}
            onLayout={e => {
              at.set(w.key, {x: e.nativeEvent.layout.x, w: e.nativeEvent.layout.width});
              if (on) centre();
            }}
            style={s.tab}>
            <Text style={[s.word, over && s.over, on && s.on]} maxFontSizeMultiplier={FIXED}>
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
  // (the hair at the end: a width that is rounded down would break the last word off)
  word: {color: colors.textFaint, fontSize: 16.8, lineHeight: 24, fontWeight: '600', paddingEnd: 1},
  over: {color: colors.onPicture, textShadowColor: 'rgba(0,0,0,0.7)', textShadowRadius: 10},
  on: {color: colors.primary, fontWeight: '700'},
});
