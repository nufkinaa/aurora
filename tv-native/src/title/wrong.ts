// "Something wrong with this one?": say what is wrong, and Aurora gets the best other copy by itself. This
// one plays until the new one is in; the bad one is not picked again (the server's src/media/replace.js).
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, MyDownload, ReplaceView} from '../api';
import {adminWord} from '../authFlow';
import {clientContext} from '../clientContext';
import {shareOf, whenWords} from '../downloadsPage';
import {bestOther, copyReport} from '../replaceLogic';
import {currentRouteName, rootNav} from '../rootNav';
import {showToast} from '../toast';
import {track} from '../usage';
import {FAILED} from './useTitle';

export const WRONG_TITLE = 'Something wrong with this one?';
const POLL_MS = 4000;
const STOPPED = 'Stopped. Yours stays.';
type Said = {title: string; words: string; reason?: string};
type About = {libraryId: string; title: string; context?: Record<string, unknown>};

/** `close`: takes the panel down. Undo is for whoever draws a toast with a button (a phone). */
export function useWrong({libraryId, title, context}: About, app: 'tv' | 'phone', close: () => void) {
  const {profileId, profileName} = rootNav();
  const who = profileId || '';
  const [view, setView] = useState<ReplaceView | null>(null);
  const [job, setJob] = useState<MyDownload | null>(null); // (what fetches it: it knows when it will be there)
  const [looking, setLooking] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [admin, setAdmin] = useState(adminWord());
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  const going = useRef(false);
  const leave = useRef(close);
  leave.current = close;
  const read = useCallback(() => {
    api.replaceView(libraryId, who).then(
      async v => {
        const all = v.active?.jobId ? await api.myDownloads(who).catch(() => null) : null;
        if (!live.current) return;
        // It is in, or it ended (a toast says which): not a word more about the copy that is here now.
        if (going.current && !v.active) return leave.current();
        going.current = !!v.active;
        setJob(all?.find(j => j.id === v.active!.jobId) || null);
        setView(v);
      },
      () => {},
    );
  }, [libraryId, who]);
  const active = view?.active || null;
  const coming = job || (active as unknown as MyDownload | null);
  useEffect(() => {
    if (said || active?.status === 'pending') api.serverInfo().then(i => live.current && setAdmin(adminWord(i.adminName)), () => {});
  }, [said, active?.status]);
  useEffect(() => {
    track('feat', {f: 'replace_open'});
    read();
  }, [read]);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(read, POLL_MS);
    return () => clearInterval(t);
  }, [active, read]);

  const facts = (note: string | null) => ({...clientContext(), route: `${app}:${currentRouteName()}`, title, itemId: libraryId, ...(context || {}), note});
  const cancel = () => api.replaceCancel(libraryId, who).then(() => showToast(STOPPED), (e: Error) => showToast(e?.message || FAILED));
  const pick = async (reason: string, label: string) => {
    setLooking(true);
    const none = (words: string) => {
      if (!live.current) return;
      setSaid({title: 'No better one right now', words, reason: label});
      setLooking(false);
    };
    try {
      const {streams = []} = await api.replaceSources(libraryId, who, reason);
      if (!live.current) return;
      const best = bestOther(streams, reason);
      if (!best) return none('Every other copy out there has the same trouble, or worse.');
      const note = reason === 'other' ? label : null;
      await api.replaceRequest(libraryId, {profile: who, reason, note: note || undefined, source: {infoHash: best.infoHash, fileIdx: best.fileIdx || 0}, context: facts(note)});
      track('feat', {f: 'replace'});
      if (live.current) close(); // (Back meanwhile: another panel may be up by now)
      showToast('Getting another one. This one plays until then.', 5200, {label: 'Undo', onPress: cancel});
    } catch (e) {
      none((e as Error)?.message || "The search didn't answer. Try again in a moment.");
    }
  };
  const tell = () => {
    close();
    api.report(copyReport(said?.reason), facts(null), profileName || null).then(() => showToast('Sent. Thank you.'), () => showToast(FAILED));
  };
  return {
    /** One is on its way already: how far, in words. */
    active: active && {
      mine: active.mine,
      share: (coming && shareOf(coming)) || 0,
      words: active.waiting ? 'Ready. It takes over when nobody is watching this one.' : `${whenWords(coming!, admin).replace(/\.$/, '')}. This one plays until then.`,
    },
    /** There is no better one, or the server says no. */
    said: said || (view && !view.can && !active ? {title: WRONG_TITLE, words: view.why || "This one can't be replaced from here."} : null),
    /** Who runs Aurora. */
    admin,
    looking,
    pick,
    tell,
    stop: () => {
      close();
      cancel();
    },
  };
}
