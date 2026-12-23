// A text field. It tells focus.ts that it holds the focus: it is no Focusable, and focus.ts would
// otherwise believe nobody has it and give it to the page underneath.
import React, {useContext, useEffect, useImperativeHandle, useRef, useState} from 'react';
import {TextInput} from 'react-native';
import {PanelFocus, sheetStyles} from './Sheet';
import {noteFocus, noteFocusLost} from '../focus';
import theme from '../theme';

const {colors} = theme;

export default function Field({nodeRef, ...rest}: React.ComponentProps<typeof TextInput> & {nodeRef?: React.Ref<{requestTVFocus: () => void}>}) {
  const input = useRef<TextInput>(null);
  const node = useRef({requestTVFocus: () => input.current?.focus()});
  useImperativeHandle(nodeRef, () => node.current, []);
  const [on, setOn] = useState(false);
  const stay = useContext(PanelFocus);
  const {autoFocus = true} = rest;
  useEffect(() => {
    const me = node.current;
    // It takes the focus as it appears. Android says so only once the keyboard has begun to open, and focus.ts
    // had by then given it to the button beside: the arrows moved behind an open keyboard.
    if (autoFocus) noteFocus(me, false);
    return () => noteFocusLost(me);
  }, [autoFocus]);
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
      onSubmitEditing={e => {
        rest.onSubmitEditing?.(e);
        // (the keyboard's own key takes the focus off the field, and Android gives it to the page behind the panel)
        setTimeout(stay, 0);
      }}
    />
  );
}
