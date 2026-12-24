// LEFT and RIGHT on the TV's bar (scrubAccel.ts has the rules and the numbers): a tap steps ten seconds,
// holding glides faster and faster, and one seek is made when the presses stop. OK goes there at once,
// BACK puts the marker back. The marker is a live value, so a glide redraws the bar and nothing else: the
// time and the small picture here, thirty times a second; the light and the sun move by themselves.
import {useEffect} from 'react';
import {
  scrubAlreadyThere,
  scrubClosed,
  scrubCommitDue,
  scrubCommitTarget,
  scrubHoldStart,
  scrubInterrupt,
  scrubRelease,
  scrubShown,
  scrubTap,
  scrubTick,
  SCRUB_TICK_MS,
} from '../scrubAccel';
import {fmt, Session} from '../session';
import {tuning} from '../tuning';
import {jumpWords} from './seek';

// a glide this long offers the way back
const SLIP_S = 60;
// the quiet after the last press before the film itself is gone to
const EARLY_MS = 350;

export const addScrub = (p: Session) => {
  let clock: ReturnType<typeof setInterval> | null = null;
  let glided = false;
  const stopClock = () => {
    if (clock) clearInterval(clock);
    clock = null;
  };
  const draw = (now: number) => {
    const t = scrubShown(p.scrub, now);
    p.marker.set(t == null ? null : {t, thumb: true});
    p.glide.set(p.scrub.hold);
  };
  const hint = () => {
    const by = Math.round(p.scrub.target - p.scrub.origin);
    p.set({hint: by ? {dir: by < 0 ? -1 : 1, label: jumpWords(Math.abs(by)), n: Date.now()} : null});
  };
  const commit = () => {
    const was = p.scrub;
    const target = p.dropScrub();
    if (target == null) return;
    if (scrubAlreadyThere(was, target)) p.marker.set(null);
    else {
      p.looseSeek = glided ? 'coarse' : true;
      p.marker.set({t: target, thumb: true});
      p.seekNow(target);
    }
    p.show();
    if (glided && Math.abs(target - was.origin) >= SLIP_S) {
      p.tell('', {label: `Back to ${fmt(was.origin)}`, uiId: 'player.undoseek', run: () => p.seekNow(was.origin)});
    }
  };
  // The seek goes ahead of the pause, and more presses move the marker on from there. (A room is told once.)
  const ahead = (loose: true | 'coarse') => {
    const to = p.scrub.target;
    if (!tuning().tapSeekNow || p.isTorrent || p.ours() || p.pendingSeek != null || p.s.seekPreview != null || scrubAlreadyThere(p.scrub, to)) return false;
    p.scrub = {...p.scrub, sought: to};
    p.looseSeek = loose;
    p.seekNow(to);
    return true;
  };
  // The film itself has every place at hand: gone to as a held key comes up, and a moment after the last
  // press. The marker keeps its picture till the pause is over. (A stream of the server's may have to be
  // made anew there: only when nobody corrects it any more.)
  const early = () => {
    if (!p.s.onServer && ahead(glided ? 'coarse' : true)) draw(Date.now());
  };
  const run = () => {
    if (clock) return;
    clock = setInterval(() => {
      if (p.gone) return stopClock();
      const now = Date.now();
      const was = p.scrub;
      p.scrub = scrubTick(was, now);
      if (scrubCommitDue(p.scrub, now)) commit();
      else if (was.hold) draw(now);
      else if (now - p.scrub.lastInputAt >= EARLY_MS) early();
    }, SCRUB_TICK_MS);
  };
  // Where the marker starts: from a seek already on its way, which this takes over.
  const begin = (now: number) => {
    const ctx = {now, position: p.pendingSeek ?? p.s.seekPreview ?? p.cur, duration: p.dur};
    if (!p.scrub.open) {
      glided = false;
      if (p.seekTimer && p.pendingSeek != null) {
        clearTimeout(p.seekTimer);
        p.seekTimer = null;
        p.pendingSeek = null;
      }
      p.settle = null;
    }
    return ctx;
  };

  p.dropScrub = () => {
    const at = p.scrub.open ? scrubCommitTarget(p.scrub, Date.now()) : null;
    p.scrub = scrubClosed();
    p.glide.set(null);
    stopClock();
    return at;
  };
  p.scrubTap = dir => {
    if (!p.s.uri) return;
    const now = Date.now();
    p.scrub = scrubTap(p.scrub, dir, begin(now));
    p.show();
    draw(now);
    hint();
    run();
    // (what is loaded already is there at once)
    if (p.loadedAt(p.scrub.target)) ahead(true);
  };
  p.scrubHold = dir => {
    if (!p.s.uri) return;
    const now = Date.now();
    p.scrub = scrubHoldStart(p.scrub, dir, begin(now));
    glided = true;
    p.show();
    p.set({hint: null});
    draw(now);
    run();
  };
  p.scrubRelease = () => {
    if (!p.scrub.hold) return;
    const now = Date.now();
    p.scrub = scrubRelease(p.scrub, now);
    draw(now);
    hint();
    early();
  };
  // (another key while it glides: the release was lost)
  p.scrubStopGlide = () => {
    if (!p.scrub.hold) return;
    const now = Date.now();
    p.scrub = scrubInterrupt(p.scrub, now);
    draw(now);
  };
  p.scrubOk = () => (p.scrub.open ? commit() : p.toggle());
  p.scrubCancel = () => {
    const back = p.scrub.sought != null ? p.scrub.origin : null; // gone there already
    p.dropScrub();
    if (back != null) p.seekNow(back);
    p.marker.set(null);
    p.set({hint: null});
    p.show();
  };
};

export const useScrub = (p: Session) => {
  useEffect(() => () => void p.dropScrub(), [p]);
  // After a seek the drawn second holds the marker: the live value lets go once that is on screen.
  useEffect(() => {
    const m = p.marker.get();
    if (m && !m.thumb && !p.scrub.open) p.marker.set(null);
  });
};
