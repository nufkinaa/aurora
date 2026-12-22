// What comes and goes over the film: the way past the intro, a line of news, whom everyone waits for,
// a face from the room, and the button that opens the lock.
import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, Text, View} from 'react-native';
import {myPartyName} from '../../party';
import {waitingWords} from '../../partySync';
import type {Session} from '../../playback/session';
import {FIXED, type} from '../theme';
import {GLASS, KEY, ON_FILM, Place} from './look';
import {Arrive, GlassBtn, Word} from './pieces';
import type {PhoneShell} from './usePhoneShell';

export const Skip = ({p, place}: {p: Session; place: Place}) => (
  <Arrive style={[s.skip, {right: place.side, bottom: place.deck, maxWidth: place.width - 2 * place.side}]} from={0}>
    {p.s.skip === 'ask' ? (
      <>
        <Text style={[type.name, ON_FILM, s.ask]} numberOfLines={2}>
          Always skip for this show?
        </Text>
        <GlassBtn uiId="player.skipintro.always" label="Always" onPress={p.alwaysSkip} />
      </>
    ) : (
      <GlassBtn uiId="player.skipintro" label={p.s.skip === 'recap' ? 'Skip recap' : 'Skip intro'} onPress={p.skipNow} />
    )}
  </Arrive>
);

/** One line, with at most one thing to do about it. */
export function News({p, place, high}: {p: Session; place: Place; /** the foot of the screen is taken: by the subtitles, a card, a panel */ high: boolean}) {
  const {note, skip, timing} = p.s;
  const text = note?.text || (note ? '' : timing?.text || '');
  const act = note?.act;
  const at = high ? {top: place.top + KEY + 8} : {bottom: place.deck + (skip ? 60 : 0)};
  return (
    <Arrive from={high ? -10 : 10} style={[GLASS, s.news, {left: place.side, maxWidth: Math.min(560, place.width - 2 * place.side)}, at]}>
      {text ? (
        <Text style={[type.name, s.said, act && s.beside]} accessibilityLiveRegion="polite">
          {text}
        </Text>
      ) : null}
      {act ? (
        <Word
          quiet
          label={act.label}
          uiId={act.uiId}
          onPress={() => {
            p.hush();
            act.run();
            p.show();
          }}
        />
      ) : null}
    </Arrive>
  );
}

export const WaitingFor = ({p, place}: {p: Session; place: Place}) =>
  p.s.waiting.length && p.s.party ? (
    <View style={[s.wait, {top: place.top + KEY + 14, left: place.side, right: place.side}]} pointerEvents="none">
      <Text style={[type.name, ON_FILM]} numberOfLines={1} accessibilityLiveRegion="polite">
        {waitingWords(p.s.waiting, myPartyName())}
      </Text>
    </View>
  ) : null;

const Rising = ({emoji, by, left}: {emoji: string; by?: string; left: number}) => {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(a, {toValue: 1, duration: 2500, easing: Easing.out(Easing.quad), useNativeDriver: true}).start();
  }, [a]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[s.react, {left: `${left}%`, opacity: a.interpolate({inputRange: [0, 0.12, 0.75, 1], outputRange: [0, 1, 1, 0]}), transform: [{translateY: a.interpolate({inputRange: [0, 1], outputRange: [20, -110]})}]}]}>
      <Text style={s.emoji} allowFontScaling={false}>
        {emoji}
      </Text>
      {by ? (
        <Text style={[type.tiny, ON_FILM]} maxFontSizeMultiplier={FIXED}>
          {by}
        </Text>
      ) : null}
    </Animated.View>
  );
};
export const Reactions = ({p}: {p: Session}) => (
  <>
    {p.s.reactions.map(r => (
      <Rising key={r.key} emoji={r.emoji} by={r.by} left={r.left} />
    ))}
  </>
);

export const Unlock = ({shell}: {shell: PhoneShell}) => (
  <Arrive from={0} style={[s.unlock, {top: shell.place.top + 1, right: shell.place.side - 8}]}>
    <GlassBtn icon="lockOpen" label="Unlock" says="Unlock the screen" uiId="phone.player.unlock" onPress={() => shell.setLocked(false)} />
  </Arrive>
);

const s = StyleSheet.create({
  skip: {position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 12},
  ask: {flexShrink: 1, textAlign: 'right'},
  news: {position: 'absolute', minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8},
  said: {flexShrink: 1, paddingHorizontal: 10, paddingVertical: 11},
  beside: {paddingRight: 2},
  wait: {position: 'absolute', alignItems: 'center'},
  react: {position: 'absolute', bottom: '24%', alignItems: 'center'},
  emoji: {fontSize: 46, lineHeight: 58},
  unlock: {position: 'absolute'},
});
