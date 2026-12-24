// What the native player says: loaded, the place it is at once a second, the first picture, the end.
import type {OnLoadData, OnProgressData} from 'react-native-video';
import {noteHeard, noteLie, noteLineKbps} from '../../av';
import {silentLie} from '../../avCaps';
import {party, PartyStateMsg} from '../../party';
import {phoneNative} from '../../phone/native';
import {seekResumed, seeking} from '../../telemetry';
import {trail} from '../../trail';
import {toContent, toMedia} from '../clock';
import {fileAt, fillKbpsOf, fillStep} from '../lineRoom';
import {settleHolds} from '../scrubAccel';
import {PHONE, Session} from '../session';
import {tuning} from '../tuning';
import {nextTick} from './next';
import {landing} from './together';

const MAX_RECOVERIES = 4;
const RECOVERY_WINDOW_MS = 30000;

const HEARD_S = 30; // a sound that played this long comes through
const SAME_END_S = 5; // ended this close to where it ended before: there is no more of it

export const addEvents = (p: Session) => {
  p.onLoad = (d: OnLoadData) => {
    if (PHONE && d.naturalSize && d.naturalSize.width > 0 && d.naturalSize.height > 0) {
      p.shape = {w: d.naturalSize.width, h: d.naturalSize.height};
      phoneNative.setPip(!p.s.paused, p.shape.w, p.shape.h);
    }
    p.loadedUri = p.s.uri;
    // Played as it is on this TV's own word, and nothing here took its sound: the player would play it
    // silent, or in another language, instead of failing. The server's copy, whose sound is made to fit,
    // from the same second. The same where the player sees other tracks in the file than the server did.
    const heard = d.audioTracks as {selected?: boolean}[] | undefined;
    const others = !p.s.onServer && !!p.heard && !!heard?.length && heard.length !== p.heard.of && p.heard.track > 0;
    const lie = others ? null : silentLie(heard, p.decision, p.facts.audioCodec, p.s.track);
    // Nor does it fail over a picture it has no decoder for: it would play the sound over a black screen. (An
    // old DivX in an MKV: MPEG-4 to the server, a name of its own to the player.) The encode.
    const black = !!d.videoTracks?.length && !d.naturalSize?.width && !p.isTorrent;
    const base = p.s.item?.transcodeBase;
    if ((lie || others || black) && base && !p.s.onServer) {
      console.log(`[av] the ${black ? 'picture' : 'sound'} did not play here:`, JSON.stringify(lie || {tracks: heard?.length}));
      noteLie(lie, true);
      p.decision = null;
      const at = p.resumeAt > 0 ? p.resumeAt : p.startAt ? p.startAt.ms / 1000 : p.cur;
      p.resumeAt = 0;
      p.switched = true;
      if (black) p.triedEncode = true;
      const v = black ? 'h264' : 'copy';
      p.mark('decision', {mode: v, why: black ? 'no picture' : 'silent'});
      return p.startStream(base, at, v);
    }
    if (p.madeDolby() && heard?.length && !heard.some(t => t.selected) && p.noDolby(p.clockBase, 'silent')) return;
    // A stream still being made only knows what it has so far: the title's own length is the honest one.
    p.localDur = d.duration || 0;
    p.dur = Math.max(p.clockBase + p.localDur, p.s.item?.duration || 0);
    p.loaded = true;
    p.waits = false;
    p.clockAt = Date.now(); // (it stood until now)
    // (one that was still loading when a seek went on to another place is not what that waits for)
    p.set({duration: p.dur, buffering: false, seekPreview: p.aim});
    if (p.pendingLand) {
      // the party as it is NOW: the answer to the joining is seconds old by the time the film has loaded
      const now = party.current;
      const land: PartyStateMsg = now?.state ? landing(now) : p.pendingLand;
      p.pendingLand = null;
      p.resumeAt = p.from = 0; // their place, not the saved one
      setTimeout(() => !p.gone && !p.unseen() && p.applyParty(land, false), 50);
    }
    if (p.s.stop && p.s.paused) {
      // (paused it will not move, which is how the card goes else: that it is there again is enough)
      p.cameBack();
      p.show();
    }
    if (p.resumeAt <= 0) return;
    const at = p.resumeAt;
    p.resumeAt = 0;
    if (p.isTorrent || p.s.onServer) {
      // (the place may not be in what there is yet: the seek knows what to do then)
      p.pendingSeek = at;
      return p.commitSeek(false);
    }
    p.video.current?.seek(toMedia(p.clockBase, at));
    p.cur = p.clockCur = at;
    p.clockAt = Date.now();
    p.set({current: at});
  };

  let path = '';
  p.onProgress = (d: OnProgressData) => {
    // (a last word of the source before this one: it would be counted from the new one's beginning)
    if (!p.loadedUri) return;
    const now = Date.now();
    const at = toContent(p.clockBase, d.currentTime);
    // (Nor a last word of the place before a seek: from the moment it is told, the player is at the new one.)
    const {settle} = p;
    const old = settleHolds(settle, at, now);
    if (old && p.s.seekPreview == null && !p.s.seekWait) return;
    if (!old) p.settle = null;
    const step = at - p.lastStep;
    p.lastStep = p.cur = p.clockCur = at;
    p.clockAt = p.lastProgressAt = now;
    if (p.landed == null) p.landed = at;
    else if (Math.abs(at - p.landed) > 2) p.moved = true;
    p.watch.tick(at, {playing: !p.s.paused && !p.s.buffering && p.pendingSeek == null, rate: p.s.rate || 1});
    // (one that may land beside its target is over where it lands)
    if (seeking()) seekResumed(settle?.near && !old ? settle.target : at);
    p.buf = toContent(p.clockBase, d.playableDuration || 0);
    // how fast the line is, from how fast this source fills
    if (!p.isTorrent && tuning().realBuffer) {
      const line = fillStep(p.fill, {now, edge: p.buf, cur: at, armedAt: p.armedAt, filmKbps: fillKbpsOf(p.s.onServer ? p.codec : null, fileAt(p.s.uri, p.s.item))});
      p.fill = line.fill;
      if (line.kbps != null) noteLineKbps(line.kbps);
    }
    if (d.currentTime > 0) p.everPlayed = true;
    // seconds this device has really played of this way of getting the film
    const way = p.s.onServer ? p.codec : 'direct';
    if (way !== path) {
      path = way;
      p.pathPlayed = 0;
    }
    if (step > 0 && step <= 4) {
      const was = p.pathPlayed;
      p.pathPlayed += step;
      const as = p.decision;
      const form = way !== 'direct' ? p.madeDolby() && 'ac3' : as?.audio === 'passthrough' && as.form;
      if (was < HEARD_S && p.pathPlayed >= HEARD_S && form) noteHeard(form);
    }
    // a server stream grows as it is made, and so does what can be reached in it
    if (p.s.onServer && d.seekableDuration && d.seekableDuration > p.localDur) {
      p.localDur = d.seekableDuration;
      const grown = toContent(p.clockBase, d.seekableDuration);
      if (grown > p.dur) {
        p.dur = grown;
        if (p.s.controls) p.set({duration: grown});
      }
    }
    if (d.currentTime > 2) p.recoveries = 0;
    // Drawn only while the bar is there, and never over a seek that is on its way.
    if (p.s.controls && p.pendingSeek == null && p.s.seekPreview == null) {
      p.set({...(old ? null : {current: at}), buffered: p.buf});
    }
    p.lookForSkip();
    nextTick(p);
    p.endTick();
    if (d.currentTime > 0) p.firstPicture();
  };

  let endedAt = -1;
  p.onEnd = () => {
    trail('play', {e: 'ended', at: Math.round(p.cur)});
    // Far before the end: a stream that was cut short, not the end of the film. Again from there, a few
    // times at most, once at one place (a length on paper may simply be too long), and never from the beginning.
    const base = p.streamBase();
    const more = p.isTorrent || endedAt < 0 || Math.abs(p.cur - endedAt) > SAME_END_S;
    endedAt = p.cur;
    if (p.s.onServer && base && p.dur && p.dur - p.cur > 90 && more) {
      const now = Date.now();
      if (now - p.lastRecoveryAt > RECOVERY_WINDOW_MS) p.recoveries = 0;
      if (p.recoveries < MAX_RECOVERIES) {
        p.recoveries += 1;
        p.lastRecoveryAt = now;
        p.startStreamAt(base, p.cur, p.codec).then(ok => {
          if (ok || p.gone) return;
          p.set({buffering: false});
          // (not to be had: it stopped, it is not over)
          if (p.isTorrent) p.filmOver();
          else p.stopped('stream');
        });
        return;
      }
    }
    p.save();
    p.filmOver();
  };
};
