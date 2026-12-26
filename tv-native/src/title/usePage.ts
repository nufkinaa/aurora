// What a title's page does, whatever draws it: what Play means and what a press on it starts, getting
// what is not here and waiting for it, My List, who recommended it, and the few things its menus change.
import {useEffect, useMemo, useRef, useState} from 'react';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {again} from '../again';
import {api, Copy, LIST_ADDED, MyDownload, Stream} from '../api';
import {useApp} from '../AppContext';
import {fmtAirDate} from '../detailLogic';
import {failedWords, shareOf, whenWords} from '../downloadsPage';
import {askWithDownload} from '../homeScreen';
import {householdChanged} from '../householdLive';
import {titleKey, WORDS as HH} from '../householdRecs';
import {onMyList as readMyList, setMyList} from '../myList';
import type {RootStackParamList} from '../navigation';
import {canNavigate, navWait} from '../navLock';
import {openActions, overlayOpen} from '../overlay';
import {fallbackSources, streamPlayItem} from '../playBest';
import {dropAhead, warmStart} from '../playback/ahead';
import {isEarly} from '../releaseWords';
import {whenSettled} from '../settle';
import {titleShown} from '../telemetry';
import {showToast, showUndo, UndoOf} from '../toast';
import {prepareTrailer} from '../trailers';
import {track} from '../usage';
import {useAwake} from '../useAwake';
import {useSeen} from '../useSeen';
import {airedOf, asCard, At, copiesOf, Ep, epCode, episodesOf, fileOf, findEp, firstWord, isWatched, likedOf, Place, placeIn, playWord, progressOf, SeasonOf} from './data';
import {mostOf, standing} from './formats';
import {isGood, jobOf, waited, wishOf} from './get';
import {FAILED, look, useTitle} from './useTitle';

export const EARLY_WORDS = 'What there is now was filmed in a cinema: the picture and sound are poor. A good copy usually follows within weeks.';
// The TV was off this long, and it came in meanwhile: whoever switches it on now did not come for it.
const FORGOTTEN_MS = 3 * 3600000;
// Play turned into "Keep browsing" under the finger: a second press right after the first means nothing.
const SAME_PRESS_MS = 1200;
const LANDED_MS = 60000;
type Wait = {at: At | null; id: string; since: number; landed?: boolean; restart?: boolean};

/** A title's page, as its panels and shelves use it. */
export type TitlePage = ReturnType<typeof useTitle> & {
  profileId: string;
  place: Place;
  /** The season its episodes show. */
  season: SeasonOf | null;
  /** Plays it, or gets it first. */
  play: (ep: Ep | null, restart?: boolean) => void;
  playFile: (id: string, ep: Ep | null, restart?: boolean) => void;
  /** This copy is the one from now on, on every device: Play goes to it. */
  choose: (ep: Ep | null, copy: Copy) => Promise<void>;
  /** Straight from those who share it, keeping nothing. */
  stream: (ep: Ep | null, s: Stream, all: Stream[]) => void;
  /** The same with the one that fits best; with none, every file there is. */
  straight: (ep: Ep | null) => void;
  /** Asks the server for this copy. */
  fetch: (ep: Ep | null, s: Stream) => void;
  /** Has the server get the one that fits best, and nothing starts or waits because of it. */
  bring: (ep: Ep | null) => void;
  /** Somebody recommended it to this person: takes it off their list. */
  notForMe: (() => void) | null;
  /** Takes that back. */
  undo: UndoOf | null;
  /** What they said of it, and saying it (0 takes it back). */
  liked: ReturnType<typeof likedOf>;
  rate: ((stars: number) => Promise<boolean>) | null;
};
/** What the screen brings: its list of copies, and how a panel follows on another one. */
type Doors = {
  versions: (page: TitlePage, ep: Ep | null, all?: boolean) => void;
  then?: (go: () => void) => void;
  onWait?: () => void;
  /** the button leaves out the time still to go */
  brief?: boolean;
  /** Play is in focus: the film's first bytes may be asked for ahead */
  onPlay?: () => boolean;
  /** a page of what is on this phone: that copy plays, unless another one was chosen on it */
  own?: {has: (ep: Ep | null) => boolean; play: (ep: Ep | null, restart?: boolean) => void};
};

// (with no answer the button said it is not on the list, for as long as the page stood there)
const onMyList: typeof readMyList = (who, i) => again(() => readMyList(who, i));

export function usePage(
  {item: card, save, versions}: RootStackParamList['Detail'],
  navigation: NativeStackNavigationProp<RootStackParamList, 'Detail'>,
  onTop: boolean,
  doors: Doors,
) {
  const live = useAwake(onTop);
  const {brief} = doors;
  const {profileId: who} = useApp();
  const profileId = who || '';
  const [wait, setWait] = useState<Wait | null>(null);
  const waitNow = useRef(wait);
  waitNow.current = wait;

  const away = useRef(0); // how long nobody saw the page, before now
  useEffect(() => {
    if (live) return;
    const since = Date.now();
    return () => void (away.current = Date.now() - since);
  }, [live]);
  const onEnded = (j: MyDownload, meanwhile?: boolean) => {
    const w = waitNow.current;
    if (w?.id !== j.id) return;
    if (j.status === 'done') return setWait(meanwhile && away.current > FORGOTTEN_MS ? null : {...w, landed: true});
    setWait(null);
    if (j.status === 'declined') showToast(failedWords(j, know.admin));
    if (j.status !== 'error') return;
    if (!live || overlayOpen()) return showToast("That one didn't come through");
    const pick = () => doors.versions(now.current, findEp(now.current.t, w.at));
    openActions({title: "That one didn't come through", items: [{uiId: 'detail.sources', label: 'Pick another', onPress: () => (doors.then ? doors.then(pick) : pick())}]});
  };
  const know = useTitle(card, profileId, live, onEnded);
  const {t, state, jobs, ready, canGet} = know;
  const seen = useSeen(live);

  // ---- where this person is ----------------------------------------------------------------------------------
  // (the episode its card named, until it has been seen)
  const at = card.type === 'show' && card.season != null && card.episode != null ? {season: card.season, episode: card.episode} : null;
  const named = findEp(t, at);
  const asked = named && !isWatched(t, state, named) ? named : null;
  const place = useMemo(() => placeIn(t, state, asked), [t, state, asked]);
  const [picked, setPicked] = useState<number | null>(null);
  const season = t.seasons.find(s => s.number === (picked ?? place.ep?.season)) || t.seasons[0] || null;
  const file = fileOf(t, place.ep);
  // What Play means is settled, and whether one is on its way. (A film that is here is itself: the player finds the place.)
  const settled = (ep: Ep | null) => (!t.isShow && !!t.lib) || (ready && know.sure && (!!fileOf(t, ep) || know.jobsKnown));
  const sure = settled(place.ep);

  // ---- playing, or getting it first ----------------------------------------------------------------------------
  const [asking, setAsking] = useState(false);
  const [eager, setEager] = useState(!!save); // Play was pressed before the page knew what it means
  const busy = useRef(false);
  const ask = (on: boolean) => {
    busy.current = on;
    setAsking(on);
  };
  const nameOf = (ep: Ep | null) => (ep ? `${t.name} \u00b7 ${epCode(ep)}` : t.name);
  const playFile = (id: string, ep: Ep | null, restart?: boolean) => {
    if (canNavigate(navigation as never)) navigation.push('Player', {id, title: nameOf(ep), epTitle: ep?.name || undefined, restart});
  };
  const waitFor = (ep: Ep | null, job: {id: string}, restart?: boolean) => {
    setWait({at: ep, id: job.id, since: Date.now(), restart});
    doors.onWait?.();
  };
  const fetch = async (ep: Ep | null, s: Stream, quiet?: boolean, restart?: boolean) => {
    if (busy.current) return;
    ask(true);
    const another = copiesOf(t, ep).length > 0;
    const r = await api.requestDownload(wishOf(t, ep, s, profileId, another)).catch((e: Error) => ({error: e.message, job: undefined, alreadyAvailable: false}));
    ask(false);
    const job = r.job as MyDownload | undefined;
    // (the server names the download it came with, however long ago)
    const had = r.alreadyAvailable || (another && job?.status === 'done');
    if (!job || had) return showToast(had ? 'That one is here already' : r.error || FAILED);
    know.addJob(job);
    askWithDownload();
    if (another) showToast(`Another one is on its way. ${whenWords(job, know.admin)}.`);
    else if (!quiet) waitFor(ep, job, restart);
  };
  const get = async (ep: Ep | null, quiet?: boolean, restart?: boolean) => {
    if (!canGet) return showToast(`${t.isShow ? 'That episode' : t.name} isn't on this server`);
    if (busy.current) return;
    const going = jobOf(t, jobs, ep);
    if (going) return quiet ? undefined : waitFor(ep, going, restart);
    ask(true);
    const {best, streams, release, failed} = await look(t, ep);
    ask(false);
    if (best) return fetch(ep, best, quiet, restart);
    if (failed) return showToast("The search didn't answer. Try again in a moment.");
    if (overlayOpen() || !navigation.isFocused()) return;
    // Only copies from before it came out: said plainly, and never by itself.
    const early = streams.find(isEarly);
    if (early)
      return openActions({
        title: release?.line || 'Only an early copy so far',
        body: EARLY_WORDS,
        items: [
          {label: "I'll wait", onPress: () => {}},
          {label: 'Get it anyway', onPress: () => now.current.fetch(ep, early)},
        ],
      });
    if (streams.length) return doors.versions(now.current, ep, true);
    openActions({
      title: release?.line || 'Not to be found yet',
      body: release?.note || `Nobody has ${ep ? `${t.name}, ${epCode(ep)},` : t.name} right now. Try again another day.`,
      items: [listed ? {label: 'All right', onPress: () => {}} : {uiId: 'detail.mylist', label: 'Put it on My List', onPress: () => list(true)}],
    });
  };
  // What was chosen a moment ago, until the server's answer is in: Play means it at once.
  const chosen = useRef(new Map<string, string>()).current;
  const keyOf = (ep: Ep | null) => (ep ? epCode(ep) : '');
  const other = useRef(new Set<string>()).current;
  const owned = (ep: Ep | null) => !!doors.own?.has(ep) && !other.has(keyOf(ep));
  const play = (ep: Ep | null, restart?: boolean) => {
    if (owned(ep)) return doors.own!.play(ep, restart);
    const here = chosen.get(keyOf(ep)) || fileOf(t, ep)?.id;
    if (here) return playFile(here, ep, restart);
    if (t.isShow && !ep) return;
    const of = ep && t.seasons.find(s => s.number === ep.season);
    if (of && !airedOf(of).includes(ep)) return showToast(ep.released ? `It comes out on ${fmtAirDate(ep.released)}` : 'Nobody knows yet when it comes out');
    get(ep, false, restart);
  };
  const stream = (ep: Ep | null, s: Stream, all: Stream[]) => {
    const about = {type: t.isShow ? ('series' as const) : ('movie' as const), imdbId: t.imdbId!, title: nameOf(ep), year: t.year, season: ep?.season, episode: ep?.episode, runtime: t.runtime, poster: t.poster};
    const it = streamPlayItem(s, about);
    // (the next ones, for when nobody shares this one any more)
    it.alts = fallbackSources(all, s).map(a => streamPlayItem(a, about));
    if (canNavigate(navigation as never)) navigation.push('Player', {id: it.id, title: it.title, epTitle: ep?.name || undefined, stream: it});
  };
  const straight = async (ep: Ep | null) => {
    const found = await look(t, ep);
    if (overlayOpen() || !navigation.isFocused()) return; // (they went on to something else)
    if (found.best) stream(ep, found.best, found.streams);
    else doors.versions(now.current, ep, true);
  };
  const choose = async (ep: Ep | null, c: Copy) => {
    if (c.id === (chosen.get(keyOf(ep)) || fileOf(t, ep)?.id)) return;
    chosen.set(keyOf(ep), c.id);
    other.add(keyOf(ep));
    // (a server from before versions says no: this copy still plays, once)
    await api.chooseVersion(profileId, c.id).catch(() => {});
    know.reread(ep ? t.lib!.id : c.id).then(() => chosen.get(keyOf(ep)) === c.id && chosen.delete(keyOf(ep)));
  };

  // ---- from somebody here ----------------------------------------------------------------------------------------
  const [from, setFrom] = useState<{name: string; note?: string | null}[]>([]);
  const hhKey = titleKey(card, t.imdbId);
  useEffect(() => {
    if (!seen || !hhKey || !profileId) return;
    let on = true;
    again(() => api.householdFor(profileId, hhKey), () => on).then(
      r => {
        if (!on || r.dismissed || !r.from?.length) return;
        setFrom(r.from);
        householdChanged(); // (asking counts as having seen it)
      },
      () => {},
    );
    return () => {
      on = false;
    };
  }, [seen, profileId, hhKey]);
  const [undo, setUndo] = useState<UndoOf | null>(null);
  const notForMe = () =>
    api.householdDismiss(profileId, hhKey!).then(
      () => {
        setFrom([]);
        householdChanged(hh => hh.key === hhKey);
        track('feat', {f: 'hhrec-dismiss'});
        const back = () =>
          api.householdDismiss(profileId, hhKey!, true).then(
            () => {
              setFrom(from);
              householdChanged();
            },
            () => showToast(FAILED),
          );
        setUndo(showUndo(HH.hidden, back));
      },
      () => showToast(FAILED),
    );

  // ---- my list -----------------------------------------------------------------------------------------------------
  const [listed, setListed] = useState(false);
  const presses = useRef(0);
  useEffect(() => {
    if (!profileId || (seen && !live)) return;
    let on = true;
    const before = presses.current;
    onMyList(profileId, asCard(now.current.t)).then(v => on && presses.current === before && setListed(v), () => {});
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, profileId, t.imdbId, t.lib?.id]);
  const list = async (on: boolean, quiet?: boolean) => {
    presses.current++; // (what is still being read is from before it)
    setListed(on);
    try {
      await setMyList(profileId, asCard(t), on);
      presses.current++;
      if (!quiet) showToast(on ? LIST_ADDED : 'Removed from My List');
      if (!on || !from.length) return;
      track('feat', {f: 'hhrec-add'});
      householdChanged();
    } catch {
      setListed(!on);
      showToast(FAILED);
    }
  };

  // ---- what they think of it, and its new episodes -----------------------------------------------------------------
  const key = t.imdbId || t.lib?.id || '';
  const liked = likedOf(state?.ratings?.[key] || state?.ratings?.[t.lib?.id || '']);
  const rate = (stars: number) =>
    api.rate(profileId, key, stars).then(
      () => {
        know.readState();
        return true;
      },
      () => {
        showToast(FAILED);
        return false;
      },
    );

  const page: TitlePage = {...know, profileId, place, season, play, playFile, choose, stream, straight, fetch, bring: ep => get(ep, true), notForMe: from.length ? notForMe : null, undo, liked, rate: key ? rate : null};
  const now = useRef(page);
  now.current = page;

  // ---- waiting for one ------------------------------------------------------------------------------------------------
  const job = (wait && jobs.find(j => j.id === wait.id)) || null;
  const waiting = !!job || !!wait?.landed;
  // What was pressed: on a list, the episode it named (and never another in its place).
  const aim = save && at ? named : place.ep;
  const can = settled(aim) && (!save || !at || !!named || know.whole);
  useEffect(() => {
    if (!eager || !can) return;
    const soon = setTimeout(() => {
      setEager(false);
      if (!overlayOpen()) now.current.play(aim); // (a menu was opened since: no film starts behind it)
    }, navWait());
    return () => clearTimeout(soon);
  }, [eager, can, aim]);
  const [toList, setToList] = useState(!!versions);
  useEffect(() => {
    if (!toList || !ready || (at && !named && !know.whole)) return;
    const soon = setTimeout(() => {
      setToList(false);
      if (!overlayOpen()) doors.versions(now.current, named);
    }, navWait());
    return () => clearTimeout(soon);
  });
  // One on its way already as the page opens: it waits for it at once.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !sure) return;
    opened.current = true;
    const going = !file && !save && jobOf(t, jobs, place.ep);
    if (going) setWait({at: place.ep, id: going.id, since: 0});
  }, [sure, file, save, t, jobs, place.ep]);
  // It starts by itself, for who is still looking at the page.
  useEffect(() => {
    if (!wait?.landed) return;
    const ep = findEp(t, wait.at);
    const here = fileOf(t, ep);
    if (!here) {
      const give = setTimeout(() => setWait(null), LANDED_MS);
      return () => clearTimeout(give);
    }
    setWait(null);
    if (live && !overlayOpen()) now.current.playFile(here.id, ep, wait.restart);
  }, [wait, t, live]);
  const waitsFor = live && waiting && wait ? wait.id : null;
  useEffect(() => {
    waited.id = waitsFor;
    return () => {
      waited.id = null;
    };
  }, [waitsFor]);
  const leave = () => {
    if (Date.now() - wait!.since < SAME_PRESS_MS) return;
    showToast("You'll hear when it's ready");
    if (navigation.isFocused() && navigation.canGoBack()) navigation.goBack(); // (OK twice, see navLock.ts)
  };
  const stop = () => {
    const id = wait!.id;
    openActions({
      title: 'Stop getting it?',
      body: 'What came in so far is thrown away. You can always ask for it again.',
      items: [
        {label: 'Keep going', onPress: () => {}},
        {uiId: 'detail.download.cancel', label: 'Stop', danger: true, onPress: () => api.downloadCancel(id, profileId).then(() => setWait(null), () => showToast(FAILED))},
      ],
    });
  };

  // ---- what is asked for once the page is there ---------------------------------------------------------------------
  const [line, setLine] = useState<string | null>(null); // when it comes out, for a film that is not here
  const [most, setMost] = useState<ReturnType<typeof mostOf>>(null); // and what it can be had in
  const missing = seen && ready && !t.isShow && !t.lib && canGet;
  useEffect(() => {
    if (!missing) return;
    let on = true;
    look(now.current.t, null).then(({streams, release}) => {
      if (!on) return;
      setLine(release && release.state !== 'good' ? release.line : null);
      setMost(mostOf(streams.filter(s => isGood(s) && !s.hardsub)));
    });
    return () => {
      on = false;
    };
  }, [missing]);
  const mine = owned(place.ep);
  const begun = useRef<string | null>(null);
  const saved = progressOf(t, state, place.ep);
  const savedNow = useRef(saved);
  savedNow.current = saved;
  const left = place.resume ? saved?.position : 0;
  const inFocus = useRef(doors.onPlay);
  inFocus.current = doors.onPlay;
  useEffect(() => {
    if (!ready || !file || !live || !profileId || mine) return;
    return whenSettled(() => {
      warmStart(file.id, profileId, savedNow.current, !!inFocus.current?.()).then(url => {
        if (url) begun.current = url;
      });
    }, 600);
  }, [ready, file, live, left, profileId, mine]);
  useEffect(
    () => () => {
      if (begun.current) dropAhead(begun.current);
    },
    [],
  );
  useEffect(() => {
    if (!seen || !t.imdbId || !t.trailers.length) return;
    return whenSettled(() => {
      prepareTrailer({imdbId: t.imdbId, type: t.isShow ? 'show' : 'movie', title: t.name, year: t.year, youtubeIds: t.trailers, maxYoutube: 2, quiet: true}).catch(() => {});
    }, 900);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, t.imdbId, t.trailers]);
  const here = !!t.lib;
  useEffect(() => {
    if (seen && ready) titleShown(!here);
  }, [seen, ready, here]);

  const none = ready && t.isShow && !episodesOf(t).length;
  const unsaid = none && know.unsaid; // (there may be a hundred: nobody has said)
  const nothing = unsaid ? null : none ? 'No episodes yet' : ready && !file && !canGet ? 'Not on this server' : null;
  return {
    page,
    setSeason: setPicked,
    from,
    listed,
    list,
    line: missing ? line : null, // (it has come in since)
    /** Is it on the server, and what is it. */
    stands: ready && !know.cut ? standing(t, place.ep, missing ? most : null) : null,
    /** Something is on its way, and the page waits for it. */
    waiting: waiting
      ? {ep: findEp(t, wait!.at), words: job ? whenWords(job, know.admin) : 'Almost ready', share: Math.max(0.02, job ? shareOf(job) || 0 : 0.98), stop: job && job.mine !== false ? stop : null}
      : null,
    /** The one button: its word (`nothing`: there is nothing it could do), and a press on it. */
    act: {
      word: waiting ? 'Keep browsing' : unsaid ? 'Try again' : nothing || (ready ? playWord(place, !!asked, !brief) : firstWord(card)),
      nothing: !!nothing,
      /** It plays something. */
      plays: !waiting && !nothing && !unsaid,
      busy: asking || eager,
      looking: asking,
      press: () => (waiting ? leave() : unsaid ? know.retry() : sure ? play(place.ep) : setEager(true)),
    },
  };
}
