// Downloads: the question before one is cancelled, and a list and the news together. Pure.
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
