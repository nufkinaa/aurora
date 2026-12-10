// A row of TABS as words (theme.ts "Fewer boxes", the website's .season-island
// and .hh-tabs since 2026-12-11): a tab says where you are, so it is a word -
// the chosen one white with one small lit mark under it, the others quieter.
// No tray around the row and no capsule on the chosen one (a capsule is a
// chosen FILTER: ui/Buttons.tsx ChipButton). A show's seasons, the Calendar's
// Month / List and Coming up / Recently out, the Household's For you / You
// sent, the seasons of "Save episodes".
//
// Each word keeps 10 dp of room either side (its press area and the ripple's
// shape) and the row is drawn back by as much, so the first word starts on the
// page's edge. A word is 44 dp tall under a finger whatever its size.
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
  style?: StyleProp<ViewStyle>;
};

const PAD = 10;

export default function WordTabs<T extends string | number>({tabs, value, onChange, uiId, size = 16, scroll, gutter = GUTTER, trailing, style}: Props<T>) {
  const row = tabs.map(t => {
    const on = t.key === value;
    return (
      <Tap
        key={String(t.key)}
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
        <View style={[s.mark, !on && s.markOff]} pointerEvents="none" />
      </Tap>
    );
  });
  if (scroll)
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={style} contentContainerStyle={[s.row, {paddingHorizontal: Math.max(0, gutter - PAD)}]} accessibilityRole="tablist">
        {row}
      </ScrollView>
    );
  return (
    <View style={[s.row, !trailing && s.drawnBack, style]} accessibilityRole="tablist">
      {row}
    </View>
  );
}

const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 6},
  drawnBack: {marginLeft: -PAD},
  // .season-pill: 10 10 12 around the word; 40 tall on the website, 44 under a finger here
  tab: {minHeight: 44, paddingHorizontal: PAD, paddingTop: 10, paddingBottom: 12, borderRadius: 22, alignItems: 'center', justifyContent: 'center', overflow: 'hidden'},
  word: {color: TAB_WORD.rest, fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: {width: 0, height: 1}, textShadowRadius: 8},
  wordOn: {color: TAB_WORD.on},
  // the lit mark: as wide as the word (10 in from the tab's sides), 3 above its foot
  mark: {position: 'absolute', left: PAD, right: PAD, bottom: 4, height: TAB_WORD.markH, borderRadius: TAB_WORD.markH, backgroundColor: colors.accent},
  markOff: {opacity: 0},
});
