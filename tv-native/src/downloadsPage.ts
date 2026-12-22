// What stands on the Downloads page, and what is said about one on its way wherever it is seen (the title's
// page too): the website's words (js/screens/downloads.js). Pure.
import type {HeroItem, MyDownload, ProfileState} from './api';

const DAY = 86400e3;
const FAILED_FOR = 7 * DAY; // then a failed one is forgotten
const READY_FOR = 30 * DAY;
const ms = (iso?: string | null) => Date.parse(iso || '') || 0;
export const jobName = (j: MyDownload) => (j.label || j.title || '').replace(/ — another version$/, '');

// never more exact than it is
const about = (secs: number) => {
  if (secs < 50) return 'in a moment';
  const m = Math.max(1, Math.round(secs / 60));
  if (m < 10) return `in about ${m} minute${m === 1 ? '' : 's'}`;
  if (m < 58) return `in about ${Math.round(m / 5) * 5} minutes`;
  const h = Math.round(m / 60);
  return h <= 24 ? `in about ${h === 1 ? 'an hour' : `${h} hours`}` : 'in a day or more';
};
/** When it is there, or what it waits for. */
export const whenWords = (j: MyDownload, admin = 'the admin'): string => {
  if (j.status === 'done') return 'Almost ready';
  if (j.status === 'pending') return `Waiting for ${admin} to say yes`;
  if (j.status === 'approved') return j.retryAt ? 'No copy yet. Aurora keeps looking.' : 'Waiting for its turn';
  if (j.replaceWait) return 'Ready. It takes over when nobody is watching the old one.';
  if (j.phase === 'copying') return 'Almost ready';
  if (j.heldBack) return 'Waiting a moment for something being watched';
  if (typeof j.etaSec === 'number' && Number.isFinite(j.etaSec)) return `Ready ${about(j.etaSec)}`;
  return (j.progress || 0) > 0 ? 'Getting it' : 'Looking for a good copy';
};
/** Never full before it is there. */
export const shareOf = (j: MyDownload) => (j.status !== 'downloading' ? null : j.phase === 'copying' ? 0.98 : Math.min(0.97, j.progress || 0) || null);
export const failedWords = (j: MyDownload, admin = 'the admin'): string => {
  const Admin = admin.charAt(0).toUpperCase() + admin.slice(1);
  const name = jobName(j);
  if (j.replaces) return `No other version of ${name} yet`;
  if (j.status === 'declined') return `${Admin} said no to ${name}`;
  if (j.status === 'canceled') return `${Admin} stopped ${name}`;
  return `Couldn’t find ${name}`;
};
const cameWords = (at: number, now: number) => {
  const mid = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((mid(now) - mid(at)) / DAY);
  if (now - at < 5 * 60000) return 'Just now';
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return days < 14 ? `${days} days ago` : `${Math.round(days / 7)} weeks ago`;
};

// what is being fetched first, then what waits its turn, then what waits for a yes
const RANK: Record<string, number> = {done: 0, downloading: 0, approved: 1, pending: 2};
export const movingOf = (jobs: MyDownload[]) =>
  jobs.filter(j => j.mine && !j.smart && j.status in RANK && !(j.status === 'done' && j.libraryId)).sort((a, b) => RANK[a.status] - RANK[b.status] || ms(a.at) - ms(b.at));
/** (not what the person stopped themselves) */
export const failedOf = (jobs: MyDownload[], now = Date.now()) =>
  jobs
    .filter(j => j.mine && !j.smart && (j.status === 'error' || j.status === 'declined' || (j.status === 'canceled' && j.canceledBy === 'admin')) && now - ms((j as {resolvedAt?: string}).resolvedAt || j.doneAt || j.at) < FAILED_FOR)
    .sort((a, b) => ms(a.at) - ms(b.at));

export type ReadyItem = HeroItem & {mark: string | null; job: MyDownload};
/** What came, until it is watched or a month went by: a poster a title, a show's episodes together. */
export function readyOf(jobs: MyDownload[], progress: ProfileState['progress'] | undefined, now = Date.now()): ReadyItem[] {
  const groups = new Map<string, MyDownload[]>();
  for (const j of jobs) {
    if (!j.mine || j.smart || j.status !== 'done' || !j.libraryId || now - ms(j.doneAt) >= READY_FOR || progress?.[j.libraryId]?.finished) continue;
    const key = (j.type === 'show' && (j.imdbId || j.title)) || j.id;
    groups.set(key, [...(groups.get(key) || []), j]);
  }
  return [...groups.values()]
    .map(js => {
      js.sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0));
      const job = js[0];
      const show = job.type === 'show';
      const at = Math.max(...js.map(j => ms(j.doneAt)));
      const p = progress?.[job.libraryId!];
      const copy = show ? job.showId : job.libraryId;
      return {
        at,
        item: {
          id: copy || job.imdbId || job.id,
          imdbId: job.imdbId || undefined,
          type: show ? 'show' : 'movie',
          title: (show && job.title) || jobName(job),
          poster: job.poster || null,
          source: copy ? 'downloaded' : 'stream',
          progress: p && p.position > 10 ? p : undefined,
          mark: js.length > 1 ? `${js.length} episodes` : show && job.season != null ? `S${job.season} E${job.episode}` : p && p.position > 10 ? null : cameWords(at, now),
          job,
        } as ReadyItem,
      };
    })
    .sort((a, b) => b.at - a.at)
    .map(g => g.item);
}

/** The page in a line, for Settings: exactly what stands on it. */
export const pageLine = (jobs: MyDownload[], progress?: ProfileState['progress'], now = Date.now()): string => {
  const [moving, ready, lost] = [movingOf(jobs).length, readyOf(jobs, progress, now).length, failedOf(jobs, now).length];
  return [moving && `${moving} on the way`, ready && `${ready} ready`, lost && `${lost} not found`].filter(Boolean).join(', ');
};
