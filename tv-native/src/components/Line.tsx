// One line of a panel's list: an icon, the words, and at the end what is true now (a value, or the tick
// of the chosen one). Plain on the panel, white while it holds focus.
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Focusable from './Focusable';
import Icon, {IconName} from './Icon';
import {useSteady} from '../steady';
import theme from '../theme';

const {colors} = theme;
const DIM: Record<string, string> = {[colors.text]: colors.textDim, [colors.bg]: '#4b4960'};

export type LineProps = {
  label: string;
  // Under the label: one short line, or as many as `subLines`.
  sub?: string | null;
  subLines?: number;
  // At the end.
  value?: string | null;
  icon?: IconName;
  // Drawn where the icon goes, once, over the line (a face, a poster): `leadingW` wide.
  leading?: React.ReactNode;
  leadingW?: number;
  // The chosen one of a list.
  on?: boolean;
  danger?: boolean;
  // Belongs to the line above it, and is no choice of its own list.
  quiet?: boolean;
  // Still focusable, reads as not possible (say why in `sub`).
  off?: boolean;
  focus?: boolean;
  // On a page: LEFT from here opens the rail.
  edgeLeft?: boolean;
  onPress?: () => void;
  onFocusChange?: (focused: boolean) => void;
  uiId?: string; // [analytics]
  ref?: React.Ref<unknown>;
};

const Drawn = React.memo(function Line({label, sub, subLines = 1, value, icon, leading, leadingW = 40, on, danger, quiet, off, focus, edgeLeft, onPress, onFocusChange, uiId, ref}: LineProps) {
  const line = (
    <Focusable
      ref={ref as never}
      noScale
      hasTVPreferredFocus={focus}
      edgeLeft={edgeLeft}
      uiId={uiId}
      accessibilityLabel={[label, sub, value, on ? 'chosen' : null].filter(Boolean).join(', ')}
      onFocusChange={onFocusChange}
      onPress={onPress}
      style={[styles.line, !!leading && {paddingLeft: PAD + leadingW + 14}]}
      invert={ink => {
        const lit = ink === colors.bg;
        const main = danger ? (lit ? '#b3202f' : colors.bad) : quiet && !lit ? DIM[ink] : ink;
        return (
          <>
            {icon && !leading ? <Icon name={icon} size={20} color={main} /> : null}
            <View style={[styles.words, off && styles.off]}>
              <Text style={[styles.label, {color: main}]} numberOfLines={1}>
                {label}
              </Text>
              {sub ? (
                <Text style={[styles.sub, {color: DIM[ink]}]} numberOfLines={subLines}>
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
  if (!leading) return line;
  return (
    <View>
      {line}
      <View style={styles.leading} pointerEvents="none">
        {leading}
      </View>
    </View>
  );
});

export default function Line({onPress, onFocusChange, ...rest}: LineProps) {
  return <Drawn {...rest} {...useSteady({onPress, onFocusChange})} />;
}

const PAD = 13 - theme.focus.borderWidth;
const styles = StyleSheet.create({
  // (the white reaches 13 past the words at both sides, 3 of them its border: they stand under the panel's title)
  line: {marginHorizontal: -13, flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 50, paddingHorizontal: PAD, paddingVertical: 5, borderRadius: 13},
  leading: {position: 'absolute', left: 0, top: 0, bottom: 0, justifyContent: 'center'},
  words: {flex: 1, minWidth: 0},
  off: {opacity: 0.55},
  label: {fontSize: 17, lineHeight: 23, fontWeight: '600'},
  sub: {fontSize: 14, lineHeight: 19, fontWeight: '500'},
  value: {fontSize: 15, lineHeight: 20, fontWeight: '600', maxWidth: '45%'},
});
