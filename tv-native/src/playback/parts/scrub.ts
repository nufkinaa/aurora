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
    if (p.scrub.open && by) p.set({hint: {dir: by < 0 ? -1 : 1, label: jumpWords(Math.abs(by)), n: Date.now()}});
  };
  const commit = () => {
    const was = p.scrub;
    const target = p.dropScrub();
    if (target == null || scrubAlreadyThere(was, target)) {
      p.marker.set(null);
      if (target != null) p.show();
      return;
    }
    p.looseSeek = glided ? 'coarse' : true;
    p.marker.set({t: target, thumb: true});
    p.seekNow(target);
    p.show();
    if (glided && Math.abs(target - was.origin) >= SLIP_S) {
      p.tell('', {label: `Back to ${fmt(was.origin)}`, uiId: 'player.undoseek', run: () => p.seekTo(was.origin)});
    }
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
    // What is loaded already is gone to at once: the pause before the seek is only for the rest.
    const t = tuning();
    const to = p.scrub.target;
    if (!t.tapSeekNow || p.isTorrent || p.pendingSeek != null || p.s.seekPreview != null) return;
    if (p.loadedAt(to)) {
      p.scrub = {...p.scrub, sought: to};
      p.looseSeek = true;
      p.seekNow(to);
    }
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
    const back = p.scrub.sought != null ? p.scrub.origin : null; // a tap had gone there already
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
