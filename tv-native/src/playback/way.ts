// How a library file plays here: as it is, as the copy made overnight, or through the server.
import {assetUrl, Item} from '../api';
import {armPlan, bestTrack, Play, playOf, Prepared, preparedFor, readPlay} from '../avCaps';
import {sameAudio} from '../lang';
import {profilePick} from '../navSection';
import {audioForLang} from '../remote/playItem';
import {tuning} from './tuning';

/** Which of a file's sound tracks is played, by its place, and how many there should be. Null: the only one. */
export type Heard = {track: number; of: number} | null;
type Way =
  | {kind: 'prepared'; url: string; prep: Prepared; heard: Heard}
  | {kind: 'server'; v: 'copy' | 'h264'; play: Play | null; told: boolean}
  | {kind: 'direct'; url: string; play: Play | null; told: boolean; heard: Heard};

// The dub it starts in: the language this person chose last time, else the film's own; never the makers
// talking over it. Compared as languages: "he" of one file is "heb" of the next. And of that language the
// best sound this device gives: a film often begins with its plainest.
export const dubFor = (profileId: string, item: Item): number => {
  const list = item.audioTracks || [];
  const liked = profilePick(profileId, 'audioLang');
  const film = list.filter(t => !t.side);
  const pick = (liked && film.find(t => sameAudio(t.language, liked))) || film.find(t => t.original) || film[0];
  return bestTrack(readPlay(item.play), pick && pick.index > 0 ? pick.index : 0);
};

/** The one somebody asked for, if the film has it: that very track (a player made anew for the same film),
 *  or a language ("Play on TV"), and of that the best sound this device gives. */
export const dubAsked = (item: Item, by: {audioIdx?: number; audioLang?: string | null} | undefined): number | null => {
  const list = item.audioTracks || [];
  if (by?.audioIdx != null) return list.some(t => t.index === by.audioIdx) ? by.audioIdx : null;
  const its = by?.audioLang ? audioForLang(list, by.audioLang) : null;
  return its && bestTrack(readPlay(item.play), its.index);
};

const heardOf = (track: number, of: number): Heard => (of > 1 ? {track, of} : null);

// An MP4 is asked for with its index in small pieces: as it lies on the server, all of it (megabytes)
// comes before the first picture. The film is the same, byte for byte; the server gives any other file as
// it is. One that did not begin that way is asked for whole.
const whole = new Set<string>();
export const isPacked = (id: string) => tuning().packed && !whole.has(id);
export const askWhole = (id: string) => {
  whole.add(id);
};
const fileUrl = (it: Item) => {
  const url = assetUrl(it.videoUrl) as string;
  return it.videoUrl?.startsWith('/stream/video/') && isPacked(it.id) ? `${url}?pk=1` : url;
};

// The server knows what this box plays and passes through (av.ts): where it says "as it is", the file
// itself is played, whichever of its sounds is heard, and a Dolby or DTS track goes out untouched. Without
// its word (`told`: false), a sound the scanner calls unplayable,
// another dub or a missing file mean the copy.
export const wayOf = (it: Item, dub: number): Way => {
  const prep = preparedFor(it.prepared, dub);
  if (prep) {
    // (the film's own channels lie beside the stereo in it)
    const own = readPlay(prep.play);
    return {kind: 'prepared', url: assetUrl(prep.url) as string, prep, heard: heardOf(bestTrack(own, 0), own?.tracks?.length || 0)};
  }
  const base = it.transcodeBase;
  const play = readPlay(it.play);
  const plan = armPlan(play, {audioIdx: dub, hasVideoUrl: !!it.videoUrl, hasBase: !!base});
  if (plan && plan !== 'direct') return {kind: 'server', v: plan, play, told: true};
  if (!plan && base && ((it.audio && it.audio.compatible === false) || !it.videoUrl || dub > 0)) {
    return {kind: 'server', v: it.videoUrl ? 'copy' : 'h264', play, told: false};
  }
  // (with no server behind it, a copy on the phone: it was made on this phone's word)
  return {kind: 'direct', url: fileUrl(it), play: playOf(play, dub), told: plan === 'direct' || (!base && !!play), heard: heardOf(dub, play?.tracks?.length || it.audioTracks?.length || 0)};
};
