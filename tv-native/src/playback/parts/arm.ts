// How this film plays here, decided once: the file as it is, the server's copy, or an encode; in which
// language; from which second. And the screen takes the film's own frame rate before the first picture.
import {useEffect} from 'react';
import {assetUrl} from '../../api';
import {matchFrameRate, restoreFrameRate, setPassthrough, setPlayerTuning} from '../../av';
import {profileFor, readPlay, wantsFrameRate} from '../../avCaps';
import {clearImageMemory} from '../../perfTier';
import {personNow} from '../../personSync';
import {audioForLang} from '../../remote/playItem';
import {fmt, Session} from '../session';
import {tuning} from '../tuning';
import {dubFor, wayOf} from '../way';

const START_OVER_MS = 6000;

// The dub it starts in: what the phone asked for, else this person's.
const pickDub = (p: Session) => {
  const item = p.s.item!;
  const {audioIdx, audioLang} = p.remote || {};
  const list = item.audioTracks || [];
  const asked = audioIdx != null ? list.find(t => t.index === audioIdx) : audioLang ? audioForLang(list, audioLang) : null;
  if (asked) p.audioChosen = true;
  const idx = asked ? asked.index : dubFor(p.profileId, item);
  if (list.length > 1) console.log(`[prefs] audio: track ${idx}${asked ? ' (asked for)' : ''}`);
  if (asked || idx > 0) p.set({audioIdx: idx});
};

const arm = (p: Session) => {
  const it = p.s.item!;
  const base = it.transcodeBase;
  const at = p.resumeAt;
  if (!p.audioChosen) pickDub(p);
  const dub = p.s.audioIdx;

  // The file itself, or one the server made for boxes like this one overnight. When the tuning asks for
  // it the source is opened AT the place, so the first read is where the film goes on.
  const direct = (url: string) => {
    if (at > 0 && tuning().resumeAtSource) {
      p.startAt = {uri: url, ms: Math.round(at * 1000)};
      p.resumeAt = 0;
      p.cur = p.buf = p.clockCur = at;
      p.clockAt = Date.now();
      p.set({current: at});
    }
    p.set({uri: url});
  };

  if (p.stream) {
    // (its sound or picture is one this box is known not to take: the copy at once)
    if (p.stream.needsTranscode && base) {
      const v = p.stream.transcodeV || 'copy';
      if (at > 0) {
        p.fetchRegion(at);
        p.startStreamAt(base, at, v, {fallbackToZero: true});
      } else p.startStream(base, 0, v);
    } else p.set({uri: assetUrl(p.stream.videoUrl) as string}); // (the place: a seek once it has loaded)
  } else {
    const way = wayOf(it, dub);
    if (way.kind === 'prepared') {
      p.decision = null; // (nothing is learnt about the title's own file from this one)
      p.mark('decision', {mode: 'prepared', kind: way.prep.kind});
      direct(way.url);
    } else if (way.kind === 'server') {
      // (the place is in its start, and not a seek after it)
      if (way.told) p.mark('decision', {mode: way.v, audio: way.play?.audio || null});
      p.startStream(base as string, at, way.v);
    } else {
      if (way.told) {
        const vc = it.video?.codec || null;
        p.decision = way.play;
        p.facts = {videoCodec: vc, videoProfile: profileFor(vc, it.video?.bitDepth), audioCodec: way.play?.form || it.audio?.codec || null};
        p.mark('decision', {mode: 'direct', audio: way.play?.audio || null, form: way.play?.form || null});
      }
      direct(way.url);
    }
  }
  p.startMs.armed = Date.now() - p.openedAt;
  p.steps.decide = Date.now();
  p.from = at;
};

/** "From 12:10", said when the picture is there. */
export const sayFrom = (p: Session) => {
  const at = p.from;
  p.from = 0;
  p.resumed = at;
  // (a player made anew for the same film goes on; nobody has come back to it)
  if (at > 0 && p.remote?.audioIdx == null) p.tell(`From ${fmt(at)}`, {label: 'Start over', uiId: 'player.startover', run: () => p.seekTo(0)}, START_OVER_MS);
};

const armWhenReady = (p: Session) => {
  const {item, placed, gateOpen, rateReady} = p.s;
  if (p.armed || p.gone || !item || !placed || !gateOpen || !rateReady) return;
  p.armed = true;
  arm(p);
};

/** Where it starts is known. */
export const placed = (p: Session, at: number) => {
  p.resumeAt = at;
  p.set({placed: true});
  armWhenReady(p);
};

/** The screen is asked for the film's rate the moment the film is known. */
export const askRate = (p: Session) => {
  const item = p.s.item!;
  if (p.rateAsked) return;
  p.rateAsked = true;
  const fps = readPlay(item.play)?.fps || item.video?.fps || 0;
  const ready = () => {
    p.rateIsDone();
    if (p.gone) return;
    p.set({rateReady: true});
    armWhenReady(p);
  };
  if (p.stream || !wantsFrameRate(personNow()?.matchFrameRate, fps)) return ready();
  const t0 = Date.now();
  matchFrameRate(fps, tuning().rateSettleMs).then(r => {
    console.log(
      `[av] frame rate ${fps}: ${r.switched ? `${r.fromHz} → ${r.toHz} Hz, settled in ${r.ms} ms${r.timedOut ? ' (timed out)' : ''}` : `not switched (${r.reason || '-'})`}`,
    );
    p.mark('fps', {fps, switched: !!r.switched, from: r.fromHz ?? null, to: r.toHz ?? null, ms: r.ms ?? Date.now() - t0, sound: r.soundMs ?? null});
    ready();
  });
};

export const useArm = (p: Session) => {
  const {gateOpen, uri} = p.s;
  useEffect(() => {
    // the pictures of the screens behind go from memory; they come back from the disk
    if (p.lowRam) clearImageMemory();
    // Dolby and DTS go to the TV or the soundbar as they are, unless this person asked for stereo. Read
    // by the player when it builds its sound output, which is after the first source.
    setPassthrough(personNow()?.surround !== 'stereo');
    setPlayerTuning(tuning());
    // (a moment later: the next episode asks for the same rate, and the screen must not blink twice)
    return () => restoreFrameRate(1500);
  }, [p]);
  useEffect(() => armWhenReady(p), [p, gateOpen]);
  useEffect(() => {
    p.armedAt = Date.now(); // a new source: its line is measured afresh
    p.fill = null;
    if (uri && !p.steps.ask) p.steps.ask = Date.now();
  }, [p, uri]);
};
