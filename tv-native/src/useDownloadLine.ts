// "3 downloading · 12 ready" for a Settings row (TV and phone): this profile's own
// downloads, read when the page is up and kept current over the socket. It only
// counts; there is no limit on how many a person may have.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, MyDownload, ProfileState} from './api';
import {countLine, downloadCounts, noNews, note, withNews} from './downloadsLogic';
import {onMessage} from './realtime';

type Say = (jobs: MyDownload[], progress?: ProfileState['progress']) => string;
const counted: Say = jobs => countLine(downloadCounts(jobs));

/** `words`: what is said of them, when it is not the count of all (the TV says what its Downloads page shows). */
export const useDownloadLine = (profileId: string, live: boolean, words: Say = counted): string => {
  const [line, setLine] = useState('');
  // (null: not read yet, and then nothing is said)
  const jobs = useRef<Map<string, MyDownload> | null>(null);
  const news = useRef(noNews()).current;
  const progress = useRef<ProfileState['progress']>(undefined);
  const say = useCallback(() => jobs.current && setLine(words([...jobs.current.values()], progress.current)), [words]);
  const load = useCallback(() => {
    if (!profileId) return;
    const {n} = news;
    Promise.all([api.myDownloads(profileId), words === counted ? null : api.state(profileId).catch(() => null)])
      .then(([list, state]) => {
        progress.current = state?.progress;
        jobs.current = withNews(list.filter(j => j.mine), news, n);
        say();
      })
      .catch(() => {});
  }, [profileId, say, words, news]);
  useEffect(() => {
    if (!live) return;
    load();
    const a = onMessage('download_update', d => {
      const job = d.job as MyDownload | undefined;
      if (!job || !job.mine) return;
      note(news, job.id, job);
      jobs.current?.set(job.id, job);
      say();
    });
    const b = onMessage('download_removed', d => {
      note(news, String(d.id), null);
      if (jobs.current?.delete(String(d.id))) say();
    });
    const c = onMessage('welcome', load);
    return () => {
      a();
      b();
      c();
    };
  }, [live, load, say, news]);
  return line;
};
