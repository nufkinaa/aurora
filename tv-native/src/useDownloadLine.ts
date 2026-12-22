// "3 downloading · 12 ready" for a Settings row (TV and phone): this profile's own
// downloads, read when the page is up and kept current over the socket. It only
// counts; there is no limit on how many a person may have.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, MyDownload, ProfileState} from './api';
import {countLine, downloadCounts} from './downloadsLogic';
import {onMessage} from './realtime';

type Say = (jobs: MyDownload[], progress?: ProfileState['progress']) => string;
const counted: Say = jobs => countLine(downloadCounts(jobs));

/** `words`: what is said of them, when it is not the count of all (the TV says what its Downloads page shows). */
export const useDownloadLine = (profileId: string, live: boolean, words: Say = counted): string => {
  const [line, setLine] = useState('');
  const jobs = useRef(new Map<string, MyDownload>());
  const progress = useRef<ProfileState['progress']>(undefined);
  const say = useCallback(() => setLine(words([...jobs.current.values()], progress.current)), [words]);
  const load = useCallback(() => {
    if (!profileId) return;
    Promise.all([api.myDownloads(profileId), words === counted ? null : api.state(profileId).catch(() => null)])
      .then(([list, state]) => {
        progress.current = state?.progress;
        jobs.current = new Map(list.filter(j => j.mine).map(j => [j.id, j]));
        say();
      })
      .catch(() => {});
  }, [profileId, say, words]);
  useEffect(() => {
    if (!live) return;
    load();
    const a = onMessage('download_update', d => {
      const job = d.job as MyDownload | undefined;
      if (!job || !job.mine) return;
      jobs.current.set(job.id, job);
      say();
    });
    const b = onMessage('download_removed', d => {
      if (jobs.current.delete(String(d.id))) say();
    });
    const c = onMessage('welcome', load);
    return () => {
      a();
      b();
      c();
    };
  }, [live, load, say]);
  return line;
};
