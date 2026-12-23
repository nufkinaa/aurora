// The next episode: which one it is, the card that offers it at the credits, and going there.
import {useEffect} from 'react';
import {api, assetUrl, imgSrc, mediaHeaders} from '../../api';
import {artForget, artIdle} from '../../artPrefetch';
import {party, setPartyItem} from '../../party';
import {asleep, creditsFound, nextAnswerChanged, nextComes, nextFile, NEXT_REASK_BEFORE_END_S, planUpNext, readNext, upNextState} from '../../playerRules';
import {onLibraryNews} from '../../realtime';
import {whenSettled} from '../../settle';
import {trail} from '../../trail';
import {track} from '../../usage';
import type {NextEp} from '../../playerRules';
import {PHONE, Session} from '../session';
import {warmStart} from '../ahead';
import {toTitle} from './asks';
import {sleepsAfter} from './sleeping';

// (a start takes a history that is not older than thirty seconds: parts/load.ts)
const PLACES_NEW_MS = 15000;

/** An episode's own picture. */
export const stillOf = (id: string) => `/img/still/${encodeURIComponent(id)}`;
export const isGuest = (p: Session) => !!p.ours() && party.role !== 'host';
/** Nothing begins by itself while someone is choosing who to tell, the film stands paused, or another page
 *  is over it: what counts down stands still, and goes on from there. */
export const countHeld = (p: Session) => p.s.how === 'people' || (p.s.paused && !p.over) || p.unseen();
export const asleepNow = (p: Session) => asleep({lastTouch: p.lastTouch, now: Date.now(), together: !!p.ours()});

export const addNext = (p: Session) => {
  // One clock for whatever counts down (the next episode, the next film of a series), once a second.
  let clock: ReturnType<typeof setTimeout> | null = null;
  p.stopCount = () => {
    if (clock) clearTimeout(clock);
    clock = null;
  };
  p.count = () => {
    p.stopCount();
    // (by the clock, not by ticks: a slow TV would count nine seconds for eight. But Android stops the
    // ticks while the TV is at its own Home: what was missed there is not caught up with)
    let due = Date.now();
    const again = () => {
      const now = Date.now();
      due = Math.max(due, now - 1000) + 1000;
      clock = setTimeout(second, due - now);
    };
    const second = () => {
      const {upNext: u, series: f} = p.s;
      const left = u?.countdown ?? f?.countdown ?? null;
      if (p.gone || left == null) return p.stopCount();
      // (asked to stop after this one while it counted: it is offered, and nothing more)
      if (u && sleepsAfter(p)) return p.set({upNext: {...u, countdown: null}});
      const held = countHeld(p);
      if (held || left > 1) again();
      if (held) return;
      if (left > 1) return p.set(u ? {upNext: {...u, countdown: left - 1}} : {series: {...f!, countdown: left - 1}});
      p.stopCount();
      if (u) p.goNext(u.next, true);
      else p.goSeries(true);
    };
    again();
  };

  // What the start of another episode asks first: its record, the person's places, where it begins.
  const makeReady = async (id: string) => {
    api.item(id, p.profileId).catch(() => {});
    const st = api.stateIfFresh(p.profileId, PLACES_NEW_MS) || (await api.state(p.profileId).catch(() => null));
    if (!p.gone) warmStart(id, p.profileId, st?.progress?.[id]);
  };
  // The remote rests on what leads to one (or to the list of them): that is asked now, not after the press.
  let restsAt: string | null = null;
  let drop: (() => void) | null = null;
  p.restsOn = (id, on) => {
    if (!on && restsAt !== id) return; // (the one the focus went to has said so already)
    drop?.();
    restsAt = on ? id : null;
    drop = on
      ? whenSettled(() => {
          if (p.gone) return;
          if (id === p.s.item?.showId) api.item(id, p.profileId).catch(() => {});
          else makeReady(id);
        })
      : null;
  };
  // The next one is about to be asked for: with all that the file's first bytes (a disk that slept through
  // a long episode wakes now, not when someone waits).
  let warmed = '';
  const warm = (n: NextEp) => {
    if (n.kind !== 'library' || warmed === n.id) return;
    warmed = n.id;
    makeReady(n.id);
    api
      .item(n.id, p.profileId)
      .then(it => {
        const url = it?.videoUrl ? assetUrl(it.videoUrl) : null;
        return url && !p.gone ? fetch(url, {headers: {Range: 'bytes=0-262143', ...mediaHeaders()}}) : null;
      })
      .catch(() => {});
  };

  let shown = false;
  p.offerNext = () => {
    const next = p.s.next;
    if (shown || !next) return; // (not known yet: asked again as the film goes on)
    shown = true;
    warm(next);
    const plan = planUpNext({
      next,
      autoplayPref: p.s.prefs.autoplayNext && !sleepsAfter(p),
      guest: isGuest(p),
      asleep: asleepNow(p),
      found: creditsFound(p.dur, p.credits),
    });
    if (plan.still) track('feat', {f: 'still_watching_shown'});
    // (in place of "How was it?", which was asked while this was still the last one there was)
    p.set({upNext: {next, ...plan, scene: p.creditsScene}, how: null, skip: null, ...(PHONE ? null : {controls: false, panel: null})});
    if (plan.countdown != null) p.count();
  };
  p.takeBackNext = () => {
    if (!shown) return;
    shown = false;
    p.stopCount();
    p.set({upNext: null});
  };

  p.goNext = (next, byItself) => {
    if (p.going) return; // (OK fires twice)
    p.going = true;
    trail('play', {e: 'next', to: next.label || `S${next.season}E${next.episode}`, auto: byItself || undefined});
    p.stopCount();
    p.set({upNext: null, panel: null});
    p.save();
    const together = !!p.ours();
    if (isGuest(p)) {
      p.going = false;
      p.tell('The next episode starts when the host starts it');
      return p.show();
    }
    const it = p.s.item;
    // Not on the server: the title's page gets it, when it was a person who asked.
    if (next.kind === 'stream') return toTitle(p, next, byItself ? 'look' : 'play');
    if (together) {
      const of = it?.showTitle ? {showTitle: it.showTitle, season: next.season, episode: next.episode} : null;
      setPartyItem({id: next.id, title: next.name || next.label, ...of, cover: next.cover ?? it?.cover ?? null});
      p.keepParty = true;
    }
    p.navigation.replace('Player', {
      id: next.id,
      title: it?.showTitle ? `${it.showTitle} · S${next.season} E${next.episode}` : next.label,
      epTitle: next.name || undefined,
      party: p.ours()?.code,
      lastTouch: byItself && !together ? p.lastTouch : undefined,
      sleepAt: p.s.sleep?.at || undefined,
    });
  };

  // Back, "Watch the credits", "Not now", "That was it for today"; Back also for "Always skip for this show?".
  p.dismissNext = () => {
    const {upNext, how, series} = p.s;
    if (upNext?.still) {
      track('feat', {f: 'still_watching_done'});
      p.save();
      return p.leave();
    }
    if (how) return p.afterHow();
    if (upNext || series) p.stopCount();
    p.set({upNext: null, series: null, skip: null});
    if (p.over) p.leave(); // nothing is left to watch behind it
  };
};

export const useNext = (p: Session) => {
  const {profileId} = p;
  const {item} = p.s;
  const showId = (!p.stream && item?.showId) || null;
  useEffect(() => {
    p.askNext = null;
    if (!item) return;
    const s = p.stream;
    const streamed = s?.imdbId && s.season && s.episode ? {imdbId: s.imdbId, season: s.season, episode: s.episode} : null;
    if (!showId && !streamed) return;
    let live = true;
    const take = (next: NextEp | null, why: string) => {
      if (!live) return;
      const was = p.s.next;
      p.nextKnown = true;
      p.set({next});
      // its picture is there when the card comes
      if (why === 'end' && !PHONE && next?.kind === 'library') artIdle('next', () => [imgSrc(stillOf(next.id))]);
      if (why === 'open' || !nextAnswerChanged(was, next)) return;
      console.log(`[player] next episode now ${next ? `${next.kind} ${next.label}` : 'none'} (${why})`);
      if (p.s.upNext) {
        p.takeBackNext();
        p.offerNext();
      }
    };
    // Asked at the start, when the library changes (an episode may land while the one before it plays)
    // and once more near the end. One rule for every app: the server's.
    p.askNext = why => {
      const q = showId
        ? api.nextEpisode({id: p.id})
        : api.nextEpisode({...streamed!, title: item.showTitle || item.title || p.title, year: s!.year ?? null});
      q.then(r => {
        const n = readNext(r);
        if (n === undefined) throw new Error('not an answer');
        p.comes = nextComes(r);
        take(n, why);
      }).catch(() => {
        // an older server: the next file of the show; a second asking that fails keeps the first answer
        if (!showId || !live || p.nextKnown) return;
        api
          .item(showId, profileId)
          .then(show => take(nextFile(show.seasons, p.id), why))
          .catch(() => {});
      });
    };
    p.askNext('open');
    let soon: ReturnType<typeof setTimeout> | null = null;
    const off = onLibraryNews(() => {
      if (soon) return;
      // (not all the TVs of a house at once)
      soon = setTimeout(() => {
        soon = null;
        if (live) p.askNext?.('news');
      }, 1000 + Math.random() * 5000);
    });
    return () => {
      live = false;
      p.askNext = null;
      artForget('next');
      off();
      if (soon) clearTimeout(soon);
    };
  }, [p, item, showId, profileId]);
  useEffect(() => () => p.stopCount(), [p]);
};

/** Each second of the film: the card at the credits, and away when someone goes back out of them. */
export const nextTick = (p: Session) => {
  const left = p.dur - p.cur;
  if (!p.askedNearEnd && p.askNext && p.dur > 0 && p.cur > 0 && left <= Math.max(NEXT_REASK_BEFORE_END_S, p.credits ? p.dur - p.credits + 30 : 0)) {
    p.askedNearEnd = true;
    p.askNext('end');
  }
  if (!p.s.next) return;
  const step = upNextState(p.cur, p.dur, p.credits);
  if (step === 'show' && !p.s.paused && !p.scrub.open) p.offerNext();
  else if (step === 'retract') p.takeBackNext();
};
