// What plays: the film's own file, or the server's stream of it (a copy, or an encode): its address,
// asking for one, starting it at a second. A stream only holds what was made since its start, so a far jump makes a new one there.
import {assetUrl, mediaHeaders} from '../../api';
import {currentCapsId, lastLineKbps, outputsDolby, outputsMultichannel} from '../../av';
import {profileFor} from '../../avCaps';
import {audioPick} from '../../lang';
import {rememberPick} from '../../navSection';
import {personNow} from '../../personSync';
import {afterClaim, claimFirst, SERVER_BUSY, whenRoom} from '../../serverManners';
import {trail} from '../../trail';
import {track} from '../../usage';
import {Clock, clockBaseFor, clockFromHeaders} from '../clock';
import {roomForSurround, streamKbpsOf} from '../lineRoom';
import {Session, sleep} from '../session';
import {tuning} from '../tuning';
import {wayOf} from '../way';

const ASK_MS = 45000;

export const addStream = (p: Session) => {
  p.streamBase = () => p.s.item?.transcodeBase || p.stream?.transcodeBase || null;

  // The server had this device's own word that it plays this: what an error then says about the device.
  p.believe = play => {
    const v = p.s.item?.video;
    p.decision = play;
    p.facts = {videoCodec: v?.codec || null, videoProfile: profileFor(v?.codec, v?.bitDepth), audioCodec: play?.form || p.s.item?.audio?.codec || null};
  };

  // The file itself, or one the server made for boxes like this one overnight. When the tuning asks for
  // it the source is opened AT the place, so the first read is where the film goes on.
  p.playFile = (url, at, heard) => {
    ++p.gen; // (whatever a stream before it still waits for is over)
    ++p.probeToken;
    p.probing = false;
    p.offset = p.clockBase = p.localDur = 0;
    ++p.seekSeq; // (nor is a jump from before asked for again)
    p.aim = null;
    p.loadedUri = null;
    p.heard = heard;
    p.resumeAt = at;
    p.heldFrom = at;
    if (at > 0 && tuning().resumeAtSource) {
      p.startAt = {uri: url, ms: Math.round(at * 1000)};
      p.resumeAt = 0;
      p.cur = p.buf = p.clockCur = at;
      p.clockAt = Date.now();
      p.set({current: at});
    }
    p.set({onServer: false, track: heard ? heard.track : null, uri: url, seekWait: null});
  };

  // `caps` is what this box can play, so the film's own sound is kept wherever it can be. `snd`: the
  // film's 5.1 stays 5.1, when this box puts it out, the person did not ask for stereo and the line has
  // room for it (on a thin line 5.1 stalled where stereo did not). As Dolby Digital where the TV takes
  // that; but then nothing here can bring the voices forward in it.
  const channels = (v: string) => {
    if (!outputsMultichannel() || personNow()?.surround === 'stereo') return '';
    const {nightMode, dialogueBoost} = p.s.prefs;
    const dd = outputsDolby() && !nightMode && !dialogueBoost;
    return roomForSurround(lastLineKbps(), streamKbpsOf(v, p.s.item), dd) ? (dd ? '&snd=dd' : '&snd=mc') : '';
  };
  p.streamUrl = (base, sec, v) => {
    const caps = currentCapsId();
    const dub = p.s.audioIdx;
    return `${assetUrl(base)}/${Math.max(0, Math.floor(sec || 0))}/index.m3u8?v=${v}${dub > 0 ? `&a=${dub}` : ''}${caps ? `&caps=${caps}` : ''}${channels(v)}`;
  };

  // `&seek=1` tells the server that a person chose this place: only that may end the stream made for the
  // place before. Bounded, or an answer that never comes would hold every rescue back for good.
  const ask = async (url: string, onClock: (c: Clock | null) => void) => {
    const ctrl = new AbortController();
    const off = setTimeout(() => ctrl.abort(), ASK_MS);
    try {
      const res = await fetch(`${url}&seek=1`, {headers: mediaHeaders(), signal: ctrl.signal});
      if (res.ok) onClock(clockFromHeaders(h => res.headers.get(h)));
      return {status: res.status, retryAfter: res.headers.get('retry-after')};
    } finally {
      clearTimeout(off);
    }
  };

  // The one request of a start whose answer is seen here: the native player only ever says "source
  // error". A busy server is waited for, three times at most; until it answers, the player's own errors
  // are held back (repair.ts), because the answer to "no room" is not a heavier encode.
  // `handOver`: the player gets the address only once there is room.
  const claim = (url: string, g: number, handOver: boolean, onClock: (c: Clock | null) => void) => {
    p.claimGen = g;
    const alive = () => !p.gone && p.gen === g;
    const noRoom = () => {
      console.log('[player] the server is still busy: giving up on this start');
      p.set({buffering: false, error: SERVER_BUSY});
    };
    whenRoom(() => ask(url, c => alive() && onClock(c)), {
      sleep,
      alive,
      onWait: (ms, n) => {
        console.log(`[player] the server is busy: asking again in ${ms} ms (${n}/3)`);
        // (an error from a moment ago may have set a retry going: this wait owns the start now)
        if (p.retryTimer) clearTimeout(p.retryTimer);
        p.retryTimer = null;
        p.recoveries = 0;
        p.set({buffering: true});
      },
    }).then(out => {
      if (p.claimGen === g) p.claimGen = 0;
      if (out.kind === 'gone' || !alive()) return;
      if (handOver) {
        if (!p.steps.claim) p.steps.claim = Date.now();
        const next = afterClaim(out);
        if (next === 'busy') noRoom();
        else if (next === 'play') p.set({uri: `${url}&g=${g}`});
        return;
      }
      if (out.kind === 'busy') {
        if (!p.everPlayed) noRoom(); // (else the player got in by itself meanwhile)
        return;
      }
      // room, and the player had given up on it: the address again, judged as always from here
      if (p.claimHeld === g && !p.everPlayed) p.set({uri: `${url}&g=${++p.gen}`});
    });
  };

  // `clock`: the stream's real clock when the caller has it already. Else the claim's answer brings it;
  // until then the place asked for stands in, which is exact for an encode and at most a few seconds
  // early for a copy (a copy starts on the picture's own keyframe).
  p.startStream = (base, at, v, claimIt = true, clock = null) => {
    const sec = Math.max(0, Math.floor(at || 0));
    p.offset = sec;
    p.clockBase = clockBaseFor(sec, v, clock);
    p.localDur = 0;
    p.loadedUri = null;
    p.codec = v;
    p.light = p.aim = before = null; // (what was chosen is heard from here on)
    p.resumeAt = 0; // it begins there: no seek on top
    p.settle = null; // (and what it says of its place is so, wherever it begins)
    p.cur = p.buf = p.clockCur = p.heldFrom = sec;
    p.clockAt = Date.now();
    p.set({onServer: true, track: null, current: sec, buffering: true});
    const url = p.streamUrl(base, sec, v);
    const g = ++p.gen;
    const askFirst = claimIt && claimFirst(v, p.everPlayed);
    if (claimIt) {
      claim(url, g, askFirst, c => {
        const real = clockBaseFor(sec, v, c);
        if (real === p.clockBase) return;
        console.log(`[player] copy job at ${sec}: its clock starts at ${real.toFixed(2)}`);
        p.clockBase = real;
        if (p.cur === sec) p.cur = p.clockCur = real; // (nothing has moved yet: it stands there, not where it was asked for)
      });
    }
    if (!askFirst) p.set({uri: `${url}&g=${g}`});
  };

  // Asks for the place first: one that cannot be served yet leaves what plays alone. True: it plays (or
  // something newer owns the player); false: not ready.
  p.startStreamAt = async (base, target, v, {fallbackToZero = false} = {}) => {
    const sec = Math.max(0, Math.floor(target) - 2);
    const token = ++p.probeToken;
    const alive = () => !p.gone && token === p.probeToken;
    let clock: Clock | null = null;
    p.probing = true;
    p.set({buffering: true, seekWait: {target, at: Date.now()}});
    try {
      const out = await whenRoom(
        () =>
          ask(p.streamUrl(base, sec, v), c => {
            clock = c;
          }),
        {sleep, alive, onWait: (ms, n) => console.log(`[player] the server is busy: asking again in ${ms} ms (${n}/3)`)},
      );
      if (out.kind === 'gone' || !alive()) return true;
      if (out.kind === 'busy') {
        console.log('[player] the server is still busy: this point is not started');
        if (p.everPlayed || p.s.uri) {
          p.tell('Aurora is busy right now. Try again in a moment');
          return false;
        }
        p.set({error: SERVER_BUSY});
        return true;
      }
      if (out.kind !== 'answered' || out.status < 200 || out.status > 299) throw new Error('not ready');
      p.startStream(base, sec, v, false, clock); // (asked for already)
      return true;
    } catch {
      if (!alive()) return true;
      if (fallbackToZero) {
        p.startStream(base, 0, v, false);
        return true;
      }
      return false;
    } finally {
      if (token === p.probeToken) {
        p.probing = false;
        p.set({seekWait: null});
      }
    }
  };

  // The form the server sends this title in: the one it plays in now; of a file played as it is, its copy,
  // unless this device cannot show the picture (one made overnight played in its place). A lighter picture
  // that was chosen and is not there yet stays chosen.
  p.formFor = dub => {
    if (p.light) return p.light;
    if (p.s.onServer || !p.s.item) return p.codec;
    const way = wayOf(p.s.item, dub);
    return way.kind === 'prepared' ? way.prep.kind : way.kind === 'server' ? way.v : 'copy';
  };

  // Another dub: in the film's own file it is there already, and heard at once; else the same second again
  // with that track in it. Its language goes with the person to the next title; a track that names none
  // changes nothing there.
  let before: number | null = null; // what is heard while another one is on its way
  let asks = 0;
  const ownWay = (idx: number) => {
    const way = p.s.item && !p.switched && (p.s.onServer ? p.codec === 'copy' : p.loaded) ? wayOf(p.s.item, idx) : null;
    return way?.kind === 'direct' && way.told && way.heard ? {url: way.url, play: way.play, heard: way.heard} : null;
  };
  p.switchAudio = (idx, label) => {
    const base = p.streamBase();
    if (idx === p.s.audioIdx || !(base || ownWay(idx))) return;
    track('feat', {f: 'audio_track'});
    trail('play', {e: 'audio', v: label});
    p.audioChosen = true;
    const asked = before != null;
    before ??= p.s.audioIdx;
    const mine = ++asks;
    p.set({audioIdx: idx});
    p.tell(`Sound: ${label}`);
    const lang = audioPick((p.s.item?.audioTracks || []).find(t => t.index === idx)?.language);
    if (lang) rememberPick(p.profileId, 'audioLang', lang);
    const inFile = (at: number) => {
      const way = ownWay(idx);
      if (!way) return false;
      before = null;
      const own = !p.s.onServer && !!p.decision; // (the file is what plays)
      p.believe(way.play);
      p.heard = way.heard;
      if (own && asked) {
        // (the stream with the one chosen before it is not wanted any more)
        ++p.probeToken;
        p.probing = false;
        p.set({seekWait: null, buffering: p.waits});
      }
      if (own) p.set({track: way.heard.track});
      else p.playFile(way.url, at, way.heard);
      return true;
    };
    const ask = async (sec: number): Promise<void> => {
      if (inFile(sec)) return;
      const g = p.gen;
      const ok = await p.startStreamAt(base!, sec, p.formFor(idx), {fallbackToZero: sec < 5});
      while (ok && p.probing && !p.gone) await sleep(300);
      if (p.gone || mine !== asks) return; // (one chosen after it goes on asking)
      // (a jump or a lighter picture took this one's place, and no stream came of it: the sound is wanted there)
      if (ok && p.everPlayed && p.gen === g) return ask(p.s.seekPreview ?? p.cur);
      const was = before;
      before = null;
      if (ok || was == null) return;
      p.set({audioIdx: was, buffering: p.waits, seekPreview: null});
      p.tell("That sound isn't ready yet. Try again in a moment");
      p.jumpOn();
    };
    ask(p.s.seekPreview ?? p.cur);
  };
};
