// The page of what is on this phone of a title, when the server is out of reach or has the title no more: what
// was kept with the copies (../offline/pages) put into the page's own form. The copies play; what needs the
// server is dimmed or not there.
import React, {useCallback, useMemo, useRef} from 'react';
import {api, HeroItem} from '../../api';
import {closeOverlay, openPanel} from '../../overlay';
import {Ep, epName, findEp, playWord, Title} from '../../title/data';
import {showToast} from '../../toast';
import {titleIdOf} from '../offline/hereRules';
import {copyLines} from '../offline/lines';
import {cardsHere, copyHere, placeHere, stateHere, titleHere} from '../offline/pageRules';
import {useKept} from '../offline/pages';
import {stillPlays, Why} from '../offline/reach';
import {fmtSize} from '../offline/rules';
import {removeOffline, Saved} from '../offline/store';
import {phoneNative} from '../native';
import Menu, {MenuLines} from '../ui/Menu';
import type {BodyProps} from './Body';
import {canDownload, isHere, shortly} from './device';
import {inShort} from './More';
import {ToolRow} from './Tools';

type Play = (c: Saved, restart?: boolean) => void;
type Ask = {
  /** nothing is made ready while the server's own page stands there */
  on: boolean;
  who: string | null;
  copies: Saved[];
  /** what it was opened with: of a show, the episode its poster stood for */
  item: HeroItem;
  why: Why;
  kids?: boolean;
  play: Play;
  /** the season that was pressed */
  picked: number | null;
  onSeason: (n: number) => void;
  foot: number;
};

/** Null while what was kept is being looked up. */
export function useHere({on, who, copies, item, why, kids, play, picked, onSeason, foot}: Ask): BodyProps | null {
  const kept = useKept(who, copies.length ? titleIdOf(copies[0]) : null);
  const told = who ? api.stateKept(who) : null;
  const {type, season: s, episode: e} = item;
  const page = useMemo(() => {
    if (!on || kept === undefined || !copies.length) return null;
    const here = titleHere(copies, kept);
    const {t} = here;
    const state = stateHere(copies, told);
    const want = type === 'show' && s != null && e != null ? {season: s, episode: e} : null;
    const place = placeHere(t, state, want);
    const season = t.seasons.find(x => x.number === (picked ?? place.ep?.season)) || t.seasons[0] || null;
    return {...here, state, place, season, asked: !!place.ep && findEp(t, want) === place.ep, cards: season ? cardsHere(t, state, season, place, copies) : [], next: copyHere(copies, place.ep)};
  }, [on, kept, copies, told, type, s, e, picked]);

  const now = useRef({page, copies, play});
  now.current = {page, copies, play};
  const onPlay = useCallback((ep: Ep) => {
    const c = copyHere(now.current.copies, ep);
    if (c) now.current.play(c);
    else showToast("That episode isn't on this device");
  }, []);
  const onEpisode = useCallback((ep: Ep) => {
    const c = copyHere(now.current.copies, ep);
    if (c) openEpisode(ep, c, now.current.page?.state.progress[c.id], now.current.play);
  }, []);
  if (!page) return null;
  const {t, people, name, state, place, season, asked, cards, next} = page;
  return {
    t,
    name,
    people,
    state,
    place,
    season,
    cards,
    alone: true,
    why: why && stillPlays(why),
    act: {word: next ? playWord(place, asked, false) : 'Not on this device yet', nothing: !next, plays: !!next, press: () => next && play(next)},
    tools: <Tools t={t} copies={copies} kids={kids} again={next && place.resume ? () => play(next, true) : null} />,
    onSeason,
    onPlay,
    onEpisode,
    foot,
  };
}

const much = (n: number) => `${n} episode${n === 1 ? '' : 's'}`;
/** The five tools where they always are: what needs the server is dimmed. `again`: the film, from its beginning. */
function Tools({t, copies, kids, again}: {t: Title; copies: Saved[]; kids?: boolean; again: (() => void) | null}) {
  const done = copies.filter(isHere);
  const lines: MenuLines = done.length
    ? [
        {
          icon: 'trash',
          label: 'Remove from this device',
          sub: [t.isShow ? much(done.length) : null, fmtSize(done.reduce((n, c) => n + (c.sizeBytes || 0), 0))].filter(Boolean).join(', '),
          uiId: 'saved.remove',
          onPress: () => removeOffline(done, `Removed ${t.isShow ? `${much(done.length)} of ` : ''}${t.name}`),
        },
      ]
    : copies.length === 1
    ? copyLines(copies[0])
    : [];
  const open = (l: MenuLines) => () => openPanel(<Menu title={t.name} lines={l} onClose={closeOverlay} />);
  return (
    <ToolRow
      list={{icon: 'plus', label: 'My List', disabled: true}}
      down={canDownload() && !kids ? {icon: done.length ? 'check' : 'download', label: shortly(done[0] || copies[0]), on: done.length > 0, disabled: !lines.length, onPress: open(lines)} : null}
      rate={{icon: 'thumb', label: 'Rate', disabled: true}}
      share={{icon: 'recommend', label: 'Share', disabled: true}}
      more={{icon: 'more', label: 'More', disabled: !again, onPress: open([{icon: 'replay', label: 'Start from the beginning', uiId: 'detail.restart', onPress: () => again?.()}])}}
    />
  );
}

const openEpisode = (ep: Ep, c: Saved, p: {position: number; finished?: boolean} | undefined, play: Play) => {
  phoneNative.haptic('long');
  openPanel(
    <Menu
      title={epName(ep)}
      note={inShort(ep.story)}
      onClose={closeOverlay}
      lines={[
        !!p && !p.finished && p.position > 10 && {icon: 'replay', label: 'Start from the beginning', uiId: 'detail.restart', onPress: () => play(c, true)},
        {icon: 'trash', label: 'Remove from this device', sub: c.sizeBytes ? fmtSize(c.sizeBytes) : undefined, uiId: 'saved.remove', onPress: () => removeOffline([c])},
      ]}
    />,
  );
};
