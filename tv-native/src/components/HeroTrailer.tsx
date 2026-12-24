// Home's first screen plays the trailer of a title that is only suggested (elia, 2026-12-23): after a few
// seconds of rest, without sound, once, and then the picture again. A button beside the others turns the
// sound on. Never on a weak box, or for who asked for stillness.
// (The website's twin: public/js/quietTrailer.js.)
//
// The film lies in the picture (AuroraHeroArtView.kt), under its light and its edges, with the picture
// itself over it until it moves. It is fetched and held ready during the rest, paused and unseen.
// While it runs, the horizon under it is lit as far as it has come.
import React, {useEffect, useRef, useSyncExternalStore} from 'react';
import {AccessibilityInfo, AppState, StyleSheet} from 'react-native';
import TrailerFrame, {TrailerHandle, TrailerState} from './Trailer';
import type {HeroItem} from '../api';
import {imdbOf} from '../leadWords';
import {countFrames, isLite, measured, readsAloud} from '../perfTier';
import {personNow} from '../personSync';
import {registerProfileCache} from '../profileScope';
import {whenSettled} from '../settle';
import theme from '../theme';
import {prepareTrailer, ResolvedTrailer} from '../trailers';
import {track} from '../usage';

const TICK_MS = 250;
const REST_MS = 5000; // this long still, and it begins
const ASK_MS = 1250; // where it is, is asked from here on
const LOAD_MS = 3250; // and from here on the first of it is fetched
const SLOW_MS = 6000; // fetched for this long, and nothing to show
const GIVE_UP_MS = 14_000;
const STUCK_MS = 2500; // a film that stands still for this long is worse than the picture
const STUCK_LOUD_MS = 10_000; // (with sound somebody watches it; and to turn the sound on stops it for a moment)
const IN_A_ROW = 4; // nobody is there: no more than this many
const had = new Set<string>(); // each title once, until Aurora is opened again
const OFF_S = 0.3; // the light on the horizon may be this far from the film before it is told,
const WORD_MS = 2000; // and hears so often that the film still runs (ui/home/FilmLight.kt waits for it)
const LATE = 2; // so many were not there in time: the line is too thin for them, until Aurora is opened again
let late = 0;
let row = 0; // played one after another
// (a TV keeps Aurora for days: it comes back from standby, it is not started. Somebody is there then.)
AppState.addEventListener('change', s => {
  if (s === 'active') late = row = 0;
});
registerProfileCache('quiet trailers', () => had.clear());

type Showing = {trailer: ResolvedTrailer; key: string; on: boolean; muted: boolean};
export type Film = ReturnType<typeof makeFilm>;
export function makeFilm() {
  let now: Showing | null = null;
  let films = 0;
  let told: {at: number; runs: boolean; when: number} | null = null;
  const subs = new Set<() => void>();
  const handle: {current: TrailerHandle | null} = {current: null};
  const api = {
    handle,
    /** focus is on the button that turns its sound on */
    onButton: false,
    get: () => now,
    set: (v: Showing | null) => {
      if (v && !now) {
        films++;
        told = null;
      }
      if (!v?.on !== !now?.on) countFrames(!v?.on);
      now = v;
      for (const fn of [...subs]) fn();
    },
    subscribe: (fn: () => void) => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    /** What the frame says of itself; useQuietTrailer listens. */
    said: (_: TrailerState) => {},
    /** The light on the horizon under the picture, which goes along with the film by itself (HomeHero.tsx: the view's own). */
    light: (_film: number, _at: number, _of: number, _runs: boolean) => {},
    /** Where the player says the film is, twice a second. No render; the light hears of it now and then. */
    placed: (at: number, of: number, runs: boolean) => {
      if (!now?.on || !(of > 0)) return;
      const when = Date.now();
      if (told && told.runs === runs && when - told.when < WORD_MS && Math.abs(told.at + (runs ? (when - told.when) / 1000 : 0) - at) < OFF_S) return;
      told = {at, runs, when};
      api.light(films, at * 1000, of * 1000, runs);
    },
  };
  return api;
}
export const useFilm = (film: Film) => useSyncExternalStore(film.subscribe, film.get);

type Place = {left: number; top: number; width: number; height: number};
/** The film, in the picture's place. YouTube's come with black bars above and below a wide film: a third larger, they lie outside. */
export const HeroFilm = React.memo(function HeroFilmLayer({film, place}: {film: Film; place: Place}) {
  const f = useFilm(film);
  if (!f) return null;
  return <TrailerFrame key={f.trailer.uri} hero trailer={f.trailer} muted={f.muted} zoom={f.trailer.source === 'youtube' ? 1.34 : 1} style={[styles.film, place]} handle={film.handle} onState={s => film.said(s)} onPlace={film.placed} />;
});

type Rules = {
  /** Home is the page on show */
  live: boolean;
  /** the suggestion somebody rests on; null: none, or this is not the moment */
  may: () => HeroItem | null;
  /** the first screen is still what is looked at */
  there: () => boolean;
  /** it is over, and its button goes in a moment */
  gone: () => void;
};
export function useQuietTrailer(film: Film, rules: Rules) {
  const r = useRef(rules);
  r.current = rules;
  const {live} = rules;
  /** Back to the picture; `now`: at once, for a page that is being left. */
  const end = useRef((now?: boolean) => {
    const f = film.get();
    if (!f) return;
    if (f.on) {
      r.current.gone();
      film.onButton = false; // (it goes, and a button that is gone does not say that focus left it)
    }
    if (now || !f.on) {
      film.handle.current?.cmd('stop');
      return film.set(null);
    }
    const last = {...f, on: false, muted: true};
    film.set(last);
    film.handle.current?.cmd('pause');
    // (it stands under the picture by then; to let go of a player costs frames, so not during a walk)
    whenSettled(() => {
      if (film.get() === last) film.set(null);
    }, theme.motion.horizon + 80);
  }).current;

  useEffect(() => {
    if (!live) return;
    let on = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    row = 0;
    let key: string | null = null; // the title that is rested on
    let rest = 0;
    let found: ResolvedTrailer | null | undefined; // undefined: not asked yet, or not answered
    let asked = false;
    let ready = false;
    let going = false;
    let fetching = 0; // for how long
    let stuck: number | null = null; // for how long; null: it moves
    film.said = s => {
      const f = film.get();
      if (!f || (going && !f.on && had.has(f.key))) return; // (it is on its way out)
      stuck = s === 'waiting' ? stuck || 0 : null;
      if (s === 'ready') ready = true;
      else if (s === 'playing' && !f.on) {
        had.add(f.key);
        row++;
        track('feat', {f: 'trailer_play'});
        film.set({...f, on: true});
      } else if (s === 'ended' || s === 'error') {
        // (an address that no longer held, a line that went: not in this rest. What is broken trailers.ts knows.)
        if (s === 'error' && !f.on) found = null;
        else had.add(f.key);
        end();
      }
    };
    const tick = () => {
      const f = film.get();
      if (f?.on) {
        if (stuck !== null) stuck += TICK_MS;
        const on = r.current.may();
        if (on && imdbOf(on) !== f.key) return end(); // (another title stands there by now: it is not that one's)
        return r.current.there() && (stuck || 0) < (f.muted ? STUCK_MS : STUCK_LOUD_MS) ? undefined : end();
      }
      const item = row < IN_A_ROW && late < LATE && !isLite() && personNow()?.homeTrailers !== false ? r.current.may() : null;
      const id = item && imdbOf(item);
      if (!item || !id || had.has(id) || id !== key) {
        if (f && !had.has(f.key)) {
          // (the page turns before the time is up, or somebody goes on)
          if (!ready && fetching >= SLOW_MS) late++;
          end(true);
        }
        key = item && id && !had.has(id) ? id : null;
        rest = fetching = 0;
        found = undefined;
        asked = ready = going = false;
        return;
      }
      rest += TICK_MS;
      if (f) fetching += TICK_MS;
      if (rest >= ASK_MS && !asked) {
        asked = true;
        prepareTrailer({imdbId: id, type: item.type === 'show' || item.showId ? 'show' : 'movie', title: item.showTitle || item.title, year: item.year, maxYoutube: 2, quiet: true}).then(t => {
          if (on && key === id) found = t;
        });
      }
      if (found === null) return; // (perhaps only now: a TV that wakes has no line yet. Asked again when it comes round.)
      if (rest > GIVE_UP_MS) {
        if (!f) return; // (a weak TV can take twenty seconds to find one: it lies ready for the next time)
        if (fetching >= SLOW_MS) {
          had.add(id);
          if (!ready) late++;
        }
        return end(true);
      }
      // (not while the box is being judged by how smooth a still Home is: a film would count against it)
      if (found && !f && rest >= LOAD_MS && measured()) film.set({trailer: found, key: id, on: false, muted: true});
      if (f && ready && !going && rest >= REST_MS) {
        going = true;
        film.handle.current?.cmd('play');
      }
    };
    // (a timer stands still while Aurora is away: only this hears of it. Back again, it rests anew.)
    const away = AppState.addEventListener('change', s => {
      if (s === 'active') return;
      key = null;
      end(true);
    });
    const no = () => false;
    Promise.all([AccessibilityInfo.isReduceMotionEnabled().catch(no), readsAloud().catch(no)]).then(([calm, read]) => {
      if (on && !calm && !read) timer = setInterval(tick, TICK_MS);
    });
    return () => {
      on = false;
      clearInterval(timer);
      away.remove();
      film.said = () => {};
      end(true);
    };
  }, [live, film, end]);
  return end;
}

const styles = StyleSheet.create({film: {position: 'absolute'}});
