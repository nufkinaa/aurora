// The year's show, as a screen plays it: whose year it is, and the clock that turns its pages. The clock is
// timers, never the end of an animation: one per piece, one for the next page, and one native-driven value for
// the sun. Holding cancels the timers and remembers how far the page was. The TV and the phone share it.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated} from 'react-native';
import {EASE, LINEAR, tween, useTimers, useValue} from '../anim';
import {apiRequest} from '../../api';
import {limitOf} from '../../childMode';
import {loadMe} from '../../navSection';
import type {WrappedStats} from '../wrappedRules';
import {Story, storyOf} from './story';

type Load = {status: 'loading' | 'failed'} | {status: 'ok'; stats: WrappedStats | null; name: string; kids: boolean};
/** The numbers and who they are about, asked together: a child gets the kind words, and so does a profile
 *  that cannot be read. `story` is null while loading and for a year with nothing in it. */
export function useYear(profileId: string, wide = true) {
  const [load, setLoad] = useState<Load>({status: 'loading'});
  const asked = useRef(0);
  const ask = useCallback(() => {
    const id = ++asked.current;
    setLoad({status: 'loading'});
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; // (the hours are this device's)
    Promise.all([apiRequest<WrappedStats>(`/api/profiles/${encodeURIComponent(profileId)}/wrapped?tz=${encodeURIComponent(zone)}`), loadMe(profileId)])
      .then(([stats, me]) => {
        if (asked.current === id) setLoad({status: 'ok', stats: stats || null, name: me?.name || '', kids: me ? limitOf(me) !== null : true});
      })
      .catch(() => {
        if (asked.current === id) setLoad({status: 'failed'});
      });
  }, [profileId]);
  useEffect(() => {
    ask();
    const count = asked; // (the counter, not a node: read late on purpose)
    return () => {
      count.current++; // an answer that comes after the screen has gone is dropped
    };
  }, [ask]);
  const year = useMemo(() => (load.status === 'ok' && load.stats && !load.stats.empty ? {w: load.stats, name: load.name, kids: load.kids} : null), [load]);
  const story = useMemo(() => year && storyOf(year.w, year.name, year.kids, undefined, wide), [year, wide]);
  return {status: load.status, year, story, ask};
}

const ALL = 99; // every piece of a page is there
// the sun walks to where the page begins, then runs with it
const WALK = 420;

/** `calm`: no clock, every page whole at once. `on`: it is what the viewer looks at. */
export function useShow(story: Story | null, calm: boolean, on: boolean) {
  const timers = useTimers();
  const [at, setAt] = useState({idx: 0, beat: 0});
  const [held, setHeld] = useState(false);
  const [run, setRun] = useState(0); // "Play again" is a new run
  const pages = story ? story.pages : [];
  const count = pages.length;
  const last = count - 1;
  const idx = Math.max(0, Math.min(at.idx, last));
  const page = story ? pages[idx] : null;

  const where = useRef({idx: 0, last: 0});
  where.current = {idx, last};
  /** True: there was such a page. */
  const go = useCallback((to: number): boolean => {
    if (to < 0 || to > where.current.last) return false;
    setHeld(false);
    setAt({idx: to, beat: 0});
    return true;
  }, []);
  const next = useCallback(() => go(where.current.idx + 1), [go]);
  const prev = useCallback(() => go(where.current.idx - 1), [go]);
  const again = useCallback(() => {
    setRun(r => r + 1);
    go(0);
  }, [go]);

  const sun = useValue(0);
  const running = !!page && page.ms > 0 && on && !held && !calm;
  const clock = useRef({key: '', elapsed: 0});
  useEffect(() => {
    if (!page) return;
    const key = `${run}:${idx}`;
    if (clock.current.key !== key) clock.current = {key, elapsed: 0};
    const from = idx / count;
    const to = page.ms ? (idx + 1) / count : 1;
    if (calm) return sun.setValue(to);
    if (!page.ms) {
      const rise = tween(sun, 1, 1400);
      rise.start();
      return () => rise.stop();
    }
    if (!running) return;
    const elapsed = Math.min(page.ms, clock.current.elapsed);
    const started = Date.now();
    const offs = page.beats.map((ms, k) =>
      timers.after(Math.max(0, ms - elapsed), () => setAt(a => (a.idx === idx && a.beat <= k ? {idx, beat: k + 1} : a))),
    );
    offs.push(timers.after(page.ms - elapsed, next));
    const left = Math.max(1, page.ms - elapsed);
    const walk = elapsed
      ? tween(sun, to, left, {easing: LINEAR})
      : Animated.sequence([tween(sun, from, WALK, {easing: EASE}), tween(sun, to, left - WALK, {easing: LINEAR})]);
    walk.start();
    return () => {
      if (clock.current.key === key) clock.current.elapsed += Date.now() - started;
      for (const off of offs) off();
      walk.stop();
    };
  }, [page, running, calm, idx, count, run, sun, timers, next]);

  return {page, idx, count, beat: calm ? ALL : at.beat, ending: !!page && idx === last, held, setHeld, run, sun, go, next, prev, again};
}
