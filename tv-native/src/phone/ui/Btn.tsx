// Buttons. One white one per screen (`primary`); the rest are clear glass, or only words (`quiet`).
//   Btn      a word, with an icon or without. No `label`: a square one with its icon alone.
//   IconBtn  a bare icon, in a bar or at the end of a line
//   Tool     an icon over its word: My List, Download, Rate
//   Stack    buttons one above the other, the white one first: a sheet's foot
import React, {useRef} from 'react';
import {ActivityIndicator, StyleProp, StyleSheet, Text, View, ViewStyle, useWindowDimensions} from 'react-native';
import Icon, {IconName} from './Icon';
import Tap from './Tap';
import {colors, DISABLED, edge, FIXED, radius, size, type} from '../theme';

type Common = {
  onPress?: () => void;
  onLongPress?: () => void;
  uiId?: string;
  /** what a screen reader says, when that is more than the word on it */
  says?: string;
  disabled?: boolean;
  /** it is working on what it was pressed for: no second press, nothing moves */
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

type BtnProps = Common & {
  label?: string;
  icon?: IconName;
  /** a drawing of its own in the icon's place */
  mark?: React.ReactNode;
  primary?: boolean;
  quiet?: boolean;
  small?: boolean;
  /** as wide as its row allows */
  wide?: boolean;
  /** it takes something away: its word is red */
  danger?: boolean;
  /** the icon stands after the word */
  after?: boolean;
};

export default function Btn({label, icon, mark: own, primary, quiet, small, wide, danger, after, onPress, onLongPress, uiId, says, disabled, busy, style, testID}: BtnProps) {
  const ink = primary ? (danger ? ON_RED : colors.onPrimary) : danger ? colors.bad : quiet ? colors.textDim : colors.text;
  const at = small ? 18 : 20;
  const large = useWindowDimensions().fontScale > 1.1; // (large letters take their room from the sides, not from the word)
  const mark = busy ? <ActivityIndicator size={at} color={ink} style={{width: at, height: at}} /> : own ? own : icon ? <Icon name={icon} size={at} color={ink} /> : null;
  // without an icon the wheel turns where the word stood, unless the word itself tells how far it is
  const word = useRef(label);
  if (!busy) word.current = label;
  const over = !!label && busy && !icon && !own && label === word.current;
  return (
    <Tap
      testID={testID}
      uiId={uiId}
      accessibilityRole="button"
      accessibilityLabel={says || label}
      accessibilityState={{disabled: !!disabled, busy: !!busy}}
      disabled={disabled || busy}
      onPress={onPress}
      onLongPress={onLongPress}
      style={[
        s.btn,
        small && s.small,
        !label ? (small ? s.squareSmall : s.square) : (large || wide) && s.tight,
        primary ? s.primary : quiet ? s.quiet : s.glass,
        primary && danger && s.red,
        wide && s.wide,
        disabled && s.off,
        style,
      ]}>
      {over ? <View style={s.over}>{mark}</View> : after ? null : mark}
      {label ? (
        <Text style={[small ? type.buttonSmall : type.button, {color: ink}, s.word, over && s.gone]} numberOfLines={1} maxFontSizeMultiplier={FIXED}>
          {label}
        </Text>
      ) : null}
      {after && !over ? mark : null}
    </Tap>
  );
}

type IconBtnProps = Common & {
  icon?: IconName;
  says: string;
  small?: boolean;
  color?: string;
  /** the shape is filled: it is on, or you are there */
  on?: boolean;
  /** something else than an icon: a face */
  children?: React.ReactNode;
};

export function IconBtn({icon, says, small, color = colors.textDim, on, onPress, onLongPress, uiId, disabled, style, testID, children}: IconBtnProps) {
  return (
    <Tap testID={testID} uiId={uiId} accessibilityRole="button" accessibilityLabel={says} disabled={disabled} onPress={onPress} onLongPress={onLongPress} style={[s.icon, disabled && s.off, style]}>
      {children || (icon ? <Icon name={icon} size={small ? 20 : 23} color={color} on={on} /> : null)}
    </Tap>
  );
}

type ToolProps = Common & {
  icon: IconName;
  label: string;
  /** done or chosen: green */
  on?: boolean;
  /** the shape is filled */
  solid?: boolean;
};

// (five of them stand in one row: at more than this "Download" would break in two)
const TOOL_WORD = 1.1;
export function Tool({icon, label, on, solid, onPress, onLongPress, uiId, says, disabled, busy, style, testID}: ToolProps) {
  const ink = on ? colors.good : colors.onPicture;
  return (
    <Tap
      testID={testID}
      uiId={uiId}
      accessibilityRole="button"
      accessibilityLabel={says || label}
      accessibilityState={{selected: !!on, disabled: !!disabled, busy: !!busy}}
      disabled={disabled || busy}
      onPress={onPress}
      onLongPress={onLongPress}
      style={[s.tool, disabled && s.off, style]}>
      {busy ? <ActivityIndicator size={23} color={ink} style={s.toolIcon} /> : <Icon name={icon} size={23} color={ink} on={solid} />}
      <Text style={[type.tiny, {color: ink}, s.toolWord]} numberOfLines={2} maxFontSizeMultiplier={TOOL_WORD}>
        {label}
      </Text>
    </Tap>
  );
}

export const Stack = ({children, style}: {children?: React.ReactNode; style?: StyleProp<ViewStyle>}) => <View style={[s.stack, style]}>{children}</View>;

const ON_RED = '#1c0508';
const s = StyleSheet.create({
  btn: {minHeight: size.button, paddingHorizontal: 26, borderRadius: radius.button, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10},
  small: {minHeight: size.buttonSmall, paddingHorizontal: 17, borderRadius: radius.small},
  square: {width: size.button, paddingHorizontal: 0},
  squareSmall: {width: size.buttonSmall, paddingHorizontal: 0},
  primary: {backgroundColor: colors.primary},
  red: {backgroundColor: colors.bad},
  glass: {backgroundColor: colors.glass, ...edge},
  quiet: {paddingHorizontal: 12},
  tight: {paddingHorizontal: 14},
  wide: {flexGrow: 1, flexShrink: 1},
  word: {flexShrink: 1},
  gone: {opacity: 0},
  over: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center'},
  off: {opacity: DISABLED},
  icon: {width: size.iconButton, height: size.iconButton, borderRadius: radius.picture, alignItems: 'center', justifyContent: 'center'},
  tool: {minWidth: 74, paddingVertical: 7, paddingHorizontal: 6, alignItems: 'center', gap: 6, borderRadius: radius.picture},
  toolIcon: {width: 23, height: 23},
  // (into the edges: "Download" is wider than a fifth of a small phone)
  toolWord: {textAlign: 'center', marginHorizontal: -6},
  stack: {gap: 10},
});
