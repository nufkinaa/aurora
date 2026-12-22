// What's new: this round in three things, each with a way to try it; the older ones one press further.
// Opening the page puts out the dot beside Settings.
import React, {useEffect, useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Icon, {IconName} from '../components/Icon';
import Line from '../components/Line';
import NavRail from '../components/NavRail';
import PageHead from '../components/Page';
import {useApp} from '../AppContext';
import {goSection, markNewSeen, NavSection, useMe} from '../navSection';
import {RootStackParamList} from '../navigation';
import theme, {useTvMetrics} from '../theme';
import {APP_VERSION} from '../update';
import {useRouteShown} from '../useRouteShown';
import {useBack} from './door';

const {colors, fontSize, spacing} = theme;

// `to`: where "Try it" goes; without it there is nothing to press. A child is not sent to choose with others.
type To = NavSection | 'Watched' | 'Wrapped' | 'GroupPick' | 'Downloads';
type Thing = {icon: IconName; title: string; what: string; to?: To};

// The one list to change at a release: three things. What was there moves to the top of EARLIER.
const NOW: Thing[] = [
  {
    icon: 'home',
    title: 'A whole new Aurora',
    what: 'One evening sky, one button that plays, and far fewer things in the way. Home, titles, search, the player and Settings were all made again.',
    to: 'home',
  },
  {
    icon: 'sparkle',
    title: 'It knows your taste better',
    what: "Say how a film was when it ends, and what people like you loved comes first. Can't decide? Help me choose offers one title at a time and says why.",
    to: 'ai',
  },
  {
    icon: 'clock',
    title: "What you've watched, in one list",
    what: 'Everything you watched, newest first. Take one off, or all of it. Only you see it.',
    to: 'Watched',
  },
];
const EARLIER: Omit<Thing, 'icon'>[] = [
  {title: 'Watch together with who you ask', what: 'Pick the people, and only they are invited. A code still works for anyone else.'},
  {title: 'Finished episodes stay a little longer', what: 'Two more days, and longer when somebody else is about to reach them.'},
  {title: 'Aurora Wrapped 2026', what: 'Your year in Aurora, told as a story. Here until the year ends.', to: 'Wrapped'},
  {title: 'Choose together, with Aurora', what: 'Everyone says what they feel like, and Aurora picks three titles for the whole room.', to: 'GroupPick'},
  {title: 'Quicker skips and resume', what: 'A film you come back to and the next episode start faster.'},
  {title: 'Full sound', what: 'Films with 5.1 sound keep all their channels when your line has room.'},
  {title: 'Children mode', what: 'One press, and every device signed in as you shows only what suits your child.', to: 'settings'},
  {title: 'Continue watching, fixed', what: 'One card per series, and it always shows the next episode.', to: 'home'},
  {title: 'Play on the TV from your phone', what: 'Start a film here from your phone, and steer it from there.'},
  {title: 'The calendar', what: "What comes out when, and what is already here.", to: 'calendar'},
  {title: 'Watch a series of films in order', what: 'A film that belongs to one says so on its page.'},
  {title: 'Hebrew subtitles for everything', what: 'Aurora finds them when a title has none.', to: 'settings'},
  {title: 'Search in Hebrew, or by voice', what: 'Press the microphone and say what you want to watch.', to: 'search'},
  {title: 'Say what is wrong with a copy', what: 'Wrong language or a bad picture: Aurora looks for a better one.'},
];

export default function WhatsNew({navigation}: NativeStackScreenProps<RootStackParamList, 'WhatsNew'>) {
  const {profileId} = useApp();
  const kid = !!useMe(profileId)?.kids;
  const {safeBottom} = useTvMetrics();
  const [older, setOlder] = useState(false);
  // (back from the older ones: focus on the button that opened them)
  const been = useRef(false);
  useRouteShown(true);
  useEffect(() => markNewSeen(APP_VERSION), []);
  useBack(older ? () => setOlder(false) : null);

  const go = (to?: To) => {
    if (!to) return;
    if (to === 'Watched' || to === 'Wrapped' || to === 'GroupPick' || to === 'Downloads') navigation.push(to);
    else goSection(navigation, 'settings', to);
  };
  const canTry = (t: {to?: To}) => !!t.to && !(kid && t.to === 'GroupPick');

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
            <Line uiId="whatsnew.go" edgeLeft focus={index === 0} label={t.title} sub={t.what} value={canTry(t) ? 'Try it' : null} onPress={canTry(t) ? () => go(t.to) : undefined} />
          )}
        />
      ) : (
        <View style={styles.page}>
          {/* (a guide: from the button below, UP goes back to the one you came from) */}
          <TVFocusGuideView autoFocus style={styles.things}>
            {NOW.map((t, i) => (
              <View key={t.title} style={styles.thing}>
                <Icon name={t.icon} size={28} color={colors.text} />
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
  // (two lines of a title keep the three texts and the three buttons level)
  title: {color: colors.text, fontSize: 22, lineHeight: 28, minHeight: 56, fontWeight: '700', letterSpacing: -0.4, marginTop: spacing.md},
  what: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 24, minHeight: 144, marginTop: spacing.sm},
  try: {flexDirection: 'row', marginTop: spacing.md},
  earlier: {flexDirection: 'row', marginTop: spacing.xl},
  list: {width: 700 + spacing.contentLeft, paddingLeft: spacing.contentLeft, paddingTop: spacing.md, gap: 2},
});
