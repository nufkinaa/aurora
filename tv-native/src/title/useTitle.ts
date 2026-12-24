// What a title's page knows, and how it keeps up: the copy that is here, the catalogue's half, how far this
// person is, and what is on its way.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {api, DiscoverMeta, forgetMemo, HeroItem, Item, MarkEntry, MyDownload, ProfileState, saidOf, Stream} from '../api';
import {adminWord, noAnswer} from '../authFlow';
import {libMatch, resolveImdb, SLOW_READ_MS} from '../detailLogic';
import {shareOf, whenWords} from '../downloadsPage';
import {imdbOf, libraryIdOf} from '../leadWords';
import {useMe} from '../navSection';
import {isOpen, onMessage} from '../realtime';
import type {ReleaseStatus} from '../releaseWords';
import {showToast} from '../toast';
import {buildTitle, Ep, isWatched, markOf, Title} from './data';
import {alive, bestOf, isLive} from './get';

export const FAILED = "That didn't work. Try again.";
// What is here waits this long for the catalogue's half, no longer.
const LATE_MS = 700;
// The server waits 2.5 seconds for the catalogue, answers 502, and has it a moment later: asked again after these.
const NOT_YET_MS = [1000, 4000];
// A download that landed this recently may not be in the kept library list yet.
const JUST_NOW_MS = 10 * 60000;

/** Why there is no page: not for this profile, not here any more, or it did not load. */
type Gone = {why: 'closed' | 'missing' | 'failed'; message: string};
type Refused = Error & {status?: number; passwordResetRequired?: boolean; gone?: {was: {imdbId: string | null} | null}};
const goneOf = (e: Refused): Gone => ({why: e.status === 403 && !e.passwordResetRequired ? 'closed' : e.status === 404 ? 'missing' : 'failed', message: saidOf(e)});
/** The server's word on which title a file that has gone was. */
const wasOf = (e: Refused): string | null => e.gone?.was?.imdbId || null;
const MARKS_AT_ONCE = 250; // (one request takes at most this many)

type Which = {kind: 'movie' | 'show'; name: string; year?: number | null; imdbId: string | null};
/** The copy that is here. One whose id is gone may have another beside it (a version was deleted, and the card is
 *  older than that): then that one. */
const findHere = async (id: string | null, {kind, name, year, imdbId}: Which, profileId: string, again = false): Promise<Item | null> => {
  let lost: Refused | null = null;
  if (id)
    try {
      return await api.item(id, profileId, again);
    } catch (e) {
      lost = e as Refused;
      if (lost.status !== 404) throw e;
    }
  const hit = libMatch(await api.shelf(kind, again || !!lost), name, year, imdbId || (lost && wasOf(lost)));
  if (hit && hit.id !== id) return api.item(hit.id, profileId, again);
  if (lost) throw lost;
  return null;
};

/** `onEnded`: one on its way landed or came to nothing (`meanwhile`: while nobody saw the page). */
export function useTitle(card: HeroItem, profileId: string, live: boolean, onEnded: (job: MyDownload, meanwhile?: boolean) => void) {
  const [lib, setLib] = useState<Item | null>(null);
  const [known, setKnown] = useState(false); // whether it is here has been answered
  const [meta, setMeta] = useState<DiscoverMeta | null>(null);
  const [asked, setAsked] = useState(false); // the catalogue has answered, or never will
  const [unsaid, setUnsaid] = useState(false); // it was asked, and gave no answer
  const [late, setLate] = useState(false);
  const [imdbId, setImdbId] = useState<string | null>(imdbOf(card) || (/^tt\d/.test(String(card.id)) ? card.id : null));
  const [gone, setGone] = useState<Gone | null>(null);
  const [cut, setCut] = useState(false);
  // (what was last read of them, until the server has said: `sure` is when it has)
  const [state, setState] = useState<ProfileState | null>(() => api.stateKept(profileId));
  const [stateKnown, setStateKnown] = useState(!!state);
  const [sure, setSure] = useState(false);
  const [torrentsOff, setTorrentsOff] = useState<boolean | null>(null);
  const [tries, setTries] = useState(0);
  const askAgain = useCallback(() => {
    setCut(false);
    setTries(n => n + 1);
  }, []);
  const kids = !!useMe(profileId)?.kids;
  const kind = (lib || card).type === 'show' ? 'show' : 'movie';

  // ---- the copy that is here -----------------------------------------------------------------------------
  const first = useRef({card, imdbId});
  useEffect(() => {
    let on = true;
    const {card: c, imdbId: imdb} = first.current;
    const id = libraryIdOf(c);
    const of = c.type === 'show' ? 'show' : 'movie';
    api.torrentsOff().then(off => on && setTorrentsOff(off));
    (async () => {
      let item: Item | null = null;
      let was: string | null = null;
      try {
        item = await findHere(id, {kind: of, name: c.title, year: c.year, imdbId: imdb}, profileId);
      } catch (e) {
        // (a copy that has gone: the title's page stays, as one that is not here)
        const err = e as Refused;
        if (!on) return;
        if (noAnswer(err)) {
          setCut(true);
          if (now.current.lib || !id) return; // (asked again: what the page shows stays, and not known is not "not here")
        }
        was = wasOf(err);
        if (id && (err.status !== 404 || !(imdb || was))) return setGone(goneOf(err));
      }
      if (!on) return;
      setGone(g => (g?.why === 'failed' ? null : g)); // (asked again, and it answers)
      setLib(item);
      setKnown(true);
      const which = imdb || item?.imdbId || was || (await resolveImdb(item?.type === 'show' ? 'show' : of, item?.title || c.title, item?.year || c.year));
      if (!on) return;
      setImdbId(which);
      if (!which) setAsked(true);
    })();
    return () => {
      on = false;
    };
  }, [profileId, tries]);
  useEffect(() => {
    if (asked) return;
    const slow = setTimeout(() => setLate(true), LATE_MS);
    return () => clearTimeout(slow);
  }, [asked]);

  // ---- the catalogue's half ----------------------------------------------------------------------------------
  useEffect(() => {
    if (!imdbId) return;
    let on = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const ask = (nth: number) =>
      api.discoverMeta(kind === 'show' ? 'series' : 'movie', imdbId).then(
        m => {
          if (!on) return;
          setMeta(m);
          setUnsaid(false);
          setAsked(true);
        },
        (e: Refused) => {
          if (!on) return;
          if (goneOf(e).why === 'closed') setGone(goneOf(e));
          if (!e.status) setCut(true);
          setUnsaid(e.status !== 404);
          const notYet = e.status === 502 && nth < NOT_YET_MS.length;
          if (notYet) again = setTimeout(() => ask(nth + 1), NOT_YET_MS[nth]);
          // (a film can do without; a show that is not here has no episodes yet: it waits for the first of these)
          if (!notYet || nth || kind === 'movie') setAsked(true);
        },
      );
    ask(0);
    return () => {
      on = false;
      clearTimeout(again);
    };
  }, [imdbId, kind, tries]);

  const t = useMemo(() => buildTitle(first.current.card, lib, meta, imdbId), [lib, meta, imdbId]);
  const now = useRef(t);
  now.current = t;

  // ---- asked again: something landed, was chosen, or went ----------------------------------------------------
  const reread = useCallback(
    async (id?: string) => {
      const was = now.current;
      forgetMemo('/api/item/');
      try {
        const here = await findHere(id || was.lib?.id || null, {kind: was.isShow ? 'show' : 'movie', name: was.name, year: was.year, imdbId: was.imdbId}, profileId, true);
        if (here) setLib(here);
      } catch (e) {
        if ((e as Refused).status === 404) setLib(null);
      }
    },
    [profileId],
  );
  const soonTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rereadSoon = useCallback(() => {
    if (soonTimer.current) clearTimeout(soonTimer.current);
    soonTimer.current = setTimeout(() => reread(), 700);
  }, [reread]);
  useEffect(
    () => () => {
      if (soonTimer.current) clearTimeout(soonTimer.current);
    },
    [],
  );
  // (a page that lies under another one, or on a TV that sleeps, looks when it is seen again)
  const older = useRef(false);
  useEffect(() => {
    if (live && older.current) rereadSoon();
    older.current = false;
    return onMessage('library_updated', () => (live ? rereadSoon() : void (older.current = true)));
  }, [live, rereadSoon]);

  // ---- how far this person is: read each time the page is looked at -------------------------------------------
  /** Resolves to whether it is known now: with no answer and nothing kept, a show's Play would mean its first episode. */
  const readState = useCallback(
    () =>
      api.state(profileId).then(
        s => {
          setState(s);
          setStateKnown(true);
          return true;
        },
        e => {
          if (noAnswer(e)) setCut(true);
          setStateKnown(true);
          return !noAnswer(e) || !!api.stateKept(profileId);
        },
      ),
    [profileId],
  );
  if (sure && !live) setSure(false); // (back from the player, what was read before it is one episode old)
  const none = !stateKnown;
  useEffect(() => {
    let on = true;
    if (live) readState().then(yes => on && yes && setSure(true));
    else if (none) readState();
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, readState, tries]);

  // ---- what is on its way --------------------------------------------------------------------------------------
  const [jobs, setJobs] = useState<MyDownload[]>([]);
  const [jobsKnown, setJobsKnown] = useState(false);
  const [admin, setAdmin] = useState(adminWord());
  const jobsNow = useRef(jobs);
  const jobsDrawn = useRef(jobs);
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const keep = useCallback((next: MyDownload[]) => {
    const was = jobsDrawn.current;
    // (the server says how far every second: only what is seen to be another than what stands there draws it again)
    const same = was.length === next.length && next.every((j, i) => j.id === was[i].id && whenWords(j) === whenWords(was[i]) && Math.abs((shareOf(j) || 0) - (shareOf(was[i]) || 0)) < 0.005);
    jobsNow.current = next;
    if (same) return;
    jobsDrawn.current = next;
    setJobs(next);
  }, []);
  // (each keeps its place: with two on their way, moved to the end every second, the page was drawn every time)
  const put = useCallback((j: MyDownload) => keep(jobsNow.current.some(x => x.id === j.id) ? jobsNow.current.map(x => (x.id === j.id ? j : x)) : [...jobsNow.current, j]), [keep]);
  const addJob = useCallback((j: MyDownload) => put({...j, mine: true}), [put]);
  useEffect(() => {
    if (!live || !imdbId) return;
    let on = true;
    let readAt = 0;
    let heard = false; // (a TV that wakes may have no Wi-Fi yet: its first answer counts, not its first question)
    const ours = (j: MyDownload) => j.imdbId === imdbId && !j.replaces;
    const read = async () => {
      readAt = Date.now();
      const list = await api.myDownloads(profileId).catch(() => null);
      if (!on) return;
      setJobsKnown(true);
      if (!list) return;
      const fresh = !heard;
      heard = true;
      const mine = list.filter(ours);
      const running = mine.filter(isLive);
      const left = jobsNow.current.filter(j => !running.some(x => x.id === j.id));
      left.forEach(j => ended.current(mine.find(x => x.id === j.id) || {...j, status: 'canceled'}, fresh)); // (the socket missed it)
      if (left.length || (fresh && mine.some(j => j.status === 'done' && Date.now() - new Date(j.doneAt || 0).getTime() < JUST_NOW_MS))) rereadSoon();
      keep(running);
    };
    read();
    const timer = setInterval(() => {
      if (jobsNow.current.length && (!isOpen() || Date.now() - readAt >= SLOW_READ_MS)) read();
    }, 4000);
    const off = [
      onMessage('download_update', d => {
        const j = d.job as MyDownload | undefined;
        if (!j || !ours(j)) return;
        const was = jobsNow.current.find(x => x.id === j.id);
        if (isLive(j)) return put({...was, ...j, mine: j.mine ?? was?.mine});
        keep(jobsNow.current.filter(x => x.id !== j.id));
        if (j.status === 'done') rereadSoon();
        if (was) ended.current(j);
      }),
      onMessage('download_removed', d => keep(jobsNow.current.filter(j => j.id !== String(d.id)))),
      onMessage('welcome', read), // (whatever the socket missed while it was down)
    ];
    return () => {
      on = false;
      clearInterval(timer);
      off.forEach(f => f());
    };
  }, [live, imdbId, profileId, keep, put, rereadSoon]);
  const waitsForYes = jobs.some(j => j.status === 'pending');
  useEffect(() => {
    if (waitsForYes) api.serverInfo().then(i => setAdmin(adminWord(i.adminName)), () => {});
  }, [waitsForYes]);

  // ---- watched on another device while the page stands open (a word said while this one had no line was not heard) ----
  useEffect(() => {
    if (!live) return;
    const off = [onMessage('home_moved', d => void (String(d.profile || '') === profileId && readState())), onMessage('welcome', readState)];
    return () => off.forEach(f => f());
  }, [live, profileId, readState]);

  // ---- marked by hand ------------------------------------------------------------------------------------------
  const send = async (entries: MarkEntry[], then: () => void) => {
    try {
      for (let i = 0; i < entries.length; i += MARKS_AT_ONCE) await api.markWatched(profileId, entries.slice(i, i + MARKS_AT_ONCE));
      if (entries.length) then();
    } catch {
      showToast(FAILED);
    }
    readState();
  };
  const mark = (eps: (Ep | null)[], on: boolean, said = on ? 'Marked as watched' : 'Marked as not watched') => {
    // (taken back, each is where it was: the server keeps that with the mark, and drops both once it is watched)
    const list = eps.filter(ep => isWatched(t, state, ep) !== on);
    const as = (v: boolean) => list.map(ep => markOf(t, ep, v));
    return send(as(on), () => showToast(said, 5200, {label: 'Undo', onPress: () => send(as(!on), () => {})}));
  };

  return {
    t,
    state,
    jobs,
    admin,
    gone,
    /** The server did not answer: what is missing may only be late. */
    cut,
    kids,
    torrentsOff: torrentsOff === true,
    /** Something that is not here can be fetched (Children mode has no downloads). */
    canGet: torrentsOff !== true && !!imdbId && !kids,
    /** The catalogue has said its half, or never will. */
    whole: asked,
    /** It did not answer: what it would have said is not known. */
    unsaid: asked && unsaid,
    /** Where they are was asked since the page came on: a press on Play acts on it. */
    sure,
    /** Everything the page needs to say the right thing. */
    ready: known && stateKnown && torrentsOff !== null && (asked || (late && !!lib)),
    jobsKnown: jobsKnown || !imdbId,
    /** Everything is asked again; what the page shows stays until there is an answer. */
    askAgain,
    /** The same, from the beginning. */
    retry: useCallback(() => {
      askAgain();
      setGone(null);
      if (!meta) setAsked(false);
    }, [askAgain, meta]),
    reread,
    readState,
    addJob,
    mark,
  };
}

export type Found = {streams: Stream[]; best: Stream | null; release: ReleaseStatus | null; failed?: boolean};
/** What is out there for the film or one episode (api.ts keeps the answer a minute and a half). */
export const look = (t: Title, ep: Ep | null): Promise<Found> =>
  api.torrentSources({type: t.isShow ? 'series' : 'movie', title: t.imdbId!, year: t.year, season: ep?.season, episode: ep?.episode}).then(
    r => {
      const streams = alive(r.streams || []);
      return {streams, best: bestOf(streams), release: r.release || null};
    },
    () => ({streams: [], best: null, release: null, failed: true}),
  );
/** The same for a panel: null until the answer is there (`ask`: whether there is anything to ask). */
export function useFound(t: Title, ep: Ep | null, ask: boolean): Found | null {
  const [found, setFound] = useState<Found | null>(null);
  useEffect(() => {
    if (!ask) return;
    let on = true;
    look(t, ep).then(r => on && setFound(r));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return found;
}
