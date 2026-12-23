// The sleep timer: the player is left at a time, or when what plays is over. The place is kept, and a
// minute before it says so.
import {useEffect} from 'react';
import type {Session} from '../session';

const WARN_MS = 60000;

export const addSleeping = (p: Session) => {
  p.sleepIn = m => {
    p.set({sleep: m == null ? null : {at: m === 'end' ? null : Date.now() + m * 60000}});
    const {upNext} = p.s;
    if (m !== 'end' || upNext?.countdown == null) return;
    // the next one was counting already: it is there to be pressed, and does not come by itself
    p.stopCount();
    p.set({upNext: {...upNext, countdown: null}});
  };
};

/** No next one by itself: they asked to stop after this. */
export const sleepsAfter = (p: Session) => !!p.s.sleep && p.s.sleep.at == null;

export const useSleeping = (p: Session) => {
  const at = p.s.sleep?.at;
  useEffect(() => {
    if (!at) return;
    let told = at - Date.now() < WARN_MS;
    const iv = setInterval(() => {
      const left = at - Date.now();
      if (left <= 0) {
        p.save();
        return p.leave();
      }
      if (told || left > WARN_MS) return;
      told = true;
      p.tell('This stops in a minute', {label: 'Keep watching', uiId: 'player.sleep.off', run: () => p.sleepIn(null)}, WARN_MS / 2);
    }, 1000);
    return () => clearInterval(iv);
  }, [p, at]);
};
