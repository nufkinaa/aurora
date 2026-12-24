// A text field. It tells focus.ts that it holds the focus: it is no Focusable, and focus.ts would
// otherwise believe nobody has it and give it to the page underneath.
import React, {useContext, useEffect, useImperativeHandle, useRef, useState} from 'react';
import {TextInput} from 'react-native';
import {PanelFocus, sheetStyles} from './Sheet';
import {noteFocus, noteFocusLost} from '../focus';
import theme from '../theme';

const {colors} = theme;

type Node = {requestTVFocus: () => void};

// `beside`: the field stands at the left edge of a page with the menu, and LEFT opens that (the arrows are the
// keyboard's own while it is open, so they are only heard here once it has closed). When the menu goes, this one
// beside it gets the focus: the field itself would open the keyboard again, over whatever the menu led to.
export default function Field({nodeRef, beside, ...rest}: React.ComponentProps<typeof TextInput> & {nodeRef?: React.Ref<Node>; beside?: React.RefObject<Partial<Node> | null>}) {
  const input = useRef<TextInput>(null);
  const node = useRef<Node>({requestTVFocus: () => (beside?.current?.requestTVFocus ? beside.current.requestTVFocus() : input.current?.focus())});
  useImperativeHandle(nodeRef, () => ({requestTVFocus: () => input.current?.focus()}), []);
  const [on, setOn] = useState(false);
  const stay = useContext(PanelFocus);
  const {autoFocus = true} = rest;
  useEffect(() => {
    const me = node.current;
    // It takes the focus as it appears. Android says so only once the keyboard has begun to open, and focus.ts
    // had by then given it to the button beside: the arrows moved behind an open keyboard.
    if (autoFocus) noteFocus(me, !!beside);
    return () => noteFocusLost(me);
  }, [autoFocus, beside]);
  return (
    <TextInput
      ref={input}
      autoFocus
      placeholderTextColor={colors.textDim}
      submitBehavior="blurAndSubmit"
      {...rest}
      style={[sheetStyles.input, on && sheetStyles.inputOn, rest.style]}
      onFocus={e => {
        noteFocus(node.current, !!beside);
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
