// The room of "Choose together": the people in it, its clock, and the page that says one thing large.
import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import Svg, {Circle, Defs, LinearGradient, Stop} from 'react-native-svg';
import {api} from '../../api';
import {GroupMember, GroupSession, peopleOf, secondsLeft, timeLeft} from '../../groupPick';
import {shareOf} from '../../groupPickTv';
import {useCalm} from '../../play/anim';
import AuroraHeroArt from '../../specs/AuroraHeroArtNativeComponent';
import {useDockHeight} from '../ui/Dock';
import Face from '../ui/Face';
import {useBarBottom} from '../ui/Top';
import {colors, size, space, track, type} from '../theme';

/** Everybody's own colour, behind their face. */
export const useColours = () => {
  const [of, setOf] = useState<Record<string, string | undefined>>({});
  useEffect(() => {
    let on = true;
    api.profiles().then(all => on && setOf(Object.fromEntries(all.map(p => [p.id, p.color]))), () => {});
    return () => {
      on = false;
    };
  }, []);
  return of;
};

type Colours = Record<string, string | undefined>;
/** One seat for each phone that answers. The light round a face is how far that person is. */
export function Seats({s, colours, small}: {s: GroupSession; colours: Colours; small?: boolean}) {
  const all = peopleOf(s).filter(m => s.phase === 'lobby' || m.role === 'voter');
  const face = small ? (all.length > 5 ? 24 : 32) : all.length > 6 ? 46 : 58;
  return (
    <View style={[st.seats, small && st.seatsSmall]}>
      {all.map(m => (
        <Seat key={m.id} m={m} colour={colours[m.profileId]} share={shareOf(s, m)} rings={s.phase !== 'lobby'} face={face} small={small} />
      ))}
    </View>
  );
}

const Seat = React.memo(function Seat({m, colour, share, rings, face, small}: {m: GroupMember; colour?: string; share: number; rings: boolean; face: number; small?: boolean}) {
  const line = small ? 2.5 : 3;
  const box = face + (small ? 8 : 12);
  const r = (box - line) / 2;
  const round = 2 * Math.PI * r;
  const note = m.away ? 'Away' : m.role === 'screen' ? 'Screen' : m.on || '';
  return (
    <View style={[small ? null : st.seat, m.away && st.away]} accessible accessibilityLabel={[m.name, note, rings && (share >= 1 ? 'done' : `${Math.round(share * 100)} percent`)].filter(Boolean).join(', ')}>
      <View style={[st.face, {width: box, height: box}]}>
        {rings ? (
          <Svg width={box} height={box} style={st.ring}>
            <Defs>
              <LinearGradient id="light" x1="0" y1="0" x2="1" y2="1">
                {track.colors.map((c, i) => (
                  <Stop key={c} offset={track.stops[i]} stopColor={c} />
                ))}
              </LinearGradient>
            </Defs>
            <Circle cx={box / 2} cy={box / 2} r={r} fill="none" stroke={colors.fillStrong} strokeWidth={line} />
            {share > 0 ? <Circle cx={box / 2} cy={box / 2} r={r} fill="none" stroke="url(#light)" strokeWidth={line} strokeLinecap="round" strokeDasharray={[round * share, round]} /> : null}
          </Svg>
        ) : null}
        <View style={{borderRadius: face, overflow: 'hidden'}}>
          <Face who={{name: m.name, avatar: m.avatar || undefined, avatarImage: m.avatarImage || undefined, color: colour}} size={face} />
        </View>
      </View>
      {small ? null : (
        <>
          <Text style={[type.buttonSmall, st.name]} numberOfLines={1}>
            {m.name}
          </Text>
          {note ? <Text style={type.small}>{note}</Text> : null}
        </>
      )}
    </View>
  );
});

/** "2:31 left". It counts by itself: the page is not drawn again every second. */
export function Clock({s, receivedAt}: {s: GroupSession; receivedAt: () => number}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const since = Date.now() - receivedAt();
  const words = timeLeft(s, since);
  return <Text style={[st.clock, !!words && secondsLeft(s, since) <= 20 && st.hurry]}>{words || ' '}</Text>;
}

/** Aurora at work: the sun goes along the planet's edge, there and back. */
export function Horizon({busy, share = 0}: {busy?: boolean; share?: number}) {
  const calm = useCalm();
  const [far, setFar] = useState(false);
  useEffect(() => {
    if (!busy || calm) return;
    const t = setInterval(() => setFar(v => !v), 1250);
    return () => clearInterval(t);
  }, [busy, calm]);
  return <AuroraHeroArt style={StyleSheet.absoluteFill} pointerEvents="none" bend={size.bend * 2} progress={busy ? (calm ? 0.5 : far ? 0.82 : 0.18) : share} />;
}

/** The first of three buttons: a line of its own, so that the words of the others fit. */
export const FIRST = {minWidth: '100%'} as const; // (a flexBasis would keep the old width when the phone is turned)

/** One thing said large, what it is about, the people, and what can be done. */
export function Said({title, under, busy, children, foot, below}: {title: string; under?: React.ReactNode; busy?: boolean; children?: React.ReactNode; foot?: React.ReactNode; /** under the buttons */ below?: React.ReactNode}) {
  const dock = useDockHeight();
  const top = useBarBottom();
  const {height} = useWindowDimensions();
  return (
    <View style={[st.said, {paddingBottom: dock}]}>
      {busy ? (
        <View style={[StyleSheet.absoluteFill, {bottom: dock + 40}]}>
          <Horizon busy />
        </View>
      ) : null}
      <ScrollView contentContainerStyle={[st.middle, {minHeight: height - dock, paddingTop: top}]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text style={[type.page, st.centre, st.title]} accessibilityRole="header">
          {title}
        </Text>
        {typeof under === 'string' ? <Text style={[type.body, st.centre, st.under]} textBreakStrategy="balanced">{under}</Text> : under ? <View style={st.under}>{under}</View> : null}
        {children}
        {foot ? <View style={st.acts}>{foot}</View> : null}
        {below}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  seats: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 12, rowGap: 14},
  seatsSmall: {flex: 1, flexWrap: 'nowrap', gap: 5},
  seat: {alignItems: 'center', minWidth: 74, maxWidth: 104},
  away: {opacity: 0.45},
  face: {alignItems: 'center', justifyContent: 'center'},
  ring: {position: 'absolute', transform: [{rotate: '-90deg'}]},
  name: {marginTop: 4, maxWidth: '100%'},
  clock: {color: colors.textDim, fontSize: 16, lineHeight: 24},
  hurry: {color: colors.text, fontWeight: '600'},
  said: {flex: 1},
  middle: {justifyContent: 'center', alignItems: 'center', paddingHorizontal: space.page, paddingBottom: 60},
  centre: {textAlign: 'center'},
  title: {maxWidth: 340},
  under: {marginTop: 12, maxWidth: 360},
  acts: {alignSelf: 'center', width: '100%', maxWidth: 480, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 40},
});
