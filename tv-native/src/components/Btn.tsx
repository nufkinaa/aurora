// `.btn` and `.btn-primary` (components.css:108-152), the two button shapes the
// whole app uses.
//
// THE TV'S TEXT-BUTTON SCALE (settled on the Mi TV, 2026-12-11):
//   46dp  the button. 9 + 22 (the label's line) + 9, plus the 3dp ring reserve
//         on each side. Sheets, questions and gates use the same height
//         (SheetButtons.tsx SHEET_BTN_H) so two buttons side by side never
//         differ.
//   39dp  `small`: 7 + 19 + 7 + the reserve. For a button INSIDE a row or a
//         card (a calendar entry's Play, the filter panel's Surprise me), and
//         never beside a 46dp one in the same row.
// `primary` is the white key — the one answer a view expects (Play, Stream,
// Find me something, a sheet's main answer). One per view. It takes the violet
// ring held off the fill; every other button takes the white ring.
import React, {useState} from 'react';
import {View, Text, StyleSheet} from 'react-native';
import Svg, {Defs, LinearGradient, Rect, Stop} from 'react-native-svg';
import Focusable from './Focusable';
import {trail} from '../trail'; // [report trail]
import Icon, {IconName} from './Icon';
import theme from '../theme';

const {colors, radius} = theme;

export default function Btn({
  label,
  icon,
  glyph,
  leading,
  primary,
  small,
  dim,
  hasTVPreferredFocus,
  edgeLeft,
  onPress,
  onFocusChange,
  uiId,
  ref,
}: {
  uiId?: string; // [analytics] which control this is (Focusable.uiId)
  label: string;
  icon?: IconName;
  // An emoji drawn as its own flex child, which is how the site writes the two
  // buttons that have one (`browse.js:531` — `🎲 <span>Surprise me</span>`), so
  // it takes the 10dp gap rather than a text space.
  glyph?: string;
  // Anything drawn where the icon goes. The load-more button's `.mini-spinner`
  // is the case: `browse.js:396-398` swaps the button's CHILDREN and never the
  // button, so the focus you pressed it with survives paging.
  leading?: React.ReactNode;
  // `.btn-primary` — the white key (see the scale above). The violet ring
  // belongs to white fills only.
  primary?: boolean;
  // `.btn.small` (components.css:229-230): 39dp.
  small?: boolean;
  // `.load-more.busy` (screens.css:1249-1251) — still focusable, reads as busy.
  dim?: boolean;
  hasTVPreferredFocus?: boolean;
  edgeLeft?: boolean;
  onPress: () => void;
  onFocusChange?: (focused: boolean) => void;
  ref?: React.Ref<unknown>;
}) {
  // The rest-state hairline is `box-shadow: inset 0 0 0 1px rgba(255,255,255,.07)`
  // and `:focus` replaces the box-shadow WHOLESALE (components.css:117, :132-134),
  // so the hairline goes while the ring is up. Transcribed literally. A handful of
  // buttons hold focus state; the no-re-render rule is about the ninety cards.
  const [focused, setFocused] = useState(false);
  return (
    <Focusable
      round
      ref={ref as never}
      light={primary}
      ring={primary ? 'violet' : 'white'}
      hasTVPreferredFocus={hasTVPreferredFocus}
      edgeLeft={edgeLeft}
      uiId={uiId}
      onFocusChange={f => {
        setFocused(f);
        onFocusChange?.(f);
      }}
      // (an untagged button is named in a report's trail by its label)
      onPress={uiId ? onPress : () => {
        trail('tap', {r: 'button', l: label.slice(0, 40)}); // [report trail]
        onPress();
      }}
      style={[styles.btn, small && styles.small, primary ? styles.primary : styles.surface]}>
      {primary ? (
        // "Soft top-light: reads as a physical white key, not a flat fill"
        // (components.css:143) — #ffffff → #eceef7, top to bottom.
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <LinearGradient id="btnKey" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#ffffff" />
              <Stop offset="1" stopColor="#eceef7" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" rx={999} fill="url(#btnKey)" />
        </Svg>
      ) : null}
      {!primary && !focused ? <View style={styles.hairline} pointerEvents="none" /> : null}
      {leading}
      {icon ? (
        <Icon name={icon} size={18} color={primary ? colors.bg : colors.text} />
      ) : null}
      {/* The glyph takes the label's colour — on a primary (white) button that
          is the dark one, or a ⚠ vanished white-on-white (Mi TV, 2026-10-06). */}
      {glyph ? (
        <Text style={[styles.label, small && styles.labelSmall, primary && styles.labelPrimary]}>{glyph}</Text>
      ) : null}
      <Text
        style={[
          styles.label,
          small && styles.labelSmall,
          primary && styles.labelPrimary,
          dim && styles.labelDim,
        ]}
        numberOfLines={1}>
        {label}
      </Text>
    </Focusable>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 20,
    minHeight: 40,
    borderRadius: radius.pill,
  },
  // 0.9rem = 14.4 -> 14 at the reading floor; lh 1.5 x 14 = 21. The label is
  // --text, so P14's 16dp faint-colour floor does not apply.
  small: {paddingVertical: 7, paddingHorizontal: 14, minHeight: 34},
  surface: {backgroundColor: colors.surface},
  // The gradient is drawn as a child, so the fill underneath only shows through
  // the pill's own corners while the SVG rasterises.
  primary: {backgroundColor: '#ffffff', boxShadow: '0 8px 24px rgba(0,0,0,0.38)'},
  hairline: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    borderRadius: radius.pill,
  },
  // 1rem at 0.01em tracking; lineHeight from base.css:12's 1.5.
  label: {color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '700', letterSpacing: 0.16},
  labelSmall: {fontSize: 13, lineHeight: 19},
  labelPrimary: {color: colors.bg},
  labelDim: {color: colors.textDim},
});
