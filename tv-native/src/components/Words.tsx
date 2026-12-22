// A row of plain words to choose one from: the parts of a page, a list's genres, the seasons of a show.
// The chosen one is bright; the focused one white, as every button. Focus comes in at the chosen word, and
// at the ends of the row a press goes nowhere.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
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
  onFocusChange?: (focused: boolean) => void;
}) {
  // The words end a little before the first one's place: they never slide over the rail.
  const cut = Math.max(0, inset - PAD - BEFORE);
  const row = useRef<ScrollView | null>(null);
  const boxes = useRef(new Map<string, {x: number; width: number}>()).current;
  const width = useRef(0);
  const held = useRef(false);
  // The start fades only when words are gone there: the first word is never dimmed.
  const [moved, setMoved] = useState(false);
  // The chosen word is in view before anybody goes there (season 20 of 23).
  const show = useCallback(() => {
    const box = boxes.get(on);
    if (!box || !width.current || held.current) return;
    row.current?.scrollTo({x: box.x + box.width > width.current - FADE ? box.x - FADE - ONE_BEFORE : 0, animated: false});
  }, [boxes, on]);
  useEffect(show, [show]);
  const [chosenNode, setChosenNode] = useState<unknown>(null);
  const comesTo = useMemo(() => (chosenNode ? [chosenNode as never] : []), [chosenNode]);
  return (
    <TVFocusGuideView trapFocusRight trapFocusLeft={!edgeLeft} destinations={comesTo} style={styles.scroll}>
      <ScrollView
        ref={row}
        horizontal
        showsHorizontalScrollIndicator={false}
        fadingEdgeLength={{start: moved ? FADE : 0, end: FADE}}
        onScroll={e => setMoved(e.nativeEvent.contentOffset.x > 1)}
        scrollEventThrottle={16}
        onLayout={e => {
          width.current = e.nativeEvent.layout.width;
          show();
        }}
        onContentSizeChange={show}
        contentContainerStyle={[styles.row, {paddingLeft: inset - PAD - cut, paddingRight: theme.spacing.pageX}]}
        style={[styles.scroll, {marginLeft: cut}]}>
        {words.map((w, i) => {
          const chosen = w.id === on;
          return (
            <View
              key={w.id}
              onLayout={e => {
                boxes.set(w.id, e.nativeEvent.layout);
                if (chosen) show();
              }}>
              <Focusable
                ref={chosen ? (setChosenNode as never) : undefined}
                noScale
                edgeLeft={edgeLeft && i === 0}
                hasTVPreferredFocus={claimFocus && chosen}
                uiId={uiId}
                accessibilityLabel={chosen ? `${w.label}, chosen` : w.label}
                onFocusChange={f => {
                  held.current = f;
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
            </View>
          );
        })}
      </ScrollView>
    </TVFocusGuideView>
  );
}

const PAD = 13; // (what a word's white reaches past it, its border included)
const BEFORE = 7; // the row's own room before that
const FADE = 36; // how far the words fade out where there are more; one with the focus stands clear of it
const ONE_BEFORE = 90; // about one word, so that it is seen that there are more before it
const styles = StyleSheet.create({
  scroll: {flexGrow: 0},
  row: {alignItems: 'center', gap: 2, paddingVertical: 3},
  word: {minHeight: 42, justifyContent: 'center', paddingHorizontal: PAD - theme.focus.borderWidth, borderRadius: 13},
  in: {flexDirection: 'row', alignItems: 'baseline', gap: 6},
  text: {fontSize: 17, lineHeight: 23, fontWeight: '600'},
  chosen: {fontWeight: '700'},
  count: {fontSize: 14, lineHeight: 19, fontWeight: '600'},
});
