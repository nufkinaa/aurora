// Who holds focus, and who hears the remote. Both are process-wide facts on this
// platform, so they are answered in one place and no screen re-solves them.
//
// Three problems, each of which cost a debugging round before this file existed:
//
//   1. A LIST THAT REMOUNTS DROPS FOCUS AND NOTHING RECLAIMS IT. Change Browse's
//      filter and every cell unmounts, including the focused one. Android hands
//      that focus nowhere, so the screen ends up with nothing lit and the remote
//      is dead until you happen to press a direction that finds something.
//      `noteFocusLost` + `useFocusFallback` close it.
//
//   2. `useTVEventHandler` IS GLOBAL. Every mounted handler hears every key —
//      including handlers on screens buried in the navigation stack, and
//      handlers under a modal that is supposed to have focus trapped. `useTVKeys`
//      gates both, so a component cannot forget.
//
//   3. THE LEFT EDGE. Which element holds focus decides whether LEFT belongs to
//      the page or to the nav rail. Every Focusable writes that on focus, and
//      when it changes under the focus, so the flag cannot go stale — the per-screen `atTop` refs this
//      replaces were written by only SOME elements, which is exactly how UP
//      started opening the nav from halfway down a page.
import React, {useCallback, useContext, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {useTVEventHandler} from 'react-native';
import {NavigationContext} from '@react-navigation/native';
import {noteMove} from './settle';

// react-native-tvos attaches requestTVFocus to the host instance itself
// (View.js:38-57), so this is the shape of a Focusable's native node.
type FocusNode = {requestTVFocus?: () => void} | null;
type NodeRef = React.RefObject<FocusNode>;

// ---------------------------------------------------------------- who has focus

let held: FocusNode = null;
// Starts TRUE so a screen whose focus has not landed anywhere yet still yields
// LEFT to the rail — §6.4's contract is that the rail is reachable even from a
// screen with nothing focusable.
let heldEdgeLeft = true;
// The mirror image for the right edge: Browse's filter panel opens on RIGHT
// from the rightmost column, the way the rail opens on LEFT. Starts FALSE —
// a screen with no right-hand panel must never answer RIGHT with anything.
let heldEdgeRight = false;
// When focus last MOVED between elements. The rail's LEFT handler reads this to
// tell "a press made from the edge" apart from "the press that arrived at the
// edge" — see focusJustMoved.
let lastFocusMoveAt = 0;

// ONE COUNTER FOR KEYS AND FOCUS MOVES, so their ORDER can be read back — see
// pressMovedFocus. `pressMoveSeq` is the ticket of the last focus move that
// the app did not ask for itself (so: one the focus engine made for a press);
// `prevKeySeq` the ticket of the key event before the one being handled now.
let seq = 0;
let pressMoveSeq = 0;
let keySeq = 0;
let prevKeySeq = 0;
let lastKeyEvt: unknown = null;
let stuck = false;
let lastKeyAt = 0;
// Shorter than any gap a hand leaves between releasing a key and pressing the next.
const SAME_PRESS_MS = 40;
// The app is about to move focus itself (the rail opening, a trap or the rail
// handing focus back): the next move, if it comes at once, is not a press's.
let ownMoveUntil = 0;
const OWN_MOVE_MS = 500;
export const noteOwnFocusMove = () => {
  ownMoveUntil = Date.now() + OWN_MOVE_MS;
};

export const noteFocus = (node: FocusNode, edgeLeft: boolean, edgeRight = false) => {
  if (node !== held) {
    const now = Date.now();
    lastFocusMoveAt = now;
    // the one clock everything that waits for rest reads (settle.ts)
    noteMove();
    for (const f of fallbacks) if (f.was && f.live()) f.was = null;
    if (now < ownMoveUntil) ownMoveUntil = 0;
    // A move that lands right behind a key event is that key's own: an injected
    // key (adb, a phone remote) goes down and up in the same millisecond, and
    // its key-up can reach JS before the focus event does. Booked under that
    // key, it does not make the NEXT press look like the one that arrived.
    else if (now - lastKeyAt < SAME_PRESS_MS) pressMoveSeq = keySeq;
    else pressMoveSeq = ++seq;
  }
  held = node;
  heldEdgeLeft = edgeLeft;
  heldEdgeRight = edgeRight;
};

/** The same element at another edge: the list it stands in got shorter or longer under the focus. */
export const noteEdges = (node: FocusNode, edgeLeft: boolean, edgeRight: boolean) => {
  if (node !== held) return;
  heldEdgeLeft = edgeLeft;
  heldEdgeRight = edgeRight;
};

/** Focus is on the leftmost element of its band, so LEFT has nowhere to go on
 *  the page and belongs to the nav rail. */
export const atLeftEdge = () => heldEdgeLeft;
/** Focus is on the rightmost element of its band (see heldEdgeRight). */
export const atRightEdge = () => heldEdgeRight;

/** True while a focus move is younger than `withinMs`.
 *
 *  THE RACE THIS EXISTS FOR: a D-pad press does two independent things — the
 *  native focus engine moves focus, and the same press is delivered to every
 *  useTVEventHandler in JS. Their order is not guaranteed. Press LEFT one card
 *  away from the edge and, when the focus event wins the race, the JS handler
 *  runs AFTER focus has already landed on the edge element: `atLeftEdge()` is
 *  true for the very press that put it there, and the rail opens on a press
 *  that was only meant to move one card. From the sofa that is "one press acted
 *  twice and threw me into the side panel".
 *
 *  A press that STARTS at the edge moves no focus, so nothing here is younger
 *  than the threshold and the rail opens normally. Holding LEFT walks focus to
 *  the edge and keeps repeating; the repeats stop moving focus once it is at
 *  the edge, the timestamp ages out, and the rail opens — which is what holding
 *  LEFT should do. */
export const focusJustMoved = (withinMs: number) =>
  Date.now() - lastFocusMoveAt < withinMs;

/** True when the key event being handled is the RELEASE of the press that
 *  moved focus to where it is now.
 *
 *  WHY focusJustMoved IS NOT ENOUGH (Mi TV, 2026-10-10): on Android this
 *  react-native-tvos tells JS about a D-pad key only when it comes UP
 *  (ReactAndroidHWInputDeviceHelper.shouldDispatchEvent: key-downs are sent
 *  only with `enableKeyDownEvents`, which is off). The focus engine moves on
 *  the key-DOWN. So a handler always runs after the move its own press made —
 *  later by however long the key was held: 60-250 ms from a hand, 0-5 ms from
 *  `adb shell input keyevent`. A 120 ms window therefore only catches short
 *  presses: UP from the first shelf landed on the hero's Play button, the
 *  release arrived 150 ms later, the hero's handler saw "UP on a hero button"
 *  and opened the rail — by itself, as far as the viewer could tell.
 *
 *  What does not depend on the length of the press is the ORDER: a press that
 *  STARTS on an element moved no focus since the key event before it; a press
 *  that ARRIVED there did. A plain key-up cannot come later than the system's
 *  key-repeat delay after its key-down (400 ms here — a longer hold is
 *  reported as `longUp` etc.), so a move older than PRESS_MS is never this
 *  press's: that bounds what a focus move the app did not announce (a screen's
 *  first focus, Android's own restore after BACK) can cost — one press, made
 *  within PRESS_MS of it. The moves the app makes itself and announces
 *  (noteOwnFocusMove) cost nothing.
 *
 *  An arrow that found nowhere to go is told as it goes DOWN, marked `stuck`
 *  (MainActivity.arrowIsStuck): it moved nothing, whatever moved just before.
 *
 *  `any`: true as well while any move, also the app's own, is younger than this. */
export const pressMovedFocus = (any = 0) => {
  const age = Date.now() - lastFocusMoveAt;
  return !stuck && (age < any || (pressMoveSeq > prevKeySeq && age < PRESS_MS));
};
const PRESS_MS = 600;

/** Every key event JS hears takes a ticket, once (the same event object goes
 *  to every mounted handler). Called by useTVKeys before its gates, so a key
 *  that a trap swallows still counts as "a key came after that focus move". */
export const noteKey = (evt: unknown) => {
  if (evt === lastKeyEvt) return;
  lastKeyEvt = evt;
  stuck = !!(evt as {stuck?: boolean}).stuck;
  prevKeySeq = keySeq;
  keySeq = ++seq;
  lastKeyAt = Date.now();
};

/** Where on the screen the element in focus stands. False: nothing has it, and `then` is not called. */
export const focusedBox = (then: (x: number, y: number, w: number, h: number) => void): boolean => {
  const node = held as {measureInWindow?: (fn: typeof then) => void} | null;
  if (!node?.measureInWindow) return false;
  node.measureInWindow(then);
  return true;
};

/** Snapshot who holds focus now and get back a function that returns it. The
 *  rail takes focus when it opens and has to hand it back on close; letting the
 *  platform decide instead sent focus to the topmost focusable on the page. */
export const captureFocus = () => {
  const node = held;
  return () => {
    if (node?.requestTVFocus) {
      if (node !== held) noteOwnFocusMove();
      node.requestTVFocus();
    }
  };
};

/** Runs `fn` once focus has left the element that holds it now — or after `maxMs`, whatever
 *  happened. For a sheet that REPLACES another: the first one, closing, hands focus back to
 *  its opener (a native focus event, a frame or more later), and only then may the second
 *  open, so its trap captures the opener and gives focus back to it on close. Opened at
 *  once, it captured the closing sheet's button — gone by then — and focus fell to the top
 *  of Home (the hold-OK sheet's Recommend, Mi TV 5.7.0 pass). */
export const afterFocusLeaves = (fn: () => void, maxMs = 400) => {
  const from = held;
  const t0 = Date.now();
  const tick = () => {
    if ((held && held !== from) || Date.now() - t0 >= maxMs) fn();
    else setTimeout(tick, 16);
  };
  setTimeout(tick, 0);
};

// ------------------------------------------------------- focus is never lost

// `live`: is the screen that registered it the one on top? Asked when it is needed,
// never kept: a screen under another one stays mounted, and so does its entry here.
// `was`: what held focus when another screen covered it. Closing the player keeps the system's own
// restore longer than the wait below, so that is asked for before the last resort.
type Fallback = {ref: NodeRef; live: () => boolean; was: FocusNode};
const fallbacks: Fallback[] = [];
let checking = false;

/** Called by a Focusable that is unmounting while it holds focus. */
export const noteFocusLost = (node: FocusNode) => {
  if (node !== held) return;
  held = null;
  if (checking) return;
  checking = true;
  // 120ms, not the next frame: the common case is that Android or a fresh cell's
  // `hasTVPreferredFocus` claims focus within a commit or two, and claiming
  // earlier would fight it. Nothing is focused during the wait, so the delay is
  // invisible — there is no highlight to lag.
  const check = () => {
    checking = false;
    if (held) return; // someone took it; the guard was not needed
    for (let i = fallbacks.length - 1; i >= 0; i--) {
      // Never one on a screen that is covered. Opening a section from the rail
      // unmounts the rail's row; when the new screen's first focus reached JS later
      // than this check, Home's hidden Play button was asked for focus: it claimed
      // the one lit ring, and the item really focused (Settings' first chip) lost its.
      if (!fallbacks[i].live()) continue;
      const {was} = fallbacks[i];
      fallbacks[i].was = null;
      if (was?.requestTVFocus) {
        was.requestTVFocus();
        checking = true;
        setTimeout(check, 120); // (it may be gone since)
        return;
      }
      const node2 = fallbacks[i].ref.current;
      if (node2?.requestTVFocus) {
        // (device evidence: a focused element unmounted and nobody took focus)
        console.log('[focus] lost: fallback');
        node2.requestTVFocus();
        return;
      }
    }
  };
  setTimeout(check, 120);
};

/** Register an element as this screen's last resort for focus. Innermost wins,
 *  so a modal's own fallback beats the page's. Point it at whatever the state's
 *  own action is — a Retry button, a Switch profile button, the first cell. */
export function useFocusFallback(ref: NodeRef) {
  // (no navigator above it — the profile gate, a sheet — is always live, as useIsLive)
  const nav = useContext(NavigationContext);
  useEffect(() => {
    const entry: Fallback = {ref, live: () => (nav ? nav.isFocused() : true), was: null};
    fallbacks.push(entry);
    const off = nav?.addListener('blur', () => {
      entry.was = held;
    });
    return () => {
      off?.();
      const i = fallbacks.indexOf(entry);
      if (i >= 0) fallbacks.splice(i, 1);
    };
  }, [ref, nav]);
}

/** Claim focus for a list's first cell ONCE, on the first fill.
 *
 *  `ready` is what stops the claim being spent on an empty list while it loads —
 *  without it the claim is gone before there is a cell to give it to.
 *
 *  It deliberately does NOT re-claim when a filter changes. The shipped Browse
 *  did, keyed on its cache key, and both halves of that were wrong: the site
 *  leaves focus on the pill you just pressed, and on a REUSED cell the re-claim
 *  cannot work anyway — `hasTVPreferredFocus` is a mount-time prop and Focusable
 *  disarms it after first focus (react-native-tvos#670). What a closing filter
 *  UI owes you is its opener back, which is `useKeyTrap`'s job. Pass a constant
 *  key unless the list genuinely becomes a different list. */
export function useListClaim(key: string, ready: boolean) {
  const spent = useRef<string | null>(null);
  const claim = ready && spent.current !== key;
  useEffect(() => {
    if (ready) spent.current = key;
  }, [key, ready]);
  // Stable while the answer is: this is called from a list's renderItem, and
  // a new function per render made renderItem new per render — so every
  // state change on the screen (a page starting to load) re-rendered every
  // mounted cell of the list.
  return useCallback((index: number) => claim && index === 0, [claim]);
}

// --------------------------------------------------------- who hears the remote

// Whether the nav rail's panel is open. The rail is NOT a useKeyTrap — a JS
// trap would deafen the rail's own handler and double up its focus restore —
// but the per-screen key handlers (the grid up-escapes) still must not steal
// keys while it is up: its focus containment is native-only (TVFocusGuideView
// traps), which JS handlers cannot see.
let railOpenCount = 0;
// Who wants to hear the rail open and close. Home's hero trailer is the first
// listener: it used to check `railOpen()` only before STARTING, so a trailer
// already running kept playing behind the open rail (Mi TV, 2026-10-09).
const railOpenFns = new Set<() => void>();
const railCloseFns = new Set<() => void>();
export const noteRail = (open: boolean) => {
  const was = railOpenCount > 0;
  railOpenCount += open ? 1 : -1;
  if (railOpenCount < 0) railOpenCount = 0;
  const now = railOpenCount > 0;
  if (now !== was) (now ? railOpenFns : railCloseFns).forEach(fn => fn());
};
export const railOpen = () => railOpenCount > 0;

// The live rail registers how to open itself, so a screen can summon it from a
// key the rail does not own — Home's hero takes LEFT for "previous slide"
// (2026-10-06), so UP from the hero's buttons opens the rail instead.
let railOpener: (() => void) | null = null;
export const setRailOpener = (fn: () => void) => {
  railOpener = fn;
};
// Clears only its OWN registration: two screens change places in one frame
// (the leaving one's cleanup, the arriving one's effect), and an unconditional
// null from the leaver could erase what the arriver had just registered.
export const clearRailOpener = (fn: () => void) => {
  if (railOpener === fn) railOpener = null;
};
export const requestRailOpen = () => {
  if (railOpenCount > 0 || !railOpener) return false;
  railOpener();
  return true;
};

let traps = 0;

/** A focus trap, both halves of it — §5.8(a), which is the site's own
 *  `pushScope`/`popScope` (`public/js/focus.js:15-19`).
 *
 *  While it is up, every key handler OUTSIDE it goes deaf: a modal's scope owns
 *  everything and the nav rail is unreachable by design. When it closes, focus
 *  returns to the control that OPENED it. That second half is not a nicety —
 *  measured on the Streamer, closing Browse's genre picker without it left
 *  Android to pick, and Android picked "Surprise me" in the opposite corner of
 *  the screen. */
export function useKeyTrap(active: boolean) {
  // Captured on the way in, while the opener still holds focus: a LAYOUT effect,
  // for the trap's own content claims it from a native event or, a text field
  // (Field.tsx), from an effect of its own — and those run before this one's.
  const opener = useRef<() => void>(null);
  useLayoutEffect(() => {
    if (active) opener.current = captureFocus();
  }, [active]);
  useEffect(() => {
    if (!active) return;
    traps++;
    return () => {
      traps--;
      opener.current?.();
    };
  }, [active]);
}

// One press, one event. A D-pad press can reach JS TWICE — once when the key
// goes down (eventKeyAction 0: an arrow that found nowhere to go, `stuck`) and
// once when it comes up (1) — and a handler that acts on both moves two steps
// for one press. Seen on a touchpad remote ("sometimes two clicks", elia,
// 2026-10-08): a swipe's down and up arrive far enough apart to read as two
// presses. The key-down is acted on (it is the one the native focus engine
// moves on, so the app and the system agree); the key-up is ignored when its
// key-down was seen a moment ago, and honoured only when it was not (an
// input path that reports only key-ups keeps working).
const lastDown = new Map<string, number>();
let answered: unknown = null; // the key-up of the last press that was acted on as it went down
export function acceptTvEvent(evt: {eventType: string; eventKeyAction?: number | string}): boolean {
  const action = Number(evt.eventKeyAction);
  const now = Date.now();
  if (action === 0) {
    lastDown.set(evt.eventType, now);
    return true;
  }
  if (action === 1) {
    if (evt === answered) return false; // (every mounted handler asks)
    if (now - (lastDown.get(evt.eventType) || 0) > 1500) return true;
    lastDown.delete(evt.eventType);
    answered = evt;
    return false;
  }
  return true;
}

/** A global key handler with the two gates every one of them needs: this screen
 *  must be the live one, and no trap may be up. `deaf` is for a component that
 *  knows its own reason to stop listening. */
export function useTVKeys(
  handler: (evt: {eventType: string}) => void,
  opts?: {deaf?: boolean},
) {
  const live = useIsLive();
  const deaf = !!opts?.deaf;
  const onTV = useCallback(
    (evt: {eventType: string; eventKeyAction?: number | string}) => {
      noteKey(evt);
      if (!live || deaf || traps > 0) return;
      if (!acceptTvEvent(evt)) return;
      handler(evt);
    },
    [live, deaf, handler],
  );
  useTVEventHandler(onTV);
  return live;
}

/** `useIsFocused` without the throw: screens outside the navigator (the profile
 *  gate, server setup) are always live. */
export function useIsLive() {
  const nav = useContext(NavigationContext);
  const [live, setLive] = useState(() => (nav ? nav.isFocused() : true));
  useEffect(() => {
    if (!nav) return;
    setLive(nav.isFocused());
    const on = nav.addListener('focus', () => setLive(true));
    const off = nav.addListener('blur', () => setLive(false));
    return () => {
      on();
      off();
    };
  }, [nav]);
  return live;
}
