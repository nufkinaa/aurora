// When it stops. A film that has been playing comes back by itself at the same second: the same source
// again, then a lighter way of getting it, and only then the card with "Try again", while a quiet try
// goes on every half minute behind it (the rules and their numbers: recovery.ts). A film that never
// started walks down a ladder instead: the file, the server's copy, the encode.
import {useEffect} from 'react';
import type {VideoRef} from 'react-native-video';
import {api} from '../../api';
import {noteHung, noteLie} from '../../av';
import {dolbyRefused, lieFrom} from '../../avCaps';
import {fallbackFrom} from '../../startline';
import {onSocketOpen} from '../../realtime';
import {playerError} from '../../telemetry';
import {track} from '../../usage';
import {toMedia} from '../clock';
import {againStep, CARD_RETRY_MS, REFUSED_UNDER_S, sameSpot, spotOf, watchNew, watchReset, watchTick} from '../recovery';
import {APP_ID, PHONE, Session, sleep, VCodec} from '../session';
import {tuning} from '../tuning';
import {askWhole, dubFor, wayOf} from '../way';

const MAX_RECOVERIES = 4;
const RECOVERY_WINDOW_MS = 30000;
// a server that said no at once (it starts again, or the line is gone) is asked again this soon
const QUICK_NO_MS = 5000;
const SOON_MS = 2000;
/** An error of a decoder or the sound output (ExoPlayer's 4001 to 5004), not of the file or the line. */
const DEVICE = /decoder|AudioSink|MediaCodec|2[45]00\d\b/i;
const NO_WAY = `This title can't be played on this ${PHONE ? 'phone' : 'TV'}.`;
const BETTER = 'This one plays better another way. A moment';
// no picture yet: said after this long, and why after that
const SLOW_START_MS = 25000;
const SLOW_BIG_MS = 90000;

type PlayerErr = {error?: {errorString?: string; errorException?: string; errorCode?: string}};

export const addRepair = (p: Session) => {
  const tries: number[] = [];
  let lastErr: {at: number; played: number} | null = null;
  let againTimer: ReturnType<typeof setTimeout> | null = null;
  let quiet: ReturnType<typeof setTimeout> | null = null;
  // another way of getting the film that was asked for and could not be had, while the source is still the same
  let owed: {gen: number; v: VCodec} | null = null;
  let wayProbe = 0; // the number of that asking
  p.stall = watchNew();

  const spot = () => spotOf({resumeAt: p.resumeAt, held: p.heldAt, cur: p.cur});
  const anew = (url: string) => `${url}${url.includes('?') ? '&' : '?'}g=${++p.gen}`;
  const again = (url: string) => p.set({uri: anew(url)});
  const stopTimers = () => {
    if (againTimer) clearTimeout(againTimer);
    if (quiet) clearTimeout(quiet);
    againTimer = quiet = null;
  };
  p.stopRepairs = stopTimers;

  // The same source again, made new by its number (the server ignores it), the place carried along. A
  // server stream that began earlier is made again AT the place: handed over as it was, it would play
  // from its own beginning until the seek came through.
  p.reload = () => {
    const {uri} = p.s;
    if (p.gone || !uri) return;
    const at = spot();
    p.heldAt = at;
    p.stall.hold = true;
    console.log(`[player] the same source again at ${at.toFixed(1)}`);
    const base = p.streamBase();
    if (p.s.onServer && base && at > p.clockBase + 5) {
      p.resumeAt = 0;
      const token = (p.ownProbe = p.probeToken + 1); // (the number this one takes)
      const asked = Date.now();
      p.startStreamAt(base, at, p.codec).then(ok => {
        // (the card has its own tries; after a slow no the watch over a standing picture asks again, but
        // it counts neither a pause nor a film that others watch too)
        const watched = !p.s.paused && !p.ours();
        if (ok || p.gone || p.s.stop || (watched && Date.now() - asked > QUICK_NO_MS)) return;
        if (againTimer) clearTimeout(againTimer);
        againTimer = setTimeout(
          () => {
            againTimer = null;
            if (p.probeToken === token) p.reload();
          },
          p.s.paused ? CARD_RETRY_MS : SOON_MS,
        );
      });
      return;
    }
    const url = anew(uri.replace(/[?&]g=\d+$/, ''));
    p.heldFrom = at;
    if (at > (p.s.onServer ? p.clockBase : 0) + 5) {
      // (a file is opened at the place: its first picture is never seen on the way)
      if (!p.s.onServer && !p.isTorrent && tuning().resumeAtSource) {
        p.startAt = {uri: url, ms: Math.round(at * 1000)};
        p.resumeAt = 0;
      } else p.resumeAt = at;
    }
    p.set({buffering: true, uri: url});
  };

  const anotherTry = () => {
    if (owed?.gen !== p.gen) return p.reload();
    p.heldAt = spot();
    p.stall.hold = true; // (the card goes when it moves)
    if (owed.v === 'h264') p.tell(BETTER);
    otherWay(owed.v);
  };
  p.stopped = kind => {
    if (p.gone) return;
    stopTimers();
    if (!p.s.stop) p.mark('stop-card', {kind, at: Math.round(spot()), app: APP_ID});
    p.set({stop: kind, controls: false, panel: null, skip: null});
    p.stall.lastCt = p.cur; // (it moved until now: that is not the film coming back)
    quiet = setTimeout(p.quietTry, CARD_RETRY_MS);
  };
  // Every half minute behind the card, and at once when the server is heard of again.
  p.quietTry = () => {
    if (p.gone || !p.s.stop) return;
    if (quiet) clearTimeout(quiet);
    console.log('[player] the card is up: one more quiet try');
    anotherTry();
    quiet = setTimeout(p.quietTry, CARD_RETRY_MS);
  };
  const back = () => {
    if (quiet) clearTimeout(quiet);
    quiet = null;
    p.set({stop: null});
  };
  p.tryAgain = () => {
    if (p.s.paused && !p.ours()) p.set({paused: false}); // (it stopped during a pause: it goes on now)
    tries.length = 0;
    watchReset(p.stall);
    back();
    p.mark('media-error', {did: 'retry', at: Math.round(spot()), app: APP_ID});
    anotherTry();
  };

  // Another way of getting the film, from where it stands (and only at the start when that is where it
  // was). Not to be had: the card, and the next try asks for this again, not for what failed.
  const otherWay = (v: VCodec) => {
    const base = p.streamBase();
    if (!base) return;
    const {gen, switched, triedEncode} = p;
    p.switched = true;
    if (p.s.onServer) p.triedEncode = true;
    const at = spot();
    wayProbe = p.probeToken + 1;
    p.stall.lastCt = p.cur; // (it moved until now: that is not the film going on)
    p.startStreamAt(base, at, v, {fallbackToZero: at < 5}).then(ok => {
      if (p.gone || p.gen !== gen || p.probing) return; // (it plays, or something newer is asked for)
      Object.assign(p, {switched, triedEncode}); // (what plays is still what played)
      if (ok) return; // (a person went to another place meanwhile)
      owed = {gen, v};
      p.set({buffering: p.waits}); // (it may still move by itself: then nothing is waited for)
      p.stopped('film');
    });
  };
  // It goes on by itself while another way is still asked for (a soundbar that was slow to wake): it stays
  // as it is.
  p.goesOn = () => {
    if (!p.probing || p.probeToken !== wayProbe) return;
    ++p.probeToken;
    p.probing = false;
    p.set({seekWait: null, buffering: p.waits});
  };
  // The file is not played by this device after all: the encode.
  p.toEncode = () => {
    if (p.switched || !p.streamBase()) return;
    p.tell(BETTER);
    otherWay('h264');
  };
  // The picture is there, seconds of film are too, and nothing moves: a film goes by the clock of its
  // sound, so it is the sound output that does not take what it said it takes. The film stays as it is;
  // another of its sounds plays, or this one made to fit.
  const stuckWith = new Set<string>();
  p.soundStuck = () => {
    const {item, pictured, onServer} = p.s;
    const base = p.streamBase();
    if (!pictured || !item || !base || p.isTorrent) return false;
    if (onServer) return p.madeDolby() && p.noDolby(spot(), 'stuck');
    const form = p.decision?.audio === 'passthrough' ? p.decision.form : null;
    if (!form || stuckWith.has(form)) return false;
    stuckWith.add(form);
    const at = spot();
    const g = p.gen;
    p.mark('decision', {mode: 'direct', why: 'sound stuck', form});
    p.tell('This sound does not come through. Trying another');
    p.set({buffering: true});
    noteHung(form)
      .then(() => api.item(item.id, p.profileId, true))
      .then(it => it.play, () => null)
      .then(play => {
        if (p.gone || p.gen !== g) return;
        const now = {...item, play: play || undefined};
        const dub = p.audioChosen ? p.s.audioIdx : dubFor(p.profileId, now);
        const way = wayOf(now, dub);
        p.set({item: now, audioIdx: dub});
        if (play && way.kind === 'direct') {
          p.believe(way.play);
          return p.playFile(anew(way.url), at, way.heard);
        }
        p.decision = null;
        otherWay(way.kind === 'server' ? way.v : 'copy');
      });
    return true;
  };
  // A lighter picture, from the same second; the lightest when the line is the trouble.
  let lowers = 0;
  let was = false; // `switched`, before the first of them
  p.lower = (v = 'h264-480') => {
    const base = p.s.item?.transcodeBase;
    if (!base) return;
    p.keepWaiting();
    if (!p.light) was = p.switched;
    const card = p.s.stop; // (chosen on it: it goes, and its own quiet tries with it)
    if (card) p.cameBack();
    p.switched = true; // (nothing may undo this one)
    if (v === 'h264-480') track('feat', {f: 'slow_start_lower'});
    const {gen} = p;
    const mine = ++lowers;
    p.light = v;
    const ask = async (): Promise<void> => {
      const ok = await p.startStreamAt(base, p.s.seekPreview ?? spot(), v);
      while (ok && p.probing && !p.gone) await sleep(300);
      if (p.gone || mine !== lowers) return;
      // (a jump or another sound took its place, and no stream came of it: it is wanted there)
      if (ok && p.everPlayed && p.gen === gen) return ask();
      p.light = null;
      if (ok) return;
      // refused: what plays goes on, and is watched over as before
      p.switched = was;
      if (card) p.stopped(card);
      else if (p.everPlayed) p.set({buffering: p.waits, seekPreview: null});
      p.tell('A lighter picture is not possible right now');
      p.jumpOn();
    };
    ask();
  };
  p.keepWaiting = () => {
    p.slowQuietUntil = Date.now() + SLOW_START_MS;
    p.set({slow: null});
  };

  // An error on a film that has been playing: its picture was fine a moment ago, so what plays it is not
  // to blame. Again, and again; then the card, or another way when this one had hardly played here. A
  // file that fails twice at one place has damage there: the server's copy reads past it.
  const playedAndFailed = (why: string) => {
    if (p.s.stop) return;
    const base = p.streamBase();
    const canEncode = !!base && (p.s.onServer ? p.codec === 'copy' && !p.triedEncode : !p.switched);
    const canCopy = !!base && !p.isTorrent && !p.s.onServer && !p.switched;
    const at = spot();
    const here = {at, played: p.pathPlayed};
    const same = tries.length > 0 && sameSpot(lastErr, here);
    lastErr = here;
    const step = againStep(tries, Date.now(), {played: p.pathPlayed, canEncode, canCopy, sameSpot: same});
    p.mark('media-error', {
      did: step.kind,
      why: why.slice(0, 40),
      n: step.kind === 'again' ? step.n : 0,
      at: Math.round(at),
      played: Math.round(p.pathPlayed),
      app: APP_ID,
    });
    if (step.kind === 'again') {
      p.set({buffering: true});
      if (againTimer) clearTimeout(againTimer);
      const g = p.gen; // (a seek that brings a new source meanwhile owns it)
      againTimer = setTimeout(() => {
        againTimer = null;
        if (!p.gone && p.gen === g && !p.probing) p.reload();
      }, step.delayMs);
      return;
    }
    if (step.kind === 'copy') {
      tries.length = 0;
      lastErr = null;
      return otherWay(p.formFor(p.s.audioIdx));
    }
    if (step.kind === 'encode') {
      tries.length = 0;
      return p.s.onServer ? otherWay('h264') : p.toEncode();
    }
    p.stopped('film');
  };

  // A server stream that says nothing for a moment looks like an error to the player: its list has to
  // grow, and the server may still be starting. Asked for again, slower each time.
  const streamAgain = (base: string) => {
    const now = Date.now();
    if (now - p.lastRecoveryAt > RECOVERY_WINDOW_MS) p.recoveries = 0;
    p.lastRecoveryAt = now;
    const url = p.streamUrl(base, p.offset, p.codec);
    const later = (ms: number, more?: () => void) => {
      p.set({buffering: true});
      if (p.retryTimer) clearTimeout(p.retryTimer);
      const g = p.gen;
      p.retryTimer = setTimeout(() => {
        if (p.gone || p.gen !== g || p.probing) return;
        more?.();
        // (a source handed over again begins at its own start: the place goes along)
        if (p.cur > p.clockBase + 5) p.resumeAt = p.cur;
        again(url);
      }, ms);
    };
    if (p.recoveries < MAX_RECOVERIES) {
      p.recoveries += 1;
      return later(Math.min(3000, 700 * p.recoveries));
    }
    // never a picture: a sound the TV refuses looks just like this from here
    if (!p.everPlayed && !p.triedEncode && !p.codec.startsWith('h264')) {
      p.triedEncode = true;
      return p.startStream(base, p.offset, 'h264');
    }
    p.tell("This one doesn't answer. Still trying");
    later(RECOVERY_WINDOW_MS, () => {
      p.recoveries = 0;
    });
  };

  // The server made this film's sound Dolby Digital for this TV, and the TV does not take it after all:
  // the same place again without it. (`stuck`: it stands still, as it does with an amplifier that is off;
  // `silent`: there is no output for it, as with an amplifier that has gone.)
  p.madeDolby = () => p.s.onServer && !!p.s.uri?.includes('&snd=dd');
  p.noDolby = (from, how) => {
    const base = p.streamBase();
    if (!base) return false;
    if (how === 'stuck') noteHung('ac3');
    else noteLie({passthrough: ['ac3']}, how === 'silent');
    p.mark('decision', {mode: p.codec, why: 'no dolby'});
    p.startStream(base, from, p.codec);
    return true;
  };

  p.failed = (e?: PlayerErr) => {
    const detail = `${e?.error?.errorString || ''} ${e?.error?.errorException || ''}`;
    const code = e?.error?.errorCode;
    console.log('[player] error:', detail);
    playerError(detail, code);
    p.mark('error', {m: detail.trim().slice(0, 40), at: Math.round(p.cur), app: APP_ID});
    const base = p.streamBase();
    // Expected while a seek asks for its place (the server has just ended the old stream) and while a
    // start waits for its answer: whoever asked decides.
    if (p.probing) return p.set({buffering: true});
    if (p.claimGen && p.claimGen === p.gen && !p.everPlayed) {
      p.claimHeld = p.gen;
      return p.set({buffering: true});
    }
    if (p.madeDolby() && !p.everPlayed && dolbyRefused({detail, code}) && p.noDolby(p.offset)) return;
    if (p.everPlayed && !p.isTorrent) return playedAndFailed(detail.trim());
    if (p.s.onServer && base && (p.everPlayed || /PlaylistStuck|playlist|Source error/i.test(detail))) return streamAgain(base);
    if (p.everPlayed) {
      if (base && !p.switched) return p.toEncode();
      return p.set({error: 'Playback stopped. Try again, or go back and choose another version'});
    }
    // an MP4 in pieces that did not begin (it is not the sound or the picture): the file as it is
    const {item} = p.s;
    if (!p.s.onServer && item && p.s.uri?.includes('pk=1') && !DEVICE.test(`${detail} ${code}`)) {
      askWhole(item.id);
      p.mark('decision', {mode: 'direct', why: 'whole file'});
      const way = wayOf(item, p.s.audioIdx);
      if (way.kind === 'direct') return p.playFile(way.url, spot(), way.heard);
    }
    // the server had this device's own word that it plays: not true for this kind of file, kept for the next
    if (!p.s.onServer && p.decision) {
      noteLie(lieFrom({detail, code}, p.decision, p.facts));
      p.decision = null;
    }
    if (!base) return p.set({error: NO_WAY});
    // Never a first picture. Mostly the sound: the server's copy keeps the picture as it is and makes only
    // the sound another; the encode comes after that.
    const from = fallbackFrom({resumeAt: p.resumeAt, cur: p.cur, offset: p.offset});
    if (!p.s.onServer) {
      p.switched = true;
      const v = p.formFor(p.s.audioIdx);
      p.triedEncode = v === 'h264';
      return p.startStream(base, from, v);
    }
    if (p.triedEncode) return p.set({error: NO_WAY});
    p.triedEncode = true;
    p.startStream(base, from, 'h264');
  };
  p.cameBack = back;
};

// Seconds of film that are there and not shown. (After a seek the player's last word is about the place
// that was left: until it speaks again that is a wait, not a film that does not move.)
const unshown = (p: Session) => (p.lastStep === p.cur ? p.buf - p.cur : 0);

export const useRepair = (p: Session) => {
  const {item, onServer, error, loadErr} = p.s;
  useEffect(() => () => p.stopRepairs(), [p]);
  useEffect(() => onSocketOpen(p.quietTry), [p]);

  // The picture stands still while it should move, whatever the player calls it: once a second.
  useEffect(() => {
    if (p.isTorrent) return;
    let moving = 0; // seconds in a row
    const iv = setInterval(() => {
      const ct = p.cur;
      // (our own reload is part of the wait it mends; a person's seek is waited for)
      const ours = p.probing && p.probeToken === p.ownProbe;
      const step = watchTick(p.stall, {
        now: Date.now(),
        ct,
        countable:
          p.s.pictured &&
          !p.s.paused &&
          !p.s.ended &&
          (!p.probing || ours) &&
          p.pendingSeek == null &&
          p.s.seekPreview == null &&
          !p.s.stop &&
          !(p.dur > 0 && p.dur - ct <= 2) &&
          p.navigation.isFocused(),
        loaded: !!p.s.uri && p.loadedUri === p.s.uri,
        party: !!p.ours(),
      });
      moving = step === 'moved' ? moving + 1 : 0;
      if (moving >= 3) p.goesOn();
      if (step === 'moved') {
        if (p.heldAt > 0) console.log(`[player] moving again at ${ct.toFixed(1)}`);
        p.heldAt = 0;
        if (p.s.stop) {
          p.mark('media-error', {did: 'back', at: Math.round(ct), app: APP_ID});
          p.cameBack();
        }
      } else if (step === 'nudge' && !p.s.onServer) {
        // a reader that gave up starts again at a seek; a server stream only loses what was arriving
        p.mark('stall-nudge', {at: Math.round(ct), app: APP_ID});
        (p.video.current as VideoRef | null)?.seek(toMedia(p.clockBase, ct));
      } else if (step === 'rebuild' && unshown(p) > 3 && p.soundStuck()) {
        watchReset(p.stall);
      } else if (step === 'rebuild') {
        p.mark('stall-rebuild', {at: Math.round(ct), app: APP_ID});
        p.reload();
      } else if (step === 'card') {
        p.mark('stall-card', {at: Math.round(ct), app: APP_ID});
        p.stopped('stream');
      }
    }, 1000);
    return () => clearInterval(iv);
  }, [p]);

  // Seconds of film are there and the picture does not move, on a file this device has hardly played: its
  // sound does not get out, or it cannot decode the picture, whatever it said. (More than a wait's own threshold, or a wait would count.)
  const mayEncode = !onServer && !!(item?.transcodeBase || p.stream?.transcodeBase) && !(p.isTorrent && p.stream?.needsTranscode);
  useEffect(() => {
    if (!mayEncode) return;
    let was = -1;
    let n = 0;
    const iv = setInterval(() => {
      if (p.switched || p.s.onServer || p.s.stop) return;
      const t = tuning();
      const ahead = unshown(p) > (t.realBuffer ? Math.max(3, t.rebufferMs / 1000 + 2) : 3);
      n = !p.s.paused && ahead && p.cur === was ? n + 1 : 0;
      was = p.cur;
      if (p.pathPlayed >= REFUSED_UNDER_S) return;
      if (n === 2 && p.soundStuck()) n = 0;
      else if (n >= 3) p.toEncode();
    }, 2000);
    return () => clearInterval(iv);
  }, [p, mayEncode]);

  // A server stream that goes quiet without an error (before the first picture, or a stream that is still
  // being fetched): asked for again.
  useEffect(() => {
    const iv = setInterval(() => {
      if (p.s.paused || !p.s.buffering || !p.s.onServer || p.probing) return;
      if (!p.isTorrent && p.s.pictured) return;
      const base = p.streamBase();
      if (Date.now() - p.clockAt < 25000 || !base || p.recoveries >= MAX_RECOVERIES) return;
      p.recoveries += 1;
      p.lastRecoveryAt = p.clockAt = Date.now();
      console.log('[player] stalled with no error: asking for the stream again');
      if (p.cur > p.clockBase + 5) p.resumeAt = p.cur;
      p.set({uri: `${p.streamUrl(base, p.offset, p.codec)}&g=${++p.gen}`});
    }, 5000);
    return () => clearInterval(iv);
  }, [p]);

  // No picture after a while: said, with a way out. (A film that is still being fetched says its own.)
  useEffect(() => {
    if (p.isTorrent || !item || error || loadErr) return p.set({slow: null});
    let marked = false;
    const iv = setInterval(() => {
      if (p.s.pictured) return clearInterval(iv);
      const waited = Date.now() - p.openedAt;
      if (p.probing || Date.now() < p.slowQuietUntil || waited < SLOW_START_MS) return;
      if (!marked) p.mark('slow-start', {at: Math.round(waited / 1000), transcode: p.s.onServer, app: APP_ID});
      marked = true;
      p.set({slow: waited >= SLOW_BIG_MS ? 'big' : 'slow'});
    }, 1000);
    return () => clearInterval(iv);
  }, [p, item, error, loadErr]);
};
