// How a library file plays here: as it is, as the copy made overnight, or through the server.
import {assetUrl, Item} from '../api';
import {armPlan, Play, Prepared, preparedFor, readPlay} from '../avCaps';
import {sameAudio} from '../lang';
import {profilePick} from '../navSection';

type Way =
  | {kind: 'prepared'; url: string; prep: Prepared}
  | {kind: 'server'; v: 'copy' | 'h264'; play: Play | null; told: boolean}
  | {kind: 'direct'; url: string; play: Play | null; told: boolean};

// The dub it starts in: the language this person chose last time, else the film's own. Compared as
// languages: "he" of one file is "heb" of the next.
export const dubFor = (profileId: string, item: Item): number => {
  const list = item.audioTracks || [];
  const liked = profilePick(profileId, 'audioLang');
  const pick = (liked && list.find(t => sameAudio(t.language, liked))) || list.find(t => t.original);
  return pick && pick.index > 0 ? pick.index : 0;
};

// The server knows what this box plays and passes through (av.ts): where it says "as it is", a Dolby or
// DTS track goes out untouched. Without its word (`told`: false), a sound the scanner calls unplayable,
// another dub or a missing file mean the copy.
export const wayOf = (it: Item, dub: number): Way => {
  const prep = preparedFor(it.prepared, dub);
  if (prep) return {kind: 'prepared', url: assetUrl(prep.url) as string, prep};
  const base = it.transcodeBase;
  const play = readPlay(it.play);
  const plan = armPlan(play, {audioIdx: dub, hasVideoUrl: !!it.videoUrl, hasBase: !!base});
  if (plan && plan !== 'direct') return {kind: 'server', v: plan, play, told: true};
  if (!plan && base && ((it.audio && it.audio.compatible === false) || !it.videoUrl || dub > 0)) {
    return {kind: 'server', v: it.videoUrl ? 'copy' : 'h264', play, told: false};
  }
  return {kind: 'direct', url: assetUrl(it.videoUrl) as string, play, told: plan === 'direct'};
};
