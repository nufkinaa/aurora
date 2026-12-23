// Somebody new meets one page before their first Home: "Pick a few you loved". The server is asked once per
// person whether anything is known of them, and never makes anybody wait long.
import {useEffect, useState} from 'react';
import {api} from './api';
import {primedSnapshot} from './homeSnapshot';
import {loadMe} from './navSection';
import {personNow, setPersonPref} from './personSync';
import {loadPrefs} from './storage';

const WAIT_MS = 1200;

/** null while it is being decided. */
export const useFirstStop = (profileId: string): boolean | null => {
  // (this box keeps a Home of theirs: they are past that page, and Home need not wait for the question)
  const [stop, setStop] = useState<boolean | null>(() => (personNow()?.tasteAsked || primedSnapshot(profileId)?.rec ? false : null));
  useEffect(() => {
    let live = true;
    const say = (v: boolean) => live && setStop(s => (s === null ? v : s));
    const late = setTimeout(() => say(false), WAIT_MS);
    (async () => {
      if ((await loadPrefs()).tasteAsked) return say(false);
      if ((await loadMe(profileId))?.kids) return say(false);
      const {fresh} = await api.tasteNew(profileId);
      if (!fresh) setPersonPref('tasteAsked', true);
      say(!!fresh);
    })().catch(() => say(false));
    return () => {
      live = false;
      clearTimeout(late);
    };
  }, [profileId]);
  return stop;
};
