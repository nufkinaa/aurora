// One search, from the words to what stands on the page (finds.ts decides what is what): a sure answer
// from what the server knows at once, a weak one held back a moment for the catalogue's, and from then
// on only added to. A sentence is also asked of the recommender.
import {useCallback, useEffect, useRef, useState} from 'react';
import {api, HeroItem, SearchAnswer, SearchPerson} from './api';
import {Finds, grown, isSentence, isSure, viewOf} from './finds';
import {useMe} from './navSection';
import {isPhone} from './formFactor';
import {registerProfileCache} from './profileScope';
import {runSearch, SettleNote} from './searchFlow';
import {showToast} from './toast';
import {tmLap, tmStart} from './telemetry'; // [analytics]
import {track} from './usage';

const typing = () => (isPhone() ? 250 : 150); // after the last letter (two thumbs are quicker than a remote)
const HOLD = 900; // a weak first answer waits this long for the catalogue's
const HOLD_SENTENCE = 3000; // …and a sentence longer: it may be a title's whole name
// A sentence left standing this long is a question. (With a remote a letter takes a second or two, and the
// recommender answers ten questions a minute.)
const think = () => (isPhone() ? 1100 : 3000);

export type Films = {title: string; items: HeroItem[]; state: 'asking' | 'there' | 'failed' | 'busy'};
export type Found = {
  // what it answers, and whether that was sent off (OK, the microphone) rather than being typed
  q: string;
  sent: boolean;
  /** …and by the microphone: asked again, it is still what somebody said. */
  voice: boolean;
  finds: Finds;
  /** Under the rest: a person known only now, "More like …". */
  tail: {title: string; items: HeroItem[]; person?: SearchPerson}[];
  films: Films | null;
  /** What to say once nothing more comes (searchFlow.ts settleNote). */
  note: SettleNote;
};
export type Phase = 'start' | 'waiting' | 'stale' | 'shown';

let askable: Promise<boolean> | null = null; // whether this server can answer a sentence
const answers = new Map<string, HeroItem[]>(); // sentence → films, for this visit
registerProfileCache('useSearch', () => {
  askable = null;
  answers.clear();
});
export const canAsk = () =>
  (askable ??= api.aiStatus().then(
    s => !!s.enabled,
    () => {
      askable = null; // (no answer is not a no: asked again)
      return false;
    },
  ));

const some = (f: Finds) => !!f.lead || f.theirs.length + f.list.length > 0;

export function useSearch(profileId: string) {
  const [q, setQ] = useState('');
  const [phase, setPhase] = useState<Phase>('start');
  const [found, setFound] = useState<Found | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const child = useMe(profileId)?.kids?.maxAge != null;
  const asks = useRef(!child);
  asks.current = !child;
  const seq = useRef(0);
  const last = useRef(''); // the words that are being answered, or have been
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const line = useRef<AbortController | null>(null); // (an ask for the catalogue holds one of the few places a device has, for seconds)
  const stop = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    line.current?.abort();
  };
  const after = (fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms));
  };

  // Everything here was asked as this person.
  useEffect(() => {
    let live = true;
    setQ('');
    setPhase('start');
    setFound(null);
    setRecent([]);
    last.current = '';
    api.recentSearches(profileId).then(r => live && setRecent(r.items || []), () => {});
    return () => {
      live = false;
      seq.current++;
      stop();
    };
  }, [profileId]);

  const remember = useCallback(
    (text: string) => {
      if (text.trim().length > 1) api.addRecentSearch(profileId, text.trim()).then(r => setRecent(r.items || []), () => {});
    },
    [profileId],
  );
  const now = useRef(recent);
  now.current = recent;
  /** One of them, or all. */
  const forget = useCallback(
    (one?: string) => {
      const was = now.current;
      setRecent(r => (one ? r.filter(x => x !== one) : []));
      api.removeRecentSearch(profileId, one).catch(() => {
        // (still remembered, on every device: they go back to their place)
        setRecent(r => [...r.filter(x => !was.includes(x)), ...was.filter(x => !one || x === one || r.includes(x))]);
        showToast(one ? "Couldn't remove it. Try again." : "Couldn't clear it. Try again.");
      });
    },
    [profileId],
  );

  const search = useCallback(
    async (text: string, live: () => boolean, sent: boolean, voice: boolean, server: (o: {wait: boolean; pin: string | null}) => Promise<SearchAnswer>) => {
      let name = text;
      let first: SearchAnswer | null = null;
      let finds: Finds | null = null;
      let late: ReturnType<typeof grown>['late'] = null;
      let asked: Promise<boolean> | null = null;
      let ask = false; // the sentence is a question, once there is a page to answer it on
      const stands = Date.now() + (sent ? 0 : think());
      const add = (more: Partial<Found>) => setFound(f => f && {...f, ...more});
      let question: Promise<HeroItem[]> | null = null;
      const put = () =>
        (question ??= api.aiRecommend(text, 50, 'any', 'any').then(r => {
          answers.set(text, r.items || []);
          return r.items || [];
        }));

      const films = async () => {
        if (!asks.current || !(await canAsk()) || !live()) return false;
        const title = /\b(show|shows|series|tv)\b/i.test(text) ? 'Shows like that' : 'Movies like that';
        const say = (state: Films['state'], items: HeroItem[] = []) => live() && add({films: {title, items, state}});
        try {
          let items = answers.get(text);
          if (!items) {
            say('asking');
            const rest = stands - Date.now();
            if (rest > 0) await new Promise<void>(ok => setTimeout(() => ok(), rest));
            if (!live()) return false;
            items = await put();
          }
          if (items.length) say('there', items);
          else if (live()) add({films: null});
          return items.length > 0;
        } catch (e) {
          if (finds?.lead && live()) add({films: null}); // (something stands there already)
          else say(/minute/.test((e as Error).message || '') ? 'busy' : 'failed');
          return true;
        }
      };
      const askFilms = () => (asked ??= films());

      const show = () => {
        if (finds || !first || !live()) return;
        finds = viewOf(first, isSentence(text, first));
        setFound({q: name, sent, voice, finds, tail: [], films: null, note: null});
        setPhase('shown');
        if (sent && some(finds)) remember(name); // (they may be gone again before it settles)
        if (ask) askFilms();
      };

      tmStart('search'); // [analytics] asked → shown (the time only; never the text)
      const done = await runSearch<SearchAnswer>({
        ask: server,
        paint: (r, step) => {
          tmLap('search_results', 'search', step === 'local' ? 'library' : 'catalogue'); // [analytics]
          if (voice && r.q && r.q !== name) setQ((name = r.q));
          if (step === 'local') {
            first = r;
            track('feat', {f: 'search', hits: r.results.filter(i => i.source !== 'stream').length}); // how often, never what
            const sentence = isSentence(text, r);
            if (isSure(r) || !r.pending) show();
            else if (sentence || r.results.length) after(show, sentence ? HOLD_SENTENCE : HOLD);
            if (sentence) {
              // (sent off, it is asked in any case: the films come while the catalogue still looks for a title that is called that)
              if (sent && asks.current && !answers.has(text)) canAsk().then(yes => (yes && live() ? put() : null)).catch(() => {});
              after(
                () => {
                  ask = true;
                  if (finds) askFilms();
                },
                answers.has(text) ? 0 : stands - Date.now(),
              );
            }
          } else if (finds) {
            const {late: who, ...next} = grown(finds, viewOf(r, isSentence(text, r)));
            late = who || late;
            finds = next;
            add({finds});
          } else {
            first = r;
            show();
          }
        },
        busy: () => {},
        live,
        committed: sent,
        q: text,
      });
      if (!done || !live()) return;
      stop();
      const r = done.answer;
      if (!r) {
        setFound({q: name, sent, voice, finds: viewOf({}), tail: [], films: null, note: 'offline'});
        return setPhase('shown');
      }
      if (!finds) {
        first = r;
        show();
      }
      const who = (late as ReturnType<typeof grown>['late']) || (r.person && !r.person.first && r.person.items?.length ? {person: r.person, items: r.person.items} : null);
      const tail = [
        ...(who ? [{title: who.person.name, items: who.items as HeroItem[], person: who.person as SearchPerson}] : []),
        ...(r.related?.length && r.relatedKind !== 'person' ? [{title: r.relatedLabel || 'More like that', items: r.related as HeroItem[]}] : []),
      ];
      const any = some(finds || viewOf(r)) || tail.length > 0;
      add({tail});
      // (the last word waits for the films, when they were asked for)
      const answered = isSentence(text, r) || (!any && sent && text.length > 2) ? await askFilms() : false;
      // (what came was only noise around a sentence: that is nothing, too)
      if (live()) add({note: any ? (done.failed ? 'partial' : null) : answered ? null : done.note || 'none'});
    },
    [remember],
  );

  /** `sent`: not a letter on the way to more (OK, a line of the page, the microphone). */
  const type = useCallback(
    (text: string, {sent = false, voice = false}: {sent?: boolean; voice?: boolean} = {}) => {
      setQ(text);
      const words = text.trim().slice(0, voice ? 200 : 80); // (as much as the server hears)
      // (a space before the next word; in a sentence, the wait for the question to be whole begins again)
      if (!sent && words && words === last.current && words.split(/\s+/).length < 4) return;
      last.current = words;
      stop();
      const my = ++seq.current;
      if (!words) {
        setFound(null);
        return setPhase('start');
      }
      setPhase(p => (p === 'shown' || p === 'stale' ? 'stale' : 'waiting'));
      const {signal} = (line.current = new AbortController());
      const ask = (o: object) => api.searchAll(words, {...o, commit: sent, voice, profileId, signal});
      // (asked with every letter, so that the answer is there when no other follows)
      const ahead = sent ? null : ask({ahead: true});
      ahead?.catch(() => {});
      after(() => search(words, () => my === seq.current, sent, voice, o => (!o.wait && ahead) || ask(o)), sent ? 0 : typing());
    },
    [search, profileId],
  );

  return {q, setQ, phase, found, recent, type, remember, forget};
}
