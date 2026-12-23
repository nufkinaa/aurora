// Which episodes of a show go onto this phone: where each one stands, and what comes ticked. The website's
// js/offlineChoose.js. Pure.
import {lengthWords} from '../../when';
import {OfflineQuality, Option, pickOption, roomFor} from './rules';

// the server's own rates for a smaller copy (src/media/offline.js), picture and sound
const KBPS: Record<string, number> = {720: 2228, 480: 1078};
const TICKED = 3;
const USUAL_SECS = 45 * 60;

/** ready: on the server; later: not yet, it is waited for */
type Standing = 'saved' | 'saving' | 'wished' | 'ready' | 'later';
export type ChooseEp = {
  season: number;
  episode: number;
  title: string;
  /** the library episode, when the server has it */
  libId?: string | null;
  duration?: number;
  sizeBytes?: number;
  aired?: boolean;
};
/** `word`: where one on its way stands */
export type ChooseRow = ChooseEp & {key: string; st: Standing; word?: string; seen?: boolean};

export const standing = (o: {here: boolean; job: boolean; wish: boolean; onServer: boolean}): Standing =>
  o.here ? 'saved' : o.job ? 'saving' : o.wish ? 'wished' : o.onServer ? 'ready' : 'later';
export const tickable = (r: Pick<ChooseRow, 'st'>) => r.st === 'ready' || r.st === 'later';

/** What a size comes to on this device: the file itself (0), or so many bytes a second. `own`: this device can
 *  play the file as it is, so nothing takes more room than that. */
export type Takes = {own: boolean; rate: number};
export const usualTakes = (quality: string): Takes => ({own: true, rate: quality === 'original' || quality === '1080' ? 0 : ((KBPS[quality] || KBPS[720]) * 1000) / 8});
/** The same as the server says it, from one episode of the show. */
export const takesOf = (options: Option[], quality: OfflineQuality, secs: number): Takes | null => {
  const o = pickOption(options, quality);
  const own = options.some(x => x.quality === 'original');
  if (o?.quality === 'original') return {own, rate: 0};
  return o && o.sizeBytes > 0 && secs > 0 ? {own, rate: o.sizeBytes / secs} : null;
};
/** The room one takes. */
export const bytesAt = (r: Pick<ChooseEp, 'duration' | 'sizeBytes'>, {own, rate}: Takes, usual = 0): number =>
  rate ? Math.min((own && r.sizeBytes) || Infinity, Math.round(rate * (r.duration || usual))) : r.sizeBytes || 0;
/** Of the ones that came ticked: as many, from the first, as there is room for. */
export const fitting = <T,>(rows: T[], bytes: (r: T) => number, free: number): T[] => {
  let sum = 0;
  return rows.filter((r, i) => !i || roomFor(sum + bytes(r), free) ? ((sum += bytes(r)), true) : ((sum = Infinity), false));
};

/** How long most of them are, for the ones nobody has measured. */
export const usualSecs = (eps: Pick<ChooseEp, 'duration'>[]) => {
  const d = eps.map(e => e.duration || 0).filter(x => x > 0).sort((a, b) => a - b);
  return d.length ? d[Math.floor(d.length / 2)] : USUAL_SECS;
};

/** From the next one to watch, the three that can come and are not seen. */
export function preTicked(rows: ChooseRow[], from?: Pick<ChooseEp, 'season' | 'episode'> | null) {
  const at = from ? rows.findIndex(r => r.season === from.season && r.episode === from.episode) : -1;
  const start = at >= 0 ? at : Math.max(0, rows.findIndex(r => r.libId && !r.seen));
  return {
    season: rows[start]?.season ?? 1,
    keys: rows
      .slice(start)
      .filter(r => tickable(r) && !r.seen)
      .slice(0, TICKED)
      .map(r => r.key),
  };
}

/** What is said under its name. */
export const underName = (r: ChooseRow): string => {
  if (r.st === 'saved') return 'On this device';
  if (r.st === 'saving') return r.word || 'Waiting';
  if (r.st !== 'ready') return r.aired === false ? "Downloads when it's out" : "Downloads when it's ready";
  return [r.duration ? lengthWords(r.duration) : null, r.seen ? 'Watched' : null].filter(Boolean).join(' · ');
};
