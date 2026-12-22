// The gear: how fast, how good, when to stop, other versions, watching together, and what to do when
// something is wrong. Its two further pages are the same panel, so Back goes one step at a time.
import React, {useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Face from '../../components/Face';
import Focusable from '../../components/Focusable';
import Line from '../../components/Line';
import Sheet, {Group, Say} from '../../components/Sheet';
import Words, {Word} from '../../components/Words';
import {nextHost, party, REACTIONS, sendPartyReaction} from '../../party';
import theme from '../../theme';
import {withoutShow} from '../skipRules';
import {canLower, getAnother, isLight, playBest, tellTrouble, tellWrongIntro, toVersions, useOthers} from '../parts/asks';
import type {Session} from '../session';

const {colors, fontSize} = theme;
const SPEEDS: Word[] = [0.75, 1, 1.25, 1.5, 2].map(r => ({id: String(r), label: r === 1 ? 'Normal' : String(r)}));
const PICTURES: Word[] = [
  {id: 'best', label: 'Best'},
  {id: 'less', label: 'Less data'},
];
const SLEEPS: Word[] = [
  {id: 'off', label: 'Off'},
  {id: '30', label: '30 min'},
  {id: '60', label: '1 hour'},
  {id: 'end', label: 'At the end'},
];

const Row = ({title, words, on, uiId, claim, onPick}: {title: string; words: Word[]; on: string; uiId: string; claim?: boolean; onPick: (id: string) => void}) => (
  <>
    <Group>{title}</Group>
    <View style={styles.words}>
      <Words words={words} on={on} onPick={onPick} edgeLeft={false} inset={13} claimFocus={claim} uiId={uiId} />
    </View>
  </>
);

const Wrong = ({p, another}: {p: Session; another: boolean}) => (
  <>
    {another ? <Line focus uiId="player.replace" label="The picture, the sound or the subtitles" sub="Aurora finds another version" onPress={() => getAnother(p)} /> : null}
    {p.intro || p.autoIntro ? <Line focus={!another} uiId="player.report" label="Skip intro is at the wrong place" onPress={() => tellWrongIntro(p)} /> : null}
    <Line focus={!another && !p.intro && !p.autoIntro} uiId="player.report" label="Something else" onPress={() => tellTrouble(p)} />
  </>
);

const Together = ({p}: {p: Session}) => {
  const one = p.s.party;
  if (!one) {
    return (
      <>
        <Say>
          Everyone sees the same moment: play, pause and jumps are shared, and nobody is left behind while theirs loads. The people on Aurora see it on their Home and can join.
        </Say>
        <View style={styles.gap} />
        <Line key="start" focus uiId="player.party.start" icon="people" label="Start" onPress={p.startParty} />
      </>
    );
  }
  const leads = party.role === 'host';
  const next = nextHost();
  return (
    <>
      {one.members.map(m => (
        <View key={m.id} style={[styles.member, m.away && styles.away]}>
          <Face name={m.name} uri={m.avatarImage} emoji={m.avatar} size={34} />
          <Text style={styles.name} numberOfLines={1}>
            {m.id === party.me ? 'You' : m.name}
          </Text>
          <Text style={styles.is}>{m.away ? 'Coming back' : one.host?.id === m.id ? 'Started it' : 'Here'}</Text>
        </View>
      ))}
      <Text style={styles.code}>
        {'The code is '}
        <Text style={styles.letters}>{one.code}</Text>
      </Text>
      {next ? (
        <View style={styles.reactions}>
          {REACTIONS.map(e => (
            <Focusable key={e} round uiId="player.party.react" accessibilityLabel={`Send ${e}`} onPress={() => sendPartyReaction(e)} style={styles.reaction}>
              <Text style={styles.emoji}>{e}</Text>
            </Focusable>
          ))}
        </View>
      ) : null}
      {leads && next ? <Line key="hand" focus uiId="player.party.handover" label="Leave it to them" sub={`${next.name} has it then`} onPress={p.handOver} /> : null}
      <Line key="end" focus={!leads || !next} uiId="player.party.end" label={!leads ? 'Leave' : next ? 'End it for everyone' : 'Stop'} onPress={p.endParty} />
    </>
  );
};

const PAGES = {main: 'Settings', wrong: 'What is wrong?', together: 'Watch together'} as const;

export default function GearSheet({p}: {p: Session}) {
  const {rate, sleep, party: one, item, prefs} = p.s;
  const {another, versions} = useOthers(p);
  const [page, setPage] = useState<keyof typeof PAGES>('main');
  // which line led to the page: the focus is back on it
  const [from, setFrom] = useState<keyof typeof PAGES>('main');
  const go = (to: keyof typeof PAGES) => {
    setFrom(page);
    setPage(to);
  };
  if (page !== 'main') {
    return (
      <Sheet overFilm title={page === 'together' && one ? 'Watching together' : PAGES[page]} onClose={() => go('main')}>
        {page === 'wrong' ? <Wrong p={p} another={another} /> : <Together p={p} />}
      </Sheet>
    );
  }
  const light = isLight(p);
  const left = sleep?.at ? Math.max(1, Math.ceil((sleep.at - Date.now()) / 60000)) : 0;
  const show = item?.showId;
  const skips = !!show && (prefs.skipShows || []).includes(show);
  return (
    <Sheet overFilm title={PAGES.main} onClose={p.close}>
      <Row title="Speed" uiId="player.speed.pick" words={SPEEDS} on={String(rate)} claim={from === 'main'} onPick={id => p.set({rate: Number(id)})} />
      {light || canLower(p) ? (
        <Row title="Picture" uiId="player.quality.pick" words={PICTURES} on={light ? 'less' : 'best'} onPick={id => (id === 'less' ? p.lower('h264-720') : playBest(p))} />
      ) : null}
      <Row
        title={left ? `Stops in ${left} min` : 'Stop by itself'}
        uiId="player.sleep.pick"
        words={SLEEPS}
        on={!sleep ? 'off' : sleep.at ? '' : 'end'}
        onPick={id => p.sleepIn(id === 'off' ? null : id === 'end' ? 'end' : Number(id))}
      />
      <View style={styles.gap} />
      {skips ? <Line uiId="player.skipintro.always" label="Skips the intros of this show" on onPress={() => p.setPref('skipShows', withoutShow(prefs.skipShows, show))} /> : null}
      {versions && !one ? <Line uiId="player.versions" label="Other versions" onPress={() => toVersions(p, versions)} /> : null}
      <Line uiId="player.party" focus={from === 'together'} label="Watch together" sub={one ? 'You are watching together' : null} onPress={() => go('together')} />
      <Line uiId="player.wrong" focus={from === 'wrong'} label="Something wrong with this one?" onPress={() => go('wrong')} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  // (a word's white reaches 13 past it: the words stand under the panel's title)
  words: {marginHorizontal: -13},
  gap: {height: 14},
  member: {flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 42},
  away: {opacity: 0.55},
  name: {flex: 1, color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: '600'},
  is: {color: colors.textDim, fontSize: 15, lineHeight: 20},
  code: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 26, marginTop: 10},
  letters: {color: colors.text, fontSize: fontSize.row, fontWeight: '700'},
  reactions: {flexDirection: 'row', flexWrap: 'wrap', gap: 2, marginLeft: -6, marginVertical: 8},
  reaction: {width: 42, height: 42, alignItems: 'center', justifyContent: 'center'},
  emoji: {fontSize: 22, lineHeight: 28},
});
