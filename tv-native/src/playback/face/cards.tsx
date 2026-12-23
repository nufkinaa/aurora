// The questions the film asks over its credits, and when it has stopped: the next episode, how it was,
// who would like it, the next film of the series, and what to do now.
import React, {useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import {HouseholdPerson, imgSrc} from '../../api';
import Face from '../../components/Face';
import Focusable from '../../components/Focusable';
import theme from '../../theme';
import {canLower} from '../parts/asks';
import {HOW} from '../parts/end';
import {at, seasonOf} from '../parts/label';
import {countHeld, stillOf} from '../parts/next';
import {STOPPED} from '../recovery';
import type {Session} from '../session';
import Foot, {Answer, useHeard} from './Foot';

const {colors, fontSize} = theme;
type First = React.Ref<unknown>;

// (one that cannot be made leaves no empty box)
const Still = ({id}: {id: string}) => {
  const src = imgSrc(stillOf(id));
  const [none, setNone] = useState(false);
  return src && !none ? <Image source={src} style={styles.still} resizeMode="cover" fadeDuration={0} onError={() => setNone(true)} /> : null;
};
export function NextCard({p, first}: {p: Session; first: First}) {
  const {next, still, countdown, scene} = p.s.upNext!;
  const name = [at(next.season, next.episode), next.name && !/^Episode \d+$/.test(next.name) ? next.name : ''].filter(Boolean).join(' · ') || next.label;
  if (still) {
    return (
      <Foot kicker="Nobody touched anything for a while" title="Still watching?" sub={name}>
        <Answer first={first} primary uiId="player.stillwatching.keep" label="Keep watching" onPress={() => p.goNext(next, false)} />
        <Answer uiId="player.stillwatching.done" label="Stop here" onPress={p.dismissNext} />
      </Foot>
    );
  }
  const season = seasonOf(p);
  return (
    <Foot
      picture={next.kind === 'library' ? <Still key={next.id} id={next.id} /> : null}
      kicker={season != null && next.season !== season ? `Season ${next.season} is here` : 'Next episode'}
      title={name}
      sub={scene ? 'There is a scene after the credits' : null}
      seconds={countdown}
      hold={countHeld(p)}>
      <Answer
        first={first}
        primary
        uiId="player.upnext.play"
        label={next.kind === 'stream' ? 'Get it' : countdown != null ? `Play (${Math.max(0, countdown)})` : 'Play'}
        onPress={() => p.goNext(next, false)}
      />
      <Answer uiId="player.upnext.dismiss" label={p.over ? 'Not now' : 'Watch the credits'} onPress={p.dismissNext} />
    </Foot>
  );
}

const FACE = 64;
const Who = ({p, person, first}: {p: Session; person: HouseholdPerson; first?: First}) => (
  <View style={styles.person}>
    <Focusable ref={first as never} round uiId="player.end.tell" hasTVPreferredFocus={!!first} accessibilityLabel={`Tell ${person.name}`} onPress={useHeard()(() => p.tellPerson(person))}>
      <Face name={person.name} uri={person.avatarImage} emoji={person.avatar} color={person.color} size={FACE} />
    </Focusable>
    <Text style={styles.name} numberOfLines={1}>
      {p.s.told[person.id] || person.name}
    </Text>
  </View>
);
export const HowAnswers = ({p, first}: {p: Session; first: First}) => (
  <>
    {HOW.map(([how, words], i) => (
      <Answer key={how} first={i ? undefined : first} uiId="player.end.rate" label={words} onPress={() => p.rate(how)} />
    ))}
  </>
);
export const PeopleAnswers = ({p, first}: {p: Session; first: First}) => (
  <>
    {p.s.people.map((x, i) => (
      <Who key={x.id} p={p} person={x} first={i ? undefined : first} />
    ))}
    <View style={styles.beside}>
      <Answer uiId="player.upnext.dismiss" label="Done" onPress={p.afterHow} />
    </View>
  </>
);
export function HowCard({p, first}: {p: Session; first: First}) {
  if (p.s.how === 'people') {
    return (
      <Foot key="people" title="Who would like it?">
        <PeopleAnswers p={p} first={first} />
      </Foot>
    );
  }
  return (
    <Foot key="how" title="How was it?">
      <HowAnswers p={p} first={first} />
      <Answer uiId="player.upnext.dismiss" label="Not now" onPress={p.afterHow} />
    </Foot>
  );
}

/** Offered over the credits: it waits to be asked. */
export function SeriesCard({p, first}: {p: Session; first: First}) {
  const {next, plan} = p.s.series!;
  const plays = plan.primary === 'play';
  return (
    <Foot kicker={`Next in the series, ${next.position} of ${next.total}`} title={next.entry.title}>
      <Answer first={first} primary uiId={plays ? 'player.franchise.play' : 'player.franchise.open'} label={plays ? 'Play' : 'Open it'} onPress={() => p.goSeries(false)} />
      <Answer uiId="player.franchise.dismiss" label="Watch the credits" onPress={p.dismissNext} />
    </Foot>
  );
}

export function StopCard({p, first}: {p: Session; first: First}) {
  return (
    <Foot title="Playback stopped" sub={STOPPED}>
      <Answer first={first} primary uiId={p.s.stop === 'film' ? 'player.retry' : 'player.stall.retry'} label="Try again" onPress={p.tryAgain} />
      {canLower(p) ? <Answer uiId="player.stall.lower" label="Lighter picture" onPress={() => p.lower()} /> : null}
      <Answer uiId="player.back" label="Back" onPress={p.leave} />
    </Foot>
  );
}

const styles = StyleSheet.create({
  still: {width: 176, height: 99, borderRadius: 12, backgroundColor: colors.picture},
  person: {width: 92, alignItems: 'center'},
  // level with the faces, not with the names under them
  beside: {alignSelf: 'flex-start', height: FACE + 6, justifyContent: 'center'},
  name: {color: colors.text, fontSize: fontSize.small, lineHeight: 19, fontWeight: '600', marginTop: 6, maxWidth: 92, textAlign: 'center'},
});
