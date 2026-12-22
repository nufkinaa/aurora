// Where copies on this phone live, which of them are watched, and which next episode comes by itself. Pure.
// Nothing here takes a copy away: only the person does.

export type StoragePrefs = {
  /** the folder of the chosen volume (getExternalFilesDirs); null: the phone's own storage */
  volume: string | null;
  /** finish an episode that is here, and the next one downloads (off unless turned on) */
  keepNext: boolean;
  /** when it was last turned on: only episodes finished AFTER that count */
  keepNextAt: number;
};
export const STORAGE_DEFAULTS: StoragePrefs = {volume: null, keepNext: false, keepNextAt: 0};

// ---- Save to ----
export type Volume = {path: string; free: number; total: number; removable: boolean; primary: boolean; mounted: boolean};

export const volumeName = (v: Pick<Volume, 'primary' | 'removable'>, i = 0) => (v.primary ? 'This phone' : v.removable ? (i > 1 ? `SD card ${i}` : 'SD card') : 'Other storage');

/** The volume saves go to: the chosen one while it is there, else the phone's own. */
export function currentVolume(vols: Volume[], chosen: string | null): Volume | null {
  const ok = vols.filter(v => v.mounted);
  return (chosen && ok.find(v => v.path === chosen)) || ok.find(v => v.primary) || ok[0] || null;
}
/** The picker is offered only when there is somewhere else to save to. */
export const hasChoice = (vols: Volume[]) => vols.filter(v => v.mounted).length > 1;

export type Copy = {
  id: string;
  profileId: string;
  title: string;
  showId?: string | null;
  showTitle?: string | null;
  season?: number | null;
  episode?: number | null;
  state: 'queued' | 'preparing' | 'saving' | 'retrying' | 'paused' | 'done' | 'failed';
  sizeBytes: number;
  duration: number;
  position?: number;
  finishedAt?: number | null;
  savedAt?: number;
  quality?: string;
  at: number;
};

/** The server's own rule for "finished" (src/profiles.js): past 95 %. */
export const FINISHED_AT = 0.95;
export const isWatched = (c: Pick<Copy, 'finishedAt' | 'position' | 'duration'>) => !!c.finishedAt || (c.duration > 0 && (c.position || 0) / c.duration > FINISHED_AT);

// ---- the next episode, by itself ----
/**
 * The saved episodes whose next one should be looked at now: an episode saved here, watched to
 * the end AFTER the switch was turned on (`since`), and not looked at before (`done`). Finished
 * = what this phone saw (the copy's own position / finishedAt) or the server's progress for it.
 */
export function smartCandidates<C extends Copy>(
  copies: C[],
  profileId: string,
  since: number,
  done: Set<string>,
  progress: Record<string, {position?: number; duration?: number; finished?: boolean; updatedAt?: number}> = {},
): C[] {
  const after = (at?: number | null) => !!at && at >= since;
  return copies.filter(c => {
    if (c.profileId !== profileId || c.state !== 'done' || !c.showId || c.season == null || c.episode == null) return false;
    if (done.has(c.id)) return false;
    if (c.finishedAt && after(c.finishedAt)) return true;
    const p = progress[c.id];
    return !!p && after(p.updatedAt) && (p.finished === true || (!!p.duration && p.duration > 0 && (p.position || 0) / p.duration > FINISHED_AT));
  });
}

/** What /api/next-episode answers, read: a library episode to save, or one on its way to wish for. */
type NextAnswer = {kind: 'library'; id: string} | {kind: 'stream'; imdbId: string; season: number; episode: number; title?: string | null} | null;
export function readNext(r: unknown): NextAnswer {
  const n = (r as {next?: Record<string, unknown>} | null)?.next;
  if (!n || typeof n !== 'object') return null;
  if (n.kind === 'library' && typeof n.id === 'string' && n.id) return {kind: 'library', id: n.id};
  if (n.kind === 'stream' && typeof n.imdbId === 'string' && n.season != null && n.episode != null)
    return {kind: 'stream', imdbId: n.imdbId, season: Number(n.season), episode: Number(n.episode), title: (n.title as string) || null};
  return null;
}
