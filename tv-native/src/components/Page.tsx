// The top of a page that has no picture: its name, one quiet fact beside it, and what stands at the right.
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import theme from '../theme';

const {colors, fontSize, spacing} = theme;

export default function PageHead({title, fact, children, rail = true}: {title: string; fact?: string | null; children?: React.ReactNode; rail?: boolean}) {
  return (
    <View style={[styles.head, !rail && {paddingLeft: spacing.pageX}]}>
      <Text style={styles.title} numberOfLines={1}>
        {title}
      </Text>
      <Text style={styles.fact} numberOfLines={1}>
        {fact}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  head: {flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 46, marginTop: spacing.pageY, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX},
  title: {color: colors.text, fontSize: fontSize.title, lineHeight: 34, fontWeight: '700', letterSpacing: -0.6},
  fact: {flex: 1, color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, paddingTop: 6},
});
