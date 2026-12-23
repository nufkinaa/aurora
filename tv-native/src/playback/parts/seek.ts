// Going to another second. A burst of presses moves the marker at once and the film once; a place the
// server's stream does not hold means a new stream there; everything after the film's own clock has to
// know which of several seeks is the last one.
import {sendPartyState} from '../../party';
import {seekStarted} from '../../telemetry';
import {trail} from '../../trail';
import {toMedia} from '../clock';
import {seekOnKey} from '../keyframes';
import {heldSince, TAP_STEP_S, tapLoaded} from '../scrubAccel';
import {Session, sleep} from '../session';
import {tuning} from '../tuning';
import {keptBehind} from './source';

const GATHER_MS = 450;
const CHAIN_MS = 900;
const COARSE = 3.5; // times the window: a finger's width on the line is half a minute of a film, and a held key flies past more

/** "+10 s", "+1 min 30 s" */
export const jumpWords = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return [m ? `${m} min` : '', s || !m ? `${s} s` : ''].filter(Boolean).join(' ');
};

export const addSeek = (p: Session) => {
  // For the others: held for a moment, to start with them, or while they wait for somebody, it plays.
  const plays = () => !p.s.paused || p.aboutToGo() || p.s.waiting.length > 0;

  // A place outside what the server's stream holds: a new stream there, asked for up to four times (a
  // quick no is the server still ending the one before). When it cannot be had, the film goes on where
  // it was: the asking ended its old stream, so that one is handed over again.
  const farSeek = async (base: string, target: number, seq: number, mine?: boolean) => {
    const current = () => !p.gone && seq === p.seekSeq;
    p.set({seekPreview: target, buffering: true});
    p.aim = target;
    if (p.isTorrent) {
      p.fetchRegion(target);
      p.tell('Getting that part');
    }
    for (let i = 0; i < 4; i++) {
      if (i) {
        await sleep(1500);
        if (!current()) return;
      }
      const t0 = Date.now();
      if (await p.startStreamAt(base, target, p.formFor(p.s.audioIdx))) return;
      if (!current()) return;
      if (Date.now() - t0 >= 20000) break; // a slow no: it cannot be had now
    }
    p.aim = null;
    p.set({seekPreview: null});
    p.tell("That part isn't ready yet. Try again in a moment");
    if (mine && p.ours()) sendPartyState(plays(), p.cur, 'seek'); // (they came along: back with this one)
    if (p.cur > p.clockBase + 5) p.resumeAt = p.cur;
    p.set({uri: `${p.streamUrl(base, p.offset, p.codec)}&g=${++p.gen}`});
  };

  p.commitSeek = async mine => {
    if (p.pendingSeek == null) return;
    let target = p.pendingSeek;
    p.pendingSeek = null;
    // Back into a film that had ended (a phone in the room, the others): it plays, not its last page.
    const {over} = p;
    if (over) {
      p.over = false;
      p.takeBackNext();
      p.stopCount();
      p.set({ended: false, series: null, how: null, ...(p.ours() ? null : {paused: false})});
    }
    const window = p.looseSeek && !p.ours() && !p.isTorrent ? tuning().seekWindowMs / 1000 : 0;
    const near = p.looseSeek === 'coarse' ? window * COARSE : window;
    p.looseSeek = false;
    console.log(`[player] seek ${p.cur.toFixed(1)} -> ${target.toFixed(1)}`);
    // (stopped, being made again, or not loaded yet: the place it was to come to is this one now)
    if (p.heldAt > 0) p.heldAt = target;
    if (p.resumeAt > 0) p.resumeAt = target;
    // the picture over the bar goes, the marker stays, and the old place's reports do not pull it back
    const m = p.marker.get();
    if (m && m.thumb) p.marker.set({t: m.t, thumb: false});
    p.settle = {target, at: Date.now()};
    seekStarted(target);
    trail('play', {e: 'seek', from: Math.round(p.cur), to: Math.round(target)});
    // Shared with the others when a person here went there: not what came from them, nor the player's own.
    if (mine && p.ours()) sendPartyState(over || plays(), target, 'seek');

    // Every seek ends the ones before it, a near one included: else a late answer for the old place
    // would pull the film there.
    const seq = ++p.seekSeq;
    const base = p.streamBase();
    if (p.s.onServer && base && (target < p.clockBase || target >= p.clockBase + p.localDur + 4)) {
      return farSeek(base, target, seq, mine);
    }
    if (p.isTorrent && !p.s.onServer && target > p.buf + 2) {
      p.set({buffering: true, seekWait: {target, at: Date.now()}});
      await p.fetchRegion(target);
      if (seq !== p.seekSeq || p.gone) return;
      p.set({seekWait: null});
    }
    // A probe still on its way ends here too, but only when something plays: before that it is the
    // start itself.
    if (p.s.uri) {
      ++p.probeToken;
      p.probing = false;
      p.aim = null;
      p.set({seekWait: null, seekPreview: null});
    }
    const snap = tuning().seekSnapMs;
    if (snap > 0 && !p.s.onServer) target = seekOnKey(target, p.keys, snap / 1000);
    // (a person's own seek may land on a whole picture close by; a resume, a party, a skip land exactly)
    const from = heldSince(p.heldFrom, p.cur, keptBehind(p));
    const held = target >= from && target <= p.buf;
    p.heldFrom = held ? from : target;
    if (!held) p.buf = target; // (nothing there is loaded yet)
    p.video.current?.seek(toMedia(p.clockBase, target), near);
    p.cur = p.clockCur = target;
    p.clockAt = Date.now();
    p.settle = {target, at: Date.now(), near};
  };

  // What took a far seek's place on the server is refused: that place is still where the person went.
  p.jumpOn = () => {
    const base = p.streamBase();
    if (p.aim != null && p.pendingSeek == null && base) farSeek(base, p.aim, ++p.seekSeq);
  };

  p.loadedAt = sec =>
    (!p.s.onServer || (sec >= p.clockBase && sec < p.clockBase + p.localDur)) &&
    tapLoaded(sec, p.cur, p.buf, tuning().seekWindowMs / 1000 + 1, heldSince(p.heldFrom, p.cur, keptBehind(p)));

  p.seekTo = sec => {
    const target = Math.max(0, Math.min(p.dur ? p.dur - 1 : sec, sec));
    p.pendingSeek = target;
    p.set({current: target});
    if (p.seekTimer) clearTimeout(p.seekTimer);
    p.seekTimer = setTimeout(() => p.commitSeek(true), GATHER_MS);
  };
  // At once: a party's moves, whose whole lead is shorter than the gathering, and one press that says where.
  p.seekNow = (sec, mine = true) => {
    p.seekTo(sec);
    if (p.seekTimer) clearTimeout(p.seekTimer);
    p.seekTimer = null;
    p.commitSeek(mine);
  };

  // The phone's jump buttons: ten seconds a press.
  let sum = 0;
  let last = {dir: 0, at: 0};
  p.skip = dir => {
    if (!p.s.uri) return; // nothing to jump in, and it would end the start on its way
    const now = Date.now();
    if (now - last.at > CHAIN_MS || dir !== last.dir) sum = 0;
    last = {dir, at: now};
    sum += TAP_STEP_S;
    const from = p.pendingSeek ?? p.s.seekPreview ?? p.cur;
    p.show(); // (first: it puts the film's own second on the bar)
    p.looseSeek = true;
    const to = from + dir * TAP_STEP_S;
    // (loaded already: at once, without waiting for more presses; a room is told once)
    if (tuning().tapSeekNow && !p.isTorrent && !p.ours() && p.pendingSeek == null && p.s.seekPreview == null && p.loadedAt(to)) p.seekNow(to);
    else p.seekTo(to);
    p.set({hint: {dir, label: jumpWords(sum), n: now}});
  };
};
