// What the TV draws over the film. While it plays: nothing. An arrow brings the bar; a panel stands at
// the right and leaves the film in view; at most one question stands at the foot. Exactly one thing
// always holds the focus, because without it no key reaches the app.
import React, {useLayoutEffect, useRef} from 'react';
import Focusable from '../../components/Focusable';
import {PeopleSheet} from '../../components/People';
import {noteOwnFocusMove, useFocusFallback} from '../../focus';
import {overlayOpen} from '../../overlay';
import {Live} from '../liveValue';
import {whoOf} from '../parts/asks';
import type {Session} from '../session';
import Bar from './Bar';
import {HowCard, NextCard, SeriesCard, StopCard} from './cards';
import EndScreen from './EndScreen';
import EpisodesSheet from './EpisodesSheet';
import GearSheet from './GearSheet';
import {Busy, Flash, News, Reactions, SkipButton, WaitingFor} from './over';
import {CARD_TOP, HIGH, LOW, NEWS_H} from './place';
import SoundSheet from './SoundSheet';
import Stage from './Stage';

type Node = {requestTVFocus?: () => void};

const cardOf = (p: Session) => {
  const s = p.s;
  return s.stop ? StopCard : s.upNext ? NextCard : s.how ? HowCard : s.series ? SeriesCard : null;
};
/** The line of news. (How the matching of the subtitles ended is said in their panel while that is open. A
 *  question has the picture to itself; the card of a film that stopped is where a press may come to nothing.) */
const newsOf = (p: Session) => {
  const {note, timing, panel, stop} = p.s;
  if (stop ? note?.act : cardOf(p)) return null;
  return note || (timing?.done && panel !== 'sound' ? timing : null);
};
const beforeFilm = (p: Session) => !p.s.pictured || !!p.s.error || !!p.s.loadErr;

/** How far the subtitles stand from the foot of the picture. */
export const cueRoom = (p: Session) => {
  const news = newsOf(p);
  if (cardOf(p)) return CARD_TOP + (news ? NEWS_H : 0);
  const over = news || p.s.skip ? NEWS_H : 0; // above a line of news too, wherever that stands
  return p.s.controls && !p.s.panel ? HIGH + over : over ? LOW + over : 48;
};
/** What a panel takes of the picture's width, with the most of its soft edge: the subtitles stay beside
 *  it, no larger than fits there. (Where their size is chosen they show it as it is.) */
export const cueBeside = (p: Session, size: number) => {
  const {panel} = p.s;
  return panel ? {right: (panel === 'episodes' ? 480 : 424) + 48, sizePx: panel === 'sound' ? size : Math.min(size, 27)} : {right: 0, sizePx: size};
};

export default function Face({p, fxWhy}: {p: Session; fxWhy: string | null}) {
  const s = p.s;
  const track = useRef<Node>(null);
  const skip = useRef<Node>(null);
  const main = useRef<Node>(null); // the first answer of whatever asks
  const rest = useRef<Node>(null);
  const Card = cardOf(p);
  const before = beforeFilm(p);
  const bar = s.controls && !Card && !s.ended && !before;
  const canSkip = !!s.skip && !Card && !s.panel && !s.ended && !before;

  // Lost, when what held it went away.
  const held = useRef<Node>({});
  held.current = {
    requestTVFocus: () => {
      if (overlayOpen() || s.panel) return;
      noteOwnFocusMove();
      const to = Card || before ? main : bar ? track : canSkip ? skip : rest;
      (to.current || rest.current)?.requestTVFocus?.();
    },
  };
  useFocusFallback(held);
  // What comes takes the focus by itself: no press moved it, so the next press is not told it did.
  useLayoutEffect(() => noteOwnFocusMove(), [bar, canSkip, Card, before, s.panel]);

  if (s.ended) return <EndScreen p={p} />;
  const said = newsOf(p);
  return (
    <>
      {bar || canSkip ? null : (
        <Focusable
          ref={rest as never}
          ring="none"
          noScale
          hasTVPreferredFocus={!Card && !s.panel && p.zone !== 'note'} // (nor from "Keep watching", as the bar goes)
          onFocusChange={on => {
            if (on) p.zone = null;
          }}
          style={REST}
        />
      )}
      {before ? (
        <Stage p={p} first={main as never} />
      ) : (
        <>
          {s.buffering && !Card ? <Busy p={p} /> : null}
          {s.flash ? <Flash key={s.flash.n} paused={s.flash.paused} /> : null}
          <WaitingFor p={p} />
          <Reactions p={p} />
          {bar ? <Bar p={p} hidden={!!s.panel} trackRef={track} /> : null}
          {canSkip ? <SkipButton key={s.skip === 'ask' ? 'ask' : 'skip'} p={p} bar={bar} btn={skip} /> : null}
          {Card ? <Card p={p} first={main as never} /> : null}
          {/* (over the shade of the card; away while the picture of another second stands where it is) */}
          {said ? (
            <Live value={p.marker}>
              {m => (m?.thumb && s.pics ? null : <News key={s.note?.n || 'timing'} p={p} bottom={Card ? CARD_TOP : bar && !s.panel ? HIGH : LOW} text={said.text} />)}
            </Live>
          ) : null}
          {s.panel === 'sound' ? <SoundSheet p={p} fxWhy={fxWhy} /> : s.panel === 'gear' ? <GearSheet p={p} /> : s.panel === 'episodes' ? <EpisodesSheet p={p} /> : s.panel === 'who' ? <PeopleSheet {...whoOf(p)} onClose={p.close} /> : null}
        </>
      )}
    </>
  );
}

const REST = {position: 'absolute', left: '50%', top: '40%', width: 6, height: 6} as const;
