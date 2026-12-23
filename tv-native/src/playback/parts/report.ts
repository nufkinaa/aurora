// What this player tells the server: the place it is at, what is being watched and for how long it really
// played, that it is still open, and the marks of a start and of a stall. (A TV may lose its power any
// minute: everything goes out every few seconds and once more on the way out.)
import {useEffect} from 'react';
import {AppState} from 'react-native';
import {api, mediaHeaders} from '../../api';
import {setPlayingContext} from '../../errors';
import {stallClockFirstFrame, stallClockNew, stallClockOff, stallClockOn, STALL_MARK_MS} from '../../playerRules';
import {notePlayed} from '../../playedHere';
import {holdLibraryRefresh, reportActivity} from '../../realtime';
import {startupOf, stepsText} from '../../startline';
import {playFreezeOver, playFroze, seeking} from '../../telemetry';
import {trail} from '../../trail';
import {trailPath} from '../../trailCore';
import {track} from '../../usage';
import {playStateOf} from '../../watchClock';
import {APP_ID, PHONE, Session} from '../session';
import {startSeen} from '../ahead';
import {tuning} from '../tuning';
import {sayFrom} from './arm';
import {fileOf} from './label';

const EVERY_MS = 5000;
const MAX_MARKS = 40;

const stateNow = (p: Session) =>
  playStateOf({
    paused: p.s.paused,
    buffering: p.s.buffering || p.pendingSeek != null,
    progressAgeMs: Date.now() - p.lastProgressAt,
    foreground: AppState.currentState === 'active' || PHONE,
  });

export const addReport = (p: Session) => {
  let marks = 0;
  p.mark = (name, extra = {}) => {
    if (name === 'stall-end') trail('play', {e: 'stall', ms: extra.lasted as number, at: extra.at as number});
    else if (name !== 'mount') {
      trail('play', {e: 'mark', mk: name, at: extra.at, why: extra.why, path: extra.path, to: extra.to, v: extra.v, stage: extra.stage, transcode: extra.transcode});
    }
    if (p.isTorrent || marks++ > MAX_MARKS) return;
    api.playMark(p.id, {name, ms: Date.now() - p.openedAt, ...extra}).catch(() => {});
  };

  // The place, once the film has moved from where it landed: opened and left again, nothing changes.
  // Never over a history that could not be read.
  p.save = () => {
    if (p.historyUnread || !p.moved || !p.cur || !p.dur) return;
    notePlayed(p.id, p.cur, p.dur, p.credits);
    api.noteProgress(p.profileId, p.id, p.cur, p.dur);
    api.saveProgress(p.profileId, p.id, p.cur, p.dur, p.streamCard()).catch(() => {});
  };

  // A stall is a wait of over three seconds after the first picture; the wait after a seek is counted
  // apart, or the numbers could not say which of the two people had.
  const clock = stallClockNew();
  let bySeek = false;
  let long: ReturnType<typeof setTimeout> | null = null;
  p.noteBuffering = on => {
    if (long) clearTimeout(long);
    long = null;
    const now = Date.now();
    const seekToo = (): Record<string, boolean> => (bySeek ? {seek: true} : {});
    if (!on) {
      playFreezeOver(true);
      const ms = stallClockOff(clock, now);
      if (ms) p.mark('stall-end', {lasted: ms, at: Math.round(p.cur), app: APP_ID, ...seekToo()});
      return;
    }
    bySeek = seeking();
    if (!stallClockOn(clock, now)) return;
    if (!bySeek && !p.s.paused) playFroze();
    long = setTimeout(() => {
      if (p.gone || p.s.paused || p.probing) return;
      p.mark('stall', {at: Math.round(p.cur), transcode: p.s.onServer, app: APP_ID, ...seekToo()});
      track('feat', {f: bySeek ? 'seek_slow_tv' : 'stall_tv'});
    }, STALL_MARK_MS);
  };

  // The first picture, once. Whatever waited before it was the start and not a stall.
  p.firstPicture = () => {
    if (p.s.pictured) return;
    p.set({pictured: true, slow: null});
    stallClockFirstFrame(clock);
    if (long) clearTimeout(long);
    const ms = Date.now() - p.openedAt;
    const {meta, armed} = p.startMs;
    const buf = tuning().startBufferMs;
    const v = p.s.onServer ? p.codec : 'direct';
    console.log(`[player] first frame +${ms}ms meta=${meta} armed=${armed} buf=${buf}`);
    p.mark('first-frame', {ms, transcode: p.s.onServer, v, app: APP_ID, meta, armed, buf});
    track('play', {kind: p.isTorrent ? 'stream' : 'library', path: p.s.onServer ? `hls-${v}` : 'direct', ms});
    p.steps.frame = Date.now();
    const path = !p.s.onServer ? 'direct' : v === 'copy' ? 'copy' : 'encode';
    startSeen().then(seen => {
      const {servedKb = 0, leadMs = 0, ...native} = seen || {};
      p.startup = startupOf(p.openedAt, {open: p.openedAt, ...p.steps}, path, native);
      if (!p.startup) return;
      const {total, slow} = p.startup;
      p.mark('start-up', {app: APP_ID, total, slow, path, steps: stepsText(p.startup), ...(servedKb ? {ahead: servedKb, lead: leadMs} : {})});
    });
    sayFrom(p);
  };
};

export const useReport = (p: Session) => {
  const {paused} = p.s;
  useEffect(() => {
    p.mark('mount', {app: APP_ID});
    // what a "something is wrong" report carries of this moment
    setPlayingContext({
      id: p.id,
      title: p.title,
      startup: () => p.startup,
      state: () => ({
        id: p.id,
        pos: Math.round(p.cur),
        dur: Math.round(p.dur) || undefined,
        ahead: Math.max(0, Math.round((p.buf - p.cur) * 10) / 10),
        state: p.s.buffering ? 'buffering' : p.s.paused ? 'paused' : 'playing',
        rate: p.s.rate !== 1 ? p.s.rate : undefined,
        path: p.isTorrent ? 'torrent' : p.s.onServer ? 'transcode' : 'direct',
        audio: p.s.audioIdx || undefined,
        subtitles: p.s.subKey ? trailPath(p.s.subKey) : 'off',
        src: p.s.uri ? trailPath(p.s.uri) : undefined,
        subLang: p.s.prefs.subLang,
        subsDefault: p.s.prefs.subsDefault,
        autoplayNext: p.s.prefs.autoplayNext,
      }),
    });
    // A change in the library re-reads nothing behind a playing film. On the way out the server is told
    // it may stop what it was making for this one.
    const why = `player:${p.openedAt}`;
    holdLibraryRefresh(why, true);
    return () => {
      setPlayingContext(null);
      holdLibraryRefresh(why, false);
      if (!p.stream) api.playBye(fileOf(p)).catch(() => {});
      else if (p.stream.infoHash) api.torrentBye(p.stream.infoHash, p.stream.fileIdx).catch(() => {});
    };
  }, [p]);

  // "Watching <title>", with the seconds that really played. A TV in the background holds its player
  // still, and says so at once; the phone's small window plays on.
  const label = p.label();
  useEffect(() => {
    if (!label) return;
    const say = () => {
      const played = p.watch.take();
      const told = reportActivity('Watching', p.label(), {
        position: p.cur,
        duration: p.dur,
        played,
        state: !PHONE && AppState.currentState !== 'active' ? 'paused' : stateNow(p),
        rate: p.s.rate || 1,
        visible: AppState.currentState === 'active',
      });
      if (!told) p.watch.back(played);
    };
    p.sayWatching = say;
    say();
    const first = setTimeout(say, 1500);
    const iv = setInterval(say, EVERY_MS);
    const app = AppState.addEventListener('change', say);
    return () => {
      clearTimeout(first);
      clearInterval(iv);
      app.remove();
      say(); // the last seconds
      p.sayWatching = null;
      reportActivity('Browsing');
    };
  }, [p, label]);
  useEffect(() => {
    if (paused) playFreezeOver();
    p.sayWatching?.();
  }, [p, paused]);

  useEffect(() => {
    let last = 0;
    const iv = setInterval(() => {
      if (p.s.paused || Math.abs(p.cur - last) < 4) return;
      last = p.cur;
      p.save();
    }, EVERY_MS);
    // Paused or well ahead, nothing else asks the server for anything, and it would put away the film's
    // pieces and its stream within minutes. (Never while a seek asks: the old place would be made again.
    // And by the address that plays: one made now may ask for another sound, which is another stream.)
    const alive = setInterval(() => {
      if (p.stream?.infoHash) api.torrentStatus(p.stream.infoHash).catch(() => {});
      const {uri, onServer} = p.s;
      if (uri && onServer && p.loadedUri === uri && !p.probing) fetch(uri.replace(/&g=\d+$/, ''), {headers: mediaHeaders()}).catch(() => {});
    }, 60000);
    return () => {
      clearInterval(iv);
      clearInterval(alive);
      p.save();
    };
  }, [p]);
};
