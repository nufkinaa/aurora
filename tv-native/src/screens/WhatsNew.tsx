// What's new: this round in three things, each with a way to try it; the older ones one press further.
// Opening the page puts out the dot beside Settings.
import React, {useEffect, useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Icon from '../components/Icon';
import Line from '../components/Line';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import {useApp} from '../AppContext';
import {useIsLive} from '../focus';
import {goSection, markNewSeen, useMe} from '../navSection';
import {RootStackParamList} from '../navigation';
import {canNavigate} from '../navLock';
import {canTry as mayTry, earlierFor, NewsPlace, nowFor} from '../news';
import theme, {useTvMetrics} from '../theme';
import {APP_VERSION} from '../update';
import {useRouteShown} from '../useRouteShown';
import {useBack} from './door';

const {colors, fontSize, spacing} = theme;

const NOW = nowFor('tv');
const EARLIER = earlierFor('tv');

export default function WhatsNew({navigation}: NativeStackScreenProps<RootStackParamList, 'WhatsNew'>) {
  const {profileId} = useApp();
  const kid = !!useMe(profileId)?.kids;
  const {safeBottom} = useTvMetrics();
  const [older, setOlder] = useState(false);
  // (back from the older ones: focus on the button that opened them)
  const been = useRef(false);
  useRouteShown(true);
  useEffect(() => markNewSeen(APP_VERSION), []);
  const live = useIsLive(); // (Back is that of the page opened from here, while there is one)
  useBack(older && live ? () => setOlder(false) : null);

  const go = (to?: NewsPlace) => {
    if (!to || to === 'trip') return; // (a trip is filled on a phone)
    if (to === 'Watched' || to === 'Wrapped' || to === 'GroupPick' || to === 'YourFace') {
      if (canNavigate(navigation)) navigation.push(to);
    } else goSection(navigation, 'settings', to);
  };
  const canTry = (t: {to?: NewsPlace}) => mayTry(t, kid);

  return (
    <View style={styles.root}>
      <NavRail active="settings" />
      <PageHead title={older ? 'Earlier' : "What's new"} />
      {older ? (
        <FlatList
          data={EARLIER}
          keyExtractor={t => t.title}
          contentContainerStyle={[styles.list, {paddingBottom: safeBottom + spacing.lg}]}
          renderItem={({item: t, index}) => (
            <Line uiId="whatsnew.go" edgeLeft focus={index === 0} label={t.title} sub={t.what} subLines={3} value={canTry(t) ? 'Try it' : null} onPress={canTry(t) ? () => go(t.to) : undefined} />
          )}
        />
      ) : (
        <View style={styles.page}>
          {/* (a guide: from the button below, UP goes back to the one you came from) */}
          <TVFocusGuideView autoFocus style={styles.things}>
            {NOW.map((t, i) => (
              <View key={t.title} style={styles.thing}>
                <View style={styles.mark}><Icon name={t.icon || 'sparkle'} size={28} color={colors.text} /></View>
                <Text style={styles.title}>{t.title}</Text>
                <Text style={styles.what}>{t.what}</Text>
                <View style={styles.try}>
                  {canTry(t) ? <Btn uiId="whatsnew.go" primary={i === 0} label="Try it" edgeLeft={i === 0} hasTVPreferredFocus={i === 0 && !been.current} onPress={() => go(t.to)} /> : null}
                </View>
              </View>
            ))}
          </TVFocusGuideView>
          <View style={styles.earlier}>
            <Btn
              uiId="whatsnew.earlier"
              small
              label="Earlier"
              edgeLeft
              hasTVPreferredFocus={been.current}
              onPress={() => {
                been.current = true;
                setOlder(true);
              }}
            />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  page: {flex: 1, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX, paddingTop: 46},
  things: {flexDirection: 'row', gap: 36},
  thing: {flex: 1},
  mark: {height: 46, justifyContent: 'center', alignItems: 'flex-start'},
  // (two lines of a title keep the three texts and the three buttons level)
  title: {color: colors.text, fontSize: 22, lineHeight: 28, minHeight: 56, fontWeight: '700', letterSpacing: -0.4, marginTop: spacing.md},
  what: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 24, minHeight: 144, marginTop: spacing.sm},
  try: {flexDirection: 'row', marginTop: spacing.md},
  earlier: {flexDirection: 'row', marginTop: spacing.xl},
  list: {width: 700 + spacing.contentLeft, paddingLeft: spacing.contentLeft, paddingTop: spacing.md, gap: 2},
});
