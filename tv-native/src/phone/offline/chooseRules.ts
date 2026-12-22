// Which episodes of a show go onto this phone: where each one stands, and what comes ticked. The website's
// js/offlineChoose.js. Pure.
import {lengthWords} from '../../when';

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

/** The room one takes: the file itself, or what its length comes to when that is less. */
export const bytesAt = (r: Pick<ChooseEp, 'duration' | 'sizeBytes'>, quality: string, usual = 0): number =>
  quality === 'original' || quality === '1080' ? r.sizeBytes || 0 : Math.min(r.sizeBytes || Infinity, Math.round((((KBPS[quality] || KBPS[720]) * 1000) / 8) * (r.duration || usual)));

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
