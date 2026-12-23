// A copy on this phone, played by the same engine as everything else: what it is and where it goes on is
// known here, nothing is asked of a server, and where it was left is kept on the phone until one answers.
import {useEffect} from 'react';
import {AppState} from 'react-native';
import {api, getActiveProfile, Item} from '../../api';
import {bestTrack, playOf, readPlay} from '../../avCaps';
import {resumePoint} from '../../episodeRules';
import {askRate, placed, sayFrom} from '../../playback/parts/arm';
import {at as place} from '../../playback/parts/label';
import type {Session} from '../../playback/session';
import {isOpen, reportActivity} from '../../realtime';
import {resumeFrom, ServerRow} from '../offline/rules';
import {flushOfflineProgress, noteOfflinePlayed, noteOfflineProgress, Saved} from '../offline/store';

const SAY_MS = 5000;
const KEEP_MS = 15000;
const file = (path: string) => `file://${path}`;

export const isSaved = (p: Session) => !!p.s.item?.videoUrl?.startsWith('file:');

const who = (copy: Saved) => copy.profileId || getActiveProfile();

/** The last of the player's parts: what a copy does another way. */
export const addSaved = (copy: Saved, next: Saved | null) => (p: Session) => {
  const episode = copy.season != null && copy.episode != null;
  p.mark = () => {};
  p.noteBuffering = () => {};
  p.firstPicture = () => {
    if (p.s.pictured) return;
    p.set({pictured: true, slow: null});
    sayFrom(p);
  };
  // (opened and left again: nothing is written over where it was)
  p.save = () => {
    if (p.moved && p.cur && p.dur) noteOfflineProgress(copy.id, p.cur, p.dur, copy.profileId);
  };

  p.nextKnown = true;
  if (next) {
    const name = next.title && !/^Episode \d+$/.test(next.title) ? next.title : '';
    p.s.next = {kind: 'library', id: next.id, season: next.season!, episode: next.episode!, name, label: place(next.season, next.episode)};
  }
  // "How was it?" needs the server, and an episode here says nothing of the ones that are not.
  const {endTick, filmOver, onEnd, failed} = p;
  p.endTick = () => {
    if (!episode && isOpen()) endTick();
  };
  p.filmOver = () => {
    if (!p.s.upNext && !p.s.next && (episode || !isOpen())) return p.leave();
    filmOver();
  };
  p.onEnd = () => {
    p.moved = true;
    p.cur = p.dur;
    onEnd();
  };
  p.failed = e => {
    failed(e);
    if (p.s.error) p.set({error: "This copy doesn't play. Download it again"});
  };
};

export const useSaved = (p: Session, copy: Saved) => {
  // What it is, and the copy's own place, or the server's when someone watched on elsewhere since.
  useEffect(() => {
    const by = who(copy);
    const history = by ? api.stateKept(by)?.progress : null; // (however old: the newer of the two places counts)
    const left = resumeFrom(copy, (history as Record<string, ServerRow> | null | undefined)?.[copy.id]);
    p.dur = copy.duration || 0;
    const item = {
      id: copy.id,
      type: copy.showId ? 'episode' : 'movie',
      title: copy.title,
      showId: copy.showId || undefined,
      showTitle: copy.showTitle || undefined,
      season: copy.season ?? undefined,
      episode: copy.episode ?? undefined,
      year: copy.year ?? undefined,
      cover: copy.cover,
      duration: copy.duration,
      videoUrl: file(copy.file!),
    } as Item;
    // the film's own file: every sound of it this phone plays can be chosen
    if (copy.whole) {
      const play = readPlay(copy.whole.play);
      Object.assign(item, {play, video: copy.whole.video, audioTracks: copy.whole.tracks.filter(t => playOf(play, t.index)?.mode === 'direct')});
      p.audioChosen = true;
      p.s.audioIdx = bestTrack(play, copy.audio || 0);
    }
    p.set({item, duration: p.dur});
    p.addSubs(copy.subs.flatMap((t, i) => (t.file ? [{label: t.label || `Subtitles ${i + 1}`, lang: t.lang, url: file(t.file)}] : [])));
    askRate(p);
    placed(p, (!p.restart && resumePoint(left, copy.duration)) || 0);
  }, [p, copy]);

  // What was really played: said live while a server hears it, else kept and sent later.
  useEffect(() => {
    const sitting = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const say = () => {
      const played = p.watch.take();
      const label = p.label() || copy.title;
      const where = {position: p.cur, duration: p.dur};
      const state = p.over ? 'ended' : p.s.paused ? 'paused' : 'playing';
      const live = reportActivity('Watching', label, {...where, played, state, rate: p.s.rate || 1, visible: AppState.currentState === 'active', saved: true});
      const by = who(copy);
      if (!live && by) noteOfflinePlayed({sitting, profileId: by, label, ...where}, played);
    };
    p.sayWatching = say;
    say();
    const iv = setInterval(say, SAY_MS);
    const keep = setInterval(() => !p.s.paused && p.save(), KEEP_MS);
    const app = AppState.addEventListener('change', say);
    return () => {
      clearInterval(iv);
      clearInterval(keep);
      app.remove();
      say();
      p.sayWatching = null;
      p.save();
      reportActivity('Browsing');
      flushOfflineProgress();
    };
  }, [p, copy]);
  const {paused} = p.s;
  useEffect(() => void p.sayWatching?.(), [p, paused]);
};
