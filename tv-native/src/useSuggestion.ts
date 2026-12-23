// The one suggestion Home shows large, on the TV and on the phone: which one it opens on, how long it stays,
// and what comes after it. The rules themselves are turns.ts.
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {api, HeroItem, Home} from './api';
import {itemKey} from './homeMerge';
import {keepLed, ledOf} from './led';
import {makeLead} from './lead';
import {playedSince} from './playedHere';
import {whenSettled} from './settle';
import {showToast, UNDO_MS, UndoOf} from './toast';
import type {Verdict} from './tasteTwelve';
import {insteadOf, nextOf, opensOn, picksOf, staysOn, useTurns} from './turns';
import {track} from './usage';

/** Away for this long: it is a new visit. */
const NEW_VISIT_MS = 30 * 60_000;
/** Back on Home, an answer that comes this soon is about what they did meanwhile. */
const BACK_MS = 15_000;
const NEXT_MS = 1500;
// (what the server calls begun: src/media/continuerow.js)
const BEGUN_S = 10;

type Rules = {
  profileId: string;
  data: Home | null;
  /** whom the answer on show was made for (useHome.ts) */
  audience: {readonly current: string | null};
  /** how much had been watched, marked or removed here when it was asked for (api.ts historyGeneration) */
  asOf: {readonly current: number};
  /** Home is the page on show */
  live: boolean;
  /** this is a moment to go on by itself */
  may: () => boolean;
  /** it comes next: its picture can be fetched */
  soon: (i: HeroItem) => void;
  /** they are back from having played the one on show, and are in the middle of it: its card */
  played: (i: HeroItem) => void;
  /** just back, and the one that stood there is in Continue Watching now */
  began?: () => void;
  /** they were away for long. `left`: they had left Aurora, not only Home */
  again?: (left: boolean) => void;
};

export function useSuggestion(rules: Rules) {
  const {profileId, data, live, audience, asOf} = rules;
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
  const knew = useRef(asOf.current);
  const backAt = useRef(0);
  useLayoutEffect(() => {
    lead.tell();
    // (an older server says no reasons, and draws others every time it is asked)
    const said = !!data?.hero.some(i => i.why) && (Date.now() - backAt.current < BACK_MS || knew.current !== asOf.current);
    const strict = said || madeFor.current !== audience.current;
    madeFor.current = audience.current;
    knew.current = asOf.current;
    const on = lead.get();
    const to = staysOn(data, on, isGone, strict) || insteadOf(on, now.current, picks);
    if (on && data && itemKey(to) !== itemKey(on) && Date.now() - backAt.current < BACK_MS && !picksOf({...data, hero: [on]}).length) r.current.began?.();
    lead.set(to);
    now.current = picks;
  }, [data, picks, isGone, audience, asOf, lead]);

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

  const {start, stop} = useTurns({
    live,
    next: () => (rules.may() ? nextOf(picks, lead.get()) : null),
    soon: rules.soon,
    go: lead.set,
  });

  // ---- away, and back ----
  const left = useRef(0);
  const playing = useRef<{item: HeroItem; copy: string; at: number} | null>(null);
  /** Play was pressed on it, and this file of it starts. (One that is not here: the answer says whether it was begun.) */
  const plays = useCallback((item: HeroItem, copy: string) => void (playing.current = {item, copy, at: Date.now()}), []);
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
      const at = p && playedSince(p.copy, p.at);
      if (p && at && at.position > BEGUN_S) {
        const {why, ...card} = p.item;
        setGone(g => [...g, itemKey(p.item)]);
        if (!at.over) r.current.played({...card, id: p.copy, source: card.source === 'stream' ? 'downloaded' : card.source, progress: {position: at.position, duration: at.duration, updatedAt: at.at}});
      } else if (long) lead.set(nextOf(now.current, lead.get()) || lead.get());
      if (long) r.current.again?.(app);
    };
    back(false);
    const sub = AppState.addEventListener('change', st => (st === 'active' ? back(true) : st === 'background' ? away() : undefined));
    return () => sub.remove();
  }, [live, lead]);

  // ---- what its menu offers ----
  const another = useCallback((by: 1 | -1 = 1) => void lead.set(nextOf(now.current, lead.get(), by) || lead.get(), true), [lead]);
  const [undo, setUndo] = useState<UndoOf | null>(null);
  const dismiss = useCallback(
    (i: HeroItem) => {
      const say = (verdict: Verdict | null) => api.tasteAnswer(profileId, {imdbId: String(i.imdbId), id: i.id, title: i.title, verdict});
      const key = itemKey(i);
      say('nope').then(
        () => {
          track('feat', {f: 'hero-dismiss'});
          setGone(g => [...g, key]);
          const back = () =>
            say(null).then(
              () => {
                setGone(g => g.filter(k => k !== key));
                lead.set(i, true);
              },
              () => showToast("Couldn't undo that"),
            );
          setUndo({undo: back});
          showToast("You won't see it here again", UNDO_MS, {label: 'Undo', onPress: back});
        },
        () => showToast('That did not work. Try again.'),
      );
    },
    [profileId, lead],
  );
  const others = useCallback(() => !!nextOf(now.current, lead.get()), [lead]);

  return {lead, start, stop, plays, another, others, dismiss, undo};
}
