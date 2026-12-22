// What a page is called, under the bar: big, with a line under it when there is something to say.
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useBarBottom} from './Top';
import {space, type} from '../theme';

type Props = {title: string; sub?: string | null; /** at the end of the title's line */ right?: React.ReactNode; children?: React.ReactNode};

export default function Head({title, sub, right, children}: Props) {
  return (
    <View style={[s.head, {paddingTop: useBarBottom() + 14}]}>
      <View style={s.line}>
        <Text style={[type.page, s.title]} accessibilityRole="header">
          {title}
        </Text>
        {right}
      </View>
      {sub ? <Text style={[type.body, s.sub]}>{sub}</Text> : null}
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  head: {paddingHorizontal: space.page, paddingBottom: 14},
  line: {flexDirection: 'row', alignItems: 'center', gap: 14},
  title: {flex: 1},
  sub: {marginTop: 6},
});
