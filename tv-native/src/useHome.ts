// Home's answer and how it gets on screen: the box's copy in the first frame, the server's merged in
// without moving what the viewer looks at (homeMerge.ts), read again when something changed.
import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {api, audienceOf, getActiveProfile, getBaseUrl, historyGeneration, Home, HeroItem, HomeRow, keptHome} from './api';
import {noteShown, onHouseholdChanged} from './householdLive';
import {itemKey, locksFor, Look, mergeHome, Mode, sameItem, visibleMoves} from './homeMerge';
import {syncHomeScreen} from './homeScreen';
import {keepSnapshot, markLaunch, paintable, Primed, primedSnapshot, saveDue, snapshotHome, whenSnapshot} from './homeSnapshot';
import {onMessage, setHomeOnScreen} from './realtime';
import {whenSettled} from './settle';
import {showToast} from './toast';
import {CONTINUE} from './turns';

// No press for this long with the new answer only partly on screen: the shelves on screen take it.
const IDLE_APPLY_MS = 5000;
// After focus lands somewhere new, once the slide has ended: the shelves that left the screen take it.
const VIEW_SETTLE_MS = 700;
// Home shown again this soon after a read, with nothing played since: not read again.
const FRESH_MS = 15000;
// A question this old when the line comes back was asked of a line that was gone.
const HANGS_MS = 3000;
// The copy for the next start says when its answer last held; written again for that alone this seldom.
const HOLDS_MS = 3600 * 1000;

// The box's copy, when it may be painted: this profile's, this server's, at most a day old, and
// filtered for the audience the profile has now.
type Snap = {home: Home; audience: string; at: number};
function snapshotFor(profileId: string, got: Primed | undefined): Snap | null {
  const rec = paintable(profileId, got);
  const home = rec && snapshotHome(rec);
  return home ? {home, audience: rec.audience, at: rec.at} : null;
}

/** `h` without some cards; the same object when it has none of them. A shelf that has none left goes with them:
 *  one that is shown empty stays empty (homeMerge.ts), whatever the server has for it later. */
const without = (h: Home, goes: (i: HeroItem, rowId: string) => boolean): Home => {
  const out = (r: HomeRow) => (i: HeroItem) => goes(i, r.id);
  if (!h.rows.some(r => r.items.some(out(r)))) return h;
  return {...h, rows: h.rows.map(r => (r.items.some(out(r)) ? {...r, items: r.items.filter(i => !out(r)(i))} : r)).filter(r => r.items.length)};
};
/** The card is back where it was: `at` in its shelf, and that shelf the `nth`, as `head` says, if it went too. */
const withBack = (h: Home, item: HeroItem, at: number, head: HomeRow, nth: number): Home => {
  const rows = h.rows.slice();
  let n = rows.findIndex(r => r.id === head.id);
  if (n < 0) rows.splice((n = Math.min(nth, rows.length)), 0, {...head, items: []});
  if (rows[n].items.some(i => i.id === item.id)) return h;
  const items = rows[n].items.slice();
  items.splice(at, 0, item);
  rows[n] = {...rows[n], items};
  return {...h, rows};
};

/** The picks of a new answer, those that did not change as the same objects (and `was` itself, when none did). */
function picksLike(was: HeroItem[], picks: HeroItem[]): HeroItem[] {
  const old = new Map(was.map(i => [itemKey(i), i] as [string, HeroItem]));
  const hero = picks.map(i => {
    const o = old.get(itemKey(i));
    return o && sameItem(o, i) ? o : i;
  });
  return hero.length === was.length && hero.every((i, n) => i === was[n]) ? was : hero;
}

/** The new answer over what is shown (homeMerge.ts), with two rules of this page's own. The suggestions are the
 *  answer's: which one is on show, and for how long, is useSuggestion.ts's to say. And Continue Watching, when it
 *  is new (somebody has begun the first thing there is to go on with), stands first; not over a shelf that
 *  somebody is on: then it `waits` until they are not, or until Home is left. (`still`: they have only just
 *  come back to that shelf and pressed nothing: it comes in, and the page keeps the shelf in its place.) */
export function mergeAnswer(prev: Home, fresh: Home, mode: Mode, seen: Look & {still?: boolean}): {home: Home; pending: boolean; waits?: boolean; held: number} {
  const going = (h: Home) => h.rows.find(r => r.id === CONTINUE && r.items.length);
  const had = !!going(prev);
  const hero = picksLike(prev.hero, fresh.hero);
  const shown = hero === prev.hero && (had || !prev.rows.some(r => r.id === CONTINUE)) ? prev : {...prev, hero, rows: prev.rows.filter(r => had || r.id !== CONTINUE)};
  const m = mergeHome(shown, {...fresh, hero}, locksFor(mode, seen, shown.rows));
  const home = m.home || fresh;
  const mine = going(home);
  if (had || !mine) return {home, pending: m.pending, held: m.held};
  const rest = home.rows.filter(r => r !== mine);
  if (seen.focus ? mode === 'away' || seen.still : seen.heroVisible !== false) return {home: {...home, rows: [mine, ...rest]}, pending: m.pending, held: m.held};
  const same = home.hero === prev.hero && rest.length === prev.rows.length && rest.every((r, i) => r === prev.rows[i]);
  return {home: same ? prev : {...home, rows: rest}, pending: mode === 'quiet' && m.pending, waits: true, held: m.held};
}
/** What was begun here a moment ago stands first in Continue Watching, before the server has said so. */
export const withBegun = (h: Home, item: HeroItem): Home => {
  const row = h.rows.find(r => r.id === CONTINUE);
  const made: HomeRow & {live: boolean} = {id: CONTINUE, title: 'Continue Watching', live: true, ...row, items: [item, ...(row?.items || []).filter(i => i.id !== item.id)]};
  return {...h, rows: [made, ...h.rows.filter(r => r !== row)]};
};

/** `look`: what the viewer can see now (homeLook.ts). */
export function useHome(profileId: string, live: boolean, look: React.RefObject<() => Look>) {
  const first = useRef<Snap | null | undefined>(undefined);
  if (first.current === undefined) first.current = snapshotFor(profileId, primedSnapshot(profileId));
  const [data, setData] = useState<Home | null>(first.current ? first.current.home : null);
  const dataRef = useRef(data);
  const [error, setError] = useState('');
  // Bumped to read again.
  const [tick, setTick] = useState(0);
  const put = useCallback((h: Home) => {
    dataRef.current = h;
    setData(h);
  }, []);

  // The newest answer, and whether part of it still waits for a natural moment. `shownAud`: whom what
  // is on screen was filtered for.
  const fresh = useRef<Home | null>(null);
  const pending = useRef(false);
  const shownAud = useRef<string | null>(first.current ? first.current.audience : null);
  // how much had been watched, marked or removed here (api.ts) when the last read began, and the one on screen
  const readGen = useRef(-1);
  const asOf = useRef(historyGeneration());
  const liveRef = useRef(live);
  liveRef.current = live;

  // ---- merging ----------------------------------------------------------------------------------------
  const waits = useRef<{idle?: () => void; view?: () => void}>({}).current;
  useEffect(
    () => () => {
      waits.idle?.();
      waits.view?.();
    },
    [waits],
  );
  const apply = useCallback(
    (mode: Mode) => {
      const h = fresh.current;
      const prev = dataRef.current;
      if (!h || !prev) return;
      const seen = look.current!();
      const r = mergeAnswer(prev, h, mode, seen);
      pending.current = r.pending || !!r.waits;
      const next = r.home;
      if (next !== prev) {
        // (adb logcat -s ReactNativeJS | grep "\[home\] fresh") moved = cards on screen that changed
        // place or title: 0 in "quiet", always
        console.log(`[home] fresh ${mode}: moved=${visibleMoves(prev, next, seen)} pending=${r.pending ? 'yes' : 'no'} held=${r.held}`);
        put(next);
      }
      if (!r.pending) {
        waits.idle?.();
        waits.idle = undefined;
      } else if (liveRef.current && !waits.idle && (mode !== 'idle' || next !== prev)) {
        // (an idle merge that moved nothing would move nothing five seconds later either)
        waits.idle = whenSettled(() => {
          waits.idle = undefined;
          if (liveRef.current && pending.current) apply('idle');
        }, IDLE_APPLY_MS);
      }
    },
    [look, put, waits],
  );
  /** Focus landed on another shelf. */
  const viewMoved = useCallback(() => {
    if (!pending.current || waits.view) return;
    waits.view = whenSettled(() => {
      waits.view = undefined;
      if (liveRef.current && pending.current) apply('quiet');
    }, VIEW_SETTLE_MS);
  }, [apply, waits]);
  // Nobody looks at Home: the new answer goes in but for the shelf that holds focus.
  useEffect(() => {
    if (!live && pending.current) apply('away');
  }, [live, apply]);

  const saved = useRef<{text: string | null; at: number}>({text: null, at: 0});
  /** The answer is what the next start draws. */
  const keep = useCallback(
    (h: Home) => {
      const kept = keptHome(profileId, h);
      const server = getBaseUrl();
      const at = Date.now();
      if (!kept || !server || (kept.text === saved.current.text && at - saved.current.at < HOLDS_MS)) return;
      saved.current = {text: kept.text, at};
      keepSnapshot({v: 1, at, server, profileId, audience: audienceOf(profileId) || shownAud.current || 'all', chars: kept.text.length, ...kept});
    },
    [profileId],
  );
  const take = useCallback(
    (h: Home) => {
      fresh.current = h;
      asOf.current = readGen.current;
      setError('');
      const aud = audienceOf(profileId) || shownAud.current; // (a 304 says nothing: it is the answer that was kept)
      const prev = dataRef.current;
      const firstAnswer = !saved.current.text;
      if (!prev || (shownAud.current && aud && aud !== shownAud.current)) {
        // Nothing on screen yet, or it was filtered for someone else (children mode went on): whole.
        if (prev) console.log(`[home] shown for ${shownAud.current}, answered for ${aud}: taken whole`);
        pending.current = false;
        put(h);
      } else apply('quiet');
      shownAud.current = aud;
      if (firstAnswer) markLaunch('fresh', `merged=${prev ? 'yes' : 'no'} pending=${pending.current ? 'yes' : 'no'}`);
      keep(h);
    },
    [apply, keep, profileId, put],
  );

  // ---- reading ------------------------------------------------------------------------------------------
  const readAt = useRef(0);
  const owed = useRef(0); // an answer has not come: since when (1: it failed); 0 when it is here
  const news = useRef(false); // something changed since the last one was asked for
  const again = useCallback(() => {
    news.current = true;
    readAt.current = 0;
    if (liveRef.current) setTick(n => n + 1);
  }, []);
  useEffect(() => {
    if (!live) return;
    if (dataRef.current && Date.now() - readAt.current < FRESH_MS && readGen.current === historyGeneration()) return;
    let on = true;
    let came = false;
    // (with nothing on screen yet even the answer from before the news is drawn, and asked again after)
    const anew = news.current && !!dataRef.current;
    if (anew) news.current = false;
    owed.current = readAt.current = Date.now();
    readGen.current = historyGeneration();
    api
      .home(profileId, anew)
      .then(h => {
        if (!on) return;
        owed.current = 0;
        // Something was played or taken off here while it was on its way: it may not know of that yet.
        if (readGen.current !== historyGeneration()) {
          again();
          if (dataRef.current) return;
        }
        came = true;
        take(h);
        noteShown(h.rows.find(r => r.id === 'household')?.items as never); // no toast for what the row shows
        syncHomeScreen(h.rows, profileId);
        if (news.current) again();
      })
      .catch(e => {
        if (!on) return;
        owed.current = 1;
        if (!dataRef.current) setError(String(e?.message || e));
      });
    return () => {
      on = false;
      if (!came) readAt.current = 0; // (left before it came: not read)
    };
  }, [profileId, live, tick, take, again]);
  useEffect(() => {
    setHomeOnScreen(live);
    return () => setHomeOnScreen(false);
  }, [live]);
  useEffect(() => {
    const offs = [
      onMessage('library_updated', again),
      onHouseholdChanged(which => {
        if (which && dataRef.current) {
          const goes = (i: HeroItem) => !!i.hh && which(i.hh);
          if (fresh.current) fresh.current = without(fresh.current, goes);
          put(without(dataRef.current, goes));
        }
        again();
      }),
      // (a TV that wakes asks before its Wi-Fi is back, and is refused at once or waits for minutes: once more
      // when the line is there)
      onMessage('welcome', () => owed.current && Date.now() - owed.current > HANGS_MS && again()),
    ];
    return () => offs.forEach(off => off());
  }, [again, put]);

  const begun = useCallback(
    (item: HeroItem) => {
      if (fresh.current) fresh.current = withBegun(fresh.current, item);
      if (dataRef.current) put(withBegun(dataRef.current, item));
    },
    [put],
  );

  /** The launcher's rows follow what was watched or removed here, and so does what the next start draws. */
  const tellLauncher = useCallback(() => {
    api
      .home(profileId)
      .then(h => {
        // (the profile was left meanwhile: its shelves went from the launcher with it)
        if (getActiveProfile() !== profileId) return;
        syncHomeScreen(h.rows, profileId);
        keep(h);
      })
      .catch(() => {});
  }, [keep, profileId]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => {
      if (st === 'active') again(); // somebody may have watched on a phone meanwhile
      else if (pending.current) apply('away');
      if (st === 'background') {
        saveDue();
        tellLauncher(); // (waits for the player's last save, api.ts readHome)
      }
    });
    return () => sub.remove();
  }, [again, apply, tellLauncher]);

  // The box's copy had not been read when Home mounted: drawn when it arrives, unless the server was faster.
  useEffect(() => {
    if (dataRef.current) return;
    let on = true;
    whenSnapshot(profileId).then(got => {
      const snap = on && !dataRef.current ? snapshotFor(profileId, got) : null;
      if (!snap) return;
      first.current = snap;
      shownAud.current = snap.audience;
      put(snap.home);
    });
    return () => {
      on = false;
    };
  }, [profileId, put]);
  useEffect(() => {
    if (!data) return;
    const snap = first.current;
    markLaunch('paint', snap && data === snap.home ? `src=snapshot age=${Math.round((Date.now() - snap.at) / 60000)}min` : 'src=network');
  }, [data]);

  // ---- off Continue Watching -------------------------------------------------------------------------------
  // Gone at once here, and put back when the server did not take it. The next episode of a show
  // ("up next") goes by its show: its own id has no saved place to clear.
  // `undo`: the toast can take it back (a finger reaches a toast, a remote does not).
  const removals = useRef<Record<string, number>>({}); // (taken away once more before the server had said yes to the Undo)
  const remove = useCallback(
    (item: HeroItem, undo = false) => {
      if (!item.id || !dataRef.current) return;
      const nth = dataRef.current.rows.findIndex(r => r.id === CONTINUE);
      const head = dataRef.current.rows[nth];
      const at = Math.max(0, head?.items.findIndex(i => i.id === item.id) ?? 0);
      const putBack = () => {
        if (!head) return; // (it had gone by itself while its menu was open)
        if (fresh.current) fresh.current = withBack(fresh.current, item, at, head, nth);
        if (dataRef.current) put(withBack(dataRef.current, item, at, head, nth));
      };
      const p = item.progress;
      const mine = (removals.current[item.id] = (removals.current[item.id] || 0) + 1);
      const goes = (i: HeroItem, rowId: string) => rowId === CONTINUE && i.id === item.id;
      const away = () => {
        if (fresh.current) fresh.current = without(fresh.current, goes);
        if (dataRef.current) put(without(dataRef.current, goes));
      };
      // (back under the finger at once; and once more with the server's yes, in case Home was read between)
      const takeBack = () => {
        const {progress, upNext, ...stream} = item;
        putBack();
        api
          .saveProgress(profileId, item.id, p!.position, p!.duration, item.id.startsWith('torrent|') ? stream : undefined, {undo: true, ...(p!.updatedAt ? {at: p!.updatedAt} : {})})
          .then(() => removals.current[item.id] === mine && putBack(), () => {
            away();
            showToast("Couldn't undo that");
          });
      };
      away();
      const call = item.upNext && item.showId ? api.dismissUpNext(profileId, item.showId, item.id) : api.clearProgress(profileId, item.id);
      call.then(
        () => {
          if (!undo) showToast('Removed from Continue Watching');
          else if (item.upNext) showToast('Hidden until you watch it again');
          else showToast('Removed', 5200, p && p.duration ? {label: 'Undo', onPress: takeBack} : undefined);
          readAt.current = 0;
          tellLauncher();
        },
        () => {
          showToast('That did not work. It is back in Continue Watching.');
          putBack();
        },
      );
    },
    [profileId, put, tellLauncher],
  );

  /** From nothing: the loading state, then the server's answer. */
  const retry = useCallback(() => {
    setError('');
    dataRef.current = null;
    setData(null);
    readAt.current = 0;
    setTick(n => n + 1);
  }, []);

  /** A finger pulled the page down: read now, and all of the answer is taken. False: it did not come. */
  const pull = useCallback(async () => {
    try {
      let h: Home;
      let gen: number;
      do {
        gen = historyGeneration();
        h = await api.home(profileId, true);
      } while (gen !== historyGeneration()); // (a title was taken off meanwhile: this answer may still have it)
      readAt.current = Date.now();
      readGen.current = gen;
      owed.current = 0;
      take(h);
      pending.current = false;
      put(h);
      return true;
    } catch {
      return false;
    }
  }, [profileId, take, put]);

  return {data, audience: shownAud, asOf, begun, error, retry, pull, remove, viewMoved};
}
