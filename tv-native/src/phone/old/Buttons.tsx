// The old buttons' names on the new ones (../ui/Btn.tsx).
import React, {createContext, useContext} from 'react';
import {StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import Btn, {IconBtn, Tool} from '../ui/Btn';
import Icon, {IconName} from '../ui/Icon';
import Tap from '../ui/Tap';
import {colors, FIXED, radius, type} from '../theme';

type Base = {
  label: string;
  icon?: IconName;
  onPress?: () => void;
  onLongPress?: () => void;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  leading?: React.ReactNode;
  testID?: string;
  uiId?: string;
  small?: boolean;
  size?: 'L' | 'M' | 'S';
  emoji?: string;
  a11yLabel?: string;
};
const isSmall = (b: Base) => b.small || b.size === 'M' || b.size === 'S';

export const PrimaryButton = (b: Base) => <Btn {...b} primary small={isSmall(b)} says={b.a11yLabel} />;
export const GlassButton = ({danger, float: _f, on: _o, ...b}: Base & {float?: boolean; danger?: boolean; on?: boolean}) => <Btn {...b} danger={danger} small={isSmall(b)} says={b.a11yLabel} />;

type Chip = Base & {active?: boolean; big?: boolean; iconColor?: string; on?: boolean; role?: 'radio' | 'checkbox'; removes?: boolean};
export function ChipButton({label, icon, onPress, active, style, disabled, uiId, iconColor, a11yLabel, role, removes}: Chip) {
  return (
    <Tap
      uiId={uiId}
      accessibilityRole={role || 'button'}
      accessibilityLabel={a11yLabel || label}
      accessibilityState={role ? {checked: !!active, disabled: !!disabled} : {selected: !!active, disabled: !!disabled}}
      onPress={onPress}
      disabled={disabled}
      style={[s.chip, active && s.chipOn, disabled && s.off, style]}>
      {role && active ? <Icon name="check" size={15} color={colors.text} /> : null}
      {icon ? <Icon name={icon} size={16} color={iconColor || colors.textDim} /> : null}
      <Text style={[type.buttonSmall, !active && s.rest]} numberOfLines={1} maxFontSizeMultiplier={FIXED}>
        {label}
      </Text>
      {removes ? <Icon name="close" size={13} color={colors.textDim} /> : null}
    </Tap>
  );
}
export const PickerChip = ({label, value, onPress, uiId}: {label: string; value: string; onPress?: () => void; uiId?: string; on?: boolean}) => (
  <Tap uiId={uiId} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} accessibilityHint="Opens the list" onPress={onPress} style={s.chip}>
    <Text style={[type.buttonSmall, s.faint]} maxFontSizeMultiplier={FIXED}>
      {label}
    </Text>
    <Text style={type.buttonSmall} numberOfLines={1} maxFontSizeMultiplier={FIXED}>
      {value}
    </Text>
    <Icon name="chevronDown" size={15} color={colors.textFaint} />
  </Tap>
);

export const ActionWidth = createContext<number | null>(null);
export function ActionCircle({icon, a11yLabel, tint: _t, lines: _l, on, ...b}: Base & {on?: boolean; tint?: string; lines?: number}) {
  const width = useContext(ActionWidth);
  return <Tool {...b} icon={icon!} on={on} solid={on} says={a11yLabel} style={width ? {width} : undefined} />;
}

export const IconCircle = ({icon, label, size: _s, badge, children, ...b}: {icon?: IconName; label: string; size?: number; badge?: React.ReactNode; children?: React.ReactNode; onPress?: () => void; onLongPress?: () => void; uiId?: string; style?: StyleProp<ViewStyle>; disabled?: boolean; testID?: string}) => (
  <View>
    <IconBtn {...b} icon={icon} says={label} color={colors.text}>
      {children}
    </IconBtn>
    {badge}
  </View>
);

const s = StyleSheet.create({
  chip: {minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14, borderRadius: radius.small, backgroundColor: colors.fill},
  chipOn: {backgroundColor: colors.fillStrong},
  rest: {color: colors.textDim},
  faint: {color: colors.textFaint},
  off: {opacity: 0.45},
});
