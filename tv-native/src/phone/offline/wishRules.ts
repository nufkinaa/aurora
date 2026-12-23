// A title the server does not have yet, wanted on this phone: it downloads by itself when it is there
// (docs/downloads.md). Pure.
import type {OfflineWish, SaveDevice} from '../../api';

export type WishTarget = {
  type: 'movie' | 'show';
  imdbId: string;
  jobId?: string | null;
  season?: number | null;
  episode?: number | null;
  title?: string | null;
  showTitle?: string | null;
  poster?: string | null;
  /** its length, when it is known: the sizes are guessed from it */
  duration?: number | null;
};

/** The wish (or the season / show wish) that covers this title on this device, if any. */
export function wishFor(wishes: OfflineWish[], t: Pick<WishTarget, 'type' | 'imdbId' | 'season' | 'episode'> | null | undefined): OfflineWish | null {
  if (!t || !t.imdbId) return null;
  const type = t.type === 'show' ? 'show' : 'movie';
  const own = wishes.filter(w => !w.parentId && w.type === type && w.imdbId === t.imdbId);
  if (type === 'movie') return own[0] || null;
  return (
    own.find(w => w.scope === 'title' && Number(w.season) === Number(t.season) && Number(w.episode) === Number(t.episode)) ||
    own.find(w => w.scope === 'season' && Number(w.season) === Number(t.season)) ||
    own.find(w => w.scope === 'show') ||
    null
  );
}

/** The wishes with a line of their own: not a title one of these downloads speaks for already. */
export const wishesAlone = (wishes: OfflineWish[], jobs: {type?: string; imdbId?: string | null; season?: number | null; episode?: number | null}[]) =>
  wishes.filter(w => !w.parentId && w.state !== 'ready' && !(w.scope === 'title' && jobs.some(j => wishFor([w], {...j, type: j.type === 'show' ? 'show' : 'movie', imdbId: j.imdbId || ''}))));

/** A wish still standing (a failed one is offered again, like none). */
export const wishOn = (w: OfflineWish | null | undefined) => !!w && w.state !== 'failed';

/** What POST /offline-wishes takes. */
export const wishBody = (t: WishTarget, quality: string, device: {id: string; name?: string | null}, says: SaveDevice) => ({
  deviceId: device.id,
  ...(device.name ? {deviceName: device.name} : {}),
  scope: 'title' as const,
  type: t.type,
  imdbId: t.imdbId,
  ...(t.jobId ? {jobId: t.jobId} : {}),
  ...(t.season != null ? {season: Number(t.season)} : {}),
  ...(t.episode != null ? {episode: Number(t.episode)} : {}),
  ...(t.title ? {title: t.title} : {}),
  ...(t.showTitle ? {showTitle: t.showTitle} : {}),
  ...(t.poster ? {poster: t.poster} : {}),
  quality,
  ...says,
});

export const wishName = (w: Pick<OfflineWish, 'type' | 'scope' | 'title' | 'showTitle' | 'season' | 'episode'>) =>
  (w.showTitle ? (w.scope === 'title' ? `${w.showTitle} S${w.season} E${w.episode}` : w.showTitle) : w.title) || '';
export const wishNote = (w: Pick<OfflineWish, 'state' | 'scope'>) =>
  w.state === 'failed' ? "It didn't download" : w.scope === 'title' ? "Downloads when it's ready" : 'New episodes download by themselves';

/** The ones to save now. */
export const wishesToSave = (wishes: OfflineWish[], here: (libraryId: string) => 'done' | 'moving' | null, busy: Set<string>) =>
  wishes.filter(w => w.state === 'ready' && !!w.libraryId && !busy.has(w.id) && here(w.libraryId!) !== 'moving');

/** A socket message for this device? (`offline_wish` carries the wish; `offline_wish_removed` its id.) */
export function wishMessage(msg: {type?: string; wish?: OfflineWish; id?: string; deviceId?: string} | null | undefined, me: string): {kind: 'upsert'; wish: OfflineWish} | {kind: 'remove'; id: string} | null {
  if (!msg) return null;
  if (msg.type === 'offline_wish_removed') {
    if (!msg.id || (msg.deviceId && msg.deviceId !== me)) return null;
    return {kind: 'remove', id: msg.id};
  }
  const w = msg.wish;
  if (!w || w.deviceId !== me) return null;
  return {kind: 'upsert', wish: w};
}
