// What Settings is made of: groups of lines, a switch, a line that opens something, a choice of one.
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {openChoose} from '../../overlay';
import {Option, usePrefs} from '../../settings';
import Line from '../ui/Line';
import {space, type} from '../theme';

type LineProps = React.ComponentProps<typeof Line>;
/** What every group's page gets. */
export type Shared = ReturnType<typeof usePrefs> & {profileId: string; /** the age Children mode allows */ kid: number | null};

/** A group of lines, with a name when it needs one. The last of them has no line under it. */
export const Part = ({title, children}: {title?: string; children?: React.ReactNode}) => (
  <View style={s.part}>
    {title ? (
      <Text style={[type.small, s.title]} accessibilityRole="header">
        {title}
      </Text>
    ) : null}
    <View style={s.lines}>
      <View style={s.under}>{children}</View>
    </View>
  </View>
);
export const Go = (p: LineProps) => <Line go {...p} />;
export const Toggle = ({set, ...p}: Omit<LineProps, 'on' | 'onPress'> & {on: boolean; set: (on: boolean) => void}) => <Line {...p} onPress={() => set(!p.on)} />;
export const Choice = ({options, value, set, other, ...p}: Omit<LineProps, 'value' | 'onPress'> & {options: Option[]; value: string; set: (id: string) => void; /** none of them yet */ other?: string}) => (
  <Go {...p} value={options.find(o => o.id === value)?.label || other} onPress={() => openChoose({title: p.label, sub: p.sub || undefined, options, value, onPick: set})} />
);
export const Hint = ({children}: {children: string}) => <Text style={type.small}>{children}</Text>;

const s = StyleSheet.create({
  part: {marginBottom: 32},
  title: {fontWeight: '600', marginBottom: 2},
  // (what is cut off is the hairline under the last one, not a picture as wide as the screen; one more
  // than it is thick: on a phone whose dots are no whole number of pixels a pixel of it stayed)
  lines: {overflow: 'hidden', marginHorizontal: -space.page, paddingHorizontal: space.page},
  under: {marginBottom: -2},
});
