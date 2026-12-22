// One line that wants a word with you: somebody is watching, your year is ready.
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {IconBtn} from './Btn';
import Icon, {IconName} from './Icon';
import Tap from './Tap';
import {colors, space, type} from '../theme';

type Props = {icon: IconName; text: string; action: string; onPress: () => void; uiId?: string; /** it can be put away */ onHide?: () => void; uiIdHide?: string};

export default function Note({icon, text, action, onPress, uiId, onHide, uiIdHide}: Props) {
  return (
    <View style={s.note}>
      <Tap uiId={uiId} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${text}. ${action}`} style={s.go}>
        <Icon name={icon} size={21} color={colors.accent} />
        <Text style={[type.body, s.words]} numberOfLines={3}>
          {text}
          <Text style={s.act}>{`\u2002\u00a0${action.replace(/ /g, '\u00a0')}`}</Text>
        </Text>
      </Tap>
      {onHide ? <IconBtn icon="close" small says="Hide this" uiId={uiIdHide} color={colors.textFaint} onPress={onHide} style={s.x} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  note: {flexDirection: 'row', alignItems: 'center', marginHorizontal: space.page, marginBottom: 30, borderBottomWidth: 1, borderBottomColor: colors.line},
  go: {flex: 1, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12},
  words: {flex: 1},
  act: {color: colors.text, fontWeight: '700'},
  x: {marginRight: -13},
});
