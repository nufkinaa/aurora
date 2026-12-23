// "Pick a few you loved", as a screen uses it: the twelve posters, what was said about them, and a title one
// has in mind. Every press is saved at once and put back when that failed. The TV and the phone share it.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {api} from './api';
import {personNow, setPersonPref} from './personSync';
import {dealTwelve, MANY, Said, saidKey, Verdict} from './tasteTwelve';
import {showToast} from './toast';

export type Mark = 'love' | 'nope';
// one answer a title; what it was before this one, taking it back puts there again
type Answer = {t: Said; mark: Mark; was: Verdict | null};
export type Answers = Map<string, Answer>;
const answers = (list: Said[], mark: Mark) => list.map((t): [string, Answer] => [saidKey(t), {t, mark, was: null}]);
const backTo = ({t, was}: Answer): Answer | undefined => (was === 'love' || was === 'nope' ? {t, mark: was, was: null} : undefined);
const LOOK_MS = 300;

/** `onLost`: the page did not load (somebody new is not kept from Home by it). */
export function useTwelve(profileId: string, onLost?: () => void) {
  const [twelve, setTwelve] = useState<Said[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState<Answers>(new Map());
  const now = useRef(all); // (two presses can come before the screen is drawn again)
  const set = useCallback((next: Answers) => setAll((now.current = next)), []);
  const [loves, nopes] = useMemo(() => (['love', 'nope'] as const).map(mark => new Map([...all].filter(([, a]) => a.mark === mark))), [all]);
  const kept = useRef(all); // what the server has said it has
  // what stood there when the page opened
  const before = useRef<{loved: Said[]; not: Said[]}>({loved: [], not: []});
  const shown = useRef(new Set<string>());
  const lost = useRef(onLost);
  lost.current = onLost;
  // (not once the page is left: "Skip" on a slow line, and the late no put Home in the place of what was on by then)
  useEffect(() => () => void (lost.current = undefined), []);

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([api.tasteDeck(profileId, MANY), api.taste(profileId)])
      .then(([deck, had]) => {
        for (const c of deck.cards) shown.current.add(c.imdbId);
        before.current = {loved: [...had.liked].reverse(), not: [...had.disliked].reverse()};
        kept.current = new Map([...answers(had.liked, 'love'), ...answers(had.disliked, 'nope')]);
        set(kept.current);
        setTwelve(deck.cards);
      })
      .catch(() => (lost.current ? lost.current() : setFailed(true)));
  }, [profileId, set]);
  useEffect(load, [load]);

  /** On, or off again. */
  const sends = useRef(new Map<string, Promise<void>>()).current;
  const press = useCallback(
    (t: Said, mark: Mark) => {
      const key = saidKey(t);
      const had = now.current.get(key);
      const off = had?.mark === mark;
      const being = (list: Answers, a: Answer | undefined) => {
        const next = new Map(list);
        if (a) next.set(key, a);
        else next.delete(key);
        return next;
      };
      const is = off ? backTo(had) : {t, mark, was: had ? had.mark : null};
      set(being(now.current, is));
      const send = async () => {
        try {
          if (t.imdbId) {
            const r = await api.tasteAnswer(profileId, {imdbId: t.imdbId, id: t.id, title: t.title, verdict: off ? had.was : mark});
            if (is && !off && r.was && r.was !== mark) is.was = r.was;
          } else await api.setTaste(profileId, [...now.current.values()].filter(a => a.mark === 'love').map(a => a.t));
          kept.current = being(kept.current, is);
        } catch {
          const has = kept.current.get(key);
          // (pressed again since: that one says how it ends; or it is so already, an earlier press not having arrived either)
          if (now.current.get(key) !== is || has?.mark === is?.mark) return;
          set(being(now.current, has));
          showToast("That wasn't saved. Try again.");
        }
      };
      // (one after the other: the last press is what the server ends with, and it knows what the one before replaced)
      sends.set(key, (sends.get(key) || Promise.resolve()).then(send));
    },
    [profileId, set, sends],
  );

  const [asking, setAsking] = useState(false);
  const others = async () => {
    setAsking(true);
    try {
      const r = await api.tasteDeck(profileId, MANY, [...shown.current].slice(-120));
      if (r.cards.length) {
        for (const c of r.cards) shown.current.add(c.imdbId);
        setTwelve(cur => dealTwelve(cur || [], r.cards as Said[], t => now.current.get(saidKey(t))?.mark === 'love'));
      } else showToast('That was all of them.');
    } catch {
      showToast("Can't reach Aurora. Try again.");
    }
    setAsking(false);
  };

  // or a title they have in mind
  const [words, setWords] = useState('');
  const [hits, setHits] = useState<{of: string; list: Said[]} | null>(null);
  useEffect(() => {
    const q = words.trim();
    if (!q) return setHits(null);
    let live = true;
    const t = setTimeout(() => {
      api
        .searchAll(q, {wait: true, profileId})
        .then(
          r => live && setHits({of: q, list: (r.results || []).filter(x => x.imdbId).slice(0, MANY) as Said[]}),
          () => live && showToast("Can't reach Aurora. Try again."),
        );
    }, LOOK_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [words, profileId]);

  return {
    twelve,
    failed,
    load,
    loves,
    nopes,
    before: before.current,
    /** something was said on this visit */
    said: loves.size !== before.current.loved.length,
    press,
    asking,
    others,
    words,
    setWords,
    hits,
  };
}

/** The page is done with, whatever was said on it: somebody new is not asked again. */
export const askedNow = () => {
  if (!personNow()?.tasteAsked) setPersonPref('tasteAsked', true);
};
