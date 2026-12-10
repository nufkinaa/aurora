// A text field in the glass look (the website's .field): rounded, a hairline
// edge that lights up while typing, the system keyboard below it.
import React, {forwardRef, useState} from 'react';
import {StyleSheet, TextInput, TextInputProps} from 'react-native';
import {colors, radius, RG_FIELD, RG_FIELD_ON} from '../theme';
import {useCtlFill} from './Surface';

const Field = forwardRef<TextInput, TextInputProps>(function Field({style, onFocus, onBlur, ...rest}, ref) {
  const [on, setOn] = useState(false);
  // the buttons' body: the page's, or the pane's when it stands on a sheet or a card (theme.ts CTL)
  const fill = useCtlFill();
  return (
    <TextInput
      ref={ref}
      placeholderTextColor={colors.textFaint}
      selectionColor={colors.accent}
      cursorColor={colors.accent}
      {...rest}
      onFocus={e => {
        setOn(true);
        onFocus?.(e);
      }}
      onBlur={e => {
        setOn(false);
        onBlur?.(e);
      }}
      style={[s.field, {backgroundColor: fill}, on && s.on, style]}
    />
  );
});

export default Field;

const s = StyleSheet.create({
  field: {
    height: 54,
    borderRadius: radius.l,
    paddingHorizontal: 16,
    fontSize: 17,
    color: colors.text,
    // the full glass (2026-11-20): the nav's look - the rim's dim top, the split down the two ends, the
    // lit foot - as a text field can draw it (theme.ts RG_FIELD; it holds nothing but its words: no ring)
    ...RG_FIELD,
  },
  on: {...RG_FIELD_ON(colors.accent), backgroundColor: 'rgba(139,123,255,0.10)'},
});
