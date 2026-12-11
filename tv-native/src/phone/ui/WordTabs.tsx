// A row of TABS as words (theme.ts "Fewer boxes", the website's .season-island
// and .hh-tabs since 2026-12-11): a tab says where you are, so it is a word -
// the chosen one white with one small lit mark under it, the others quieter.
// No tray around the row and no capsule on the chosen one (a capsule is a
// chosen FILTER: ui/Buttons.tsx ChipButton). A show's seasons, the Calendar's
// Month / List and Coming up / Recently out, the Household's For you / You
// sent, the seasons of "Save episodes".
//
// Each word keeps 14 dp of room either side (its press area and the ripple's
// shape; no gap between words, so no dead strip between two of them) and the
// row is drawn back by as much, so the first word starts on the page's edge,
// under the title. A word is 44 dp tall under a finger whatever its size.
// The mark is as wide as the word and sits on the row's foot; with `rail` the
// row stands on one hairline (a show's seasons: their floor, and the tie to the
// episodes under them) - the tab bar's mark is a short dash on purpose: one is
// where you are in the app, the other where you are in the page.
// The mark is its own layer whose opacity changes: a tab never changes its own
// style (an item that went from lit to plain lost its word under Fabric - the
// tab bar's note, Pixel 9 emulator 2026-10-28).
import React from 'react';
import {ScrollView, StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import Tap from './Tap';
import {colors, GUTTER, TAB_WORD} from '../theme';

export type WordTab<T> = {
  key: T;
  label: string;
  /** a small count or note after the word, in its own colour (Save episodes' "· 3" in the mint) */
  note?: string;
  noteColor?: string;
  /** what a screen reader says, when it is more than the label */
  a11yLabel?: string;
};

type Props<T> = {
  tabs: WordTab<T>[];
  value: T;
  onChange: (key: T) => void;
  /** [analytics] the control's id (Tap.uiId), one for the row */
  uiId?: string;
  /** the words' size: 16 (a show's seasons) or 15.2 (a page's switch) */
  size?: number;
  /** the row scrolls sideways (a show with many seasons); `gutter`: the page's side room, kept inside the scroll */
  scroll?: boolean;
  gutter?: number;
  /** on the right of a page's title (Month · List): the row is not drawn back */
  trailing?: boolean;
  /** the row stands on a hairline across its width (a show's seasons) */
  rail?: boolean;
  style?: StyleProp<ViewStyle>;
};

const PAD = 14;

export default function WordTabs<T extends string | number>({tabs, value, onChange, uiId, size = 16, scroll, gutter = GUTTER, trailing, rail, style}: Props<T>) {
  const row = tabs.map(t => {
    const on = t.key === value;
    return (
      // (the mark stands beside the word's press area, not inside it: the press area clips its ripple
      // to its round shape, which would cut the mark's glow)
      <View key={String(t.key)}>
      <Tap
        uiId={uiId}
        flat
        hitSlop={{top: 4, bottom: 4, left: 0, right: 0}}
        onPress={() => onChange(t.key)}
        accessibilityRole="tab"
        accessibilityState={{selected: on}}
        accessibilityLabel={t.a11yLabel || t.label}
        style={s.tab}>
        <Text style={[s.word, {fontSize: size}, on && s.wordOn]} numberOfLines={1} maxFontSizeMultiplier={1.5}>
          {t.label}
          {t.note ? <Text style={t.noteColor ? {color: t.noteColor} : null}>{t.note}</Text> : null}
        </Text>
      </Tap>
      <View style={[s.mark, !on && s.markOff]} pointerEvents="none" />
      </View>
    );
  });
  if (scroll)
    return (
      <View style={style}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.scroller} contentContainerStyle={[s.row, {paddingHorizontal: Math.max(0, gutter - PAD)}]} accessibilityRole="tablist">
          {row}
        </ScrollView>
        {rail ? <View style={[s.rail, {left: gutter, right: gutter}]} pointerEvents="none" /> : null}
      </View>
    );
  return (
    <View style={[s.row, !trailing && s.drawnBack, style]} accessibilityRole="tablist">
      {row}
    </View>
  );
}

const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center'},
  scroller: {flexGrow: 0},
  drawnBack: {marginLeft: -PAD},
  // the hairline the words stand on: under the marks (it is drawn first; the lit mark covers it)
  rail: {position: 'absolute', bottom: 1, height: 1, backgroundColor: TAB_WORD.rail, zIndex: -1},
  // .season-pill: 12 14 14 around the word - 44 tall under a finger
  tab: {minHeight: 44, paddingHorizontal: PAD, paddingTop: 12, paddingBottom: 14, borderRadius: 22, alignItems: 'center', justifyContent: 'center', overflow: 'hidden'},
  word: {color: TAB_WORD.rest, fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: {width: 0, height: 1}, textShadowRadius: 8},
  wordOn: {color: TAB_WORD.on},
  // the lit mark: as wide as the word (14 in from the tab's sides), on the tab's foot, with its glow
  mark: {position: 'absolute', left: PAD, right: PAD, bottom: 0, height: TAB_WORD.markH, borderRadius: TAB_WORD.markH, backgroundColor: colors.accent, boxShadow: TAB_WORD.glow},
  markOff: {opacity: 0},
});
