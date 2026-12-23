// Help me choose, as a screen uses it: the title on show, the one before it, the one after it (known
// already, so its picture is there when it is wanted) and what the catalogue says about them.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, DiscoverMeta, HeroItem} from './api';
import {Choice, choiceKey, heaps, Kind, nextChoice, TRENDING, wasBefore} from './choose';
import {imdbOf} from './leadWords';
import {registerProfileCache} from './profileScope';

export type Known = DiscoverMeta | HeroItem;
// The one on show is the last of `past`; `n` counts it, back and forth.
type At = {kind: Kind; past: Choice[]; ahead: Choice | null; n: number};
const NEW: At = {kind: '', past: [], ahead: null, n: 0};
const KEPT = 20;

// back from a title, the same one is there
let last: {profileId: string; at: At; seen: Set<string>} | null = null;
registerProfileCache('Pick', () => {
  last = null;
});

export function useChoice(profileId: string | null) {
  const back = last && last.profileId === profileId ? last : null;
  const seen = useRef(back ? back.seen : new Set<string>()).current;
  const all = useRef<Choice[][] | null>(null);
  const [at, setAt] = useState(back ? back.at : NEW);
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
    if (!all.current) return;
    const {kind, past, ahead, n} = live.current;
    const c = ahead || take(kind, past[past.length - 1] || null);
    setState(c ? '' : 'none');
    if (c) setAt({kind, past: [...past.slice(-KEPT), c], ahead: take(kind, c), n: n + 1});
  }, [take]);

  const load = useCallback(async () => {
    setState('');
    try {
      const found = heaps((await api.home(profileId!)).rows || []);
      if (found.flat().length < 3) {
        const {items} = await api.catalog({type: 'movie', category: 'trending', page: 0});
        found[2].push(...items.map(it => ({it, why: TRENDING})));
      }
      all.current = found;
      const {kind, past, ahead} = live.current;
      if (!past.length) step();
      else if (!ahead) setAt(a => ({...a, ahead: take(kind, past[past.length - 1])}));
    } catch {
      setState('failed');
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
    retry: load,
    /** Not this one. */
    again: step,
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
