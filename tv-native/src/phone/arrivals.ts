// What you asked for and is on its way (the ring round your face in the dock), and whether something is
// new (its dot; what came stands on Home). Read when a profile is in, kept right by the socket.
import {useEffect, useState} from 'react';
import {api, MyDownload} from '../api';
import {useNewUnseen} from '../navSection';
import {onMessage} from '../realtime';

const MOVING = ['pending', 'approved', 'downloading'];

/** How far all of it is, 0 to 1; null when nothing is on its way. (The next episode, fetched ahead by
 *  itself, never lights the ring: nobody asked for it.) */
export const shareOnTheWay = (jobs: MyDownload[]): number | null => {
  const moving = jobs.filter(j => j.mine && !j.smart && MOVING.includes(j.status));
  return moving.length ? moving.reduce((sum, j) => sum + (j.progress || 0), 0) / moving.length : null;
};
export type Arrivals = {share: number | null; news: boolean};
export function useArrivals(profileId: string): Arrivals {
  const [jobs, setJobs] = useState<MyDownload[]>([]);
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
  return {share: shareOnTheWay(jobs), news: isNew};
}
