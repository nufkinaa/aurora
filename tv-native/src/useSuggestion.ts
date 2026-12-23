// The one suggestion Home shows large, on the TV and on the phone: which one it opens on, how long it stays,
// and what comes after it. The rules themselves are turns.ts.
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {api, HeroItem, historyGeneration, Home} from './api';
import {itemKey} from './homeMerge';
import {keepLed, ledOf} from './led';
import {makeLead} from './lead';
import {whenSettled} from './settle';
import {showToast} from './toast';
import type {Verdict} from './tasteTwelve';
import {insteadOf, nextOf, opensOn, picksOf, staysOn, useTurns} from './turns';
import {track} from './usage';

/** Away for this long: it is a new visit. */
const NEW_VISIT_MS = 30 * 60_000;
/** Back on Home, an answer that comes this soon is about what they did meanwhile. */
const BACK_MS = 15_000;
const NEXT_MS = 1500;

type Rules = {
  profileId: string;
  data: Home | null;
  /** whom the answer on show was made for (useHome.ts) */
  audience: {readonly current: string | null};
  /** Home is the page on show */
  live: boolean;
  /** this is a moment to go on by itself */
  may: () => boolean;
  /** it comes next: its picture can be fetched */
  soon: (i: HeroItem) => void;
  /** they are back from having played the one on show */
  played?: () => void;
  /** they were away for long. `left`: they had left Aurora, not only Home */
  again?: (left: boolean) => void;
};

export function useSuggestion(rules: Rules) {
  const {profileId, data, live, audience} = rules;
  const r = useRef(rules);
  r.current = rules;
  const lead = useRef(makeLead()).current;
  // begun here, or put away here, and the answer may not know it yet
  const [gone, setGone] = useState<string[]>([]);
  const isGone = useCallback((i: HeroItem) => gone.includes(itemKey(i)), [gone]);
  const picks = useMemo(() => picksOf(data, isGone), [data, isGone]);
  const now = useRef(picks);
  // (as Home is drawn, not after it: a Home made ahead is whole, and knows where the focus goes)
  if (!lead.get() && picks.length) lead.put(opensOn(picks, ledOf(profileId)));

  const madeFor = useRef(audience.current);
  const backAt = useRef(0);
  useLayoutEffect(() => {
    lead.tell();
    // (an older server says no reasons, and draws others every time it is asked)
    const said = !!data?.hero.some(i => i.why) && Date.now() - backAt.current < BACK_MS;
    const strict = said || madeFor.current !== audience.current;
    madeFor.current = audience.current;
    lead.set(staysOn(data, lead.get(), isGone, strict) || insteadOf(lead.get(), now.current, picks));
    now.current = picks;
  }, [data, picks, isGone, audience, lead]);

  // the one that led last, and the picture of the one after it: a visit begins with that one
  useEffect(() => {
    if (!live) return;
    let off = () => {};
    const said = () => {
      const on = lead.get();
      if (!on) return;
      keepLed(profileId, itemKey(on));
      off();
      off = whenSettled(() => {
        const next = nextOf(now.current, on);
        if (next) r.current.soon(next);
      }, NEXT_MS);
    };
    said();
    // (`off` is left to run: Home may be left at once, and the next visit still begins with a picture)
    return lead.subscribe(said);
  }, [live, picks, profileId, lead]);

  const {start, stop, meant} = useTurns({
    live,
    next: () => (rules.may() ? nextOf(picks, lead.get()) : null),
    now: lead.get,
    soon: rules.soon,
    go: lead.set,
  });

  // ---- away, and back ----
  const left = useRef(0);
  const playing = useRef<{key: string; gen: number} | null>(null);
  /** Play was pressed on it. */
  const plays = useCallback((i: HeroItem) => void (playing.current = {key: itemKey(i), gen: historyGeneration()}), []);
  useLayoutEffect(() => {
    const away = () => void (left.current = left.current || Date.now());
    if (!live) return away();
    const back = (app: boolean) => {
      if (!left.current) return;
      const long = Date.now() - left.current >= NEW_VISIT_MS;
      left.current = 0;
      backAt.current = Date.now();
      const p = playing.current;
      playing.current = null;
      if (p && p.gen !== historyGeneration()) {
        setGone(g => [...g, p.key]);
        r.current.played?.();
      } else if (long) lead.set(nextOf(now.current, lead.get()) || lead.get());
      if (long) r.current.again?.(app);
    };
    back(false);
    const sub = AppState.addEventListener('change', st => (st === 'active' ? back(true) : st === 'background' ? away() : undefined));
    return () => sub.remove();
  }, [live, lead]);

  // ---- what its menu offers ----
  const another = useCallback((by: 1 | -1 = 1) => void lead.set(nextOf(now.current, lead.get(), by) || lead.get()), [lead]);
  const dismiss = useCallback(
    (i: HeroItem) => {
      const say = (verdict: Verdict | null) => api.tasteAnswer(profileId, {imdbId: String(i.imdbId), id: i.id, title: i.title, verdict});
      const key = itemKey(i);
      say('nope').then(
        () => {
          track('feat', {f: 'hero-dismiss'});
          setGone(g => [...g, key]);
          const undo = () =>
            say(null).then(
              () => {
                setGone(g => g.filter(k => k !== key));
                lead.set(i);
              },
              () => showToast("Couldn't undo that"),
            );
          showToast("You won't see it here again", 5200, {label: 'Undo', onPress: undo});
        },
        () => showToast('That did not work. Try again.'),
      );
    },
    [profileId, lead],
  );
  const others = useCallback(() => !!nextOf(now.current, lead.get()), [lead]);

  return {lead, start, stop, meant, plays, another, others, dismiss};
}
