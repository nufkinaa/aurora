// The cards of a room that is choosing: one poster at a time, answered with the finger or a button. Right is
// yes, left is no, down is maybe; the card follows and shows what it will say (specs/AuroraSwipe). An answer
// counts here at once and is sent behind it; one the server did not take comes back the way it went.
import React, {useEffect, useRef, useState} from 'react';
import {StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Clock, Seats} from './Room';
import {artNow} from '../../artPrefetch';
import {addedLine, cardMeta, GroupCard, GroupSession, GroupVerdict, seenLine, unanswered} from '../../groupPick';
import AuroraSwipe from '../../specs/AuroraSwipeNativeComponent';
import {uiHit} from '../../telemetry';
import {phoneNative} from '../native';
import Btn, {IconBtn} from '../ui/Btn';
import Pic, {artSrc} from '../ui/Pic';
import {colors, radius, space, type} from '../theme';

const ANSWERS: {verdict: GroupVerdict; way: string; word: string; uiId: string}[] = [
  {verdict: 'no', way: 'left', word: 'No', uiId: 'group.no'},
  {verdict: 'maybe', way: 'down', word: 'Maybe', uiId: 'group.maybe'},
  {verdict: 'yes', way: 'right', word: 'Yes', uiId: 'group.yes'},
];
const WIDEST = 430;

type Props = {
  s: GroupSession;
  receivedAt: () => number;
  colours: Record<string, string | undefined>;
  canUndo: boolean;
  onVote: (card: GroupCard, verdict: GroupVerdict) => void;
  onUndo: () => void;
  onAdd: () => void;
  onLeave: () => void;
};

export default function VoteDeck({s, receivedAt, colours, canUndo, onVote, onUndo, onAdd, onLeave}: Props) {
  const insets = useSafeAreaInsets();
  const {width, height, fontScale} = useWindowDimensions();
  const beside = width > height;
  const left = unanswered(s);
  const [now, next] = left;
  const [room, setRoom] = useState({w: 0, h: 0});
  const w = Math.round(Math.min(room.w, (room.h * 2) / 3, WIDEST));
  const [send, setSend] = useState('');
  const presses = useRef({all: 0, open: 0}).current;

  // a card that was here before comes back from where it went
  const went = useRef(new Map<string, string>()).current;
  const shown = useRef<{key?: string; n: number}>({n: 0});
  if (shown.current.key !== now?.key) shown.current = {key: now?.key, n: shown.current.n + 1};

  // the posters after the next one are asked for before they are needed
  useEffect(() => {
    if (w) artNow(left.slice(2, 5).map(c => artSrc(c.poster, w).src));
  }, [now?.key, w]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!now) return null;
  const press = (way: string) => {
    phoneNative.haptic('tick');
    presses.open = 1;
    setSend(`${way} ${++presses.all}`);
  };
  const away = (way: string) => {
    const a = ANSWERS.find(x => x.way === way);
    if (!a) return;
    if (!presses.open) uiHit(a.uiId, 'touch');
    presses.open = 0;
    went.set(now.key, way);
    onVote(now, a.verdict);
  };
  const note = [addedLine(now.addedBy), seenLine(now.seenBy)].filter(Boolean).join('. ');
  const about = (
    <View style={[s2.about, {minHeight: 104 * Math.max(1, fontScale)}, beside && s2.aboutBeside]} accessibilityLiveRegion="polite">
      <Text style={[type.sheet, s2.centre, beside && s2.side]} numberOfLines={beside ? 2 : 1} accessibilityRole="header">
        {now.title}
      </Text>
      <Text style={[type.small, s2.meta, beside && s2.side]} numberOfLines={1}>
        {[cardMeta(now), now.lib && 'Ready to play'].filter(Boolean).join(' · ')}
      </Text>
      <Text style={[type.small, s2.line, beside && s2.side]} numberOfLines={2}>
        {note || now.line || ''}
      </Text>
    </View>
  );
  const buttons = (
    <>
      <View style={s2.answers}>
        {ANSWERS.map(a => (
          <Btn key={a.verdict} wide primary={a.verdict === 'yes'} label={a.word} uiId={a.uiId} onPress={() => press(a.way)} style={s2.answer} />
        ))}
      </View>
      <View style={s2.foot}>
        <View style={s2.end}>
          <Btn quiet small label="Undo" uiId="group.undo" disabled={!canUndo} onPress={onUndo} />
        </View>
        <Text style={type.small}>{`${s.deck.length - left.length + 1} of ${s.deck.length}`}</Text>
        <View style={[s2.end, s2.last]}>
          <Btn quiet small label="Add a title" uiId="group.add" onPress={onAdd} />
        </View>
      </View>
    </>
  );
  return (
    <View style={[s2.root, {paddingTop: insets.top + 6, paddingBottom: insets.bottom + 6, paddingLeft: space.page + insets.left, paddingRight: space.page + insets.right}]}>
      <View style={s2.top}>
        <IconBtn icon="close" says="Leave" uiId="group.leave" onPress={onLeave} style={s2.close} />
        <Seats s={s} colours={colours} small />
        <View style={s2.time}>
          <Clock s={s} receivedAt={receivedAt} />
        </View>
      </View>
      <View style={[s2.table, beside && s2.beside]}>
        <View style={s2.room} onLayout={e => setRoom({w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height})}>
          {w ? (
            <AuroraSwipe style={{width: w, height: w * 1.5}} card={`${shown.current.n} ${now.key}`} ways="left right down" turn={0.04} restScale={0.94} restAlpha={0.35} from={went.get(now.key) || ''} send={send} onAway={e => away(e.nativeEvent.way)}>
              {next ? <Card key={next.key} role="under" card={next} w={w} /> : null}
              <Card key={now.key} role="card" card={now} w={w} />
            </AuroraSwipe>
          ) : null}
        </View>
        {beside ? (
          <View style={s2.right}>
            {about}
            {buttons}
          </View>
        ) : null}
      </View>
      {beside ? null : about}
      {beside ? null : buttons}
    </View>
  );
}

const Card = React.memo(function Card({role, card, w}: {role: 'card' | 'under'; card: GroupCard; w: number}) {
  const on = role === 'card';
  return (
    <View nativeID={role} collapsable={false} style={s2.card} accessible={on} accessibilityLabel={card.title} importantForAccessibility={on ? 'yes' : 'no-hide-descendants'}>
      <Pic from={[card.poster]} width={w} name={card.title} radius={radius.panel} />
      {ANSWERS.map(a => (
        <View key={a.way} nativeID={`mark-${a.way}`} collapsable={false} style={s2.mark}>
          <Text style={s2.word} allowFontScaling={false}>
            {a.word}
          </Text>
        </View>
      ))}
    </View>
  );
});

const s2 = StyleSheet.create({
  root: {flex: 1},
  top: {flexDirection: 'row', alignItems: 'center', minHeight: 52, gap: 6},
  close: {marginLeft: -13},
  time: {minWidth: 70, alignItems: 'flex-end'},
  // (a card pulled down goes over the words)
  table: {flex: 1, zIndex: 1, marginTop: 8, marginBottom: 14},
  beside: {flexDirection: 'row', gap: 28, marginTop: 0, marginBottom: 4},
  room: {flex: 1, zIndex: 1, alignItems: 'center', justifyContent: 'center'},
  right: {flex: 1.25, justifyContent: 'center'},
  card: {...StyleSheet.absoluteFill, borderRadius: radius.panel, backgroundColor: colors.picture},
  mark: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 70,
    paddingBottom: 22,
    alignItems: 'center',
    borderBottomLeftRadius: radius.panel,
    borderBottomRightRadius: radius.panel,
    opacity: 0,
    experimental_backgroundImage: 'linear-gradient(0deg, rgba(7,7,13,0.88), rgba(7,7,13,0))',
  },
  word: {color: colors.text, fontSize: 36, lineHeight: 42, fontWeight: '700', letterSpacing: -1},
  about: {alignItems: 'center'},
  aboutBeside: {alignItems: 'flex-start'},
  centre: {textAlign: 'center'},
  side: {textAlign: 'left'},
  meta: {color: colors.textDim, marginTop: 3, textAlign: 'center'},
  line: {color: colors.textDim, marginTop: 5, textAlign: 'center'},
  answers: {flexDirection: 'row', gap: 10, marginTop: 10},
  answer: {minHeight: 60, flexBasis: 0},
  foot: {flexDirection: 'row', alignItems: 'center', marginTop: 4},
  end: {flex: 1, flexDirection: 'row', marginLeft: -12},
  last: {justifyContent: 'flex-end', marginLeft: 0, marginRight: -12},
});
