// The old row of tabs on the new words (../ui/Words.tsx).
import React from 'react';
import {StyleProp, ViewStyle} from 'react-native';
import Words from '../ui/Words';
import {space} from '../theme';

type WordTab<T> = {key: T; label: string; note?: string; noteColor?: string; a11yLabel?: string};
type Props<T> = {tabs: WordTab<T>[]; value: T; onChange: (key: T) => void; uiId?: string; size?: number; scroll?: boolean; gutter?: number; trailing?: boolean; rail?: boolean; style?: StyleProp<ViewStyle>};

export default function WordTabs<T extends string | number>({tabs, value, onChange, uiId, scroll, style}: Props<T>) {
  return (
    <Words
      words={tabs.map(t => ({key: t.key, label: `${t.label}${t.note || ''}`, says: t.a11yLabel}))}
      value={value}
      onChange={onChange}
      uiId={uiId}
      // (the words bring the page's own room at their sides; here the page has given it already)
      style={[!scroll && {marginHorizontal: -space.page}, style]}
    />
  );
}
