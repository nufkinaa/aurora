// The app's one button: dark glass at rest, white while it holds focus. `primary` is the answer a
// view expects (one per view): it is a little lighter at rest, never white, or it would look
// selected beside the button that is. 46 dp tall; `small` (38) is for a button inside a row.
import React from 'react';
import {Text, StyleSheet} from 'react-native';
import Focusable from './Focusable';
import {trail} from '../trail'; // [report trail]
import Icon, {IconName} from './Icon';
import theme from '../theme';

const {colors} = theme;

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
  onLongPress,
  uiId,
  ref,
}: {
  uiId?: string; // [analytics] which control this is (Focusable.uiId)
  // Empty: a round-cornered square with the icon alone (say what it is with `icon`).
  label: string;
  icon?: IconName;
  // An emoji before the label.
  glyph?: string;
  // Anything drawn where the icon goes, in the ink it is given.
  leading?: React.ReactNode | ((ink: string) => React.ReactNode);
  primary?: boolean;
  small?: boolean;
  // Still focusable, reads as busy.
  dim?: boolean;
  hasTVPreferredFocus?: boolean;
  edgeLeft?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  onFocusChange?: (focused: boolean) => void;
  ref?: React.Ref<unknown>;
}) {
  const text = [styles.label, small && styles.labelSmall];
  return (
    <Focusable
      ref={ref as never}
      scaleTo={1.04}
      hasTVPreferredFocus={hasTVPreferredFocus}
      edgeLeft={edgeLeft}
      uiId={uiId}
      accessibilityLabel={label || icon}
      onFocusChange={onFocusChange}
      onLongPress={onLongPress}
      // (an untagged button is named in a report's trail by its label)
      onPress={uiId ? onPress : () => {
        trail('tap', {r: 'button', l: label.slice(0, 40)}); // [report trail]
        onPress();
      }}
      style={[styles.btn, small && styles.small, !label && (small ? styles.squareSmall : styles.square), primary && styles.primary]}
      invert={ink => (
        <>
          {typeof leading === 'function' ? leading(ink) : leading}
          {icon ? <Icon name={icon} size={small ? 16 : 19} color={ink} /> : null}
          {glyph ? <Text style={[text, {color: ink}]}>{glyph}</Text> : null}
          {label ? (
            <Text style={[text, {color: ink}, dim && styles.dim]} numberOfLines={1}>
              {label}
            </Text>
          ) : null}
        </>
      )}
    />
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 46,
    paddingHorizontal: 18,
    borderRadius: 14,
    backgroundColor: colors.surface,
    boxShadow: 'inset 0 0 0 1px rgba(226,222,255,0.12)',
  },
  small: {minHeight: 38, paddingHorizontal: 13, borderRadius: 12},
  square: {width: 46, paddingHorizontal: 0},
  squareSmall: {width: 38, paddingHorizontal: 0},
  primary: {backgroundColor: 'rgba(70,66,104,0.92)'},
  label: {fontSize: 17, lineHeight: 23, fontWeight: '700'},
  labelSmall: {fontSize: 15, lineHeight: 20},
  dim: {opacity: 0.6},
});
