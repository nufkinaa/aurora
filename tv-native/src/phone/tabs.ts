// The five places of the dock. Their screens lie side by side in the stack's first screen
// (screens/Tabs.tsx) and keep their place; a tap on the one that is showing says so (`onReselect`), and
// its page goes back to its top.
import {useEffect, useState} from 'react';
import {registerProfileCache} from '../profileScope';

export type Tab = 'home' | 'browse' | 'list' | 'downloads' | 'you';
export const TABS: Tab[] = ['home', 'browse', 'list', 'downloads', 'you'];

let current: Tab = 'home';
const subs = new Set<(t: Tab) => void>();
const reselect = new Set<(t: Tab) => void>();

export const setTab = (t: Tab) => {
  if (t === current) {
    for (const fn of [...reselect]) fn(t);
    return;
  }
  current = t;
  for (const fn of [...subs]) fn(t);
};
export const tabNow = () => current;
/** A finger is on its place in the dock: its page is made before it lifts (screens/Tabs.tsx). */
export const SOON_MS = 600;
const soon = new Set<(t: Tab) => void>();
export const tabSoon = (t: Tab) => {
  if (t !== current) for (const fn of [...soon]) fn(t);
};
export const onTabSoon = (fn: (t: Tab) => void) => {
  soon.add(fn);
  return () => {
    soon.delete(fn);
  };
};
export const onReselect = (fn: (t: Tab) => void) => {
  reselect.add(fn);
  return () => {
    reselect.delete(fn);
  };
};
export const useTab = () => {
  const [t, setT] = useState(current);
  useEffect(() => {
    subs.add(setT);
    setT(current);
    return () => {
      subs.delete(setT);
    };
  }, []);
  return t;
};

/** Goes up each time `mine` is opened: what a tab asks the server for when it comes up. (A tab that is
 *  not on show is frozen, so it cannot tell by itself.) */
export const useVisits = (mine: Tab) => {
  const [n, setN] = useState(1);
  useEffect(() => {
    const made = Date.now(); // (under the finger, a moment before it is opened: that is one visit)
    const came = (t: Tab) => {
      if (t === mine && Date.now() - made > SOON_MS) setN(x => x + 1);
    };
    subs.add(came);
    return () => {
      subs.delete(came);
    };
  }, [mine]);
  return n;
};

// The next profile starts on Home. (Nobody is told: the tabs go away with whoever leaves, and a tab that
// changed in the same frame closed the app, 2026-12-23: its views moved while their page was going.)
registerProfileCache('phone/tabs', () => {
  current = 'home';
});

// ---- rules ----------------------------------------------------------------------------------------------
/** The system's Back on a tab: Home first, and only Home leaves the app. */
export const backOnTab = (tab: Tab): 'home' | 'leave' => (tab === 'home' ? 'leave' : 'home');

// Which place a page that was opened belongs to. (One that is not here keeps the place it was opened
// from: a title, a person, and what people recommend, which both Home and You lead to.)
const PLACE: Record<string, Tab> = {
  Browse: 'browse',
  Search: 'browse',
  Pick: 'browse',
  Franchise: 'browse',
  MyList: 'list',
  Calendar: 'list',
  Downloads: 'downloads',
  Settings: 'you',
  PairTv: 'you',
  WhatsNew: 'you',
  Wrapped: 'you',
  Taste: 'you',
};
/** The place that is lit: `routes` are the stack's names, the tabs first, the page on show last. */
export const placeOf = (tab: Tab, routes: string[]): Tab => {
  for (let i = routes.length - 1; i > 0; i--) if (PLACE[routes[i]]) return PLACE[routes[i]];
  return tab;
};
