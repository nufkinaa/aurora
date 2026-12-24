// What the film asks over its credits: the next episode, how it was, who would like it, the next film of
// the series; and when it stopped and did not come back. A card stands on the controls' place, whether
// they show or not.
import React, {useEffect, useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import {HouseholdPerson, imgSrc} from '../../api';
import {CountLight} from '../../playback/face/Light';
import {canLower} from '../../playback/parts/asks';
import {HOW} from '../../playback/parts/end';
import {at, seasonOf} from '../../playback/parts/label';
import {countHeld} from '../../playback/parts/next';
import {STOPPED} from '../../playback/recovery';
import type {Session} from '../../playback/session';
import {isOpen} from '../../realtime';
import {colors, edge, FIXED, radius, ramp, type} from '../theme';
import Btn from '../ui/Btn';
import Face from '../ui/Face';
import Tap from '../ui/Tap';
import {Place} from './look';
import {Arrive, Word} from './pieces';

const BAR = 4;
/** The one that is asked now. */
export const cardOf = (p: Session) => {
  const s = p.s;
  return s.stop ? StopCard : s.upNext ? NextCard : s.how ? HowCard : s.series ? SeriesCard : null;
};
export const cardWidth = (place: Place) => (place.wide ? Math.min(380, place.width * 0.6) : Math.min(430, place.width - 2 * place.side));

/** The seconds until it begins by itself, as they were when it began to count. */
export const useCounts = (seconds: number | null | undefined) => {
  const [counts, setCounts] = useState(seconds ?? null);
  useEffect(() => setCounts(c => (seconds == null ? null : c ?? seconds)), [seconds]);
  return counts;
};

type CardProps = {
  place: Place;
  picture?: React.ReactNode;
  kicker?: string | null;
  title: string;
  sub?: string | null;
  seconds?: number | null;
  hold?: boolean;
  children: React.ReactNode;
};
function Card({place, picture, kicker, title, sub, seconds, hold, children}: CardProps) {
  const counts = useCounts(seconds);
  const width = cardWidth(place);
  return (
    <Arrive from={18} style={[s.card, {width, right: place.side, bottom: place.deck, padding: place.wide ? 12 : 14}]}>
      <View style={s.about} accessible accessibilityLiveRegion="polite">
        {picture}
        <View style={s.words}>
          {kicker ? (
            <Text style={[type.small, s.kicker]} numberOfLines={1}>
              {kicker}
            </Text>
          ) : null}
          <Text style={type.menu} numberOfLines={2}>
            {title}
          </Text>
          {sub ? (
            <Text style={[type.small, s.kicker]} numberOfLines={3}>
              {sub}
            </Text>
          ) : null}
        </View>
      </View>
      {children}
      {counts != null ? (
        <View style={s.bar} pointerEvents="none">
          <CountLight seconds={counts} width={width} height={BAR} hold={hold} />
        </View>
      ) : null}
    </Arrive>
  );
}

const Acts = ({children}: {children: React.ReactNode}) => <View style={s.acts}>{children}</View>;
const Main = ({label, seconds, uiId, onPress}: {label: string; seconds?: number | null; uiId: string; onPress: () => void}) => (
  <Btn primary small icon="play" uiId={uiId} label={seconds != null ? `${label}  ${Math.max(0, seconds)}` : label} says={label} onPress={onPress} style={s.main} />
);

export function NextCard({p, place}: {p: Session; place: Place}) {
  const {next, still, countdown, scene} = p.s.upNext!;
  const name = [at(next.season, next.episode), next.name && !/^Episode \d+$/.test(next.name) ? next.name : ''].filter(Boolean).join(' · ') || next.label;
  if (still) {
    return (
      <Card place={place} kicker="Nobody touched anything for a while" title="Still watching?" sub={name}>
        <Acts>
          <Main uiId="player.stillwatching.keep" label="Keep watching" onPress={() => p.goNext(next, false)} />
          <Word quiet uiId="player.stillwatching.done" label="Stop here" onPress={p.dismissNext} />
        </Acts>
      </Card>
    );
  }
  const season = seasonOf(p);
  const art = next.kind === 'library' && isOpen() ? imgSrc(`/img/still/${encodeURIComponent(next.id)}`) : null;
  const size = place.wide ? {width: 84, height: 47} : {width: 108, height: 61};
  return (
    <Card
      place={place}
      picture={art ? <Image source={art} style={[s.still, size]} resizeMode="cover" fadeDuration={0} /> : null}
      kicker={season != null && next.season !== season ? `Season ${next.season} is here` : 'Next episode'}
      title={name}
      sub={scene ? 'There is a scene after the credits' : null}
      seconds={countdown}
      hold={countHeld(p)}>
      <Acts>
        <Main uiId="player.upnext.play" label={next.kind === 'stream' ? 'Get it' : 'Play'} seconds={countdown} onPress={() => p.goNext(next, false)} />
        <Word quiet uiId="player.upnext.dismiss" label={p.over ? 'Not now' : 'Watch the credits'} onPress={p.dismissNext} />
      </Acts>
    </Card>
  );
}

export const HowAnswers = ({p, middle}: {p: Session; middle?: boolean}) => (
  <View style={[s.answers, middle && s.middle]}>
    {HOW.map(([how, words]) => (
      <Word key={how} tight uiId="player.end.rate" label={words} onPress={() => p.rate(how)} />
    ))}
  </View>
);
const Who = ({p, person}: {p: Session; person: HouseholdPerson}) => {
  const told = p.s.told[person.id];
  return (
    <Tap uiId="player.end.tell" accessibilityRole="button" accessibilityLabel={told ? `${person.name}, ${told}` : `Tell ${person.name}`} disabled={told === 'Sent'} onPress={() => p.tellPerson(person)} style={s.person}>
      <Face who={person} size={58} />
      <Text style={[type.buttonSmall, s.personName]} numberOfLines={1} maxFontSizeMultiplier={FIXED}>
        {person.name}
      </Text>
      <Text style={[type.small, told === 'Sent' && s.sent]} numberOfLines={1} maxFontSizeMultiplier={FIXED}>
        {told || ' '}
      </Text>
    </Tap>
  );
};
export const People = ({p, middle}: {p: Session; middle?: boolean}) => (
  <View style={[s.people, middle && s.middle]}>
    {p.s.people.map(x => (
      <Who key={x.id} p={p} person={x} />
    ))}
  </View>
);

export function HowCard({p, place}: {p: Session; place: Place}) {
  const people = p.s.how === 'people';
  return (
    <Card key={p.s.how} place={place} title={people ? 'Who would like it?' : 'How was it?'}>
      {people ? <People p={p} /> : <HowAnswers p={p} />}
      <View style={s.later}>
        <Word quiet uiId="player.upnext.dismiss" label={people ? 'Done' : 'Not now'} onPress={p.afterHow} />
      </View>
    </Card>
  );
}

/** Offered over the credits: it waits to be asked. */
export function SeriesCard({p, place}: {p: Session; place: Place}) {
  const {next, plan} = p.s.series!;
  const plays = plan.primary === 'play';
  return (
    <Card place={place} kicker={`Next in the series, ${next.position} of ${next.total}`} title={next.entry.title}>
      <Acts>
        {plays ? <Main uiId="player.franchise.play" label="Play" onPress={() => p.goSeries(false)} /> : <Btn primary small uiId="player.franchise.open" label="Open it" onPress={() => p.goSeries(false)} style={s.main} />}
        <Word quiet uiId="player.franchise.dismiss" label="Watch the credits" onPress={p.dismissNext} />
      </Acts>
    </Card>
  );
}

export function StopCard({p, place}: {p: Session; place: Place}) {
  return (
    <Card place={place} title="Playback stopped" sub={STOPPED}>
      <Acts>
        <Btn primary small uiId={p.s.stop === 'film' ? 'player.retry' : 'player.stall.retry'} label="Try again" onPress={p.tryAgain} style={s.main} />
        {canLower(p) ? <Word uiId="player.stall.lower" label="Lighter picture" onPress={() => p.lower()} /> : null}
      </Acts>
    </Card>
  );
}

const s = StyleSheet.create({
  card: {position: 'absolute', gap: 12, borderRadius: radius.panel, overflow: 'hidden', backgroundColor: colors.panel, experimental_backgroundImage: ramp.panel, ...edge},
  about: {flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 2},
  words: {flex: 1, minWidth: 0},
  kicker: {color: colors.textDim},
  still: {borderRadius: radius.picture - 2, backgroundColor: colors.fillStrong},
  acts: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6},
  main: {minHeight: 48},
  bar: {position: 'absolute', left: 0, right: 0, bottom: 0},
  answers: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  middle: {justifyContent: 'center'},
  later: {alignItems: 'flex-start', marginTop: -6, marginBottom: -4},
  people: {flexDirection: 'row', gap: 8},
  person: {width: 104, alignItems: 'center', gap: 4, paddingVertical: 4},
  personName: {maxWidth: 100},
  sent: {color: colors.good},
});
