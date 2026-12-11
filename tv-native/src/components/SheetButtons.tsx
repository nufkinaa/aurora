// The ONE button pair every sheet, gate and question on the TV uses.
//
// There were four copies of it (Overlays, ReplaceSheet, RecommendSheet,
// PersonSheet) and two more on the profile gate and Children mode, in three
// heights: the grey one carried a real 1dp border, which replaces the 3dp the
// focus ring is drawn in — so it stood 4dp shorter than the white button
// beside it and the ring painted over its own hairline; the gate's white
// button had a WHITE ring on white. One shape now:
//
//   SheetPrimary  the white key. The answer the sheet expects. Violet ring
//                 held off the fill by a gap (a white ring on white is
//                 invisible from the sofa).
//   SheetGhost    everything else: grey glass, white ring.
//   danger        a SheetGhost that ends or removes something: red-tinted
//                 fill and a red label. Never the white key — the white key
//                 is what a stray OK lands on.
//
// Both are SHEET_BTN_H tall whatever they hold (label or spinner), and a row
// of them is `sheetActions`: SHEET_BTN_GAP apart, which is the violet ring's
// own reach (7dp) plus air, so a focused white key never touches its neighbour.
import React from 'react';
import {ActivityIndicator, StyleSheet, Text, View} from 'react-native';
import Focusable from './Focusable';
import theme from '../theme';

const {colors, fontSize} = theme;

// The text button height on the TV: Btn's 46dp (40 of box + the 3dp ring
// reserve on each side).
export const SHEET_BTN_H = 46;
export const SHEET_BTN_GAP = 12;
// The danger ink and fill: one red for every "this ends / removes something".
export const DANGER_TEXT = '#ff8f8f';
export const DANGER_FILL = 'rgba(255,92,92,0.16)';
export const DANGER_EDGE = 'rgba(255,128,128,0.30)';

type BtnRef = React.Ref<unknown>;

type Common = {
  label: string;
  onPress: () => void;
  // claim focus when the sheet opens
  focus?: boolean;
  uiId?: string; // [analytics] which control this is (Focusable.uiId)
  onFocusChange?: (focused: boolean) => void;
  btnRef?: BtnRef;
};

export function SheetPrimary({
  label,
  onPress,
  focus,
  busy,
  off,
  wide,
  uiId,
  onFocusChange,
  btnRef,
}: Common & {
  // a spinner in place of the label: the press landed
  busy?: boolean;
  // nothing to send yet (no person picked): drawn grey, still focusable so
  // the remote can reach it and the sheet can say why
  off?: boolean;
  // a wider key for the one action a screen is about (the gate's Unlock)
  wide?: boolean;
}) {
  return (
    <Focusable
      ref={btnRef as never}
      round
      light={!off}
      ring="violet"
      hasTVPreferredFocus={focus}
      uiId={uiId}
      onPress={onPress}
      onFocusChange={onFocusChange}
      style={[styles.btn, styles.primary, wide && styles.wide, off && styles.primaryOff]}>
      {busy ? (
        <ActivityIndicator color={colors.bg} />
      ) : (
        <Text style={[styles.text, styles.primaryText, off && styles.primaryTextOff]} numberOfLines={1}>
          {label}
        </Text>
      )}
    </Focusable>
  );
}

export function SheetGhost({
  label,
  onPress,
  focus,
  danger,
  busy,
  uiId,
  onFocusChange,
  btnRef,
}: Common & {
  // ends or removes something (Cancel the download, End for everyone, Sign out)
  danger?: boolean;
  busy?: boolean;
}) {
  return (
    <Focusable
      ref={btnRef as never}
      round
      hasTVPreferredFocus={focus}
      uiId={uiId}
      onPress={onPress}
      onFocusChange={onFocusChange}
      style={[styles.btn, styles.ghost, danger && styles.danger]}>
      {/* the hairline as a child, NOT a border on the Focusable: a border
          there replaces the 3dp the ring is drawn in (Btn.tsx, Chip.tsx) */}
      <View pointerEvents="none" style={[styles.edge, danger && styles.dangerEdge]} />
      {busy ? (
        <ActivityIndicator color={danger ? DANGER_TEXT : colors.text} />
      ) : (
        <Text style={[styles.text, danger && styles.dangerText]} numberOfLines={1}>
          {label}
        </Text>
      )}
    </Focusable>
  );
}

// The row the pair sits in. `spread`: the white key at the left under a text
// field, the other pushed to the far right (so DOWN from the field lands on
// the white key).
export const sheetActions = StyleSheet.create({
  row: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SHEET_BTN_GAP, marginTop: theme.spacing.lg},
  spread: {justifyContent: 'space-between'},
  // in a Sheet footer: its top padding (and hairline) is the gap already
  foot: {marginTop: 0},
});

const styles = StyleSheet.create({
  // 40 of box + Focusable's 3dp ring reserve on each side = SHEET_BTN_H.
  btn: {
    height: SHEET_BTN_H,
    minWidth: 110,
    paddingHorizontal: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wide: {minWidth: 150, paddingHorizontal: 34},
  primary: {backgroundColor: colors.white},
  primaryOff: {backgroundColor: 'rgba(255,255,255,0.16)'},
  ghost: {backgroundColor: 'rgba(255,255,255,0.12)'},
  danger: {backgroundColor: DANGER_FILL},
  edge: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: theme.radius.pill,
  },
  dangerEdge: {borderColor: DANGER_EDGE},
  text: {color: colors.text, fontSize: fontSize.body, fontWeight: '700'},
  primaryText: {color: colors.bg, fontWeight: '800'},
  primaryTextOff: {color: colors.textDim},
  dangerText: {color: DANGER_TEXT},
});
