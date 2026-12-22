// What the phone draws over the film. While it plays: nothing. A touch brings the controls; a panel
// comes from the foot, or stands beside the film; at most one card asks something. All of it rests on the
// same line, so nothing moves when the controls come and go.
import React, {useEffect, useState} from 'react';
import {AccessibilityInfo, StyleSheet, View} from 'react-native';
import type {Session} from '../../playback/session';
import {cardOf, cardWidth} from './Cards';
import Controls from './Controls';
import EndScreen from './EndScreen';
import EpisodesPanel from './EpisodesPanel';
import GearPanel from './GearPanel';
import {News, Reactions, Skip, Unlock, WaitingFor} from './Over';
import Panel, {Panels} from './Panel';
import SoundPanel from './SoundPanel';
import Stage from './Stage';
import TogetherPanel from './TogetherPanel';
import Touch from './Touch';
import type {PhoneShell} from './usePhoneShell';

const EPISODES_W = 460;

/** Someone who walks the screen with TalkBack: the controls stay, there is nothing to tap them back with. */
const useReads = () => {
  const [on, setOn] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isScreenReaderEnabled().then(setOn, () => {});
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => sub.remove();
  }, []);
  return on;
};

type Props = {
  p: Session;
  shell: PhoneShell;
  fxWhy: string | null;
  /** the gear of a copy on this phone, which has less to choose */
  gear?: React.ReactNode;
};
export default function PhoneLayer({p, shell, fxWhy, gear}: Props) {
  const s = p.s;
  const {place, locked, inPip} = shell;
  const reads = useReads();
  if (inPip) return null;
  if (s.ended) return <EndScreen p={p} place={place} />;
  if (!s.pictured || s.error || s.loadErr) return <Stage p={p} place={place} />;
  const Card = cardOf(p);
  const on = !locked && (s.controls || reads);
  const said = s.note || (s.timing?.done && s.panel !== 'sound' ? s.timing : null);
  const low = !!s.panel && !place.wide;
  return (
    <View style={s_.fill} pointerEvents="box-none" onTouchStart={() => (p.lastTouch = Date.now())}>
      <Touch p={p} shell={shell} />
      <Controls p={p} shell={shell} on={on} aside={Card && place.wide ? cardWidth(place) + place.side : 0} />
      <WaitingFor p={p} place={place} />
      <Reactions p={p} />
      {s.skip && !Card && !s.panel && !locked ? <Skip key={s.skip === 'ask' ? 'ask' : 'skip'} p={p} place={place} /> : null}
      {Card && !low ? (
        <View style={s_.fill} pointerEvents={locked ? 'none' : 'box-none'}>
          <Card p={p} place={place} />
        </View>
      ) : null}
      <Panels
        p={p}
        place={place}
        render={(panel, open, onGone) => (
          <Panel p={p} place={place} open={open} onGone={onGone} low={panel === 'gear' || panel === 'together'} own={panel === 'episodes'} wide={panel === 'episodes' ? EPISODES_W : undefined}>
            {panel === 'sound' ? (
              <SoundPanel p={p} fxWhy={fxWhy} wide={place.wide} />
            ) : panel === 'episodes' ? (
              <EpisodesPanel p={p} foot={place.safe.bottom + 12} />
            ) : panel === 'together' ? (
              <TogetherPanel p={p} />
            ) : (
              gear || <GearPanel p={p} />
            )}
          </Panel>
        )}
      />
      {said && !locked ? <News key={s.note?.n || 'timing'} p={p} place={place} high={low || place.wide || !!Card} /> : null}
      {locked && shell.asks ? <Unlock shell={shell} /> : null}
    </View>
  );
}

const s_ = StyleSheet.create({fill: {...StyleSheet.absoluteFill}});
