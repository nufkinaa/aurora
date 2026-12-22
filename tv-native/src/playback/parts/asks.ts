// What a press in the player asks of the rest of the app: who is in it, another version, telling what
// is wrong. The film waits while a panel is up, unless others are watching it too.
import {useEffect, useState} from 'react';
import {api} from '../../api';
import {afterFocusLeaves} from '../../focus';
import {canNavigate} from '../../navLock';
import {useMe} from '../../navSection';
import {openReplace, openReport, openXray} from '../../overlay';
import {party} from '../../party';
import {replaceOffered} from '../../replaceLogic';
import {reportContext} from '../../clientContext';
import {track} from '../../usage';
import {fmt, PHONE, Session} from '../session';
import {episodeOf, isEpisode, nameOf, seasonOf} from './label';
import {trackOn} from './subtitles';

// (after the panel is gone and focus is back where it was: that is where the next one returns it to)
const then = (p: Session, open: () => void) => {
  p.set({panel: null, ...(party.current ? null : {paused: true})});
  if (PHONE) open();
  else afterFocusLeaves(open);
};

export const whoIsThis = (p: Session) => {
  const {item: it, paused} = p.s;
  const s = p.stream;
  if (!party.current) p.set({paused: true});
  const library = it?.id && !String(it.id).startsWith('torrent|');
  openXray({
    query: library ? {itemId: it.id} : {type: s?.season ? 'series' : 'movie', imdbId: s?.imdbId || it?.imdbId || null, season: seasonOf(p), episode: episodeOf(p)},
    title: nameOf(p),
    onClose: () => {
      if (!paused && !party.current) p.set({paused: false});
    },
  });
};

const libraryId = (p: Session) => p.s.item?.id || p.id;
/** What may be offered in its place: neither for a child, nor on a server that gets nothing. `another`:
 *  one found and swapped in by Aurora (a film in the library); `versions`: the title to list them for. */
export const useOthers = (p: Session): {another: boolean; versions: string | null} => {
  const me = useMe(p.profileId);
  const [off, setOff] = useState(false);
  const own = p.stream?.imdbId || (p.s.item?.showId ? null : p.s.item?.imdbId) || null;
  const [show, setShow] = useState<string | null>(null);
  const showId = own ? null : p.s.item?.showId;
  useEffect(() => {
    let live = true;
    api.torrentsOff().then(v => live && setOff(v));
    if (showId) {
      api
        .item(showId, p.profileId)
        .then(s => live && setShow(s.imdbId || null))
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [p, showId]);
  return {
    another: replaceOffered({libraryId: libraryId(p), isTorrent: p.isTorrent, kids: me?.kids, torrentsOff: off}),
    versions: me?.kids || off ? null : own || show,
  };
};
/** Out of the film to its title: the phone to the list of versions, a television to the title's own page,
 *  which then opens the versions or presses its Play (`how`). */
export const toTitle = (p: Session, to: {imdbId: string; season?: number | null; episode?: number | null}, how: 'versions' | 'play' | 'look') => {
  const it = p.s.item;
  const title = isEpisode(p) ? it?.showTitle || nameOf(p) : nameOf(p);
  const season = to.season ?? undefined;
  const episode = to.episode ?? undefined;
  const year = p.stream?.year ?? it?.year ?? null;
  const cover = p.stream?.cover ?? it?.cover ?? null;
  const show = season != null && episode != null;
  if (PHONE) {
    p.navigation.replace('Sources', {type: show ? 'series' : 'movie', imdbId: to.imdbId, title, season, episode, year, poster: cover});
    return;
  }
  p.navigation.replace('Detail', {
    item: {id: to.imdbId, imdbId: to.imdbId, source: 'stream', type: show ? 'show' : 'movie', title, year: year || undefined, cover, season, episode},
    save: how === 'play',
    versions: how === 'versions',
  });
};
export const toVersions = (p: Session, imdbId: string) => {
  if (!canNavigate(p.navigation)) return;
  p.save();
  toTitle(p, {imdbId, season: seasonOf(p), episode: episodeOf(p)}, 'versions');
};
export const getAnother = (p: Session) => {
  track('feat', {f: 'replace_player'});
  const id = libraryId(p);
  then(p, () => openReplace({libraryId: id, title: p.label(), context: {title: p.label(), itemId: id, position: Math.floor(p.cur || 0)}}));
};

export const tellTrouble = (p: Session) => {
  track('feat', {f: 'report_player'});
  const where = `In the player: ${p.label()} at ${fmt(p.cur)}${p.s.onServer ? `, ${p.codec}` : ', direct'}`;
  then(p, () => openReport(where));
};
/** Everything that has to be said is known: sent as it is. */
export const tellWrongIntro = (p: Session) => {
  p.close();
  track('feat', {f: 'report_player'});
  const intro = p.intro || p.autoIntro;
  const at = intro ? ` (${fmt(intro.start)} to ${fmt(intro.end)})` : '';
  api.report(`Skip intro is at the wrong place: ${p.label()}${at}`, reportContext(PHONE ? 'phone' : 'tv'), null).then(
    () => p.tell('Sent. Thank you'),
    () => p.tell("That didn't work. Try again"),
  );
};

/** Plays in a lighter picture; whether there is one. */
export const isLight = (p: Session) => p.s.onServer && p.codec.startsWith('h264-');
export const canLower = (p: Session) => !p.isTorrent && !!p.s.item?.transcodeBase && !isLight(p);
/** Back to the best there is: a player made anew at the same second, because how a file plays best here,
 *  its sound above all, is the server's decision and is taken at the start. */
export const playBest = (p: Session) => {
  if (!canNavigate(p.navigation)) return;
  p.save();
  p.keepParty = true;
  const dub = (p.s.item?.audioTracks || []).find(t => t.index === p.s.audioIdx);
  p.navigation.replace('Player', {
    id: p.id,
    title: p.title,
    epTitle: p.epTitle,
    party: party.current?.code,
    sleepAt: p.s.sleep?.at || undefined,
    remote: {position: p.cur, audioLang: dub?.language || undefined, subLang: p.subHand ? trackOn(p)?.lang || 'off' : undefined},
  });
};

/** The title could not be read: read again. Played and failed for good: a player made anew, which goes on
 *  from the saved place and tries every way again. */
export const tryLoading = (p: Session) => {
  if (p.s.loadErr) return p.set({loadErr: null, loadTry: p.s.loadTry + 1});
  if (!canNavigate(p.navigation)) return;
  track('feat', {f: 'player_retry'});
  p.navigation.replace('Player', {id: p.id, title: p.title, epTitle: p.epTitle, stream: p.stream, party: p.partyCode});
};
