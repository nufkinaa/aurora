// A page of Settings, its name in `page`: the groups (phone/settings) have their lines on You
// (settings/Groups.tsx), as on the website's phone.
import React from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useRoute} from '@react-navigation/native';
import {useApp} from '../../AppContext';
import {useMe} from '../../navSection';
import {usePrefs} from '../../settings';
import Account from '../settings/Account';
import {useFreshMe} from '../settings/server';
import Devices from '../settings/Devices';
import Downloads from '../settings/Downloads';
import {GROUPS} from '../settings/Groups';
import Subtitles from '../settings/Subtitles';
import Watched from '../settings/Watched';
import Watching from '../settings/Watching';
import {useDockSpace} from '../ui/Dock';
import Head from '../ui/Head';
import Top, {useTop} from '../ui/Top';
import {space} from '../theme';

const BODIES = {account: Account, watching: Watching, subtitles: Subtitles, downloads: Downloads, devices: Devices};
export type SettingsPage = keyof typeof BODIES | 'watched';

export default function Settings() {
  const {profileId} = useApp();
  const me = useMe(profileId);
  useFreshMe(profileId);
  const kid = me?.kids ? me.kids.maxAge : null;
  const {prefs, save} = usePrefs();
  const top = useTop();
  const dock = useDockSpace();
  const page = (useRoute().params as {page?: SettingsPage} | undefined)?.page || 'account';
  if (page === 'watched')
    return (
      <View style={s.root}>
        <Watched profileId={profileId} kid={kid} head={<Head title="What you've watched" />} onScroll={top.onScroll} />
        <Top bar={top} title="What you've watched" />
      </View>
    );
  const title = GROUPS[page];
  const Body = BODIES[page];
  return (
    <View style={s.root}>
      <ScrollView onScroll={top.onScroll} scrollEventThrottle={32} showsVerticalScrollIndicator={false} contentContainerStyle={{paddingBottom: dock}}>
        <Head title={title} />
        <View style={s.lines}>
          <Body prefs={prefs} save={save} profileId={profileId} kid={kid} />
        </View>
      </ScrollView>
      <Top bar={top} title={title} />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  lines: {paddingHorizontal: space.page},
});
