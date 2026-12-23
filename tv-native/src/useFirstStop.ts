// Somebody new meets one page before their first Home: "Pick a few you loved". The server is asked once per
// person whether anything is known of them, and never makes anybody wait long.
import {useEffect, useRef, useState} from 'react';
import {api} from './api';
import {keepNone, primedSnapshot} from './homeSnapshot';
import {loadMe} from './navSection';
import {personNow, setPersonPref} from './personSync';
import {loadPrefs} from './storage';

const WAIT_MS = 1200;

/** null while it is being decided. */
export const useFirstStop = (profileId: string): boolean | null => {
  // (this box keeps a Home of theirs: they are past that page, and Home need not wait for the question)
  const [stop, setStop] = useState<boolean | null>(() => (personNow()?.tasteAsked || primedSnapshot(profileId)?.rec ? false : null));
  const said = useRef(stop);
  useEffect(() => {
    let live = true;
    const say = (v: boolean) => {
      if (!live || said.current !== null) return;
      said.current = v;
      setStop(v);
    };
    const late = setTimeout(() => say(false), WAIT_MS);
    (async () => {
      if ((await loadPrefs()).tasteAsked) return say(false);
      const me = await loadMe(profileId);
      if (me?.kids || me?.prefs?.tasteAsked) return say(false);
      const {fresh} = await api.tasteNew(profileId);
      if (!fresh) setPersonPref('tasteAsked', true);
      else if (said.current === false) keepNone(profileId); // (too late for today: the next start waits for it)
      say(!!fresh);
    })().catch(() => say(false));
    return () => {
      live = false;
      clearTimeout(late);
    };
  }, [profileId]);
  return stop;
};
