// A menu: a few things that can be done, or one of several to choose. A press sends the sheet away
// first, so what it opens finds nothing in its place.
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {MenuEntry, MenuLine} from './Line';
import Sheet, {useCloseSheet} from './Sheet';
import {colors, type} from '../theme';

/** `'-'`: a hairline, where another kind of line begins. */
export type MenuLines = (MenuEntry | '-' | false | null | undefined)[];

type Props = {
  visible?: boolean;
  title?: string;
  /** a few words under the title */
  note?: string | null;
  lines: MenuLines;
  onClose: () => void;
};

function Lines({title, note, lines}: Pick<Props, 'title' | 'note' | 'lines'>) {
  const close = useCloseSheet();
  return (
    <>
      {title ? (
        <Text style={[type.menu, s.title]} numberOfLines={2} accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      {note ? <Text style={[type.small, s.note]}>{note}</Text> : null}
      {lines.map((l, n) => (l === '-' ? <View key={n} style={s.rule} /> : l ? <MenuLine key={l.label} {...l} onPress={() => close(l.onPress)} /> : null))}
    </>
  );
}

export default function Menu({visible, onClose, ...rest}: Props) {
  return (
    <Sheet visible={visible} onClose={onClose} pad={12}>
      <Lines {...rest} />
    </Sheet>
  );
}

const s = StyleSheet.create({
  title: {paddingHorizontal: 13, paddingBottom: 8},
  rule: {height: 1, marginVertical: 6, marginHorizontal: 13, backgroundColor: colors.line},
  note: {paddingHorizontal: 13, marginTop: -4, paddingBottom: 8},
});
