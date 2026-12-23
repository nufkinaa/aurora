// The small things that come and go over the film: the skip button, a line of news, the wait, play and
// pause for a moment, and the others in the room.
import React, {useEffect, useRef} from 'react';
import {ActivityIndicator, Animated, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import Btn from '../../components/Btn';
import Icon from '../../components/Icon';
import {myPartyName} from '../../party';
import {waitingWords} from '../../partySync';
import theme, {EASE} from '../../theme';
import {swarmNow} from '../parts/swarm';
import type {Session} from '../session';
import {CARD_TOP, HIGH, LOW, useZone} from './place';
import {Hearing, useHeard} from './Foot';

const {colors, fontSize, motion, spacing} = theme;

const Come = ({children, style}: {children: React.ReactNode; style: object}) => {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(a, {toValue: 1, duration: motion.fast, easing: EASE, useNativeDriver: true, isInteraction: false}).start();
  }, [a]);
  return (
    <Animated.View pointerEvents="box-none" style={[style, {opacity: a}]}>
      {children}
    </Animated.View>
  );
};

// ---- Skip intro --------------------------------------------------------------------------------------
const Always = ({p, focus, btn}: {p: Session; focus: (on: boolean) => void; btn: React.Ref<unknown>}) => (
  <Btn ref={btn} uiId="player.skipintro.always" label="Always" hasTVPreferredFocus onFocusChange={focus} onPress={useHeard()(p.alwaysSkip)} />
);
export function SkipButton({p, bar, btn}: {p: Session; bar: boolean; btn: React.Ref<unknown>}) {
  const {skip} = p.s;
  const focus = useZone(p, 'skip');
  // (not taken from someone who is moving through the film, along the bar's buttons, or to "Start over")
  const claims = useRef(!(p.zone === 'note' || (bar && (p.zone === 'row' || p.scrub.open)))).current;
  return (
    <Come style={[styles.skip, {bottom: bar ? HIGH : LOW}]}>
      <TVFocusGuideView trapFocusLeft trapFocusRight style={styles.skipIn}>
        {skip === 'ask' ? (
          <Hearing key="ask">
            <Text style={styles.said}>Always skip for this show?</Text>
            <Always p={p} focus={focus} btn={btn} />
          </Hearing>
        ) : (
          <Btn ref={btn} primary uiId="player.skipintro" icon="skip" label={skip === 'recap' ? 'Skip recap' : 'Skip intro'} hasTVPreferredFocus={claims} onFocusChange={focus} onPress={p.skipNow} />
        )}
      </TVFocusGuideView>
    </Come>
  );
}

// ---- one line of news, with at most one thing to do about it: up or down goes to it ----------------------
export function News({p, bar, card, text}: {p: Session; bar: boolean; card?: boolean; text: string}) {
  const act = p.s.note?.act;
  const focus = useZone(p, 'note');
  const run = () => {
    p.hush();
    act?.run();
    p.show();
  };
  return (
    <Come style={[styles.news, {bottom: card ? CARD_TOP : bar ? HIGH : LOW}]}>
      {text ? <Text style={styles.said}>{text}</Text> : null}
      {act ? <Btn uiId={act.uiId} label={act.label} onFocusChange={focus} onPress={run} /> : null}
    </Come>
  );
}

// ---- the film waits ----------------------------------------------------------------------------------------
export function Busy({p}: {p: Session}) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    // (a short wait shows nothing)
    Animated.timing(a, {toValue: 1, duration: motion.fast, delay: 500, useNativeDriver: true, isInteraction: false}).start();
  }, [a]);
  const swarm = p.isTorrent ? swarmNow(p) : null;
  return (
    <Animated.View pointerEvents="none" style={[styles.middle, {opacity: a}]}>
      <ActivityIndicator color={colors.white} size="large" />
      {swarm ? <Text style={styles.said}>{[swarm.title, swarm.sub].filter(Boolean).join(', ')}</Text> : null}
    </Animated.View>
  );
}

/** Play or pause, for half a second. (It stays, unseen, until the next one.) */
export const Flash = React.memo(({paused}: {paused: boolean}) => {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(a, {toValue: 1, duration: 500, useNativeDriver: true, isInteraction: false}).start();
  }, [a]);
  return (
    <View style={styles.middle} pointerEvents="none">
      <Animated.View
        style={[
          styles.flash,
          {
            opacity: a.interpolate({inputRange: [0, 0.3, 1], outputRange: [0, 1, 0]}),
            transform: [{scale: a.interpolate({inputRange: [0, 1], outputRange: [0.7, 1.15]})}],
          },
        ]}>
        <Icon name={paused ? 'pause' : 'play'} size={44} color={colors.white} />
      </Animated.View>
    </View>
  );
});

// ---- the others in the room --------------------------------------------------------------------------------
export const WaitingFor = ({p}: {p: Session}) =>
  p.s.waiting.length && p.s.party ? (
    <View style={styles.wait} pointerEvents="none">
      <Text style={styles.waitText} numberOfLines={1}>
        {waitingWords(p.s.waiting, myPartyName())}
      </Text>
    </View>
  ) : null;
export const Reactions = ({p}: {p: Session}) => (
  <>
    {p.s.reactions.map(r => (
      <View key={r.key} style={[styles.react, {left: `${r.left}%`}]} pointerEvents="none">
        <Text style={styles.emoji}>{r.emoji}</Text>
        {r.by ? <Text style={styles.by}>{r.by}</Text> : null}
      </View>
    ))}
  </>
);

const styles = StyleSheet.create({
  skip: {position: 'absolute', right: spacing.pageX},
  skipIn: {flexDirection: 'row', alignItems: 'center', gap: 6},
  news: {position: 'absolute', left: spacing.pageX, flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: 600},
  // (plain words, so that only what can be pressed looks like a button; the shadow reads over snow. The
  // room round them is the shadow's own: Android cuts it at the text's box.)
  said: {
    color: colors.white,
    fontSize: 19,
    lineHeight: 26,
    fontWeight: '700',
    padding: 10,
    marginLeft: -10,
    textShadowColor: 'rgba(0,0,0,0.95)',
    textShadowRadius: 9,
    flexShrink: 1,
  },
  middle: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: spacing.md},
  flash: {width: 104, height: 104, borderRadius: 52, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center'},
  wait: {position: 'absolute', top: 112, left: spacing.pageX},
  waitText: {color: colors.white, fontSize: 21, lineHeight: 28, fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 8},
  react: {position: 'absolute', bottom: '22%', alignItems: 'center'},
  emoji: {fontSize: 54},
  by: {color: colors.white, fontSize: fontSize.small, fontWeight: '700'},
});
