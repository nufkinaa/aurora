// One line of a panel's list: an icon, the words, and at the end what is true now (a value, or the tick
// of the chosen one). Plain on the panel, white while it holds focus.
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Focusable from './Focusable';
import Icon, {IconName} from './Icon';
import theme from '../theme';

const {colors} = theme;
const DIM: Record<string, string> = {[colors.text]: colors.textDim, [colors.bg]: '#4b4960'};

export type LineProps = {
  label: string;
  // Under the label: one short line.
  sub?: string | null;
  // At the end.
  value?: string | null;
  icon?: IconName;
  // Drawn where the icon goes (a face, a flag), in the ink it is given.
  leading?: (ink: string) => React.ReactNode;
  // The chosen one of a list.
  on?: boolean;
  danger?: boolean;
  // Still focusable, reads as not possible (say why in `sub`).
  off?: boolean;
  focus?: boolean;
  onPress?: () => void;
  onFocusChange?: (focused: boolean) => void;
  uiId?: string; // [analytics]
  ref?: React.Ref<unknown>;
};

export default function Line({label, sub, value, icon, leading, on, danger, off, focus, onPress, onFocusChange, uiId, ref}: LineProps) {
  return (
    <Focusable
      ref={ref as never}
      noScale
      hasTVPreferredFocus={focus}
      uiId={uiId}
      accessibilityLabel={[label, sub, value, on ? 'chosen' : null].filter(Boolean).join(', ')}
      onFocusChange={onFocusChange}
      onPress={onPress}
      style={styles.line}
      invert={ink => {
        const lit = ink === colors.bg;
        const main = danger ? (lit ? '#b3202f' : colors.bad) : ink;
        return (
          <>
            {leading ? leading(ink) : icon ? <Icon name={icon} size={20} color={main} /> : null}
            <View style={[styles.words, off && styles.off]}>
              <Text style={[styles.label, {color: main}]} numberOfLines={1}>
                {label}
              </Text>
              {sub ? (
                <Text style={[styles.sub, {color: DIM[ink]}]} numberOfLines={1}>
                  {sub}
                </Text>
              ) : null}
            </View>
            {value ? (
              <Text style={[styles.value, {color: DIM[ink]}]} numberOfLines={1}>
                {value}
              </Text>
            ) : null}
            {on ? <Icon name="check" size={18} color={lit ? '#0a7a4b' : colors.good} /> : null}
          </>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  line: {flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 50, paddingHorizontal: 13, paddingVertical: 5, borderRadius: 13},
  words: {flex: 1, minWidth: 0},
  off: {opacity: 0.55},
  label: {fontSize: 17, lineHeight: 23, fontWeight: '600'},
  sub: {fontSize: 14, lineHeight: 19, fontWeight: '500'},
  value: {fontSize: 15, lineHeight: 20, fontWeight: '600', maxWidth: '45%'},
});
