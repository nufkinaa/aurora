// What you asked for and is on its way (the ring round your face in the dock), and whether something came
// or is new (its dot). Read when a profile is in, kept right by the socket.
import {useEffect, useState, useSyncExternalStore} from 'react';
import {api, MyDownload} from '../api';
import {useNewUnseen} from '../navSection';
import {registerProfileCache} from '../profileScope';
import {onMessage} from '../realtime';

const MOVING = ['pending', 'approved', 'downloading'];
const NEWS_FOR = 14 * 24 * 3600 * 1000;

/** How far all of it is, 0 to 1; null when nothing is on its way. (The next episode, fetched ahead by
 *  itself, never lights the ring: nobody asked for it.) */
export const shareOnTheWay = (jobs: MyDownload[]): number | null => {
  const moving = jobs.filter(j => j.mine && !j.smart && MOVING.includes(j.status));
  return moving.length ? moving.reduce((sum, j) => sum + (j.progress || 0), 0) / moving.length : null;
};
/** Something landed since Downloads was last looked at. */
export const landed = (jobs: MyDownload[], lookedAt: number, now = Date.now()): boolean =>
  jobs.some(j => {
    const at = Date.parse(j.doneAt || '') || 0;
    return !!j.mine && !j.smart && j.status === 'done' && !!j.libraryId && !j.seenAt && at > lookedAt && now - at < NEWS_FOR;
  });

let lookedAt = 0;
const subs = new Set<() => void>();
/** The Downloads page is on show: what has landed is no longer news. */
export const lookedAtDownloads = () => {
  lookedAt = Date.now();
  subs.forEach(f => f());
};
registerProfileCache('phone/arrivals', () => {
  lookedAt = 0;
});

export type Arrivals = {share: number | null; news: boolean};
export function useArrivals(profileId: string): Arrivals {
  const [jobs, setJobs] = useState<MyDownload[]>([]);
  const looked = useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => lookedAt,
  );
  const isNew = useNewUnseen();
  useEffect(() => {
    if (!profileId) return;
    let on = true;
    const load = () =>
      api
        .myDownloads(profileId)
        .then(list => on && setJobs(list))
        .catch(() => {});
    load();
    const offs = [
      onMessage('welcome', load),
      onMessage('download_update', d => {
        const job = d.job as MyDownload | undefined;
        if (job?.mine) setJobs(js => (js.some(j => j.id === job.id) ? js.map(j => (j.id === job.id ? job : j)) : [...js, job]));
      }),
      onMessage('download_removed', d => setJobs(js => js.filter(j => j.id !== String(d.id)))),
    ];
    return () => {
      on = false;
      offs.forEach(off => off());
    };
  }, [profileId]);
  return {share: shareOnTheWay(jobs), news: isNew || landed(jobs, looked)};
}
