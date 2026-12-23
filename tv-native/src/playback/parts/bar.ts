// The bar over the film and the panel beside it: when they come and when they go; pause; the one line
// of news; the settings a press here changes.
import {useEffect} from 'react';
import {sendPartyState} from '../../party';
import {PERSON_KEYS, PersonKey} from '../../personPrefs';
import {onPersonPrefs, setPersonPref} from '../../personSync';
import {loadMe} from '../../navSection';
import {canNavigate} from '../../navLock';
import {loadPrefs, savePrefs} from '../../storage';
import {trail} from '../../trail';
import {settleHolds} from '../scrubAccel';
import {PHONE, Session} from '../session';

// How long the bar stays after the last press: longer once someone walks along its buttons.
const HIDE_MS = 4000;
const HIDE_ROW_MS = 7000;
const TELL_MS = 4200;

export const addBar = (p: Session) => {
  let tellOff: ReturnType<typeof setTimeout> | null = null;
  p.tell = (text, act, ms = TELL_MS) => {
    if (tellOff) clearTimeout(tellOff);
    if (p.gone) return;
    p.set({note: {text, act, n: Date.now()}});
    tellOff = setTimeout(p.hush, ms);
  };
  p.hush = () => {
    if (!p.gone) p.set({note: null});
  };

  p.setPref = (key, value) => {
    const prefs = {...p.s.prefs, [key]: value};
    p.set({prefs});
    // what follows the person goes to their profile, what is this screen's stays on the box
    if ((PERSON_KEYS as string[]).includes(key)) setPersonPref(key as PersonKey, value as never);
    else savePrefs(prefs);
  };

  p.leave = () => {
    if (canNavigate(p.navigation)) p.navigation.goBack();
  };

  // The clock the subtitles run on: the last reported position, carried on for a second and a half at
  // most, and standing still with the picture (paused, or waiting for more film).
  p.time = () => {
    if (p.s.paused || p.s.buffering) return p.clockCur;
    return p.clockCur + Math.min(1.5, Math.max(0, (Date.now() - p.clockAt) / 1000)) * p.s.rate;
  };

  p.show = () => {
    // The numbers stand still while the bar is away. A seek still on its way keeps the marker on it.
    const held = p.pendingSeek != null || p.s.seekPreview != null || settleHolds(p.settle, p.cur, Date.now());
    if (!p.s.controls) p.zone = 'scrub'; // (its line takes the focus: a second quick press is for it already)
    p.set({...(held ? null : {current: p.cur}), buffered: p.buf, duration: p.dur, controls: true});
    if (p.hideTimer) clearTimeout(p.hideTimer);
    p.hideTimer = setTimeout(
      () => {
        const s = p.s;
        // never over a standing picture, a panel, or while the marker is moved (under a card it goes too: it
        // would stand there for good once the card is answered)
        if (p.gone || s.panel || s.paused || p.scrub.open) return;
        p.set({controls: false});
      },
      !PHONE && p.zone === 'row' ? HIDE_ROW_MS : HIDE_MS,
    );
  };
  p.hide = () => {
    if (p.hideTimer) clearTimeout(p.hideTimer);
    p.set({controls: false});
  };
  p.open = panel => {
    if (p.hideTimer) clearTimeout(p.hideTimer);
    p.set({panel});
  };
  p.close = () => {
    p.set({panel: null});
    if (p.s.controls || PHONE) p.show();
  };

  p.toggle = () => {
    // (held for a moment, to start with the others: it goes by itself)
    if (p.ours() && (p.aboutToGo() || p.unseen())) return p.show();
    const paused = !p.s.paused;
    const at = p.time();
    // (the subtitles' clock stands, and goes on, exactly here)
    p.clockCur = at;
    p.clockAt = Date.now();
    trail('play', {e: paused ? 'pause' : 'play', at: Math.round(p.cur || 0)});
    // (told at once: the drawing below, with the whole bar in it, would keep it waiting)
    if (paused) p.video.current?.pause();
    else p.video.current?.resume();
    p.set({paused, flash: {paused, n: Date.now()}});
    // (only what a person pressed goes to the others; with a jump still on its way, the place it goes to)
    if (p.ours()) sendPartyState(!paused, p.s.seekPreview ?? at, paused ? 'pause' : 'play');
    p.show();
  };
};

export const useBar = (p: Session) => {
  const {profileId} = p;
  const {paused} = p.s;
  useEffect(() => {
    loadPrefs().then(prefs => !p.gone && p.set({prefs, prefsLoaded: true}));
    // changed on another device while this plays: it applies from here on
    const off = onPersonPrefs(person => p.set({prefs: {...p.s.prefs, ...person}}));
    // the remembered dub and subtitles; not waited for
    loadMe(profileId, 5 * 60000);
    return off;
  }, [p, profileId]);
  // set going again by someone else: the timer that ran out during the pause is armed again
  useEffect(() => {
    if (!paused && p.s.controls) p.show();
  }, [p, paused]);
  // another screen on top of this one: nothing plays on unseen
  useEffect(() => {
    const off = [
      p.navigation.addListener('blur', () => {
        p.set({paused: true});
        p.goAside();
      }),
      p.navigation.addListener('focus', p.catchUp),
    ];
    return () => off.forEach(stop => stop());
  }, [p]);
};
