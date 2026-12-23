// Downloads: how many are where, the question before one is cancelled, and a list and the news together. Pure.
import type {MyDownload} from './api';

/** What the socket said and when: a list that was on its way may have been written before it. `job` null: it is gone. */
type News = {n: number; of: Map<string, {n: number; job: MyDownload | null}>};
export const noNews = (): News => ({n: 0, of: new Map()});
export const note = (news: News, id: string, job: MyDownload | null) => void news.of.set(id, {n: ++news.n, job});
/** The list, and over it what was said since it was asked for (`from`: news.n at that moment). */
export const withNews = (list: MyDownload[], news: News, from: number) => {
  const jobs = new Map(list.map(j => [j.id, j]));
  for (const [id, {n, job}] of news.of) {
    if (n <= from) continue;
    if (job) jobs.set(id, job);
    else jobs.delete(id);
  }
  return jobs;
};

type Job = {status: string; libraryId?: string | null};
const DEAD = ['error', 'declined', 'canceled'];
const isReady = (j: Job) => j.status === 'done' && !!j.libraryId;

/** The question before a download is cancelled — the site's words. */
export const cancelQuestion = (j: {label?: string | null; title?: string | null; status: string; progress?: number; replaces?: unknown}) => {
  const pct = j.status === 'downloading' ? Math.round((j.progress || 0) * 100) : 0;
  const kept = j.replaces ? ' Your copy stays as it was.' : '';
  return {
    title: `Cancel “${j.label || j.title}”?`,
    body: `${pct > 0 ? `It's ${pct}% down. Cancelling throws that away; you can always ask for it again.` : 'You can always ask for it again.'}${kept}`,
    keep: 'Keep going',
    yes: 'Cancel the download',
  };
};

/** How many of a profile's downloads are where. A count, nothing more: there is no
 *  limit on how many a person may have. `jobs` are that profile's own (`mine`). */
type DownloadCounts = {downloading: number; queued: number; waiting: number; ready: number; failed: number};
export const downloadCounts = (jobs: Job[]): DownloadCounts => {
  const c: DownloadCounts = {downloading: 0, queued: 0, waiting: 0, ready: 0, failed: 0};
  for (const j of jobs) {
    if (isReady(j)) c.ready++;
    else if (j.status === 'downloading' || j.status === 'done') c.downloading++; // (done: being indexed)
    else if (j.status === 'approved') c.queued++;
    else if (j.status === 'pending') c.waiting++;
    else if (DEAD.includes(j.status)) c.failed++;
  }
  return c;
};
/** "3 downloading · 12 ready" — the same line on the TV, the phone and the site. */
export const countLine = (c: DownloadCounts): string =>
  [
    c.downloading ? `${c.downloading} downloading` : null,
    c.queued ? `${c.queued} queued` : null,
    c.waiting ? `${c.waiting} waiting for approval` : null,
    c.ready ? `${c.ready} ready` : null,
    c.failed ? `${c.failed} didn't make it` : null,
  ]
    .filter(Boolean)
    .join(' · ');
