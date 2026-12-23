// "Pick a few you loved", as a screen uses it: the twelve posters, what was said about them, and a title one
// has in mind. Every press is saved at once and put back when that failed. The TV and the phone share it.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api} from './api';
import {personNow, setPersonPref} from './personSync';
import {dealTwelve, MANY, Said, saidKey, Verdict} from './tasteTwelve';
import {showToast} from './toast';

export type Mark = 'love' | 'nope';
// what a title was before this answer: taking the answer back puts it there again
export type Answers = Map<string, {t: Said; was: Verdict | null}>;
const answers = (list: Said[]): Answers => new Map(list.map(t => [saidKey(t), {t, was: null}]));
const LOOK_MS = 300;

/** `onLost`: the page did not load (somebody new is not kept from Home by it). */
export function useTwelve(profileId: string, onLost?: () => void) {
  const [twelve, setTwelve] = useState<Said[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loves, setLoves] = useState<Answers>(new Map());
  const [nopes, setNopes] = useState<Answers>(new Map());
  const now = useRef({love: loves, nope: nopes});
  now.current = {love: loves, nope: nopes};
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
        setLoves(answers(had.liked));
        setNopes(answers(had.disliked));
        setTwelve(deck.cards);
      })
      .catch(() => (lost.current ? lost.current() : setFailed(true)));
  }, [profileId]);
  useEffect(load, [load]);

  /** On, or off again. */
  const press = useCallback(
    async (t: Said, mark: Mark) => {
      const set = mark === 'love' ? setLoves : setNopes;
      const key = saidKey(t);
      const had = now.current[mark].get(key);
      const put = (row: {t: Said; was: Verdict | null} | undefined) =>
        set(cur => {
          const next = new Map(cur);
          if (row) next.set(key, row);
          else next.delete(key);
          return next;
        });
      put(had ? undefined : {t, was: null});
      try {
        if (!t.imdbId) {
          const rest = [...now.current.love.values()].map(x => x.t).filter(x => saidKey(x) !== key);
          await api.setTaste(profileId, had ? rest : [...rest, t]);
          return;
        }
        const r = await api.tasteAnswer(profileId, {imdbId: t.imdbId, id: t.id, title: t.title, verdict: had ? had.was : mark});
        if (!had && r.was && r.was !== mark && now.current[mark].has(key)) put({t, was: r.was});
      } catch {
        put(had);
        showToast("That wasn't saved. Try again.");
      }
    },
    [profileId],
  );

  const [asking, setAsking] = useState(false);
  const others = async () => {
    setAsking(true);
    try {
      const r = await api.tasteDeck(profileId, MANY, [...shown.current].slice(-120));
      if (r.cards.length) {
        for (const c of r.cards) shown.current.add(c.imdbId);
        setTwelve(cur => dealTwelve(cur || [], r.cards as Said[], t => now.current.love.has(saidKey(t))));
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
        .then(r => (r.results || []).filter(x => x.imdbId).slice(0, MANY), () => [])
        .then(list => live && setHits({of: q, list: list as Said[]}));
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
