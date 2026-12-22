// A row of plain words to choose one from: the parts of a page, a list's genres, the seasons of a show.
// The chosen one is bright; the focused one white, as every button.
import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import Focusable from './Focusable';
import theme from '../theme';

const {colors} = theme;

export type Word = {id: string; label: string; count?: number};

export default function Words({
  words,
  on,
  onPick,
  pickOnFocus,
  claimFocus,
  edgeLeft = true,
  inset = 0,
  uiId,
  chosenRef,
  onFocusChange,
}: {
  words: Word[];
  on: string;
  onPick: (id: string) => void;
  // Resting on a word chooses it (for parts of a page that are there already, never for a search).
  pickOnFocus?: boolean;
  claimFocus?: boolean;
  // LEFT from the first one opens the rail.
  edgeLeft?: boolean;
  // Where the first word stands from the left of the screen.
  inset?: number;
  uiId?: string; // [analytics]
  // The chosen word's node (UP from a grid goes there).
  chosenRef?: React.Ref<unknown>;
  onFocusChange?: (focused: boolean) => void;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.row, {paddingLeft: inset - PAD, paddingRight: theme.spacing.pageX}]} style={styles.scroll}>
      {words.map((w, i) => {
        const chosen = w.id === on;
        return (
          <Focusable
            key={w.id}
            ref={chosen ? (chosenRef as never) : undefined}
            noScale
            edgeLeft={edgeLeft && i === 0}
            hasTVPreferredFocus={claimFocus && chosen}
            uiId={uiId}
            accessibilityLabel={chosen ? `${w.label}, chosen` : w.label}
            onFocusChange={f => {
              onFocusChange?.(f);
              if (f && pickOnFocus && !chosen) onPick(w.id);
            }}
            onPress={() => !chosen && onPick(w.id)}
            style={styles.word}
            invert={ink => (
              <View style={styles.in}>
                <Text style={[styles.text, chosen && styles.chosen, {color: ink === colors.bg || chosen ? ink : colors.textDim}]}>{w.label}</Text>
                {w.count ? <Text style={[styles.count, {color: ink === colors.bg ? '#4b4960' : colors.textFaint}]}>{w.count}</Text> : null}
              </View>
            )}
          />
        );
      })}
    </ScrollView>
  );
}

const PAD = 13; // (what a word's white reaches past it, its border included)
const styles = StyleSheet.create({
  scroll: {flexGrow: 0},
  row: {alignItems: 'center', gap: 2, paddingVertical: 3},
  word: {minHeight: 42, justifyContent: 'center', paddingHorizontal: PAD - theme.focus.borderWidth, borderRadius: 13},
  in: {flexDirection: 'row', alignItems: 'baseline', gap: 6},
  text: {fontSize: 17, lineHeight: 23, fontWeight: '600'},
  chosen: {fontWeight: '700'},
  count: {fontSize: 14, lineHeight: 19, fontWeight: '600'},
});
