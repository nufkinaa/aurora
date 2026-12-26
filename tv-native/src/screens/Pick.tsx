// Help me choose: one title on the whole screen, one honest line that says why, when it would end, and
// two answers: Play, or "Not this". The one before it is a press away.
import React, {useEffect, useRef} from 'react';
import {Animated, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Ends from '../components/Ends';
import {GAP, HeroPicture, Name, styles as hero} from '../components/HomeHero';
import Icon from '../components/Icon';
import NavRail from '../components/NavRail';
import Skeleton from '../components/Skeleton';
import {Empty, ErrorState} from '../components/States';
import Words from '../components/Words';
import {useApp} from '../AppContext';
import {choiceFacts, choiceKey, Kind} from '../choose';
import {useFocusFallback} from '../focus';
import {imdbOf} from '../leadWords';
import {useMe} from '../navSection';
import {RootStackParamList} from '../navigation';
import {canNavigate} from '../navLock';
import {openPeek} from '../overlay';
import {pageOf} from '../openItem';
import {titleParams} from '../pageAhead';
import {playFrom} from '../playFrom';
import {warmItem} from '../prefetch';
import {whenSettled} from '../settle';
import theme, {EASE, onPicture, useTvMetrics} from '../theme';
import {Stands} from '../title/CopyWords';
import {cardStands} from '../title/formats';
import {track} from '../usage';
import {useChoice, warmChoice} from '../useChoice';
import {useRouteShown} from '../useRouteShown';
import {lengthWords} from '../when';

const {colors, spacing, motion} = theme;
const KINDS: {id: Kind; label: string}[] = [
  {id: '', label: 'Anything'},
  {id: 'movie', label: 'A movie'},
  {id: 'show', label: 'A show'},
];

export default function Pick({navigation}: NativeStackScreenProps<RootStackParamList, 'Pick'>) {
  const {profileId} = useApp();
  const kid = !!useMe(profileId)?.kids;
  const {heroH, height, safeBottom} = useTvMetrics();
  const choice = useChoice(profileId);
  const {now, before, ahead, state, kind} = choice;
  const it = now?.it;
  const key = it ? choiceKey(it) : '';
  useRouteShown(!!now);
  const live = useIsFocused(); // (it may be made before it is opened, pageAhead.ts)
  useEffect(() => {
    if (it && live) warmItem(it, pageOf);
  }, [it, live]);
  // ("Not this" finds its picture here)
  useEffect(() => (ahead && live ? whenSettled(() => warmChoice(ahead)) : undefined), [ahead, live]);

  // ("Back to …" goes with the last one there is to go back to, and the focus with it)
  const playBtn = useRef(null);
  useFocusFallback(playBtn);

  const fade = useRef(new Animated.Value(1)).current;
  const shown = useRef(key);
  useEffect(() => {
    if (shown.current === key) return;
    shown.current = key;
    fade.setValue(0);
    Animated.timing(fade, {toValue: 1, duration: motion.med, easing: EASE, useNativeDriver: true, isInteraction: false}).start();
  }, [key, fade]);

  if (state && !now) {
    return (
      <View style={styles.middle}>
        {state === 'failed' ? (
          <ErrorState message="Can't reach Aurora" detail="Check your connection, or give it a moment." onAction={choice.retry} />
        ) : (
          <Empty message="Nothing to suggest yet" detail="Watch or rate a few titles, and suggestions follow." actionLabel="Go to Home" onAction={() => navigation.popToTop()} />
        )}
        <NavRail key="menu" active="ai" />
      </View>
    );
  }
  const play = () => {
    if (!it) return;
    if (it.type !== 'show') playFrom(navigation, profileId!, it);
    // (its page knows which episode, also of those that are not here)
    else if (canNavigate(navigation as never)) navigation.push('Detail', {item: it, save: true});
  };
  const f = now && choiceFacts(now.it, choice.known(now));
  const lines = f ? [f.year, f.seasons || (f.long ? lengthWords(f.long) : null)].filter(Boolean) as string[] : [];

  return (
    <View style={styles.root}>
      {it ? <HeroPicture item={it} share={0} /> : null}
      <View style={[hero.words, {height: heroH + GAP}]}>
        {now && it && f ? (
          <Animated.View style={{opacity: fade}}>
            <Name name={it.title} imdb={imdbOf(it)} />
            <View style={styles.facts}>
              {f.score ? (
                <View style={styles.score}>
                  <Icon name="star" size={15} color={colors.star} />
                  <Text style={styles.fact}>{f.score}</Text>
                </View>
              ) : null}
              {lines.map(l => (
                <Text key={l} style={styles.fact}>
                  {l}
                </Text>
              ))}
              {f.long && f.here ? <Ends seconds={f.long} style={styles.fact} /> : null}
              <Stands {...cardStands(it)} />
            </View>
            {now.why ? (
              <Text style={styles.why} numberOfLines={1}>
                {now.why}
              </Text>
            ) : null}
            <Text style={styles.story} numberOfLines={2}>
              {f.story || ''}
            </Text>
          </Animated.View>
        ) : (
          <Skeleton width={300} height={86} />
        )}
        <TVFocusGuideView autoFocus style={hero.actions}>
          <Btn
            uiId="choose.play"
            ref={playBtn}
            primary
            icon="play"
            label="Play"
            dim={!now}
            hasTVPreferredFocus
            edgeLeft
            onPress={() => {
              track('feat', {f: 'choose_play'});
              play();
            }}
          />
          <Btn
            uiId="choose.again"
            label="Not this"
            onPress={() => {
              track('feat', {f: 'choose_next'});
              choice.again();
            }}
          />
          <Btn uiId="choose.open" label="Details" onPress={() => it && canNavigate(navigation as never) && navigation.push('Detail', titleParams(it))} />
          <Btn uiId="choose.more" label="" icon="more" onPress={() => it && openPeek(it)} />
        </TVFocusGuideView>
      </View>
      <View style={[styles.foot, {height: height - heroH - GAP - safeBottom}]}>
        <Words
          uiId="choose.kind"
          inset={spacing.contentLeft}
          words={KINDS}
          on={kind}
          onPick={id => choice.setKind(id as Kind) && choice.again()}
        />
        {state === 'none' ? <Text style={[styles.fact, styles.none]}>{kind ? `No ${kind} to suggest right now` : 'Nothing to suggest yet'}</Text> : null}
        <TVFocusGuideView autoFocus style={styles.quiet}>
          {before ? <Btn uiId="choose.back" icon="back" label={`Back to ${before.it.title.length > 30 ? `${before.it.title.slice(0, 29)}\u2026` : before.it.title}`} edgeLeft onPress={choice.back} /> : null}
          {kid ? null : <Btn uiId="choose.together" icon="people" label="Choose together" edgeLeft={!before} onPress={() => canNavigate(navigation as never) && navigation.push('GroupPick')} />}
        </TVFocusGuideView>
      </View>
      <NavRail key="menu" active="ai" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  middle: {flex: 1, justifyContent: 'center', paddingBottom: 46},
  facts: {flexDirection: 'row', alignItems: 'center', gap: 16, height: 22, marginTop: 14},
  score: {flexDirection: 'row', alignItems: 'center', gap: 5},
  fact: {...onPicture, color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '600'},
  why: {...onPicture, color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: '600', marginTop: 8, maxWidth: 560},
  story: {...onPicture, color: colors.text, fontSize: 17, lineHeight: 23, maxWidth: 560, minHeight: 46, marginTop: 4},
  foot: {justifyContent: 'center', gap: 12},
  none: {paddingLeft: spacing.contentLeft},
  quiet: {flexDirection: 'row', gap: 10, paddingLeft: spacing.contentLeft},
});
