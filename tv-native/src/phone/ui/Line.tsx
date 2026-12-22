// Lines. `Line`: a setting, a place, a fact, one under the other with a hairline between them.
// `MenuLine`: one thing that can be done, in a menu (ui/Menu.tsx).
import React from 'react';
import {StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import Icon, {IconName} from './Icon';
import Switch from './Switch';
import Tap from './Tap';
import {colors, DISABLED, radius, size, type} from '../theme';

type LineProps = {
  label: string;
  sub?: string | null;
  icon?: IconName;
  /** something else in the icon's place: a face */
  lead?: React.ReactNode;
  /** what it is set to, on its right */
  value?: string | null;
  /** a switch on its right; the whole line turns it */
  on?: boolean;
  /** it opens something: a small arrow at its end */
  go?: boolean;
  /** anything else on its right */
  right?: React.ReactNode;
  onPress?: () => void;
  danger?: boolean;
  disabled?: boolean;
  uiId?: string;
  says?: string;
  testID?: string;
  /** the last of its group has no hairline */
  last?: boolean;
  style?: StyleProp<ViewStyle>;
};

export default function Line({label, sub, icon, lead, value, on, go, right, onPress, danger, disabled, uiId, says, testID, last, style}: LineProps) {
  const isSwitch = on !== undefined;
  return (
    <Tap
      flat
      wide
      testID={testID}
      uiId={uiId}
      hitSlop={0}
      disabled={disabled || !onPress}
      onPress={onPress}
      accessibilityRole={isSwitch ? 'switch' : onPress ? 'button' : undefined}
      accessibilityState={isSwitch ? {checked: on, disabled: !!disabled} : {disabled: !!disabled}}
      accessibilityLabel={says || [label, value, sub].filter(Boolean).join(', ')}
      style={[s.line, last && s.last, disabled && s.off, style]}>
      {lead ? <View style={s.lead}>{lead}</View> : null}
      {icon ? <Icon name={icon} size={24} color={danger ? colors.bad : colors.textDim} /> : null}
      <View style={s.words}>
        <Text style={[type.name, danger && s.danger]}>{label}</Text>
        {sub ? <Text style={type.small}>{sub}</Text> : null}
      </View>
      {value ? (
        <Text style={[type.body, s.value, !sub && s.wide]} numberOfLines={2}>
          {value}
        </Text>
      ) : null}
      {right}
      {isSwitch ? <Switch on={on} /> : null}
      {go ? (
        <View style={s.go}>
          <Icon name="chevronRight" size={18} color={colors.textFaint} />
        </View>
      ) : null}
    </Tap>
  );
}

export type MenuEntry = {
  label: string;
  icon?: IconName;
  sub?: string | null;
  /** what it is set to, or how many there are, at its end */
  value?: string | null;
  danger?: boolean;
  /** one of several, and this is the one */
  chosen?: boolean;
  uiId?: string;
  onPress: () => void;
};

export function MenuLine({label, icon, sub, value, danger, chosen, uiId, onPress}: MenuEntry) {
  const ink = danger ? colors.bad : colors.text;
  return (
    <Tap flat uiId={uiId} hitSlop={0} onPress={onPress} accessibilityRole="menuitem" accessibilityLabel={[label, value, sub].filter(Boolean).join(', ')} accessibilityState={{selected: !!chosen}} style={s.menuLine}>
      {icon ? <Icon name={icon} size={21} color={danger ? colors.bad : colors.textDim} /> : null}
      <View style={s.words}>
        <Text style={[type.name, {color: ink}]}>{label}</Text>
        {sub ? <Text style={type.small}>{sub}</Text> : null}
      </View>
      {value ? <Text style={type.body}>{value}</Text> : null}
      {chosen ? <Icon name="check" size={20} color={colors.good} /> : null}
    </Tap>
  );
}

const s = StyleSheet.create({
  line: {minHeight: size.line, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 20, borderBottomWidth: 1, borderBottomColor: colors.line},
  last: {borderBottomWidth: 0},
  words: {flex: 1, minWidth: 0},
  value: {flexShrink: 1, maxWidth: '45%', textAlign: 'right'},
  wide: {maxWidth: '62%'},
  go: {marginLeft: -8, marginRight: -4},
  // (a face is wider than an icon: the words beside both start at one place)
  lead: {width: 24, alignItems: 'center'},
  danger: {color: colors.bad},
  off: {opacity: DISABLED},
  menuLine: {minHeight: size.menuLine, paddingVertical: 6, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 13, borderRadius: radius.picture, overflow: 'hidden'},
});
