// A text field. It tells focus.ts that it holds the focus: it is no Focusable, and focus.ts would
// otherwise believe nobody has it and give it to the page underneath.
import React, {useEffect, useImperativeHandle, useRef, useState} from 'react';
import {TextInput} from 'react-native';
import {sheetStyles} from './Sheet';
import {noteFocus, noteFocusLost} from '../focus';
import theme from '../theme';

const {colors} = theme;

export default function Field({nodeRef, ...rest}: React.ComponentProps<typeof TextInput> & {nodeRef?: React.Ref<{requestTVFocus: () => void}>}) {
  const input = useRef<TextInput>(null);
  const node = useRef({requestTVFocus: () => input.current?.focus()});
  useImperativeHandle(nodeRef, () => node.current, []);
  const [on, setOn] = useState(false);
  useEffect(() => () => noteFocusLost(node.current), []);
  return (
    <TextInput
      ref={input}
      autoFocus
      placeholderTextColor={colors.textDim}
      submitBehavior="blurAndSubmit"
      {...rest}
      style={[sheetStyles.input, on && sheetStyles.inputOn, rest.style]}
      onFocus={e => {
        noteFocus(node.current, false);
        setOn(true);
        rest.onFocus?.(e);
      }}
      onBlur={e => {
        noteFocusLost(node.current);
        setOn(false);
        rest.onBlur?.(e);
      }}
    />
  );
}
