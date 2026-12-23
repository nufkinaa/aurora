// The people of a room that chooses together, and its clock.
import React, {useEffect, useState} from 'react';
import {StyleProp, StyleSheet, Text, TextStyle, View} from 'react-native';
import Svg, {Circle, Defs, LinearGradient, Stop} from 'react-native-svg';
import Face from './Face';
import {GroupMember, GroupSession, peopleOf, timeLeft} from '../groupPick';
import {shareOf} from '../groupPickTv';
import theme from '../theme';

const {colors, track} = theme;

// One seat per device that answers. The light around a face is how far that person is.
export function Seats({s, small, centre}: {s: GroupSession | null; small?: boolean; centre?: boolean}) {
  const all = s ? peopleOf(s).filter(m => s.phase === 'lobby' || m.role === 'voter') : [];
  const size = small ? 30 : all.length > 6 ? 42 : 56;
  return (
    <View style={[styles.seats, small && styles.seatsSmall, centre ? styles.centre : !small && styles.atEdge, !small && {minHeight: 108}]}>
      {all.map(m => (
        <Seat key={m.id} m={m} share={shareOf(s!, m)} rings={s!.phase !== 'lobby'} size={size} bare={small} note={size === 56} />
      ))}
    </View>
  );
}

type SeatProps = {m: GroupMember; share: number; rings: boolean; size: number; bare?: boolean; note: boolean};
// (every copy of the room brings new objects for the same people)
const SHOWN = ['name', 'avatar', 'avatarImage', 'color', 'away', 'role', 'on'] as const;
const sameSeat = (a: SeatProps, b: SeatProps) =>
  a.share === b.share && a.rings === b.rings && a.size === b.size && a.bare === b.bare && a.note === b.note && SHOWN.every(k => a.m[k] === b.m[k]);
const Seat = React.memo(function Seat({m, share, rings, size, bare, note}: SeatProps) {
  const box = size + 12;
  const r = size / 2 + 4;
  const whole = 2 * Math.PI * r;
  return (
    <View style={[{width: bare ? box : size + 26}, styles.seat, m.away && styles.away]} accessible accessibilityLabel={m.name}>
      <View style={[styles.face, {width: box, height: box}]}>
        {rings ? (
          <Svg width={box} height={box} style={styles.ring}>
            <Defs>
              <LinearGradient id="light" x1="0" y1="0" x2="1" y2="1">
                {track.colors.map((c, i) => (
                  <Stop key={c} offset={track.stops[i]} stopColor={c} />
                ))}
              </LinearGradient>
            </Defs>
            <Circle cx={box / 2} cy={box / 2} r={r} fill="none" stroke={colors.line} strokeWidth={2.5} />
            {share > 0 ? <Circle cx={box / 2} cy={box / 2} r={r} fill="none" stroke="url(#light)" strokeWidth={2.5} strokeLinecap="round" strokeDasharray={[whole * share, whole]} /> : null}
          </Svg>
        ) : null}
        <Face name={m.name} emoji={m.avatar} uri={m.avatarImage} color={m.color} size={size} />
      </View>
      {bare ? null : (
        <Text style={styles.name} numberOfLines={1}>
          {m.name}
        </Text>
      )}
      {bare || !note ? null : (
        <Text style={styles.note} numberOfLines={1}>
          {m.away ? 'Away' : m.role === 'screen' ? 'Screen' : m.on || ''}
        </Text>
      )}
    </View>
  );
}, sameSeat);

/** "2:31 left". It counts by itself: the page is not drawn again every second. */
export function Clock({s, receivedAt, style}: {s: GroupSession; receivedAt: () => number; style?: StyleProp<TextStyle>}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return <Text style={[styles.clock, style]}>{timeLeft(s, Date.now() - receivedAt()) || ' '}</Text>;
}

const styles = StyleSheet.create({
  seats: {flexDirection: 'row', flexWrap: 'wrap', gap: 10},
  seatsSmall: {flex: 1, flexWrap: 'nowrap', gap: 6, overflow: 'hidden'},
  centre: {justifyContent: 'center'},
  atEdge: {marginLeft: -13}, // (a seat is wider than its face: the first face stands on the line of the words)
  seat: {alignItems: 'center'},
  away: {opacity: 0.45},
  face: {alignItems: 'center', justifyContent: 'center'},
  ring: {position: 'absolute', transform: [{rotate: '-90deg'}]},
  name: {color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '600', marginTop: 2},
  note: {color: colors.textDim, fontSize: 14, lineHeight: 18},
  clock: {color: colors.textDim, fontSize: 17, lineHeight: 24, fontWeight: '600', fontVariant: ['tabular-nums']},
});
