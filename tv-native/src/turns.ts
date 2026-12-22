// Home's first screen while nobody touches it: after ten seconds it goes on, slowly, to a few titles
// picked for this person and back. The first press stops it where it stands, until Home is opened again.
// (The website's twin: public/js/homeLead.js and screens/home.js.)
import {useCallback, useEffect, useRef} from 'react';
import {AccessibilityInfo, AppState} from 'react-native';
import {readsAloud} from './perfTier';
import type {HeroItem, Home} from './api';
import {itemKey} from './homeMerge';
import {overlayOpen} from './overlay';

export const TURN_MS = 10_000;
const TURNS = 18;
const PICKS = 5;
const CONTINUE = 'continue';

const names = (i: HeroItem) => [itemKey(i), i.id, i.imdbId, i.showId].filter(Boolean) as string[];
/** The titles picked for this person, none of them something they are in the middle of. */
export function picksOf(home: Home | null | undefined): HeroItem[] {
  const mine = new Set((home?.rows.find(r => r.id === CONTINUE)?.items || []).flatMap(names));
  return (home?.hero || []).filter(i => !names(i).some(k => mine.has(k))).slice(0, PICKS);
}

/** What comes after the one on show (`now`: a pick's key, null for the page's own title): a pick, null for
 *  the page's own title, undefined when there is no other. `own`: the key of the page's own. */
export function nextOf(picks: HeroItem[], now: string | null, own: string | null): HeroItem | null | undefined {
  const ring = [null, ...picks.filter(i => itemKey(i) !== own)];
  if (ring.length < 2) return undefined;
  return ring[(ring.findIndex(i => (i && itemKey(i)) === now) + 1) % ring.length];
}

/** The pick on show when a new answer comes. The server draws its picks anew and may leave it out: it stays,
 *  under the button of somebody who is reading it, unless they have begun to watch it. */
export function stays(on: HeroItem | null, home: Home | null | undefined): HeroItem | null {
  if (!on || !home) return null;
  const same = picksOf(home).find(i => itemKey(i) === itemKey(on));
  if (same) return same;
  const begun = (home.rows.find(r => r.id === CONTINUE)?.items || []).some(i => names(i).some(k => names(on).includes(k)));
  return begun ? null : on;
}

type Turns = {
  /** Home is the page on show; each time it comes back the waiting starts anew */
  live: boolean;
  /** what would come; undefined: stay (the first screen is not in view, there is no other title) */
  next: () => HeroItem | null | undefined;
  /** the title on show */
  now: () => HeroItem | null;
  /** it comes in a moment: its picture can be fetched */
  soon: (i: HeroItem) => void;
  go: (i: HeroItem | null) => void;
};
/** `stop`: for any press. `meant`: the title a press was for; one in the very moment it turned was meant
 *  for the title that stood there. */
export function useTurns(turns: Turns) {
  const t = useRef(turns);
  t.current = turns;
  const {live} = turns;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const left = useRef(0);
  const last = useRef<{at: number; from: HeroItem | null}>({at: 0, from: null});
  useEffect(() => {
    if (!live) return;
    left.current = TURNS;
    const what = () => (AppState.currentState === 'active' && !overlayOpen() ? t.current.next() : undefined);
    const wait = () => {
      if (left.current <= 0) return;
      timer.current = setTimeout(() => {
        const it = what();
        if (it) t.current.soon(it);
        timer.current = setTimeout(() => {
          const to = what();
          if (to !== undefined) {
            left.current--;
            last.current = {at: Date.now(), from: t.current.now()};
            t.current.go(to);
          }
          wait();
        }, TURN_MS * 0.4);
      }, TURN_MS * 0.6);
    };
    // (not for somebody who asked their device for stillness, or has the screen read out)
    const no = () => false;
    let on = true;
    Promise.all([AccessibilityInfo.isReduceMotionEnabled().catch(no), readsAloud().catch(no)]).then(([calm, read]) => on && !calm && !read && wait());
    return () => {
      on = false;
      clearTimeout(timer.current);
    };
  }, [live]);
  const stop = useCallback(() => {
    left.current = 0;
    clearTimeout(timer.current);
  }, []);
  const meant = useCallback((i: HeroItem) => (Date.now() - last.current.at < 450 && last.current.from) || i, []);
  return {stop, meant};
}
