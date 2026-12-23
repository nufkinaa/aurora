// A row of plain words to choose one from: the parts of a page, a list's genres, the seasons of a show.
// The chosen one is bright; the focused one white, as every button. Focus comes in at the chosen word, and
// at the ends of the row a press goes nowhere.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import Focusable from './Focusable';
import {useSteady} from '../steady';
import theme from '../theme';

const {colors} = theme;

export type Word = {id: string; label: string; count?: number};
type Box = {x: number; width: number};

// (its page is drawn again with every answer that comes: only the words that change go along)
const One = React.memo(function One({
  id,
  label,
  count,
  chosen,
  claim,
  edgeLeft,
  uiId,
  onBox,
  onChosen,
  onFocus,
  onPress,
}: Word & {
  chosen: boolean;
  claim: boolean;
  edgeLeft: boolean;
  uiId?: string;
  onBox: (id: string, box: Box) => void;
  onChosen: (node: unknown) => void;
  onFocus: (id: string, focused: boolean) => void;
  onPress: (id: string) => void;
}) {
  return (
    <View onLayout={e => onBox(id, e.nativeEvent.layout)}>
      <Focusable
        ref={chosen ? (onChosen as never) : undefined}
        noScale
        edgeLeft={edgeLeft}
        hasTVPreferredFocus={claim}
        uiId={uiId}
        accessibilityLabel={chosen ? `${label}, chosen` : label}
        onFocusChange={f => onFocus(id, f)}
        onPress={() => onPress(id)}
        style={styles.word}
        invert={ink => (
          <View style={styles.in}>
            <Text style={[styles.text, chosen && styles.chosen, {color: ink === colors.bg || chosen ? ink : colors.textDim}]}>{label}</Text>
            {count ? <Text style={[styles.count, {color: ink === colors.bg ? '#4b4960' : colors.textFaint}]}>{count}</Text> : null}
          </View>
        )}
      />
    </View>
  );
});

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
  const boxes = useRef(new Map<string, Box>()).current;
  const width = useRef(0);
  const held = useRef(false);
  const first = useRef(on).current; // the focus is asked for once: another word chosen since is one it went to by itself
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
  const hears = useSteady({
    onBox: (id: string, box: Box) => {
      boxes.set(id, box);
      if (id === on) show();
    },
    onFocus: (id: string, f: boolean) => {
      held.current = f;
      onFocusChange?.(f);
      if (f && pickOnFocus && id !== on) onPick(id);
    },
    onPress: (id: string) => {
      if (id !== on) onPick(id);
    },
  });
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
        {words.map((w, i) => (
          <One key={w.id} id={w.id} label={w.label} count={w.count} chosen={w.id === on} claim={!!claimFocus && w.id === first} edgeLeft={edgeLeft && i === 0} uiId={uiId} onChosen={setChosenNode} {...hears} />
        ))}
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
