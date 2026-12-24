// Where one types: a quiet box that brightens while it is typed in. An icon before the words, a small
// cross to empty it (`onClear`), anything else after them (`right`). `big`: the one field of a question on
// the door; `code`: a few letters and numbers, spaced out in the middle.
import React, {forwardRef, useRef, useState} from 'react';
import {StyleProp, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle} from 'react-native';
import {IconBtn} from './Btn';
import Icon, {IconName} from './Icon';
import {colors, radius, size, type} from '../theme';

type Props = Omit<TextInputProps, 'style'> & {
  icon?: IconName;
  /** something to press in the icon's place: Back */
  left?: React.ReactNode;
  label?: string;
  /** what is wrong with it, said under it; `wrong`: only its edge says so */
  error?: string | null;
  wrong?: boolean;
  onClear?: () => void;
  uiIdClear?: string;
  right?: React.ReactNode;
  big?: boolean;
  code?: boolean;
  /** what scrolls passes behind it */
  over?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** What a code is typed with: capitals, and a keyboard that suggests nothing, the same in every such field. (A
 *  keyboard that is still busy with a word can put it in again when the field makes a small letter a capital;
 *  Google's does not do it here, others are not tried.) */
export const CODE_KEYS = {autoCapitalize: 'characters', autoCorrect: false, autoComplete: 'off', importantForAutofill: 'no', keyboardType: 'visible-password'} as const;

const Field = forwardRef<TextInput, Props>(function Field({icon, left, label, error, wrong, onClear, uiIdClear, right, big, code, over, style, onFocus, onBlur, onSubmitEditing, multiline, ...rest}, ref) {
  const [on, setOn] = useState(false);
  const submit = useRef(onSubmitEditing);
  submit.current = onSubmitEditing;
  return (
    <View style={style}>
      {label ? <Text style={[type.small, s.label]}>{label}</Text> : null}
      <View style={[s.box, big && s.big, over && s.over, on && s.on, over && on && s.overOn, (!!error || wrong) && s.bad, multiline && s.tall]}>
        {left || (icon ? <Icon name={icon} size={20} color={on ? colors.text : colors.textFaint} /> : null)}
        <TextInput
          ref={ref}
          placeholderTextColor={colors.textFaint}
          selectionColor={colors.accent}
          cursorColor={colors.accent}
          accessibilityLabel={label}
          multiline={multiline}
          // (Android puts the caret of an empty centred field at its far edge, away from the words that stand there)
          caretHidden={!!code && !rest.value}
          {...rest}
          // (on a slow phone Enter comes together with the last letter: that letter is drawn first, or it is lost)
          onSubmitEditing={onSubmitEditing && (e => void setTimeout(() => submit.current?.(e), 0))}
          onFocus={e => {
            setOn(true);
            onFocus?.(e);
          }}
          onBlur={e => {
            setOn(false);
            onBlur?.(e);
          }}
          style={[s.input, big && s.inputBig, code && s.code, multiline && s.inputTall]}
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
  big: {minHeight: size.ask, paddingLeft: 19, paddingRight: 6, gap: 4, borderRadius: radius.ask},
  on: {backgroundColor: 'rgba(226,222,255,0.11)', borderColor: 'rgba(200,194,255,0.55)'},
  over: {backgroundColor: colors.over, borderRadius: radius.button},
  overOn: {backgroundColor: colors.over, borderColor: 'rgba(255,255,255,0.8)'},
  bad: {borderColor: colors.bad},
  tall: {minHeight: 104, alignItems: 'flex-start', paddingVertical: 4},
  input: {flex: 1, minWidth: 0, minHeight: size.field - 2, padding: 0, color: colors.text, fontSize: 16.3},
  inputBig: {minHeight: size.ask - 2, fontSize: 17.3},
  code: {textAlign: 'center', fontWeight: '700', letterSpacing: 2.6},
  inputTall: {textAlignVertical: 'top', paddingTop: 11, paddingBottom: 11, lineHeight: 23},
  end: {marginRight: -13},
  error: {color: colors.bad, marginTop: 6},
});
