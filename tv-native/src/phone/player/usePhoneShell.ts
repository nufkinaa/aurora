// The phone round the film: which way it is held, the screen kept on, the small window, a call that comes
// in, headphones pulled out, the lock. And where the subtitles stand on a screen of this shape.
import {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, AppState, BackHandler, Platform} from 'react-native';
import type {Session} from '../../playback/session';
import {CUE_PX, cueBottomFor, SubStyle} from '../../subStyle';
import {onAway, onSeen, onPipChange, onTurn, phoneNative} from '../native';
import {cardOf, cardWidth} from './Cards';
import {makeDrag} from './drag';
import {anyHeld, Held, heldNow, hold, letGo} from './held';
import {EASE, motion} from '../theme';
import {BIG, SHARE, usePlace} from './look';

const RELAYOUT_MS = 80;
const UNLOCK_MS = 3500;
const STANDS_MS = 1200;
const JUST_MS = 600;
const BACK_MS = 3000;
// a phone is held closer than a television
const WORDS = 0.84;
const CARD_TALL = 150;
// in the small window: how many of these letters stand beside each other in its width, and never larger than
// this (for a moment its width is still the whole screen's)
const PIP_WORDS = 21;
const PIP_PX = 13;

export const usePhoneShell = (p: Session) => {
  const [now, setNow] = useState(heldNow);
  const keep = useRef(now);
  const change = (patch: Partial<Held>, draw = true) => {
    keep.current = {...keep.current, ...patch};
    hold(p, keep.current);
    if (draw) setNow(keep.current);
  };
  const turn = (wide: boolean) => {
    change({wide});
    // (through the stack: react-native-screens owns the activity's orientation, a direct request is undone)
    p.navigation.setOptions({orientation: wide ? 'landscape' : 'portrait'} as never);
  };

  const [inPip, setInPip] = useState(false);
  const [asks, setAsks] = useState(0); // the button that opens the lock is on the screen
  const showUnlock = () => setAsks(Date.now());
  const backAt = useRef(0); // when the app was last in front again
  useEffect(() => {
    if (!asks) return;
    const t = setTimeout(() => setAsks(0), UNLOCK_MS);
    return () => clearTimeout(t);
  }, [asks]);

  useEffect(() => {
    hold(p, keep.current);
    phoneNative.filmPage(true);
    phoneNative.setKeepAwake(true);
    phoneNative.setImmersive(true);
    if (keep.current.light >= 0) phoneNative.setBrightness(keep.current.light);
    p.navigation.setOptions({orientation: keep.current.wide ? 'landscape' : 'portrait'} as never);
    const off = [
      onPipChange(on => {
        setInPip(on);
        if (on) p.set({panel: null, controls: false});
        else p.show();
      }),
      onTurn(wide => {
        if (!keep.current.locked && wide !== keep.current.wide) turn(wide);
      }),
      // Off the screen altogether: the phone locked, another app, the small window closed. It stands
      // where it was until someone presses play: nothing starts by itself in a pocket or on a bus.
      onAway(() => {
        p.away = true;
        p.set({paused: true, controls: true});
        p.goAside();
      }),
      // (the screen on again over the small window: the app itself does not come to the front for it)
      onSeen(() => phoneNative.isInPip().then(on => on && !p.gone && back())),
    ];
    const back = () => {
      backAt.current = Date.now();
      if (!p.away) return;
      p.away = false;
      p.catchUp();
    };
    const front = AppState.addEventListener('change', to => to === 'active' && back());
    // (the next episode begins in the small window its film was in)
    phoneNative.isInPip().then(on => on && !p.gone && setInPip(true));
    return () => {
      front.remove();
      for (const stop of off) stop();
      letGo(p);
      phoneNative.filmPage(false);
      phoneNative.setPip(false);
      // Given back once it is clear that no next one took its place: between two episodes the phone would
      // turn upright and back, with its bars and at its own brightness.
      Promise.resolve().then(() => {
        if (anyHeld()) return;
        phoneNative.setKeepAwake(false);
        phoneNative.setImmersive(false);
        phoneNative.setBrightness(-1);
        phoneNative.setOrientation('auto');
      });
    };
  }, [p]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back while it is locked only shows how to open it. The lock is the film's: it goes with it.
  const {locked} = now;
  const over = p.s.ended || !!p.s.error || !!p.s.loadErr;
  useEffect(() => {
    if (over && locked) change({locked: false});
  }, [over, locked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!locked) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!p.navigation.isFocused() || !p.s.pictured) return false;
      showUnlock();
      return true;
    });
    return () => sub.remove();
  }, [p, locked]);

  const place = usePlace();
  const {width, height, wide} = place;
  // The library lays its picture out when the resize mode or the video's size changes, not when the
  // window does: another mode for a moment after a turn puts the picture right.
  const [relayout, setRelayout] = useState(false);
  const last = useRef('');
  useEffect(() => {
    const size = `${width}x${height}`;
    const was = last.current;
    last.current = size;
    if (!was || was === size) return;
    setRelayout(true);
    const t = setTimeout(() => setRelayout(false), RELAYOUT_MS);
    return () => clearTimeout(t);
  }, [width, height]);

  const {uri, paused, ended} = p.s;
  const small = !!uri && !paused && !ended;
  useEffect(() => void phoneNative.setPip(small, p.shape.w, p.shape.h), [p, uri, small]);

  // What the player itself says: spread over the <Video>.
  const film = useMemo(() => {
    let held = false; // by a call, not by a person
    let look: ReturnType<typeof setTimeout> | null = null;
    const pause = () => {
      if (p.s.paused) return false;
      p.toggle();
      return true;
    };
    return {
      // headphones pulled out: the room does not hear the rest
      onAudioBecomingNoisy: () => void pause(),
      // a call, an alarm, another app that plays
      onAudioFocusChanged: ({hasAudioFocus}: {hasAudioFocus: boolean}) => {
        if (!hasAudioFocus) held = pause() || held;
        else if (held) {
          held = false;
          if (p.s.paused && AppState.currentState === 'active') p.toggle();
        }
      },
      // Set going or stopped from outside: the lock screen's buttons, the headphones' own. (Waiting for
      // film also reads as "not playing", so it is looked at a moment later.)
      onPlaybackStateChanged: ({isPlaying}: {isPlaying: boolean}) => {
        if (look) clearTimeout(look);
        look = null;
        if (isPlaying) {
          held = false;
          // (a pause of a moment ago has not reached it yet; nor has the one of a screen that was off:
          // the player goes on by itself for a moment when the app is in front again)
          const t = Date.now();
          if (p.s.paused && !p.ours() && p.s.pictured && t - (p.s.flash?.n || 0) > JUST_MS && t - backAt.current > BACK_MS) p.set({paused: false});
          return;
        }
        look = setTimeout(() => {
          const s = p.s;
          if (p.gone || s.paused || s.buffering || s.ended || p.over || !s.pictured || p.probing || p.pendingSeek != null) return;
          p.set({paused: true});
          p.show();
        }, STANDS_MS);
      },
    };
  }, [p]);

  const drag = useMemo(() => makeDrag(p), [p]);
  const {controls, panel, pictured, duration} = p.s;
  const {fit} = now;
  // (`duration`: the film's shape is known with it)
  const tall = pictured || duration ? Math.min(height, width * (p.shape.h / p.shape.w)) : 0;
  // Upright a panel comes up over the middle: the picture goes above it, since what is chosen there is seen on it.
  const above = height * (1 - SHARE);
  const raised = !wide && !inPip && !!panel && fit === 'fit' && tall > 0;
  const rise = raised ? Math.max(0, height / 2 - place.safe.top - Math.max(above - place.safe.top, tall) / 2) : 0;
  const lift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (wide || inPip) lift.setValue(0);
    else Animated.timing(lift, {toValue: -rise, duration: rise ? motion.in : motion.out, easing: EASE, useNativeDriver: true}).start();
  }, [lift, rise, wide, inPip]);
  /** Where the subtitles stand and how large they are. Upright they are under the picture. */
  const words = (style: Pick<SubStyle, 'subSize' | 'subPos'>) => {
    if (inPip) return {bottom: 4, right: 0, sizePx: Math.min(PIP_PX, Math.round(width / PIP_WORDS))};
    const card = !!cardOf(p);
    const over = controls ? place.deck + (wide ? 2 : 14) : place.foot + (wide ? 16 : 40);
    const right = !wide ? 0 : panel ? place.panel + place.side : card && controls ? cardWidth(place) + place.side : 0;
    const whole = !wide && fit === 'fit' && tall > 0;
    // (upright the largest would leave two words to a line)
    const size = Math.round(Math.min(CUE_PX[style.subSize] * WORDS, width / 13));
    if (raised) return {bottom: height - Math.min(above, (height + tall) / 2 - rise) + 8, right: 0, sizePx: size};
    const under = (height + tall) / 2 + 10;
    if (whole && style.subPos !== 'raised' && under < height - place.deck - (card ? CARD_TALL : 0) - 80) return {top: under, right: 0, sizePx: size};
    const bottom = whole ? Math.max(over, (height - tall) / 2 + 8) : cueBottomFor(style.subPos, over, height);
    // (on its side, two lines have the room between the keys and the line of the film)
    const between = (height / 2 - BIG.play / 2 - place.deck) / 2.8;
    return {bottom, right, sizePx: wide && controls && !panel ? Math.min(size, Math.max(16, Math.round(between))) : size};
  };

  return {
    ...now,
    place,
    drag,
    // (the player tells Android the same with every play and pause: it has to know it too)
    film: {...film, enterPictureInPictureOnLeave: small && Number(Platform.Version) >= 31},
    words,
    lift,
    inPip,
    asks: !!asks,
    showUnlock,
    turn,
    setFit: (f: 'fit' | 'fill') => change({fit: f}),
    setLight: (v: number) => {
      change({light: v}, false);
      phoneNative.setBrightness(v);
    },
    setLocked: (on: boolean) => {
      change({locked: on});
      setAsks(on ? Date.now() : 0);
      if (on) p.set({panel: null, controls: false});
      else p.show();
    },
    resizeMode: (relayout ? 'stretch' : fit === 'fill' ? 'cover' : 'contain') as 'stretch' | 'cover' | 'contain',
  };
};
export type PhoneShell = ReturnType<typeof usePhoneShell>;
