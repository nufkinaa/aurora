// ONE empty state (2026-12-11): the icon in a glass circle, a title, one
// sentence, at most one button - what is empty, what will come here, and the
// one way to fill it. "On this device" drew it this way already (its mint ring
// is its own: the offline colour); My List, the Calendar, the Household's
// page, a grid with nothing in it and a list that failed now do too, in place
// of a bare grey icon over a paragraph.
// https://www.nngroup.com/articles/empty-state-interface-design/
import React from 'react';
import {StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import Icon, {PhoneIconName} from './Icon';
import {GlassButton} from './Buttons';
import {colors, CTL, RG_LINES} from '../theme';

export default function Empty({
  icon,
  title,
  line,
  action,
  onAction,
  actionIcon,
  uiId,
  style,
}: {
  icon: PhoneIconName;
  /** what is empty, in a few words (left out: the sentence alone says it) */
  title?: string;
  /** one sentence: what will show up here, or what went wrong */
  line: string;
  /** the one button (left out: nothing to do from here) */
  action?: string;
  onAction?: () => void;
  actionIcon?: PhoneIconName;
  uiId?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[s.root, style]}>
      <View style={s.disc}>
        <Icon name={icon} size={26} color={colors.textDim} />
      </View>
      {title ? (
        <Text style={s.title} accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      <Text style={s.line}>{line}</Text>
      {action && onAction ? <GlassButton uiId={uiId} small label={action} icon={actionIcon} onPress={onAction} style={s.btn} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  root: {alignItems: 'center', paddingHorizontal: 32, paddingTop: 40, paddingBottom: 32},
  // the control's body and the look's lines: a still glass circle, 64 across
  disc: {width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: CTL.page, ...RG_LINES, marginBottom: 16},
  title: {color: colors.text, fontSize: 20, fontWeight: '700', lineHeight: 26, textAlign: 'center', marginBottom: 6},
  line: {color: colors.textDim, fontSize: 16, lineHeight: 23, textAlign: 'center', maxWidth: 320},
  btn: {marginTop: 20},
});
