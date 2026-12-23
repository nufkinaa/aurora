// This player as the phone that holds the remote sees it: what is playing, and what each of its buttons
// does. ("Play on TV"; the wire is the website's: public/js/remote.js.)
import {useEffect} from 'react';
import {langOf} from '../../lang';
import {closeOverlay, overlayOpen} from '../../overlay';
import {notifyRemote, registerRemotePlayer} from '../../remote/player';
import type {NowState} from '../../remote/protocol';
import type {Session} from '../session';
import {audioFull} from '../subTracks';
import {tryLoading} from './asks';
import {episodeOf, seasonOf} from './label';
import {trackOn} from './subtitles';

const place = (p: Session) => p.pendingSeek ?? p.s.seekPreview ?? p.cur;

const now = (p: Session): NowState | null => {
  const {item: it, audioIdx, next, tracks, subKey, uri} = p.s;
  if (!it) return null; // still loading the title
  const showTitle = it.showTitle || null;
  const episode = episodeOf(p);
  // an episode: the show, and the episode's own name as the title
  const name = p.epTitle || (showTitle && it.title && it.title !== showTitle ? it.title : null);
  const dubs = it.audioTracks || [];
  const on = trackOn(p);
  return {
    id: it.id || p.id,
    title: showTitle ? name || (episode != null ? `Episode ${episode}` : showTitle) : it.title || p.title,
    showTitle,
    epTitle: name || null,
    season: seasonOf(p),
    episode,
    poster: it.cover || it.poster || p.stream?.cover || null,
    backdrop: it.backdrop || p.stream?.backdrop || null,
    duration: p.dur,
    position: place(p),
    paused: p.s.paused || p.s.ended || !!p.s.error, // (nothing plays, and nothing will by itself)
    buffering: p.s.buffering,
    canSeek: !!uri && p.dur > 0,
    hasNext: !!next,
    nextLabel: next ? next.label : null,
    subs: tracks.map(t => ({id: t.key, label: t.label, lang: t.lang || langOf(t) || null})),
    sub: subKey,
    audios: dubs.map(t => ({id: String(t.index), label: audioFull(t, dubs), lang: t.language || null})),
    audio: dubs.length ? String(audioIdx) : null,
    subDelay: on ? p.s.delays[on.url] || 0 : 0,
  };
};

export const useRemote = (p: Session) => {
  useEffect(() => {
    const touched = <T,>(run: () => T) => {
      p.lastTouch = Date.now();
      return run();
    };
    const go = (sec: number, seek: (sec: number) => void) =>
      touched(() => {
        p.show();
        p.looseSeek = true;
        seek(sec);
      });
    const uncover = () => overlayOpen() && closeOverlay();
    // A page opened out of the film lies over it, or a panel: what sets a film going comes back to it first,
    // else it would sound under that.
    const seen = () => {
      uncover();
      if (!p.navigation.isFocused()) p.navigation.popTo('Player', undefined as never, {merge: true}); // (as it is)
    };
    const goOn = () => {
      seen();
      if (p.s.error) tryLoading(p);
      else p.toggle();
    };
    const stands = () => p.s.paused || !!p.s.error;
    return registerRemotePlayer({
      now: () => now(p),
      play: () => touched(() => stands() && goOn()),
      pause: () => touched(() => !p.s.paused && p.toggle()),
      toggle: () => touched(() => (stands() ? goOn() : p.toggle())),
      stop: () => {
        if (p.navigation.isFocused()) uncover();
        p.save();
        p.navigation.goBack();
      },
      position: () => place(p),
      seekTo: sec => go(sec, p.seekTo),
      // one place for each time the finger lifts: nothing to gather
      seekNow: sec => go(sec, p.seekNow),
      next: () => {
        const {next} = p.s;
        if (next) touched(() => (seen(), p.goNext(next, false)));
        return !!next;
      },
      setSub: key => {
        const t = key == null ? null : p.s.tracks.find(x => x.key === key);
        if (t === undefined) return false;
        touched(() => p.pickSub(t));
        return true;
      },
      setAudio: key => {
        const t = (p.s.item?.audioTracks || []).find(x => String(x.index) === key);
        if (t) touched(() => p.switchAudio(t.index, audioFull(t, p.s.item?.audioTracks || [])));
        return !!t;
      },
      subDelay: () => now(p)?.subDelay ?? 0,
      setSubDelay: v => {
        const t = trackOn(p);
        if (t) touched(() => p.setDelay(t.url, v));
        return !!t;
      },
    });
  }, [p]);
  // what it shows has changed: told at once
  const {paused, buffering, ended, error, subKey, audioIdx, next, tracks, item, delays, duration, uri} = p.s;
  useEffect(() => notifyRemote(), [paused, buffering, ended, error, subKey, audioIdx, next, tracks, item, delays, duration, uri]);
};
