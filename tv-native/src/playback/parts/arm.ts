// How this film plays here, decided once: the file as it is, the server's copy, or an encode; in which
// language; from which second. And the screen takes the film's own frame rate before the first picture.
import {useEffect} from 'react';
import {assetUrl} from '../../api';
import {matchFrameRate, restoreFrameRate, setPassthrough, setPlayerTuning} from '../../av';
import {armPlan, preparedFor, profileFor, readPlay, wantsFrameRate} from '../../avCaps';
import {sameAudio} from '../../lang';
import {profilePick} from '../../navSection';
import {clearImageMemory} from '../../perfTier';
import {personNow} from '../../personSync';
import {audioForLang} from '../../remote/playItem';
import {fmt, Session} from '../session';
import {tuning} from '../tuning';

const START_OVER_MS = 6000;

// The dub it starts in: what the phone asked for, else the language this person chose last time, else
// the film's own. Compared as languages: "he" of one file is "heb" of the next.
const pickDub = (p: Session) => {
  const list = p.s.item?.audioTracks || [];
  const asked = p.remote?.audioLang ? audioForLang(list, p.remote.audioLang) : null;
  if (asked) {
    p.audioChosen = true;
    p.set({audioIdx: asked.index});
    return;
  }
  const liked = profilePick(p.profileId, 'audioLang');
  const mine = liked ? list.find(t => sameAudio(t.language, liked)) : undefined;
  const pick = mine || list.find(t => t.original);
  if (list.length > 1) console.log('[prefs] audio: remembered', liked, '→ track', pick ? pick.index : 0, mine ? '(remembered)' : '(original)');
  if (pick && pick.index > 0) p.set({audioIdx: pick.index});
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
    const prep = preparedFor(it.prepared, dub);
    // The server knows what this box plays and passes through (av.ts): where it says "as it is", a Dolby
    // or DTS track goes out untouched. Without its word, a sound the scanner calls unplayable, another
    // dub or a missing file mean the copy, with the place in its start and not as a seek after it.
    const play = readPlay(it.play);
    const plan = prep ? null : armPlan(play, {audioIdx: dub, hasVideoUrl: !!it.videoUrl, hasBase: !!base});
    if (prep) {
      p.decision = null; // (nothing is learnt about the title's own file from this one)
      p.mark('decision', {mode: 'prepared', kind: prep.kind});
      direct(assetUrl(prep.url) as string);
    } else if (plan && plan !== 'direct') {
      p.mark('decision', {mode: plan, audio: play?.audio || null});
      p.startStream(base as string, at, plan);
    } else if (!plan && base && ((it.audio && it.audio.compatible === false) || !it.videoUrl || dub > 0)) {
      p.startStream(base, at, it.videoUrl ? 'copy' : 'h264');
    } else {
      if (plan === 'direct') {
        const vc = it.video?.codec || null;
        p.decision = play;
        p.facts = {videoCodec: vc, videoProfile: profileFor(vc, it.video?.bitDepth), audioCodec: play?.form || it.audio?.codec || null};
        p.mark('decision', {mode: 'direct', audio: play?.audio || null, form: play?.form || null});
      }
      direct(assetUrl(it.videoUrl) as string);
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
  if (at > 0) p.tell(`From ${fmt(at)}`, {label: 'Start over', uiId: 'player.startover', run: () => p.seekTo(0)}, START_OVER_MS);
};

export const useArm = (p: Session) => {
  const {item, gateOpen, rateReady, uri} = p.s;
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
  useEffect(() => {
    if (!item || p.rateAsked) return;
    p.rateAsked = true;
    const fps = readPlay(item.play)?.fps || item.video?.fps || 0;
    if (p.stream || !wantsFrameRate(personNow()?.matchFrameRate, fps)) return p.set({rateReady: true});
    const t0 = Date.now();
    matchFrameRate(fps).then(r => {
      console.log(
        `[av] frame rate ${fps}: ${r.switched ? `${r.fromHz} → ${r.toHz} Hz, settled in ${r.ms} ms${r.timedOut ? ' (timed out)' : ''}` : `not switched (${r.reason || '-'})`}`,
      );
      p.mark('fps', {fps, switched: !!r.switched, from: r.fromHz ?? null, to: r.toHz ?? null, ms: r.ms ?? Date.now() - t0});
      if (!p.gone) p.set({rateReady: true});
    });
  }, [p, item]);
  useEffect(() => {
    if (p.armed || !item || !gateOpen || !rateReady) return;
    p.armed = true;
    arm(p);
  }, [p, item, gateOpen, rateReady]);
  useEffect(() => {
    p.armedAt = Date.now(); // a new source: its line is measured afresh
    p.fill = null;
    if (uri && !p.steps.ask) p.steps.ask = Date.now();
  }, [p, uri]);
};
