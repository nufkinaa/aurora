// Home's answer and how it gets on screen: the box's copy in the first frame, the server's merged in
// without moving what the viewer looks at (homeMerge.ts), read again when something changed.
import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {api, audienceOf, getBaseUrl, historyGeneration, Home, HeroItem, HomeRow, keptHomeText} from './api';
import {noteShown, onHouseholdChanged} from './householdLive';
import {locksFor, Look, mergeHome, Mode, sameItem, visibleMoves} from './homeMerge';
import {syncHomeScreen} from './homeScreen';
import {markLaunch, paintable, Primed, primedSnapshot, saveSnapshot, snapshotHome, whenSnapshot} from './homeSnapshot';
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

// The box's copy, when it may be painted: this profile's, this server's, at most a day old, and
// filtered for the audience the profile has now.
type Snap = {home: Home; audience: string; at: number};
function snapshotFor(profileId: string, got: Primed | undefined): Snap | null {
  const rec = paintable(profileId, got);
  const home = rec && snapshotHome<Home>(rec);
  return home ? {home, audience: rec.audience, at: rec.at} : null;
}

const without = (h: Home, id: string): Home => ({
  ...h,
  rows: h.rows.map(r => (r.id === CONTINUE ? {...r, items: r.items.filter(i => i.id !== id)} : r)),
});
const withBack = (h: Home, item: HeroItem, at: number): Home => ({
  ...h,
  rows: h.rows.map(r => {
    if (r.id !== CONTINUE || r.items.some(i => i.id === item.id)) return r;
    const items = r.items.slice();
    items.splice(Math.max(0, Math.min(at, items.length)), 0, item);
    return {...r, items};
  }),
});

/** The new answer over what is shown (homeMerge.ts), with two rules of this page's own. The suggestions are the
 *  answer's: which one is on show, and for how long, is useSuggestion.ts's to say. And Continue Watching, when it
 *  is new (somebody has begun the first thing there is to go on with), stands first; not over a shelf that
 *  somebody is on: then it `waits` until they are not, or until Home is left. (`still`: they have only just
 *  come back to that shelf and pressed nothing: it comes in, and the page keeps the shelf in its place.) */
export function mergeAnswer(prev: Home, fresh: Home, mode: Mode, seen: Look & {still?: boolean}): {home: Home; pending: boolean; waits?: boolean; held: number} {
  const going = (h: Home) => h.rows.find(r => r.id === CONTINUE && r.items.length);
  const had = !!going(prev);
  const hero = prev.hero.length === fresh.hero.length && prev.hero.every((x, i) => sameItem(x, fresh.hero[i])) ? prev.hero : fresh.hero;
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
      } else if (liveRef.current && !waits.idle) {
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

  const savedText = useRef<string | null>(null);
  const take = useCallback(
    (h: Home) => {
      fresh.current = h;
      asOf.current = readGen.current;
      const aud = audienceOf(profileId) || null;
      const prev = dataRef.current;
      const firstAnswer = !savedText.current;
      if (!prev || (shownAud.current && aud && aud !== shownAud.current)) {
        // Nothing on screen yet, or it was filtered for someone else (children mode went on): whole.
        if (prev) console.log(`[home] shown for ${shownAud.current}, answered for ${aud}: taken whole`);
        pending.current = false;
        put(h);
      } else apply('quiet');
      shownAud.current = aud;
      if (firstAnswer) markLaunch('fresh', `merged=${prev ? 'yes' : 'no'} pending=${pending.current ? 'yes' : 'no'}`);
      const text = keptHomeText(profileId, h);
      const server = getBaseUrl();
      if (text && server && text !== savedText.current) {
        savedText.current = text;
        const rec = {v: 1 as const, at: Date.now(), server, profileId, audience: aud || 'all', chars: text.length, text};
        setTimeout(() => saveSnapshot(rec), 4000); // (never in the launch's busiest moment)
      }
    },
    [apply, profileId, put],
  );

  // ---- reading ------------------------------------------------------------------------------------------
  const readAt = useRef(0);
  const again = useCallback(() => {
    readAt.current = 0;
    if (liveRef.current) setTick(n => n + 1);
  }, []);
  useEffect(() => {
    if (!live) return;
    if (dataRef.current && Date.now() - readAt.current < FRESH_MS && readGen.current === historyGeneration()) return;
    let on = true;
    readAt.current = Date.now();
    readGen.current = historyGeneration();
    api
      .home(profileId)
      .then(h => {
        if (!on) return;
        take(h);
        noteShown(h.rows.find(r => r.id === 'household')?.items as never); // no toast for what the row shows
        syncHomeScreen(h.rows, profileId);
      })
      .catch(e => on && !dataRef.current && setError(String(e?.message || e)));
    return () => {
      on = false;
    };
  }, [profileId, live, tick, take]);
  useEffect(() => {
    setHomeOnScreen(live);
    return () => setHomeOnScreen(false);
  }, [live]);
  useEffect(() => {
    const offs = [onMessage('library_updated', again), onHouseholdChanged(again)];
    return () => offs.forEach(off => off());
  }, [again]);

  const begun = useCallback(
    (item: HeroItem) => {
      if (fresh.current) fresh.current = withBegun(fresh.current, item);
      if (dataRef.current) put(withBegun(dataRef.current, item));
    },
    [put],
  );

  /** The launcher's rows follow what was watched or removed here. */
  const tellLauncher = useCallback(() => {
    api
      .home(profileId)
      .then(h => syncHomeScreen(h.rows, profileId))
      .catch(() => {});
  }, [profileId]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => {
      if (st === 'active') again(); // somebody may have watched on a phone meanwhile
      else if (pending.current) apply('away');
      if (st === 'background') tellLauncher(); // (waits for the player's last save, api.ts readHome)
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
      const at = dataRef.current.rows.find(r => r.id === CONTINUE)?.items.findIndex(i => i.id === item.id) ?? 0;
      const putBack = () => {
        if (fresh.current) fresh.current = withBack(fresh.current, item, at);
        if (dataRef.current) put(withBack(dataRef.current, item, at));
      };
      const p = item.progress;
      const mine = (removals.current[item.id] = (removals.current[item.id] || 0) + 1);
      const away = () => {
        if (fresh.current) fresh.current = without(fresh.current, item.id);
        if (dataRef.current) put(without(dataRef.current, item.id));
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
      const h = await api.home(profileId);
      readAt.current = Date.now();
      readGen.current = historyGeneration();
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
