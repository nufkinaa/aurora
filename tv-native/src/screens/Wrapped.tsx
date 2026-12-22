// Aurora Wrapped: a person's year, one page at a time, over the light of their own day. The sun on the
// planet's edge is how far the show has got; when it arrives the next page comes.
//
// RIGHT is the next page, LEFT the one before, OK (or play/pause) holds the show and lets it go on, BACK
// leaves. Calm (a weak box, or "remove animations"): no clock, every page whole at once, OK is the next.
//
// While pages turn, one thing can hold the focus: a view the size of the screen that traps every direction,
// so LEFT and RIGHT arrive here and move nothing. The last page has two real buttons instead.
//
// The clock is timers, never the end of an animation: one per piece, one for the next page, and one
// native-driven value for the sun. Holding cancels the timers and remembers how far the page was.
//
// Whose year it is is asked together with the numbers, and nothing is said before both are here: a child
// gets the kind words, and so does a profile that cannot be read.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Focusable from '../components/Focusable';
import {Empty, ErrorState} from '../components/States';
import {apiRequest} from '../api';
import {useApp} from '../AppContext';
import {limitOf} from '../childMode';
import {noteOwnFocusMove, pressMovedFocus, useFocusFallback, useTVKeys} from '../focus';
import {loadMe} from '../navSection';
import {RootStackParamList} from '../navigation';
import {EASE, LINEAR, tween, useCalm, useInFront, useTimers, useValue} from '../play/anim';
import YearPage, {Come, Standing} from '../play/wrapped/Pages';
import Stage from '../play/wrapped/Stage';
import {storyOf} from '../play/wrapped/story';
import type {WrappedStats} from '../play/wrappedRules';
import {uiHit} from '../telemetry'; // [analytics]
import theme, {useTvMetrics} from '../theme';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, spacing} = theme;
// every piece of a page is there
const ALL = 99;
// the sun walks to where the page begins, then runs with it
const WALK = 420;

type Load = {status: 'loading'} | {status: 'failed'} | {status: 'ok'; stats: WrappedStats | null; name: string; kids: boolean};
type FocusNode = {requestTVFocus?: () => void} | null;

export default function Wrapped({navigation}: NativeStackScreenProps<RootStackParamList, 'Wrapped'>) {
  const {profileId} = useApp();
  const {width, height, safeBottom} = useTvMetrics();
  const calm = useCalm();
  const inFront = useInFront(navigation as never);
  const timers = useTimers();

  // ---------- the numbers, and who they are about ----------
  const [load, setLoad] = useState<Load>({status: 'loading'});
  const [at, setAt] = useState({idx: 0, beat: 0});
  const [held, setHeld] = useState(false);
  const [run, setRun] = useState(0); // "Play again" is a new run
  const asked = useRef(0);
  const ask = useCallback(() => {
    const id = ++asked.current;
    setLoad({status: 'loading'});
    Promise.all([apiRequest<WrappedStats>(`/api/profiles/${encodeURIComponent(profileId)}/wrapped`), loadMe(profileId)])
      .then(([stats, me]) => {
        if (asked.current !== id) return;
        setHeld(false);
        setAt({idx: 0, beat: 0});
        setLoad({status: 'ok', stats: stats || null, name: me?.name || '', kids: me ? limitOf(me) !== null : true});
      })
      .catch(() => {
        if (asked.current === id) setLoad({status: 'failed'});
      });
  }, [profileId]);
  useEffect(() => {
    ask();
    const count = asked; // (the counter, not a node: read late on purpose)
    return () => {
      count.current++; // an answer that comes after the screen has gone is dropped
    };
  }, [ask]);
  useRouteShown(load.status !== 'loading');

  const story = useMemo(() => (load.status === 'ok' && load.stats && !load.stats.empty ? storyOf(load.stats, load.name, load.kids) : null), [load]);
  const pages = story ? story.pages : [];
  const count = pages.length;
  const last = count - 1;
  const idx = Math.max(0, Math.min(at.idx, last));
  const page = story ? pages[idx] : null;
  const ending = !!page && idx === last;
  // which thing owns the focus: the whole screen (also while loading), the last page's buttons, a state's own
  const mode = load.status === 'failed' ? 'failed' : load.status === 'ok' && !story ? 'empty' : ending ? 'ending' : 'page';

  // ---------- turning pages ----------
  const where = useRef({idx: 0, last: 0});
  where.current = {idx, last};
  const go = useCallback((to: number) => {
    if (to < 0 || to > where.current.last) return;
    setHeld(false);
    setAt({idx: to, beat: 0});
  }, []);
  const next = useCallback(() => go(where.current.idx + 1), [go]);
  const again = useCallback(() => {
    setRun(r => r + 1);
    go(0);
  }, [go]);

  // ---------- the clock ----------
  const sun = useValue(0);
  const running = !!page && page.ms > 0 && inFront && !held && !calm;
  const clock = useRef({key: '', elapsed: 0});
  useEffect(() => {
    if (!page) return;
    const key = `${run}:${idx}`;
    if (clock.current.key !== key) clock.current = {key, elapsed: 0};
    const from = idx / count;
    const to = page.ms ? (idx + 1) / count : 1;
    if (calm) return sun.setValue(to);
    if (!page.ms) {
      const rise = tween(sun, 1, 1400);
      rise.start();
      return () => rise.stop();
    }
    if (!running) return;
    const elapsed = Math.min(page.ms, clock.current.elapsed);
    const started = Date.now();
    const offs = page.beats.map((ms, k) =>
      timers.after(Math.max(0, ms - elapsed), () => setAt(a => (a.idx === idx && a.beat <= k ? {idx, beat: k + 1} : a))),
    );
    offs.push(timers.after(page.ms - elapsed, next));
    const left = Math.max(1, page.ms - elapsed);
    const walk = elapsed
      ? tween(sun, to, left, {easing: LINEAR})
      : Animated.sequence([tween(sun, from, WALK, {easing: EASE}), tween(sun, to, left - WALK, {easing: LINEAR})]);
    walk.start();
    return () => {
      if (clock.current.key === key) clock.current.elapsed += Date.now() - started;
      for (const off of offs) off();
      walk.stop();
    };
  }, [page, running, calm, idx, count, run, sun, timers, next]);

  // ---------- focus ----------
  // One ref for whatever owns the focus now. When the owner changes the new one is asked to take it
  // (announced, so it is not read as a key's move). The states' own buttons take it themselves.
  const owner = useRef<FocusNode>(null);
  useFocusFallback(owner as never);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false; // the first owner is mounted with the focus
      return;
    }
    if (mode === 'failed' || mode === 'empty') return;
    return timers.after(0, () => {
      if (!owner.current?.requestTVFocus) return;
      noteOwnFocusMove();
      owner.current.requestTVFocus();
    });
  }, [mode, run, timers]);

  // ---------- the remote ----------
  // (OK is not here: it is the page's own press.)
  const hold = useCallback(() => {
    if (calm) next();
    else setHeld(h => !h);
  }, [calm, next]);
  useTVKeys(
    useCallback(
      (evt: {eventType: string}) => {
        // not the release of the press that carried focus onto the page
        if (pressMovedFocus()) return;
        switch (evt.eventType) {
          case 'right':
            uiHit('story.next'); // [analytics]
            next();
            break;
          case 'left':
            if (where.current.idx > 0) {
              uiHit('story.prev'); // [analytics]
              go(where.current.idx - 1);
            }
            break;
          case 'playPause':
            if (!calm) {
              uiHit('story.pause'); // [analytics]
              setHeld(h => !h);
            }
            break;
          case 'pause':
            if (!calm) setHeld(true);
            break;
          case 'play':
            setHeld(false);
            break;
        }
      },
      [next, go, calm],
    ),
    {deaf: mode !== 'page' || !story},
  );

  if (mode === 'failed') {
    return (
      <View style={st.center}>
        <ErrorState
          message="Can't reach Aurora"
          detail="Check your connection."
          edgeLeft={false}
          onAction={() => {
            uiHit('wrapped.retry'); // [analytics] (the state's own key is "state.action")
            ask();
          }}
        />
      </View>
    );
  }
  if (mode === 'empty') {
    return (
      <View style={st.center} testID="wrapped.empty">
        <Empty message="Your sky is still dark" detail="Watch a few things, and your year shows up here." actionLabel="Back" edgeLeft={false} onAction={navigation.goBack} />
      </View>
    );
  }

  const beat = calm ? ALL : at.beat;
  const shown = story && page ? {page, beat, calm, story, width, height} : null;
  const told = held ? 'Paused. OK to go on.' : idx === 0 && page && beat >= page.beats.length ? (calm ? 'Right for the next page' : 'Right for the next page, OK to pause') : '';
  return (
    <View style={st.root}>
      <Stage at={sun} light={page ? page.light : 0} byHour={story?.byHour} calm={calm} width={width} height={height}>
        {shown && (shown.page.id === 'top' || shown.page.id === 'podium') ? <Standing key={`${run}:${idx}`} {...shown} /> : null}
      </Stage>
      {mode === 'page' ? (
        <TVFocusGuideView trapFocusUp trapFocusDown trapFocusLeft trapFocusRight style={StyleSheet.absoluteFill}>
          <Focusable
            ref={owner as never}
            uiId={story ? (calm ? 'story.next' : 'story.pause') : undefined}
            ring="none"
            noScale
            hasTVPreferredFocus
            accessibilityLabel={page ? `${idx + 1} of ${count}. ${page.say}` : 'Your year in Aurora'}
            onPress={story ? hold : next}
            style={StyleSheet.absoluteFill}>
            {null}
          </Focusable>
        </TVFocusGuideView>
      ) : null}
      {shown ? (
        <Come key={`${run}:${idx}`} on calm={calm} style={st.page}>
          <YearPage {...shown} />
        </Come>
      ) : null}
      {told ? (
        <Come key={told} on calm={calm} style={[st.foot, {bottom: safeBottom}]}>
          <Text style={[st.told, held && st.paused]} testID={held ? 'wrapped.paused' : undefined}>
            {told}
          </Text>
        </Come>
      ) : null}
      {ending ? (
        <View style={[st.foot, {bottom: safeBottom}]}>
          <Btn uiId="wrapped.done" ref={owner} label="Done" primary hasTVPreferredFocus onPress={navigation.goBack} />
          <Btn uiId="wrapped.replay" label="Play again" onPress={again} />
        </View>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  root: {flex: 1},
  center: {flex: 1, justifyContent: 'center'},
  // (all of the screen: nothing a piece draws past its box is cut while the page comes in)
  page: {...StyleSheet.absoluteFill, pointerEvents: 'box-none'},
  foot: {position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: spacing.md},
  told: {color: colors.textFaint, fontSize: fontSize.body, lineHeight: 22},
  paused: {color: colors.text, fontWeight: '600'},
});
