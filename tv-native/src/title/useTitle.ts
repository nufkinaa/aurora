// What a title's page knows, and how it keeps up: the copy that is here, the catalogue's half, how far this
// person is, and what is on its way.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {api, DiscoverMeta, forgetMemo, HeroItem, Item, MarkEntry, MyDownload, ProfileState, Progress, Stream} from '../api';
import {adminWord} from '../authFlow';
import {libMatch, resolveImdb, SLOW_READ_MS} from '../detailLogic';
import {shareOf, whenWords} from '../downloadsPage';
import {imdbOf} from '../leadWords';
import {useMe} from '../navSection';
import {isOpen, onMessage} from '../realtime';
import type {ReleaseStatus} from '../releaseWords';
import {showToast} from '../toast';
import {buildTitle, Ep, isWatched, markOf, progressOf, Title, watchId} from './data';
import {alive, bestOf, isLive} from './get';

export const FAILED = "That didn't work. Try again.";
// What is here waits this long for the catalogue's half, no longer.
const LATE_MS = 700;
// A download that landed this recently may not be in the kept library list yet.
const JUST_NOW_MS = 10 * 60000;

/** Why there is no page: not for this profile, not here any more, or it did not load. */
export type Gone = {why: 'closed' | 'missing' | 'failed'; message: string};
type Refused = Error & {status?: number; passwordResetRequired?: boolean};
const goneOf = (e: Refused): Gone => ({why: e.status === 403 && !e.passwordResetRequired ? 'closed' : e.status === 404 ? 'missing' : 'failed', message: e.message});
// Where each place was before it was marked as watched here: marked back, it is there again.
const before = new Map<string, Progress>();
const MARKS_AT_ONCE = 250; // (one request takes at most this many)

const libraryIdOf = (c: HeroItem): string | null =>
  c.source === 'stream' ? c.inLibrary || (c.away && c.showId) || null : /^(tt\d|torrent\||stream\|)/.test(String(c.id)) || !c.id ? c.inLibrary || null : c.id;

const findHere = async (kind: 'movie' | 'show', name: string, year: number | null | undefined, imdbId: string | null, fresh = false) => {
  const pool = await api.shelf(kind, fresh);
  return (imdbId && pool.find(i => i.imdbId === imdbId)) || libMatch(pool, name, year) || null;
};

/** `onEnded`: one on its way landed or came to nothing (`meanwhile`: while nobody saw the page). */
export function useTitle(card: HeroItem, profileId: string, live: boolean, onEnded: (job: MyDownload, meanwhile?: boolean) => void) {
  const [lib, setLib] = useState<Item | null>(null);
  const [known, setKnown] = useState(false); // whether it is here has been answered
  const [meta, setMeta] = useState<DiscoverMeta | null>(null);
  const [asked, setAsked] = useState(false); // the catalogue has answered, or never will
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
      try {
        if (id) item = await api.item(id, profileId);
        else {
          const hit = await findHere(of, c.title, c.year, imdb);
          if (hit) item = await api.item(hit.id, profileId);
        }
      } catch (e) {
        // (a copy that has gone: the title's page stays, as one that is not here)
        const err = e as Refused;
        if (on && !err.status) setCut(true);
        if (id && (err.status !== 404 || !imdb)) {
          if (on) setGone(goneOf(err));
          return;
        }
      }
      if (!on) return;
      setLib(item);
      setKnown(true);
      const which = imdb || item?.imdbId || (await resolveImdb(item?.type === 'show' ? 'show' : of, item?.title || c.title, item?.year || c.year));
      if (!on) return;
      setImdbId(which);
      if (!which) setAsked(true);
    })();
    const slow = setTimeout(() => on && setLate(true), LATE_MS);
    return () => {
      on = false;
      clearTimeout(slow);
    };
  }, [profileId, tries]);

  // ---- the catalogue's half ----------------------------------------------------------------------------------
  useEffect(() => {
    if (!imdbId) return;
    let on = true;
    api.discoverMeta(kind === 'show' ? 'series' : 'movie', imdbId).then(
      m => {
        if (!on) return;
        setMeta(m);
        setAsked(true);
      },
      (e: Refused) => {
        if (!on) return;
        if (goneOf(e).why === 'closed') setGone(goneOf(e));
        if (!e.status) setCut(true);
        setAsked(true);
      },
    );
    return () => {
      on = false;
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
        const here = id || was.lib?.id || (await findHere(was.isShow ? 'show' : 'movie', was.name, was.year, was.imdbId, true))?.id;
        if (here) setLib(await api.item(here, profileId, true));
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
  const readState = useCallback(
    () =>
      api.state(profileId).then(
        s => {
          setState(s);
          setStateKnown(true);
        },
        (e: Refused) => {
          if (!e?.status) setCut(true);
          setStateKnown(true);
        },
      ),
    [profileId],
  );
  const none = !stateKnown;
  useEffect(() => {
    if (live) readState().then(() => setSure(true));
    else if (none) readState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, readState, tries]);

  // ---- what is on its way --------------------------------------------------------------------------------------
  const [jobs, setJobs] = useState<MyDownload[]>([]);
  const [jobsKnown, setJobsKnown] = useState(false);
  const [admin, setAdmin] = useState(adminWord());
  const jobsNow = useRef(jobs);
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const keep = useCallback((next: MyDownload[]) => {
    const was = jobsNow.current;
    // (the server says how far every second: only what the page can show draws it again)
    const same = was.length === next.length && next.every((j, i) => j.id === was[i].id && whenWords(j) === whenWords(was[i]) && Math.abs((shareOf(j) || 0) - (shareOf(was[i]) || 0)) < 0.005);
    jobsNow.current = next;
    if (!same) setJobs(next);
  }, []);
  const addJob = useCallback((j: MyDownload) => keep([...jobsNow.current.filter(x => x.id !== j.id), {...j, mine: true}]), [keep]);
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
        if (isLive(j)) return keep([...jobsNow.current.filter(x => x.id !== j.id), {...was, ...j, mine: j.mine ?? was?.mine}]);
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
  }, [live, imdbId, profileId, keep, rereadSoon]);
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
    const list = eps.filter(ep => isWatched(t, state, ep) !== on);
    const keyOf = (ep: Ep | null) => `${profileId}|${watchId(t, ep)}`;
    for (const ep of on ? list : []) {
      const p = progressOf(t, state, ep);
      if (p && !p.finished) before.set(keyOf(ep), p);
    }
    const as = (v: boolean) => list.map(ep => markOf(t, ep, v, v ? null : before.get(keyOf(ep))));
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
    /** Where they are was asked since the page came on: a press on Play acts on it. */
    sure,
    /** Everything the page needs to say the right thing. */
    ready: known && stateKnown && torrentsOff !== null && (asked || (late && !!lib)),
    jobsKnown: jobsKnown || !imdbId,
    retry: useCallback(() => {
      setGone(null);
      setCut(false);
      if (!meta) setAsked(false);
      setTries(n => n + 1);
    }, [meta]),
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
