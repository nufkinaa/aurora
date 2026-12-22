// Watching together: what it is before it starts; whom to ask in; then who is here, the way in for
// others, a face to send, and the way out.
import React, {useCallback, useRef, useState} from 'react';
import {ActivityIndicator, Share, StyleSheet, Text, View} from 'react-native';
import {getBaseUrl, HouseholdPerson} from '../../api';
import {useAskIn} from '../../askIn';
import {iso, ltr} from '../../householdRecs';
import {nextHost, party, REACTIONS, sendPartyReaction} from '../../party';
import {at, episodeOf, nameOf, seasonOf} from '../../playback/parts/label';
import type {Session} from '../../playback/session';
import {colors, radius, type} from '../theme';
import Btn from '../ui/Btn';
import Face from '../ui/Face';
import Icon from '../ui/Icon';
import Tap from '../ui/Tap';
import {Heads, IN, Said, useBack} from './Panel';

const Who = React.memo(function Who({who, asked, onAsk}: {who: HouseholdPerson; asked: boolean; onAsk: (who: HouseholdPerson) => void}) {
  const off = who.state !== 'ok';
  const sub = who.line || (asked ? 'Asked' : null);
  return (
    <Tap flat hitSlop={0} uiId="party.ask.person" disabled={off || asked} accessibilityRole="button" accessibilityState={{disabled: off, selected: asked}} accessibilityLabel={[`Ask ${who.name} in`, sub].filter(Boolean).join(', ')} onPress={() => onAsk(who)} style={[s.member, off && s.away]}>
      <Face who={who} size={38} />
      <View style={s.name}>
        <Text style={type.name} numberOfLines={1}>
          {ltr(iso(who.name))}
        </Text>
        {sub ? (
          <Text style={type.small} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      {asked ? <Icon name="check" size={21} color={colors.good} /> : null}
    </Tap>
  );
});

// Everyone here: a press asks them in, there and then.
const Ask = ({p}: {p: Session}) => {
  const {rows, loading, asked, ask} = useAskIn(p);
  const now = useRef(ask);
  now.current = ask;
  const press = useCallback((who: HouseholdPerson) => void now.current(who), []);
  return (
    <>
      <Heads>Who is coming?</Heads>
      {loading ? <ActivityIndicator color={colors.text} style={s.wait} /> : null}
      {!loading && !rows.length ? <Said>Everybody here is watching already</Said> : null}
      {rows.map(({key, head, p: who}) =>
        who ? (
          <Who key={key} who={who} asked={asked.has(who.id)} onAsk={press} />
        ) : (
          <Text key={key} style={[type.small, s.group]} accessibilityRole="header">
            {head}
          </Text>
        ),
      )}
    </>
  );
};

export default function TogetherPanel({p}: {p: Session}) {
  const one = p.s.party;
  const [asking, setAsking] = useState(false);
  useBack(asking, () => setAsking(false));
  if (asking) return <Ask p={p} />;
  if (!one) {
    return (
      <>
        <Heads>Watch together</Heads>
        <Said>Everyone sees the same moment: play, pause and jumps are shared, and nobody is left behind while theirs loads.</Said>
        <Btn primary uiId="player.party.ask" label="Ask somebody in" onPress={() => setAsking(true)} style={s.main} />
        <Btn quiet uiId="player.party.start" label="Start with a link" onPress={() => void p.startParty()} style={s.main} />
      </>
    );
  }
  const leads = party.role === 'host';
  const next = nextHost();
  const invite = () => {
    const what = [nameOf(p), at(seasonOf(p), episodeOf(p))].filter(Boolean).join(' ');
    const url = `${getBaseUrl()}/#/party/${one.code}`;
    Share.share({message: `Watch ${what} with me on Aurora. Code ${one.code}: ${url}`, title: 'Watch together'}).catch(() => {});
  };
  return (
    <>
      <Heads>Watching together</Heads>
      {one.members.map(m => (
        <View key={m.id} style={[s.member, m.away && s.away]} accessible>
          <Face who={m} size={38} />
          <Text style={[type.name, s.name]} numberOfLines={1}>
            {m.id === party.me ? 'You' : m.name}
          </Text>
          <Text style={type.small}>{m.away ? 'Coming back' : one.host?.id === m.id ? 'Started it' : 'Here'}</Text>
        </View>
      ))}
      <Btn primary uiId="player.party.ask" label="Ask somebody in" onPress={() => setAsking(true)} style={s.main} />
      <Btn quiet uiId="player.party.share" label="Send the link" onPress={invite} style={s.main} />
      <Text style={[type.body, s.code]} accessibilityLabel={`or the code ${one.code.split('').join(' ')}`}>
        {'or the code  '}
        <Text style={s.letters}>{one.code}</Text>
      </Text>
      {next ? (
        <View style={s.faces}>
          {REACTIONS.map(e => (
            <Tap key={e} uiId="player.party.react" hitSlop={0} accessibilityRole="button" accessibilityLabel={`Send ${e}`} onPress={() => sendPartyReaction(e)} style={s.face}>
              <Text style={s.emoji} allowFontScaling={false}>
                {e}
              </Text>
            </Tap>
          ))}
        </View>
      ) : null}
      <View style={s.out}>
        {leads && next ? <Btn quiet small uiId="player.party.handover" label="Leave it to them" says={`Leave, ${next.name} has it then`} onPress={p.handOver} /> : null}
        <Btn quiet small uiId="player.party.end" label={!leads ? 'Leave' : next ? 'End it for everyone' : 'Stop'} onPress={p.endParty} />
      </View>
    </>
  );
}

const s = StyleSheet.create({
  main: {marginHorizontal: IN - 10, marginVertical: 6},
  member: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingHorizontal: IN - 10, borderRadius: radius.picture, overflow: 'hidden'},
  away: {opacity: 0.55},
  group: {paddingHorizontal: IN - 10, paddingTop: 12, paddingBottom: 4},
  wait: {alignSelf: 'flex-start', marginLeft: IN - 10, marginVertical: 14},
  name: {flex: 1},
  code: {textAlign: 'center', paddingVertical: 8},
  letters: {color: colors.text, fontSize: 18.6, fontWeight: '700', letterSpacing: 2.6},
  faces: {flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 6, paddingTop: 4, borderTopWidth: 1, borderTopColor: colors.line},
  face: {minWidth: 40, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.picture, flexShrink: 1},
  emoji: {fontSize: 23, lineHeight: 32},
  out: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6},
});
