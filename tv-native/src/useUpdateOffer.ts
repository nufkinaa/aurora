// A new build is offered as a sheet that wants an answer: on every return to Home and every half hour
// of browsing. "Later" buys ten minutes (elia: it has to be noticeable, or nobody upgrades). A TV that
// can update itself quietly gets a day to do so first.
import {useEffect, useRef} from 'react';
import {openUpdate, openUpdateReady, overlayOpen} from './overlay';
import {currentRouteName} from './rootNav';
import {checkForUpdate, fetchAhead, holdPromptFor, onUpdateReady, updateReady} from './update';

const LATER_MS = 10 * 60000;
// The TV's, not this visit's to Home: an answer holds after a movie, and for the next person too.
let lastOffer = 0;
let askedFor = '';

export function useUpdateOffer(live: boolean) {
  const launching = useRef(true);
  useEffect(() => {
    if (!live) return;
    let on = true;
    const offer = async () => {
      const u = await checkForUpdate();
      if (!on || !u || (await holdPromptFor(u)) || !on) return;
      if (overlayOpen() || Date.now() - lastOffer < LATER_MS) return;
      lastOffer = Date.now();
      fetchAhead(u);
      openUpdate(u);
    };
    const t = setTimeout(offer, launching.current ? 4000 : 1500);
    launching.current = false;
    const every = setInterval(offer, 30 * 60000);
    // A build fetched quietly says it is ready, once per version, at a quiet moment.
    const askRestart = () => {
      const info = updateReady();
      if (!on || !info || askedFor === info.version || overlayOpen() || currentRouteName() === 'Player') return;
      askedFor = info.version;
      openUpdateReady(info);
    };
    onUpdateReady(() => setTimeout(askRestart, 800));
    const ready = setInterval(askRestart, 20000);
    return () => {
      on = false;
      onUpdateReady(null);
      clearTimeout(t);
      clearInterval(every);
      clearInterval(ready);
    };
  }, [live]);
}
