// The app's one button: dark glass at rest, white while it holds focus. `primary` is the answer a
// view expects (one per view): it is a little lighter at rest, never white, or it would look
// selected beside the button that is. 46 dp tall; `small` (38) is for a button inside a row, `wide`
// fills a panel, the words at its start.
import React from 'react';
import {ActivityIndicator, Text, StyleSheet} from 'react-native';
import Focusable from './Focusable';
import {trail} from '../trail'; // [report trail]
import Icon, {IconName} from './Icon';
import {useSteady} from '../steady';
import theme from '../theme';

const {colors} = theme;

const Drawn = React.memo(function Btn({
  label,
  icon,
  glyph,
  leading,
  primary,
  small,
  wide,
  danger,
  busy,
  dim,
  hasTVPreferredFocus,
  edgeLeft,
  holdLeft,
  onPress,
  onFocusChange,
  onLongPress,
  uiId,
  says,
  ref,
}: {
  uiId?: string; // [analytics] which control this is (Focusable.uiId)
  // Empty: a round-cornered square with the icon alone (say what it is with `says`).
  label: string;
  says?: string;
  icon?: IconName;
  // An emoji before the label.
  glyph?: string;
  // Anything drawn where the icon goes, in the ink it is given.
  leading?: React.ReactNode | ((ink: string) => React.ReactNode);
  primary?: boolean;
  small?: boolean;
  wide?: boolean;
  // Ends or removes something.
  danger?: boolean;
  // The press landed: a spinner in place of the icon; presses do nothing.
  busy?: boolean;
  // Still focusable, reads as not ready.
  dim?: boolean;
  hasTVPreferredFocus?: boolean;
  edgeLeft?: boolean;
  // LEFT from here stays put (Focusable's holdLeft).
  holdLeft?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  onFocusChange?: (focused: boolean) => void;
  ref?: React.Ref<unknown>;
}) {
  const text = [styles.label, small && styles.labelSmall];
  const inkOf = (ink: string) => (danger && ink === colors.text ? colors.bad : ink);
  return (
    <Focusable
      ref={ref as never}
      scaleTo={1.04}
      hasTVPreferredFocus={hasTVPreferredFocus}
      edgeLeft={edgeLeft}
      holdLeft={holdLeft}
      uiId={uiId}
      accessibilityLabel={says || label || icon}
      onFocusChange={onFocusChange}
      onLongPress={onLongPress}
      // (an untagged button is named in a report's trail by its label)
      onPress={busy ? undefined : uiId ? onPress : () => {
        trail('tap', {r: 'button', l: label.slice(0, 40)}); // [report trail]
        onPress();
      }}
      style={[styles.btn, small && styles.small, !label && (small ? styles.squareSmall : styles.square), wide && styles.wide, primary && styles.primary]}
      invert={ink => (
        <>
          {typeof leading === 'function' ? leading(ink) : leading}
          {busy ? <ActivityIndicator size={19} color={ink} /> : icon ? <Icon name={icon} size={small ? 16 : 19} color={inkOf(ink)} /> : null}
          {glyph ? <Text style={[text, {color: ink}]}>{glyph}</Text> : null}
          {label ? (
            <Text style={[text, {color: inkOf(ink)}, dim && styles.dim]} numberOfLines={1}>
              {label}
            </Text>
          ) : null}
        </>
      )}
    />
  );
});

export default function Btn({onPress, onLongPress, onFocusChange, ...rest}: React.ComponentProps<typeof Drawn>) {
  return <Drawn {...rest} {...useSteady({onPress, onLongPress, onFocusChange})} />;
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
  wide: {alignSelf: 'stretch', justifyContent: 'flex-start'},
  primary: {backgroundColor: 'rgba(70,66,104,0.92)'},
  label: {fontSize: 17, lineHeight: 23, fontWeight: '700'},
  labelSmall: {fontSize: 15, lineHeight: 20},
  dim: {opacity: 0.6},
});
