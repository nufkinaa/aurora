// The gear: how good, how fast, when to stop, other versions, watching together, and what to do when
// something is wrong. What it opens is the same panel, so Back goes one step at a time.
import React, {useState} from 'react';
import {canLower, getAnother, isLight, playBest, tellTrouble, tellWrongIntro, toVersions, useOthers} from '../../playback/parts/asks';
import type {Session} from '../../playback/session';
import {withoutShow} from '../../playback/skipRules';
import {useMe} from '../../navSection';
import {phoneNative} from '../native';
import {Heads, Pick, Row, Rule, useBack} from './Panel';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2].map(r => ({key: String(r), label: r === 1 ? 'Normal' : String(r)}));
const PICTURES = [
  {key: 'best' as const, label: 'Best'},
  {key: 'less' as const, label: 'Less data'},
];
const SLEEPS = [
  {key: 'off', label: 'Off'},
  {key: '30', label: '30 min'},
  {key: '60', label: '1 hour'},
  {key: 'end', label: 'At the end'},
];

export const SleepRow = ({p}: {p: Session}) => {
  const {sleep} = p.s;
  const left = sleep?.at ? Math.max(1, Math.ceil((sleep.at - Date.now()) / 60000)) : 0;
  return (
    <Row
      title={left ? `Stops in ${left} min` : 'Stop by itself'}
      uiId="player.sleep.pick"
      words={SLEEPS}
      on={!sleep ? 'off' : sleep.at ? '' : 'end'}
      onPick={id => p.sleepIn(id === 'off' ? null : id === 'end' ? 'end' : Number(id))}
    />
  );
};
export const SpeedRow = ({p}: {p: Session}) => <Row title="Speed" uiId="player.speed.pick" words={SPEEDS} on={String(p.s.rate)} onPick={id => p.set({rate: Number(id)})} />;

const Wrong = ({p, another}: {p: Session; another: boolean}) => (
  <>
    <Heads>What is wrong?</Heads>
    {another ? <Pick icon="versions" uiId="player.replace" label="The picture, the sound or the subtitles" sub="Aurora finds another version" onPress={() => getAnother(p)} /> : null}
    {p.intro || p.autoIntro ? <Pick icon="next" uiId="player.report" label="Skip intro is at the wrong place" onPress={() => tellWrongIntro(p)} /> : null}
    <Pick icon="report" uiId="player.report" label="Something else" onPress={() => tellTrouble(p)} />
  </>
);

export default function GearPanel({p}: {p: Session}) {
  const {party: one, item, prefs} = p.s;
  const {another, versions} = useOthers(p);
  const kids = !!useMe(p.profileId)?.kids;
  const [wrong, setWrong] = useState(false);
  useBack(wrong, () => setWrong(false));
  if (wrong) return <Wrong p={p} another={another} />;
  const light = isLight(p);
  const show = item?.showId;
  const skips = !!show && (prefs.skipShows || []).includes(show);
  const small = () => {
    p.close();
    phoneNative.enterPip().then(on => on || p.tell("This phone has no small window for Aurora"));
  };
  return (
    <>
      {light || canLower(p) ? <Row title="Quality" uiId="player.quality.pick" words={PICTURES} on={light ? 'less' : 'best'} onPick={id => (id === 'less' ? p.lower('h264-720') : playBest(p))} /> : null}
      <SpeedRow p={p} />
      <SleepRow p={p} />
      <Rule />
      {skips ? <Pick on uiId="player.skipintro.always" label="Skips the intros of this show" onPress={() => p.setPref('skipShows', withoutShow(prefs.skipShows, show))} /> : null}
      {versions && !one ? <Pick icon="versions" uiId="player.versions" label="Other versions" onPress={() => toVersions(p, versions)} /> : null}
      <Pick icon="pip" uiId="player.pip" label="Small window" sub="Over your other apps" onPress={small} />
      {kids && !one ? null : <Pick icon="people" uiId="player.party" label="Watch together" sub={one ? 'You are watching together' : null} onPress={() => p.open('together')} />}
      <Pick icon="warn" uiId="player.wrong" label="Something wrong with this one?" onPress={() => setWrong(true)} />
    </>
  );
}
