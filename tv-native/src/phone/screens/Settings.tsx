// Settings: five lines, each a page of its own, as on the website's phone (public/js/screens/preferences.js).
// Every page is this one screen again with its name in `page`. The groups are in phone/settings.
import React from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useRoute} from '@react-navigation/native';
import {useApp} from '../../AppContext';
import {useMe} from '../../navSection';
import {LANGS, usePrefs} from '../../settings';
import {pushPhone} from '../nav';
import {sizeChosen} from '../offline/rules';
import {offlinePrefs} from '../offline/store';
import Account from '../settings/Account';
import {useFreshMe} from '../settings/server';
import Devices from '../settings/Devices';
import Downloads from '../settings/Downloads';
import {Go, Part, Shared} from '../settings/parts';
import Subtitles from '../settings/Subtitles';
import Watched from '../settings/Watched';
import Watching from '../settings/Watching';
import {useDockSpace} from '../ui/Dock';
import Head from '../ui/Head';
import Top, {useTop} from '../ui/Top';
import {space} from '../theme';

const PAGES = {
  account: {title: 'Account', Body: Account},
  watching: {title: 'Watching', Body: Watching},
  subtitles: {title: 'Subtitles', Body: Subtitles},
  downloads: {title: 'Downloads', Body: Downloads},
  devices: {title: 'Devices', Body: Devices},
};
export type SettingsPage = keyof typeof PAGES | 'watched';

function Groups({prefs, kid}: Shared) {
  const lang = LANGS.find(l => l.id === prefs.subLang)?.label || 'Language';
  const size = sizeChosen(offlinePrefs().quality)?.label;
  const lines: [keyof typeof PAGES, string][] = [
    ['account', 'Name, password, Children mode'],
    ['watching', "Next episode, intros, what you've watched"],
    ['subtitles', `${lang}, how they look, sound`],
    ['downloads', size ? `${size} size, notices` : 'Size, notices'],
    ['devices', 'Your TVs, where you are signed in, help'],
  ];
  return (
    <Part>
      {lines.filter(([page]) => kid === null || page !== 'downloads').map(([page, sub]) => (
        <Go key={page} uiId="settings.group" label={PAGES[page].title} sub={sub} onPress={() => pushPhone('Settings', {page})} style={s.group} />
      ))}
    </Part>
  );
}

export default function Settings() {
  const {profileId} = useApp();
  const me = useMe(profileId);
  useFreshMe(profileId);
  const kid = me?.kids ? me.kids.maxAge : null;
  const {prefs, save} = usePrefs();
  const top = useTop();
  const dock = useDockSpace();
  const page = (useRoute().params as {page?: SettingsPage} | undefined)?.page;
  if (page === 'watched')
    return (
      <View style={s.root}>
        <Watched profileId={profileId} kid={kid} head={<Head title="What you've watched" />} onScroll={top.onScroll} />
        <Top bar={top} title="What you've watched" />
      </View>
    );
  const {title, Body} = page ? PAGES[page] : {title: 'Settings', Body: Groups};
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
  group: {minHeight: 74},
});
