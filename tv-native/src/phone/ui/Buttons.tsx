// The phone app's buttons - ONE set (2026-12-11, "can we make the btns the same
// across everything"): the white pill (the one thing to do on a screen), the
// glass pill (everything else that acts), the glass chip (a filter; the chosen
// one is the violet capsule), the quiet word (More, Clear), the round glass
// actions with their word underneath (a title page's row) and the round glass
// icon (the top bar).
//   one material   theme.ts CTL: the deep navy on the page, the deeper tint on a
//                  pane (ui/Surface.tsx says which) - never a white veil;
//   one scale      theme.ts BTN: L 48 / M 40 / S 34 tall, 16 / 14.4 / 13.6 at 700;
//   six states     rest · pressed (Tap: 0.97 and the ripple inside the shape) ·
//                  disabled (40 %) · busy (a spinner in the icon's place, the
//                  width unchanged) · chosen (a filter's capsule) · focused (the
//                  system's own ring for keyboards and switch access).
// A hand-built pill anywhere else in the app reads the same numbers (BTN, CTL).
import React, {createContext, useContext} from 'react';
import {ActivityIndicator, StyleSheet, Text, View, ViewStyle, StyleProp} from 'react-native';
import Tap from './Tap';
import Icon, {PhoneIconName} from './Icon';
import {BTN, colors, CTL_ON, DISABLED, E, E_EDGE, E_WORDS, radius, RG_BODY, RG_EDGE_FLOAT, RG_EDGE_FLOAT_S, RG_EDGE_THIN, RG_LINES, RG_RINGED} from '../theme';
import GlassRim from './GlassRim';
import {useCtlFill} from './Surface';

export type BtnSize = 'L' | 'M' | 'S';

type Base = {
  label: string;
  icon?: PhoneIconName;
  onPress?: () => void;
  onLongPress?: () => void;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  /** a picture on the button's left (Continue's episode still) */
  leading?: React.ReactNode;
  testID?: string;
  /** [analytics] the control's id (Tap.uiId) */
  uiId?: string;
  /** the middle size (.btn.small): 40 tall, 14.4/700 - a row's actions, a page head's button */
  small?: boolean;
  /** L (default) · M (= small) · S (34 tall, 13.6/700: small choices on a pane) */
  size?: BtnSize;
  /** a glyph before the words (the site's 🎲) */
  emoji?: string;
  /** what a screen reader says, when it is more than the label */
  a11yLabel?: string;
};

const INK = '#0b0c14';
const sizeOf = (size?: BtnSize, small?: boolean): BtnSize => size || (small ? 'M' : 'L');
/** The largest a button's word grows with the phone's font size: past it a 34-48 dp pill would cut it. */
const WORD_MAX = 1.5;

/** The icon's place: the icon, or the spinner while busy - the same box, so nothing moves. */
function Lead({icon, busy, size, color}: {icon?: PhoneIconName; busy?: boolean; size: number; color: string}) {
  if (!icon) return null;
  return (
    <View style={{width: size, height: size, alignItems: 'center', justifyContent: 'center'}}>
      {busy ? <ActivityIndicator color={color} size={size - 2} /> : <Icon name={icon} size={size} color={color} />}
    </View>
  );
}
/** Busy with no icon: the spinner stands where the word is (the word keeps its room, unseen). */
const Over = ({color}: {color: string}) => (
  <View style={s.over} pointerEvents="none">
    <ActivityIndicator color={color} size={18} />
  </View>
);

/** The white pill: the ONE main action of a screen (or of a row that needs you: Resume, Retry). */
export function PrimaryButton({label, icon, onPress, onLongPress, busy, disabled, style, leading, testID, uiId, small, size, a11yLabel}: Base) {
  const z = BTN[sizeOf(size, small)];
  return (
    <Tap
      uiId={uiId}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel || label}
      accessibilityState={{disabled: !!disabled, busy: !!busy}}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled || busy}
      rippleColor="rgba(0,0,0,0.12)"
      style={[s.primary, {height: z.h, paddingHorizontal: z.pad}, disabled && s.disabled, style]}>
      {leading}
      <Lead icon={icon} busy={busy} size={z.icon} color={INK} />
      <Text style={[s.primaryText, {fontSize: z.font}, busy && !icon && s.unseen]} numberOfLines={1} maxFontSizeMultiplier={WORD_MAX}>
        {label}
      </Text>
      {busy && !icon ? <Over color={INK} /> : null}
    </Tap>
  );
}

/** The glass pill: everything else that acts. On the page it wears the deep navy, on a pane the
 *  deeper tint (ui/Surface.tsx). `float`: it floats over a picture (the hero's Details) and wears
 *  real glass - the rim, the glint, the depth; a float pill carries no border, so it gives 1 dp more
 *  at the sides. The large one in the page, a sheet or a dialog wears the nav's edge on its kept 1 dp
 *  border (the split, the rim, GlassRim's ring and glint); M and S, which come several to a screen,
 *  draw the same look as border colours, with no ring. `danger`: its word in the red (Remove, Sign
 *  out, End for everyone) - the same glass, never a red fill. */
export function GlassButton({label, icon, onPress, onLongPress, busy, disabled, style, testID, uiId, small, size, emoji, float, danger, on, a11yLabel}: Base & {float?: boolean; danger?: boolean; /** it stands on a pane (when no Surface says so) */ on?: boolean}) {
  const zs = sizeOf(size, small);
  const z = BTN[zs];
  const fill = useCtlFill(on);
  const ink = danger ? colors.danger : colors.white;
  return (
    <Tap
      uiId={uiId}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel || label}
      accessibilityState={{disabled: !!disabled, busy: !!busy}}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled || busy}
      style={[
        s.glass,
        {height: z.h, paddingHorizontal: z.pad, backgroundColor: float ? E.chrome : fill},
        zs === 'L' && !float && s.glassRinged,
        float && s.glassFloat,
        float && {paddingHorizontal: z.pad + 1},
        disabled && s.disabled,
        style,
      ]}>
      {float ? <GlassRim h={z.h} /> : zs === 'L' ? <GlassRim h={z.h} edge={1} /> : null}
      <Lead icon={icon} busy={busy} size={z.icon} color={ink} />
      {emoji ? <Text style={[s.emoji, {fontSize: z.font}]}>{emoji}</Text> : null}
      <Text style={[s.glassText, {fontSize: z.font, color: ink}, busy && !icon && s.unseen]} numberOfLines={1} maxFontSizeMultiplier={WORD_MAX}>
        {label}
      </Text>
      {busy && !icon ? <Over color={ink} /> : null}
    </Tap>
  );
}

/** A word that acts, with no body: "More", "Clear", "Not now" under a sheet's buttons. Its press
 *  area is a full 44 dp tall whatever the word's size. */
export function QuietButton({label, onPress, disabled, style, uiId, testID, a11yLabel, danger}: Base & {danger?: boolean}) {
  return (
    <Tap
      uiId={uiId}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel || label}
      accessibilityState={{disabled: !!disabled}}
      onPress={onPress}
      disabled={disabled}
      style={[s.quiet, disabled && s.disabled, style]}>
      <Text style={[s.quietText, danger && {color: colors.danger}]} numberOfLines={1} maxFontSizeMultiplier={WORD_MAX}>
        {label}
      </Text>
    </Tap>
  );
}

/** A glass chip (.chip, .cat-pill with `big`): a FILTER - "Unwatched", "All", "Trending". The
 *  chosen one is the violet capsule with its own line, its word white. (A tab - where you are - is
 *  not a chip: ui/WordTabs.tsx.) */
export function ChipButton({
  label,
  icon,
  onPress,
  active,
  style,
  disabled,
  uiId,
  big,
  small,
  iconColor,
  a11yLabel,
  on,
  role,
  removes,
}: Base & {
  active?: boolean;
  big?: boolean;
  small?: boolean;
  /** the icon's own hue (Search's film / series suggestions) */
  iconColor?: string;
  /** it stands on a pane (when no Surface says so) */
  on?: boolean;
  /** one of several (radio) or a switch of its own (checkbox): what a screen reader calls it, and the
   *  chosen one carries a tick before its word (a choice is never told by colour alone) */
  role?: 'radio' | 'checkbox';
  /** a press takes it away (a title you said no to, a recent search): the close icon after the word */
  removes?: boolean;
}) {
  const fill = useCtlFill(on);
  return (
    <Tap
      uiId={uiId}
      accessibilityRole={role || 'button'}
      accessibilityLabel={a11yLabel || label}
      accessibilityState={role ? {checked: !!active, ...(disabled ? {disabled: true} : null)} : {selected: !!active, ...(disabled ? {disabled: true} : null)}}
      onPress={onPress}
      disabled={disabled}
      style={[s.chip, {backgroundColor: fill}, big && s.chipBig, active && s.chipOn, disabled && s.disabled, style]}>
      {role && active ? <Icon name="check" size={15} color="#ffffff" /> : null}
      {icon ? <Icon name={icon} size={16} color={iconColor || colors.text} /> : null}
      <Text style={[s.chipText, big && s.chipTextBig, small && s.chipTextSmall, active && s.chipTextOn]} numberOfLines={1} maxFontSizeMultiplier={WORD_MAX}>
        {label}
      </Text>
      {removes ? <Icon name="close" size={13} color={colors.textDim} /> : null}
    </Tap>
  );
}

/** The site's .picker-btn: "Genre  All ▾" - what it picks in the faint grey, the choice, a caret
 *  (the caret says a list opens; a button that acts never carries one). */
export function PickerChip({label, value, onPress, uiId, on}: {label: string; value: string; onPress?: () => void; uiId?: string; on?: boolean}) {
  const fill = useCtlFill(on);
  return (
    <Tap uiId={uiId} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} accessibilityHint="Opens the list" onPress={onPress} style={[s.chip, {backgroundColor: fill, gap: 8}]}>
      <Text style={s.pickerLabel} maxFontSizeMultiplier={WORD_MAX}>{label}</Text>
      <Text style={s.chipText} numberOfLines={1} maxFontSizeMultiplier={WORD_MAX}>
        {value}
      </Text>
      <Text style={s.pickerCaret}>▾</Text>
    </Tap>
  );
}

/** Round glass action with its word underneath (a title page's action row). */
/** The width the round buttons of a strip are given (ui/stripFit.ts: half the next one shows
 *  when there are more than fit); null: their own 76. */
export const ActionWidth = createContext<number | null>(null);

export function ActionCircle({
  label,
  icon,
  onPress,
  onLongPress,
  on,
  busy,
  tint,
  testID,
  uiId,
  lines = 2,
  a11yLabel,
}: Base & {
  on?: boolean;
  tint?: string;
  /** how many lines the word may take; 0: all it needs (a TV's whole name, as the website's
   *  round buttons wrap it — device names are 40 characters at most, src/lib/devices.js) */
  lines?: number;
}) {
  const width = useContext(ActionWidth);
  return (
    <Tap
      uiId={uiId}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel || label}
      accessibilityState={{selected: !!on}}
      onPress={onPress}
      onLongPress={onLongPress}
      flat
      style={width ? [s.action, {width}] : s.action}>
      <View style={[s.actionDisc, on && s.actionDiscOn]}>
        <GlassRim w={52} h={52} small calm />
        {busy ? (
          <ActivityIndicator color={colors.text} size="small" />
        ) : icon ? (
          <Icon name={icon} size={22} color={tint || colors.text} />
        ) : null}
      </View>
      {/* (the largest font sizes: the word grows a little, never broken in two inside a 76 dp column) */}
      <Text style={s.actionText} numberOfLines={lines} maxFontSizeMultiplier={1.15} textBreakStrategy="simple" android_hyphenationFrequency="none">
        {label}
      </Text>
    </Tap>
  );
}

/** A round glass icon button (the top bar's settings / profile, the player's corners). */
export function IconCircle({
  icon,
  label,
  onPress,
  size = 42,
  style,
  badge,
  children,
  uiId,
}: {
  uiId?: string;
  icon?: PhoneIconName;
  label: string;
  onPress?: () => void;
  size?: number;
  style?: StyleProp<ViewStyle>;
  badge?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <Tap
      uiId={uiId}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      borderless
      style={[s.iconCircle, {width: size, height: size, borderRadius: size / 2}, style]}>
      <GlassRim w={size} h={size} small />
      {children || (icon ? <Icon name={icon} size={Math.round(size * 0.45)} color={colors.text} /> : null)}
      {badge ? <View style={s.badge} /> : null}
    </Tap>
  );
}

const s = StyleSheet.create({
  // .btn.btn-primary: a white pill; its height, sides and word come from the scale (BTN)
  primary: {
    borderRadius: radius.pill,
    backgroundColor: '#ffffff',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  primaryText: {color: INK, fontWeight: BTN.weight, letterSpacing: 0.16},
  // .btn: the glass pill - the body is the page's or the pane's (CTL), the edge the look's lines
  glass: {
    borderRadius: radius.pill,
    ...E_EDGE,
    experimental_backgroundImage: RG_BODY,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  glassText: {fontWeight: BTN.weight, letterSpacing: 0.14, ...E_WORDS},
  // the large one standing alone: the nav's split and rim on its kept border, GlassRim's ring drawn on it
  glassRinged: {...RG_RINGED},
  // real glass (theme.ts), for the one that floats over a picture: no border - GlassRim draws the ring
  glassFloat: {borderWidth: 0, ...RG_EDGE_FLOAT},
  emoji: {},
  // busy with no icon: the word keeps its room, the spinner stands over it
  unseen: {opacity: 0},
  over: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center'},
  // a word that acts: no body, a 44 dp press
  quiet: {minHeight: 44, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, overflow: 'hidden'},
  quietText: {color: colors.textDim, fontSize: BTN.M.font, fontWeight: BTN.weight},
  // .chip / .cat-pill / .picker-btn: 40 tall under a finger, the control's body and the look's lines;
  // the chosen filter is the violet capsule
  chip: {
    height: 40,
    borderRadius: radius.pill,
    ...RG_LINES,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: BTN.S.pad,
    gap: 6,
    overflow: 'hidden',
  },
  chipOn: {...CTL_ON},
  chipText: {color: colors.text, fontSize: BTN.S.font, fontWeight: BTN.weight, ...E_WORDS},
  chipTextOn: {color: '#ffffff'},
  // a page's categories (.cat-pill): the middle size's word and sides
  chipBig: {paddingHorizontal: BTN.M.pad},
  chipTextBig: {fontSize: BTN.M.font},
  chipTextSmall: {fontSize: 12.16},
  pickerLabel: {color: colors.textFaint, fontSize: BTN.S.font, fontWeight: '600'},
  pickerCaret: {color: colors.textFaint, fontSize: 11.2, fontWeight: '700'},
  disabled: {opacity: DISABLED},
  // .detail-actions-more .btn: 76 wide, the icon in a 52 disc, its word 8 under it
  action: {width: 76, alignItems: 'center', gap: 8},
  actionDisc: {
    width: 52,
    height: 52,
    borderRadius: 26,
    // real glass (the title page's buttons): Aurora's navy body, the thin edge
    backgroundColor: E.chrome,
    ...RG_EDGE_THIN,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionDiscOn: {backgroundColor: colors.accentStrong, borderColor: colors.accentStrong},
  actionText: {color: 'rgba(243,244,248,0.8)', fontSize: 11.2, fontWeight: '600', textAlign: 'center', lineHeight: 13.44, letterSpacing: 0.11},
  // .nav-gear / .nav-profile / .nav-logo: round glass over the page
  iconCircle: {
    // real glass over the picture
    backgroundColor: E.chrome,
    ...RG_EDGE_FLOAT_S,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#3ddc84',
    borderWidth: 1.5,
    borderColor: '#0b0c14',
  },
});
