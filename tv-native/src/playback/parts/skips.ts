// Skip intro, and the "Previously on" before it: where they are, the button that offers it, and doing it
// by itself for a show once someone said so.
import {useEffect} from 'react';
import {again as untilSaid} from '../../again';
import {api, Episode, Segments} from '../../api';
import {AUTO_ASK_MS, nextSkipStartIn, oneOfEach, rangeOf, skippableAt} from '../../playerRules';
import {loadIgnoredIntros, loadSkipRun, saveSkipRun} from '../../storage';
import {track} from '../../usage';
import type {Session} from '../session';
import {afterSkip, skipsAlone, withoutShow, withShow} from '../skipRules';
import {fileOf, isEpisode} from './label';

const ASK_MS = 9000;

const showOf = (p: Session) => p.s.item?.showId || (isEpisode(p) ? p.stream?.imdbId : null) || null;
/** What "this intro is wrong" was said of on this device: the show (as an older Aurora kept it), and the
 *  episode, last. */
export const introKeys = (p: Session): string[] => {
  const {item} = p.s;
  const s = p.stream;
  if (item?.showId && !s) return [`show:${item.showId}`, `episode:${fileOf(p)}`];
  return s?.season && s.imdbId ? [`imdb:${s.imdbId}`, `episode:${s.imdbId}:${s.season}:${s.episode}`] : [];
};
const ranges = (p: Session) => ({recap: p.recap, intro: p.intro || p.autoIntro});

export const addSkips = (p: Session) => {
  const done = new Set<string>();
  let soon: ReturnType<typeof setTimeout> | null = null;
  let askOff: ReturnType<typeof setTimeout> | null = null;
  const wanted = () => {
    const show = showOf(p);
    return p.s.prefs.skipIntros === true || (!!show && (p.s.prefs.skipShows || []).includes(show));
  };

  // What the button says, not where the film was last heard: it is there up to a second before that. (And
  // for a moment still when a seek has gone past the end.)
  const offered = () => {
    const {skip} = p.s;
    const range = skip && skip !== 'ask' ? ranges(p)[skip] : null;
    return range && p.time() < range.end ? {kind: skip, range} : null;
  };

  p.skipNow = () => {
    if (p.scrub.open) return p.scrubOk(); // (OK while the marker is moved goes there)
    const seg = offered();
    if (!seg) return;
    track('feat', {f: seg.kind === 'recap' ? 'skip_recap' : 'skip_intro'});
    p.set({skip: null});
    p.seekNow(seg.range.end);
    const show = showOf(p);
    if (seg.kind !== 'intro' || !show || p.stream || wanted()) return;
    loadSkipRun(p.profileId).then(was => {
      const {run, ask} = afterSkip(was, show, p.id);
      saveSkipRun(p.profileId, run);
      if (!ask || p.gone) return;
      p.set({skip: 'ask'});
      askOff = setTimeout(() => p.s.skip === 'ask' && p.set({skip: null}), ASK_MS);
    });
  };
  p.alwaysSkip = () => {
    const show = showOf(p);
    if (askOff) clearTimeout(askOff);
    p.set({skip: null});
    if (!show) return;
    p.setPref('skipShows', withShow(p.s.prefs.skipShows, show));
    p.tell('From now on it skips by itself', {label: 'Undo', uiId: 'player.skipintro.undo', run: () => p.setPref('skipShows', withoutShow(p.s.prefs.skipShows, show))});
  };

  p.lookForSkip = () => {
    if (soon) clearTimeout(soon);
    soon = null;
    // (nothing while a seek is on its way: the place is still the old one)
    if (p.gone || p.pendingSeek != null || p.s.seekPreview != null || !(p.recap || p.intro || p.autoIntro)) return;
    const seg = p.s.paused ? null : skippableAt(p.time(), ranges(p));
    // (not before the picture is there, or it would be told under "From 12:10")
    if (
      seg &&
      p.s.pictured &&
      !p.scrub.open &&
      skipsAlone({
        kind: seg.kind,
        wanted: wanted(),
        episode: p.s.item?.episode ?? null,
        together: !!p.ours(),
        done: done.has(seg.kind),
        beforeSeenAt: p.beforeSeenAt,
        now: Date.now(),
      })
    ) {
      done.add(seg.kind);
      track('feat', {f: 'skip_alone'});
      p.set({skip: null});
      p.seekNow(seg.range.end);
      p.tell(seg.kind === 'recap' ? 'Skipped the recap' : 'Skipped the intro', {
        label: 'Watch it',
        uiId: 'player.skipintro.undo',
        run: () => p.seekNow(seg.range.start),
      });
      return;
    }
    if (seg) p.set({skip: seg.kind});
    else if (p.s.skip !== 'ask') p.set({skip: null});
    // The place is told once a second: a part that begins before the next time is looked at right when
    // it begins, so the button comes with the first note.
    const wait = !seg && !p.s.paused ? nextSkipStartIn(p.cur, ranges(p)) : null;
    if (wait != null) soon = setTimeout(p.lookForSkip, (wait / (p.s.rate || 1)) * 1000 + 20);
  };
};

export const useSkips = (p: Session) => {
  const {item} = p.s;
  useEffect(() => {
    if (!item) return;
    const s = p.stream;
    let live = true;
    let again: ReturnType<typeof setTimeout> | null = null;
    // marked by hand once, for the whole show
    const said = introKeys(p);
    const key = said[0];
    if (key) {
      untilSaid(() => api.intro(key), () => live)
        .then(r => {
          if (!live) return;
          p.intro = rangeOf(r);
          p.set({marks: p.s.marks + 1});
        })
        .catch(() => {});
    }
    // found by the server: in the file for a library episode, by its numbers for one that is not here
    const lib = !s && !!item.showId;
    // one nobody has measured is read by the server when it is asked about
    const askLater = (n: number) => {
      if (live && lib && n < AUTO_ASK_MS.length) again = setTimeout(() => live && take(n + 1, api.introAuto(fileOf(p))), AUTO_ASK_MS[n]);
    };
    const take = (n: number, answer: Promise<Segments>) => {
      Promise.all([answer, loadIgnoredIntros()])
        .then(([r, wrong]) => {
          if (!live || !r) return;
          if (!said.some(k => wrong.includes(k))) p.autoIntro = rangeOf(r.intro) || p.autoIntro;
          if (!wrong.includes(key)) p.recap = rangeOf(r.recap) || p.recap;
          if (r.credits && isFinite(r.credits.start)) {
            p.credits = r.credits.start;
            p.creditsScene = !!r.credits.scene;
          }
          p.set({marks: p.s.marks + 1});
          if (r.pending) askLater(n);
        })
        .catch(() => askLater(n)); // (a server that starts again, a line that was gone: no reason to do without for the whole episode)
    };
    if (lib) take(0, api.introAuto(fileOf(p)));
    else if (s?.imdbId && s.season && s.episode) take(0, api.segments({imdbId: s.imdbId, season: s.season, episode: s.episode, duration: item.duration || 0}));
    return () => {
      live = false;
      if (again) clearTimeout(again);
    };
  }, [p, item]);

  // When the episode before this one was watched: asked only where the recap would go by itself.
  const {prefs, prefsLoaded} = p.s;
  const showId = (!p.stream && item?.showId) || null;
  const asks = prefsLoaded && !!showId && (prefs.skipIntros === true || (prefs.skipShows || []).includes(showId));
  useEffect(() => {
    if (!asks || !showId) return;
    Promise.all([api.item(showId, p.profileId), api.state(p.profileId)])
      .then(([show, st]) => {
        const all: Episode[] = (show.seasons || []).flatMap(x => oneOfEach(x.episodes || [], [p.id]));
        const before = all[all.findIndex(e => e.id === p.id) - 1];
        const seen = before && st.progress?.[before.id]?.updatedAt;
        p.beforeSeenAt = seen ? new Date(seen).getTime() || 0 : 0;
      })
      .catch(() => {});
  }, [p, asks, showId]);
};
