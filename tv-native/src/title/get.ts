// Getting a copy: which one fits best, a few plain ones to choose from, and an honest word on how long it
// takes. Pure (the website's js/title/get.js and versions.js).
import type {Copy, MyDownload, Stream} from '../api';
import {fmtBytes} from '../downloadsWords';
import {lengthWords} from '../leadWords';
import {isEarly, sourceBadge} from '../releaseWords';
import type {At, Ep, Title} from './data';

// ---- one on its way ------------------------------------------------------------------------------------
export const isLive = (j: MyDownload) => ['pending', 'approved', 'downloading'].includes(j.status);
const sameThing = (t: Title, j: MyDownload, ep: At | null) =>
  !!t.imdbId && j.imdbId === t.imdbId && (ep ? j.season === ep.season && j.episode === ep.episode : !j.season);
export const jobOf = (t: Title, jobs: MyDownload[], ep: At | null): MyDownload | null => jobs.find(j => isLive(j) && !j.replaces && sameThing(t, j, ep)) || null;

// never more exact than it is
const about = (sec: number) => {
  if (sec < 50) return 'less than a minute';
  const min = Math.round(sec / 60);
  return min < 60 ? `about ${min} minute${min === 1 ? '' : 's'}` : `about ${lengthWords(Math.round(min / 10) * 600)}`;
};
export const readyWords = (j: MyDownload, admin?: string | null): string => {
  if (j.status === 'pending') return admin ? `Waiting for ${admin} to say yes` : 'Waiting for a yes';
  if (j.status === 'approved') return 'Next in line';
  if (j.phase === 'copying') return 'Almost ready';
  const speed = j.downloadSpeed || 0;
  const left = j.etaSec || (speed > 50e3 && j.sizeBytes ? (j.sizeBytes * (1 - (j.progress || 0))) / speed : 0);
  return left > 0 && j.phase !== 'finding' && j.phase !== 'starting' ? `Ready in ${about(left + 15)}` : 'Getting it ready';
};
export const shareOf = (j: MyDownload) => (j.phase === 'copying' ? 0.98 : Math.max(0, Math.min(0.97, j.progress || 0)));

// The one the open title page waits for: it starts by itself, so nothing else says it is ready.
export const waited: {id: string | null} = {id: null};

// ---- which one ----------------------------------------------------------------------------------------------
/** Never by itself: a cinema recording, a dub, or one somebody here said was bad. */
const isGood = (s: Stream) => !isEarly(s) && !s.dubbed && !s.badHere;
export const alive = (list: Stream[]) => (list.some(s => s.seeders > 0) ? list.filter(s => s.seeders > 0) : list);
export const bestOf = (list: Stream[]): Stream | null =>
  list.find(s => s.recommended && isGood(s)) || list.find(s => isGood(s) && !s.hardsub) || list.find(isGood) || null;

export type Choice = {s: Stream; label: string};
const SMALL = 0.62;
/** At most five, each clearly another thing than the one before it. */
export function plainChoices(streams: Stream[], have: Copy[]): Choice[] {
  const good = streams.filter(s => isGood(s) && !s.hardsub && s.sizeBytes > 0);
  const of = (q: string) => {
    const l = good.filter(s => s.quality === q);
    return l.some(s => s.seeders >= 5) ? l.filter(s => s.seeders >= 5) : l;
  };
  const by = (l: Stream[], sign: number) => l.reduce<Stream | null>((a, b) => (!a || (b.sizeBytes - a.sizeBytes) * sign > 0 ? b : a), null);
  const hd = of('1080p');
  const usual = hd.find(s => s.recommended) || hd[0];
  const out: Choice[] = [];
  const add = (s: Stream | null | undefined, label: string) => {
    if (!s || out.some(o => o.s === s) || have.some(c => c.sizeBytes && Math.abs(c.sizeBytes - s.sizeBytes) < s.sizeBytes * 0.01)) return;
    out.push({s, label});
  };
  add(of('2160p')[0], '4K');
  const top = by(hd, 1);
  if (top && top.sizeBytes > usual.sizeBytes * 1.6) add(top, '1080p, the finest');
  add(usual, '1080p');
  const low = by(hd, -1);
  if (low && low.sizeBytes < usual.sizeBytes * SMALL) add(low, '1080p, a small file');
  add(of('720p')[0], '720p');
  return out.slice(0, 5);
}

// ---- what a file is, in words -------------------------------------------------------------------------------
const LANG: Record<string, string> = {EN: 'English', HE: 'Hebrew', HI: 'Hindi', FR: 'French', DE: 'German', ES: 'Spanish', IT: 'Italian', RU: 'Russian', JA: 'Japanese', KO: 'Korean', PT: 'Portuguese', PL: 'Polish', TR: 'Turkish', ZH: 'Chinese'};
const languages = (s: Stream) => {
  const l = (s.languages || []).map(c => LANG[c] || c);
  return l.length > 3 ? `${l.length} languages` : l.join(' and ');
};
const list = (words: (string | null | undefined | false)[]) => words.filter(Boolean).join(', ');
export const sizeWords = (bytes?: number) => (bytes ? fmtBytes(bytes) : null);
/** Under one of the plain choices. */
export const choiceWords = (s: Stream) => list([...(s.formats || []).slice(0, 2), languages(s)]);
/** Under a file of the whole list (what tells two apart first: a line ends where the panel does). */
export const fileWords = (s: Stream) => list([s.quality === '2160p' ? '4K' : s.quality, `${s.seeders || 0} sharing`, ...(s.formats || []).slice(0, 2), languages(s)]);
export const warnWords = (s: Stream) => list([sourceBadge(s), s.dubbed && 'Dubbed', s.badHere && `Reported here: ${s.badHere.label}`]);

/** What the server is asked for. */
export const wishOf = (t: Title, ep: Ep | null, s: Stream, profile: string, another: boolean): Record<string, unknown> => ({
  infoHash: s.infoHash,
  fileIdx: s.fileIdx,
  type: t.isShow ? 'show' : 'movie',
  imdbId: t.imdbId,
  title: t.name,
  label: ep ? `${t.name} \u00b7 S${ep.season} E${ep.episode}` : t.name,
  year: t.year,
  poster: t.poster,
  quality: s.quality,
  sizeBytes: s.sizeBytes || 0,
  season: ep ? ep.season : null,
  episode: ep ? ep.episode : null,
  provider: s.provider || null,
  release: s.release || s.filename || null,
  seeders: s.seeders || 0,
  profile,
  ...(another ? {another: true} : {}),
});
