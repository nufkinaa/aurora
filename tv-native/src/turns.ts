// What Home's large picture suggests, and what comes after it. Always something the server suggests (/api/home
// `hero`: five a day, src/media/suggest.js), never what this person has begun: that is Continue Watching, the
// first row under it. Every visit opens on the one after the one that led last; while nobody touches Home it goes
// on through them, one every ten seconds, and the first press stops it where it stands, until Home is opened again.
// (The website's twin: public/js/homeLead.js and screens/home.js. Who keeps the one on show: useSuggestion.ts.)
import {useCallback, useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, AppState} from 'react-native';
import {readsAloud} from './perfTier';
import type {HeroItem, Home} from './api';
import {itemKey} from './homeMerge';
import {overlayOpen} from './overlay';

export const TURN_MS = 10_000;
const TURNS = 18;
const PICKS = 5;
export const CONTINUE = 'continue';

const names = (i: HeroItem) => [itemKey(i), i.id, i.imdbId, i.showId].filter(Boolean) as string[];
const no = () => false;
/** The suggestions in an answer. One kept since yesterday, or an older server's, may hold what has been begun
 *  since. `gone`: begun or put away on this device, which the answer does not know yet. */
export function picksOf(home: Home | null | undefined, gone: (i: HeroItem) => boolean = no): HeroItem[] {
  const mine = new Set((home?.rows.find(r => r.id === CONTINUE)?.items || []).flatMap(names));
  return (home?.hero || []).filter(i => !names(i).some(k => mine.has(k)) && !gone(i)).slice(0, PICKS);
}

const after = (picks: HeroItem[], key: string | null, by: number): HeroItem | null => {
  const at = picks.findIndex(i => itemKey(i) === key);
  return at < 0 ? null : picks[(at + by + picks.length) % picks.length];
};
/** What a visit opens on. `led`: the key of the one that led last. */
export const opensOn = (picks: HeroItem[], led: string | null): HeroItem | null => after(picks, led, 1) || picks[0] || null;
/** The one after the one on show, or before it (`by` -1); null when there is no other. */
export function nextOf(picks: HeroItem[], on: HeroItem | null, by = 1): HeroItem | null {
  const to = on && (after(picks, itemKey(on), by) || picks[0]);
  return to && itemKey(to) !== itemKey(on) ? to : null;
}

/** The one on show when a new answer has come. It stays, drawn from the new answer when that has it, for as long
 *  as it is not begun: tomorrow's five are others, and a picture does not change under somebody who looks at it.
 *  `strict`: it was not looked at, or the answer is for another audience; then what the answer leaves out is gone. */
export function staysOn(home: Home | null | undefined, on: HeroItem | null, gone: (i: HeroItem) => boolean = no, strict = false): HeroItem | null {
  if (!on || !home) return null;
  const key = itemKey(on);
  return picksOf(home, gone).find(i => itemKey(i) === key) || (strict ? null : picksOf({...home, hero: [on]}, gone)[0]) || null;
}
/** What stands in the place of one that is gone: the next of those that stood beside it. */
export function insteadOf(on: HeroItem | null, was: HeroItem[], picks: HeroItem[]): HeroItem | null {
  const at = was.findIndex(i => itemKey(i) === itemKey(on));
  for (let n = 1; at >= 0 && n < was.length; n++) {
    const it = picks.find(i => itemKey(i) === itemKey(was[(at + n) % was.length]));
    if (it) return it;
  }
  return picks[0] || null;
}

type Turns = {
  /** Home is the page on show; each time it comes back the waiting starts anew */
  live: boolean;
  /** what would come; null: stay (the first screen is not in view, there is no other title) */
  next: () => HeroItem | null;
  /** the title on show */
  now: () => HeroItem | null;
  /** it comes in a moment: its picture can be fetched */
  soon: (i: HeroItem) => void;
  go: (i: HeroItem) => void;
};
/** `stop`: for any press. `start`: it is a new visit. `meant`: the title a press was for; one in the very moment
 *  it turned was meant for the title that stood there. */
export function useTurns(turns: Turns) {
  const t = useRef(turns);
  t.current = turns;
  const {live} = turns;
  const [visit, setVisit] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const left = useRef(0);
  const last = useRef<{at: number; from: HeroItem | null}>({at: 0, from: null});
  useEffect(() => {
    if (!live) return;
    left.current = TURNS;
    const what = () => (AppState.currentState === 'active' && !overlayOpen() ? t.current.next() : null);
    const wait = () => {
      if (left.current <= 0) return;
      timer.current = setTimeout(() => {
        const it = what();
        if (it) t.current.soon(it);
        timer.current = setTimeout(() => {
          const to = what();
          if (to) {
            left.current--;
            last.current = {at: Date.now(), from: t.current.now()};
            t.current.go(to);
          }
          wait();
        }, TURN_MS * 0.4);
      }, TURN_MS * 0.6);
    };
    // (not for somebody who asked their device for stillness, or has the screen read out)
    let on = true;
    Promise.all([AccessibilityInfo.isReduceMotionEnabled().catch(no), readsAloud().catch(no)]).then(([calm, read]) => on && !calm && !read && wait());
    return () => {
      on = false;
      clearTimeout(timer.current);
    };
  }, [live, visit]);
  const start = useCallback(() => setVisit(n => n + 1), []);
  const stop = useCallback(() => {
    left.current = 0;
    clearTimeout(timer.current);
  }, []);
  const meant = useCallback((i: HeroItem) => (Date.now() - last.current.at < 450 && last.current.from) || i, []);
  return {start, stop, meant};
}
