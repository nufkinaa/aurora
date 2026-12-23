// What's new: this round in three things, each with a way to try it; the older ones wait behind
// "Earlier". Opening the page puts out the dot on your face. The words are news.ts, the TV's too.
import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {useApp} from '../../AppContext';
import {markNewSeen, useMe} from '../../navSection';
import {canTry, earlierFor, NewsPlace, nowFor} from '../../news';
import {APP_VERSION} from '../../update';
import {goTab, pushPhone} from '../nav';
import {openTrip} from '../offline/Trip';
import Btn from '../ui/Btn';
import {useDockSpace} from '../ui/Dock';
import Head from '../ui/Head';
import Line from '../ui/Line';
import Top, {useTop} from '../ui/Top';
import {colors, space, type} from '../theme';

const NOW = nowFor('phone');
const EARLIER = earlierFor('phone');
const AT: Partial<Record<NewsPlace, [name: string, params?: object]>> = {
  ai: ['Pick'],
  search: ['Search'],
  calendar: ['Calendar'],
  Wrapped: ['Wrapped'],
  GroupPick: ['GroupPick'],
  Watched: ['Settings', {page: 'watched'}],
};
const go = (to: NewsPlace) => {
  const at = AT[to];
  if (at) pushPhone(...at);
  else if (to === 'trip') openTrip();
  else goTab(to === 'settings' || to === 'YourFace' ? 'you' : 'home'); // (the face, Children mode and Settings stand on You)
};

export default function WhatsNew() {
  const {profileId} = useApp();
  const kid = !!useMe(profileId)?.kids;
  // (nobody is sent Home by the first thing it tells: that is where they came from)
  const tries = NOW.filter(t => t.to !== 'home' && canTry(t, kid));
  const [older, setOlder] = useState(false);
  const top = useTop();
  useEffect(() => markNewSeen(APP_VERSION), []);
  return (
    <View style={s.root}>
      <ScrollView onScroll={top.onScroll} scrollEventThrottle={32} showsVerticalScrollIndicator={false} contentContainerStyle={{paddingBottom: useDockSpace()}}>
        <Head title="What's new" />
        {NOW.map((t, i) => (
          <View key={t.title} style={[s.one, i > 0 && s.next]}>
            <Text style={type.sheet} accessibilityRole="header">
              {t.title}
            </Text>
            <Text style={[type.body, s.what]}>{t.what}</Text>
            {tries.includes(t) ? <Btn uiId="whatsnew.go" primary={t === tries[0]} label="Try it" says={`Try it: ${t.title}`} onPress={() => go(t.to!)} style={s.try} /> : null}
          </View>
        ))}
        {older ? (
          <View style={s.old}>
            {EARLIER.map((t, i) => (
              <Line key={t.title} uiId="whatsnew.go" label={t.title} sub={t.what} last={i === EARLIER.length - 1} go={canTry(t, kid)} onPress={canTry(t, kid) ? () => go(t.to!) : undefined} />
            ))}
          </View>
        ) : (
          <Btn small label="Earlier" uiId="whatsnew.earlier" onPress={() => setOlder(true)} style={s.earlier} />
        )}
      </ScrollView>
      <Top bar={top} title="What's new" />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  one: {marginHorizontal: space.page, paddingTop: 10, paddingBottom: 30, maxWidth: 640},
  next: {paddingTop: 28, borderTopWidth: 1, borderTopColor: colors.line},
  what: {marginTop: 9},
  try: {alignSelf: 'flex-start', marginTop: 18},
  earlier: {alignSelf: 'flex-start', marginLeft: space.page},
  old: {marginHorizontal: space.page, borderTopWidth: 1, borderTopColor: colors.line},
});
