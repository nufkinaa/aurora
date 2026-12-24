// What you asked the server for, live over the socket, and what can be done with one. For the TV's page and
// the phone's; what each line says is downloadsPage.ts.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {api, MyDownload, ProfileState} from './api';
import {adminWord} from './authFlow';
import {cancelQuestion, noNews, note, withNews} from './downloadsLogic';
import {jobName, shareOf, whenWords} from './downloadsPage';
import {afterFocusLeaves} from './focus';
import {isPhone} from './formFactor';
import {canNavigate} from './navLock';
import type {RootStackParamList} from './navigation';
import {openActions, openReplace} from './overlay';
import {isOpen, onMessage} from './realtime';
import {showToast} from './toast';

// A read that failed is asked again after these, the last one over and over.
const AGAIN_MS = [3000, 8000, 20000, 30000];
const FAILED = 'That did not work. Try again in a moment.';

type Jobs = Map<string, MyDownload>;
// What of a download can be seen: news that changes none of it draws nothing.
const looks = (j: MyDownload) => [j.status, whenWords(j), Math.round((shareOf(j) || 0) * 100), j.libraryId, j.seenAt].join('|');

// The news is of everybody's downloads, and of those Aurora gets by itself: these pages show neither.
const shown = (j: MyDownload) => j.mine && !j.smart;

export function useMyDownloads(profileId: string, live: boolean) {
  const [jobs, setJobs] = useState<Jobs | null>(null);
  const here = useRef(jobs);
  here.current = jobs;
  const [progress, setProgress] = useState<ProfileState['progress']>();
  const [failed, setFailed] = useState(false);
  const wait = useRef<{n: number; live: boolean; timer: ReturnType<typeof setTimeout> | null}>({n: 0, live: false, timer: null}).current;
  const news = useRef(noNews()).current;
  const read = useCallback(async () => {
    if (wait.timer) clearTimeout(wait.timer);
    wait.timer = null;
    const {n} = news;
    try {
      const [list, state] = await Promise.all([api.myDownloads(profileId), api.state(profileId).catch(() => null)]);
      wait.n = 0;
      if (state) setProgress(state.progress);
      setJobs(withNews(list.filter(shown), news, n));
      setFailed(false);
    } catch {
      setFailed(true);
      if (wait.live) wait.timer = setTimeout(read, AGAIN_MS[Math.min(wait.n++, AGAIN_MS.length - 1)]);
    }
  }, [profileId, wait, news]);
  const drop = useCallback(
    (id: string) => {
      note(news, id, null);
      setJobs(was => {
        if (!was?.has(id)) return was;
        const next = new Map(was);
        next.delete(id);
        return next;
      });
    },
    [news],
  );
  useEffect(() => {
    if (!live) return;
    wait.live = true;
    read();
    const offs = [
      onMessage('download_update', d => {
        const job = d.job as MyDownload | undefined;
        if (!job) return;
        // (one that is here and is said to be somebody else's: stopped on the phone while others want it too, or
        // the connection is so new that the server does not know yet whose it is. The list knows.)
        if (!shown(job)) return void (here.current?.has(job.id) && read());
        note(news, job.id, job);
        setJobs(was => {
          const old = was?.get(job.id);
          return !was || (old && looks(old) === looks(job)) ? was : new Map(was).set(job.id, job);
        });
      }),
      onMessage('download_removed', d => drop(String(d.id))),
      onMessage('welcome', read), // (the socket was away: what it missed)
    ];
    const poll = setInterval(() => !isOpen() && read(), 15000);
    return () => {
      wait.live = false;
      offs.forEach(off => off());
      clearInterval(poll);
      if (wait.timer) clearTimeout(wait.timer);
      wait.timer = null;
    };
  }, [live, read, drop, wait, news]);
  return {jobs, progress, failed, read, drop};
}

/** Taken off Home's "Ready to watch" (a show with every episode of it that came), with the way back. */
export async function takeOffReady(profileId: string, i: {id: string; imdbId?: string | null}, changed: () => void) {
  try {
    const jobs = (await api.myDownloads(profileId)).filter(j => j.mine && j.status === 'done' && (j.libraryId === i.id || j.showId === i.id || (!!j.imdbId && j.imdbId === i.imdbId)));
    const all = (undo: boolean) => Promise.all(jobs.map(j => api.downloadDismiss(j.id, profileId, undo))).then(() => changed());
    await all(false);
    showToast('Removed', undefined, {label: 'Undo', onPress: () => void all(true).catch(() => showToast(FAILED))});
  } catch {
    showToast(FAILED);
  }
}

/** Who says yes to a download here. */
export function useAdmin(): string {
  const [admin, setAdmin] = useState('the admin');
  useEffect(() => {
    let on = true;
    api.serverInfo().then(i => on && setAdmin(adminWord(i.adminName)), () => {});
    return () => {
      on = false;
    };
  }, []);
  return admin;
}

/** `again`: asks for it once more, null when that makes no sense for this one. */
export function useDownloadActions<R extends keyof RootStackParamList>(nav: NativeStackNavigationProp<RootStackParamList, R>, profileId: string, {read, drop}: Pick<ReturnType<typeof useMyDownloads>, 'read' | 'drop'>) {
  return useMemo(() => {
    const forget = async (j: MyDownload) => {
      drop(j.id);
      try {
        await api.downloadDismiss(j.id, profileId);
      } catch {
        read(); // (it is still there: shown again)
      }
    };
    const retry = async (j: MyDownload) => {
      try {
        const {infoHash, fileIdx, type, imdbId, title, label, poster, quality} = j;
        const fields = {infoHash, fileIdx, type, imdbId, title, label, poster, quality, sizeBytes: j.sizeBytes || 0, season: j.season || null, episode: j.episode || null, provider: j.provider || null, release: j.release || null, profile: profileId};
        const r = await api.requestDownload(fields);
        if (r.error) throw new Error(r.error);
        showToast(r.alreadyAvailable ? 'It is here already' : `Looking for ${jobName(j)} again`);
        await api.downloadDismiss(j.id, profileId).catch(() => {});
        read();
      } catch (e) {
        showToast((e as Error).message || FAILED);
      }
    };
    return {
      page: (j: MyDownload) => j.imdbId && canNavigate(nav as never) && nav.push('Detail', {item: {id: j.imdbId, imdbId: j.imdbId, type: j.type === 'show' ? 'show' : 'movie', title: j.title || jobName(j), poster: j.poster || null, source: 'stream'}}),
      play: (j: MyDownload) => {
        if (!canNavigate(nav as never)) return;
        if (!j.seenAt) api.downloadSeen(j.id, profileId).catch(() => {});
        // (the library's placeholder is no name)
        const epTitle = j.epTitle && !/^Episode \d+$/.test(j.epTitle) ? j.epTitle : undefined;
        nav.push('Player', {id: j.libraryId!, title: jobName(j), epTitle});
      },
      // (`then`: what goes with it on this device)
      stop: (j: MyDownload, then?: () => void) => {
        const ask = cancelQuestion(j);
        const cancel = async () => {
          try {
            await api.downloadCancel(j.id, profileId);
            drop(j.id);
            then?.();
            showToast(`Stopped. ${jobName(j)} is not coming.`);
          } catch (e) {
            showToast((e as Error).message || FAILED);
          }
        };
        openActions({title: `Stop getting ${jobName(j)}?`, body: ask.body, items: [{label: ask.keep, onPress: () => {}}, {label: 'Stop', danger: true, uiId: 'downloads.cancel', onPress: cancel}]});
      },
      forget,
      again: (j: MyDownload) => {
        const {replaces: old} = j;
        const name = jobName(j);
        if (old) {
          const open = () => openReplace({libraryId: old.libraryId, title: name, context: {title: name, itemId: old.libraryId}});
          // (on the TV it stands in the menu of its line, which gets the focus back first: Back comes to it)
          return {label: 'Choose another', uiId: 'downloads.another', onPress: isPhone() ? open : () => afterFocusLeaves(open)};
        }
        return j.infoHash && j.status !== 'declined' ? {label: 'Try again', uiId: 'downloads.retry', onPress: () => void retry(j)} : null;
      },
    };
  }, [nav, profileId, read, drop]);
}
