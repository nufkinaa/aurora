// A text field. It tells focus.ts that it holds the focus: it is no Focusable, and focus.ts would
// otherwise believe nobody has it and give it to the page underneath.
import React, {useEffect, useImperativeHandle, useRef, useState} from 'react';
import {TextInput} from 'react-native';
import {sheetStyles} from './Sheet';
import {noteFocus, noteFocusLost} from '../focus';
import theme from '../theme';

const {colors} = theme;

// `edgeLeft`: the first of its line on a page with the menu: LEFT opens it. (The arrows are the keyboard's own
// while that is open, so here they are only heard once it has closed.)
export default function Field({nodeRef, edgeLeft = false, ...rest}: React.ComponentProps<typeof TextInput> & {nodeRef?: React.Ref<{requestTVFocus: () => void}>; edgeLeft?: boolean}) {
  const input = useRef<TextInput>(null);
  const node = useRef({requestTVFocus: () => input.current?.focus()});
  useImperativeHandle(nodeRef, () => node.current, []);
  const [on, setOn] = useState(false);
  const {autoFocus = true} = rest;
  useEffect(() => {
    const me = node.current;
    // It takes the focus as it appears. Android says so only once the keyboard has begun to open, and focus.ts
    // had by then given it to the button beside: the arrows moved behind an open keyboard.
    if (autoFocus) noteFocus(me, edgeLeft);
    return () => noteFocusLost(me);
  }, [autoFocus, edgeLeft]);
  return (
    <TextInput
      ref={input}
      autoFocus
      placeholderTextColor={colors.textDim}
      submitBehavior="blurAndSubmit"
      {...rest}
      style={[sheetStyles.input, on && sheetStyles.inputOn, rest.style]}
      onFocus={e => {
        noteFocus(node.current, edgeLeft);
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
