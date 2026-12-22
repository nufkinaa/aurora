// You: your face, and the few things that are about you and not about a title.
import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {useApp} from '../../AppContext';
import {getAuthMode} from '../../api';
import {useMe, useNewUnseen} from '../../navSection';
import {openChildMode} from '../../overlay';
import {pushScreen} from '../../rootNav';
import {pushPhone} from '../nav';
import {resetTabs} from '../tabs';
import {useDockSpace} from '../ui/Dock';
import Face from '../ui/Face';
import Line from '../ui/Line';
import Top, {useBarBottom, useTop} from '../ui/Top';
import {colors, space, type} from '../theme';

export default function You() {
  const {profileId, switchProfile} = useApp();
  const me = useMe(profileId);
  const news = useNewUnseen();
  const top = useTop();
  const kids = !!me?.kids;
  const closed = getAuthMode() === 'closed';
  const leave = () => {
    resetTabs();
    switchProfile();
  };
  return (
    <View style={s.root}>
      <ScrollView onScroll={top.onScroll} scrollEventThrottle={32} contentContainerStyle={{paddingTop: useBarBottom() + 14, paddingBottom: useDockSpace(), paddingHorizontal: space.page}}>
        <View style={s.head}>
          <Face who={me} size={64} />
          <Text style={[type.page, s.name]} numberOfLines={2} accessibilityRole="header">
            {me?.name || 'You'}
          </Text>
        </View>
        {news ? <Line icon="new" label="What's new" uiId="you.new" right={<View style={s.dot} />} onPress={() => pushPhone('WhatsNew')} /> : null}
        <Line icon="gear" label="Settings" uiId="you.settings" last onPress={() => pushScreen('Settings', undefined)} />
        <View style={s.apart} />
        <Line icon="child" label={kids ? 'Leave Children mode' : 'Children mode'} uiId="child.open" last={kids} onPress={openChildMode} />
        {kids ? null : <Line icon={closed ? 'out' : 'switch'} label={closed ? 'Sign out' : 'Switch profile'} uiId={closed ? 'you.signout' : 'you.switch'} last onPress={leave} />}
      </ScrollView>
      <Top bar={top} />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  head: {flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 8, marginBottom: 18},
  name: {flex: 1},
  apart: {height: 1, marginVertical: 14, backgroundColor: colors.line},
  dot: {width: 9, height: 9, borderRadius: 5, backgroundColor: colors.good},
});
