// Where one types: a quiet box that brightens while it is typed in. An icon before the words, a small
// cross to empty it (`onClear`), anything else after them (`right`).
import React, {forwardRef, useState} from 'react';
import {StyleProp, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle} from 'react-native';
import {IconBtn} from './Btn';
import Icon, {IconName} from './Icon';
import {colors, radius, size, type} from '../theme';

type Props = Omit<TextInputProps, 'style'> & {
  icon?: IconName;
  /** something to press in the icon's place: Back */
  left?: React.ReactNode;
  label?: string;
  /** what is wrong with it, said under it */
  error?: string | null;
  onClear?: () => void;
  uiIdClear?: string;
  right?: React.ReactNode;
  /** what scrolls passes behind it */
  over?: boolean;
  style?: StyleProp<ViewStyle>;
};

const Field = forwardRef<TextInput, Props>(function Field({icon, left, label, error, onClear, uiIdClear, right, over, style, onFocus, onBlur, multiline, ...rest}, ref) {
  const [on, setOn] = useState(false);
  return (
    <View style={style}>
      {label ? <Text style={[type.small, s.label]}>{label}</Text> : null}
      <View style={[s.box, over && s.over, on && s.on, over && on && s.overOn, !!error && s.bad, multiline && s.tall]}>
        {left || (icon ? <Icon name={icon} size={20} color={on ? colors.text : colors.textFaint} /> : null)}
        <TextInput
          ref={ref}
          placeholderTextColor={colors.textFaint}
          selectionColor={colors.accent}
          cursorColor={colors.accent}
          accessibilityLabel={label}
          multiline={multiline}
          {...rest}
          onFocus={e => {
            setOn(true);
            onFocus?.(e);
          }}
          onBlur={e => {
            setOn(false);
            onBlur?.(e);
          }}
          style={[s.input, multiline && s.inputTall]}
        />
        {onClear && rest.value ? <IconBtn icon="close" small says="Clear" uiId={uiIdClear} onPress={onClear} style={s.end} /> : null}
        {right}
      </View>
      {error ? (
        <Text style={[type.small, s.error]} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
});

export default Field;

const s = StyleSheet.create({
  label: {marginBottom: 6, color: colors.textDim},
  box: {
    minHeight: size.field,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    borderRadius: radius.picture,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: 'rgba(226,222,255,0.07)',
  },
  on: {backgroundColor: 'rgba(226,222,255,0.11)', borderColor: 'rgba(200,194,255,0.55)'},
  over: {backgroundColor: colors.over, borderRadius: radius.button},
  overOn: {backgroundColor: colors.over, borderColor: 'rgba(255,255,255,0.8)'},
  bad: {borderColor: colors.bad},
  tall: {minHeight: 104, alignItems: 'flex-start', paddingVertical: 4},
  input: {flex: 1, minWidth: 0, minHeight: size.field - 2, padding: 0, color: colors.text, fontSize: 16.3},
  inputTall: {textAlignVertical: 'top', paddingTop: 11, paddingBottom: 11, lineHeight: 23},
  end: {marginRight: -13},
  error: {color: colors.bad, marginTop: 6},
});
