// Help me choose, as a screen uses it: the title on show, the one before it, the one after it (known
// already, so its picture is there when it is wanted) and what the catalogue says about them.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, DiscoverMeta, HeroItem, homeThere} from './api';
import {seenBy} from './browse';
import {Choice, choiceKey, heaps, Kind, nextChoice, TRENDING, wasBefore} from './choose';
import {imdbOf} from './leadWords';
import {artFirst} from './artPrefetch';
import {heroArt, logoArt} from './cardArt';
import {registerProfileCache} from './profileScope';
import {showToast} from './toast';

export type Known = DiscoverMeta | HeroItem;
// The one on show is the last of `past`; `n` counts it, back and forth.
type At = {kind: Kind; past: Choice[]; ahead: Choice | null; n: number};
const NEW: At = {kind: '', past: [], ahead: null, n: 0};
const NONE: Choice[][] = [[], [], []];
const KEPT = 20;
const ENOUGH = 3; // with fewer of its own, what many people watch is asked for as well
const FRESH_MS = 30000; // the menu rested on it, then it was opened: their history is read once

// back from a title, the same one is there
let last: {profileId: string; at: At; seen: Set<string>} | null = null;
registerProfileCache('Pick', () => {
  last = null;
});

/** The next one on show, and the one after it chosen. Null: there is none. */
const onward = (all: Choice[][], seen: Set<string>, {kind, past, ahead, n}: At): At | null => {
  const c = ahead || nextChoice(all, seen, kind, past[past.length - 1] || null);
  return c && {kind, past: [...past.slice(-KEPT), c], ahead: nextChoice(all, seen, kind, c), n: n + 1};
};
/** What this person has watched, as far as the server can be asked. */
const history = async (profileId: string) => api.stateIfFresh(profileId, FRESH_MS) || api.state(profileId).catch(() => api.stateKept(profileId));
/** How it opens: where it was left (one on, if that was watched since), else with a title out of what Home was last told. */
const opening = (profileId: string | null) => {
  const home = profileId ? homeThere(profileId) : null;
  const watched = seenBy(profileId ? api.stateKept(profileId) : null);
  const found = home && heaps(home.rows || [], watched);
  const all = found && found.flat().length >= ENOUGH ? found : null;
  if (last && last.profileId === profileId) {
    const {at, seen} = last;
    const {past, ahead} = at;
    const on = past.length && watched(past[past.length - 1].it) ? onward(all || NONE, seen, {...at, ahead: ahead && !watched(ahead.it) ? ahead : null}) : null;
    return {all, at: on || at, seen};
  }
  const seen = new Set<string>();
  return {all, at: (all && onward(all, seen, NEW)) || NEW, seen};
};

/** The picture and the drawn name it stands with, fetched before they are wanted. */
export const warmChoice = ({it}: Choice) => artFirst([heroArt(it), logoArt(imdbOf(it))]);
/** Before the page is opened: its first title is chosen. False: there is none yet. */
export const choiceAhead = async (profileId: string): Promise<boolean> => {
  await Promise.all([homeThere(profileId) || api.home(profileId), history(profileId)]);
  const {at, seen} = opening(profileId);
  const {past} = at;
  if (!past.length) return false;
  last = {profileId, at, seen};
  warmChoice(past[past.length - 1]);
  return true;
};

export function useChoice(profileId: string | null) {
  const [first] = useState(() => opening(profileId));
  const {seen} = first;
  const all = useRef(first.all);
  const [at, setAt] = useState(first.at);
  const [state, setState] = useState<'' | 'failed' | 'none'>('');
  const [known, setKnown] = useState<Record<string, Known | null>>({});
  const live = useRef(at);
  live.current = at;
  useEffect(() => {
    if (profileId && at.past.length) last = {profileId, at, seen};
  }, [profileId, at, seen]);

  const take = useCallback((kind: Kind, now: Choice | null) => (all.current ? nextChoice(all.current, seen, kind, now) : null), [seen]);
  const letGo = useCallback((c: Choice | null) => c && seen.delete(choiceKey(c.it)), [seen]); // (drawn, but never shown)
  const step = useCallback(() => {
    const next = onward(all.current || NONE, seen, live.current);
    setState(next ? '' : 'none');
    if (next) setAt(next);
  }, [seen]);

  const load = useCallback(async (next = false) => {
    setState('');
    try {
      const [home, state] = await Promise.all([api.home(profileId!), history(profileId!)]);
      const watched = seenBy(state);
      const found = heaps(home.rows || [], watched);
      if (found.flat().length < ENOUGH) {
        const more = await api.catalog({type: 'movie', category: 'trending', page: 0}).catch(e => {
          if (!found.flat().length) throw e;
        });
        // (the catalogue does not say where a title is: it has to come first, unless `inLibrary` names a copy)
        if (more) found[2].push(...more.items.filter(it => !watched(it)).map(it => ({it: {...it, source: 'stream'} as HeroItem, why: TRENDING})));
      }
      all.current = found;
      const {kind, past, ahead} = live.current;
      if (!past.length || next) step();
      else if (!ahead || watched(ahead.it)) setAt(a => ({...a, ahead: take(kind, past[past.length - 1])}));
    } catch {
      // (one that stands there stays: what was chosen an hour ago can still be played)
      if (!live.current.past.length) setState('failed');
      else if (next) showToast("Can't reach Aurora. Try again.");
    }
  }, [profileId, step, take]);
  useEffect(() => {
    load();
  }, [load]);

  // what the catalogue says about the one on show and the one after it: a story, how long it is
  const now = at.past[at.past.length - 1] || null;
  const asked = useRef(new Set<string>()).current;
  useEffect(() => {
    for (const c of [now, at.ahead]) {
      if (!c) continue;
      const {it} = c;
      const key = choiceKey(it);
      if (asked.has(key)) continue;
      asked.add(key);
      const imdb = imdbOf(it);
      (imdb ? api.discoverMeta(it.type === 'show' ? 'series' : 'movie', imdb) : api.item(it.inLibrary || it.id, profileId || undefined)).then(
        m => setKnown(k => ({...k, [key]: m as Known})),
        () => asked.delete(key),
      );
    }
  }, [now, at.ahead, asked, profileId]);

  const was = wasBefore(at.past, at.kind);

  return {
    now,
    before: at.past[was] || null,
    ahead: at.ahead,
    n: at.n,
    state,
    kind: at.kind,
    known: (c: Choice) => known[choiceKey(c.it)] || null,
    retry: () => load(),
    /** Not this one. */
    again: () => (all.current || live.current.ahead ? step() : load(true)),
    back: () => {
      letGo(at.ahead);
      setState('');
      setAt({...at, past: at.past.slice(0, was + 1), ahead: now, n: at.n - 1});
    },
    /** True: the one on show is not of that kind, the next one is. */
    setKind: (kind: Kind): boolean => {
      if (kind === at.kind) return false;
      letGo(at.ahead);
      live.current = {...at, kind, ahead: take(kind, now)};
      setAt(live.current);
      setState('');
      return !!kind && !!now && now.it.type !== kind;
    },
  };
}
