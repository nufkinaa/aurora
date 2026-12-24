// Aurora Wrapped: a person's year, one page at a time, over the light of their own day. The sun on the
// planet's edge is how far the show has got; when it arrives the next page comes.
//
// RIGHT is the next page, LEFT the one before, OK (or play/pause) holds the show and lets it go on, BACK
// leaves. Calm (a weak box, or "remove animations"): no clock, every page whole at once, OK is the next.
//
// While pages turn, one thing can hold the focus: a view the size of the screen that traps every direction,
// so LEFT and RIGHT arrive here and move nothing. The last page has two real buttons instead.
//
// The numbers and the clock are ../play/wrapped/useShow.ts, which the phone uses too.
import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Btn from '../components/Btn';
import Focusable from '../components/Focusable';
import {Empty, ErrorState} from '../components/States';
import {useApp} from '../AppContext';
import {artFirst} from '../artPrefetch';
import {noteOwnFocusMove, pressMovedFocus, useFocusFallback, useTVKeys} from '../focus';
import {RootStackParamList} from '../navigation';
import {leavePage} from '../navLock';
import {useCalm, useInFront, useTimers} from '../play/anim';
import {tvLook} from '../play/wrapped/look';
import YearPage, {Come, picturesOf, Standing} from '../play/wrapped/Pages';
import Stage from '../play/wrapped/Stage';
import {useShow, useYear} from '../play/wrapped/useShow';
import {uiHit} from '../telemetry'; // [analytics]
import theme, {useTvMetrics} from '../theme';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, spacing} = theme;
type FocusNode = {requestTVFocus?: () => void} | null;

export default function Wrapped({navigation}: NativeStackScreenProps<RootStackParamList, 'Wrapped'>) {
  const {profileId} = useApp();
  const {width, height, safeBottom} = useTvMetrics();
  const calm = useCalm();
  const inFront = useInFront(navigation as never);
  const timers = useTimers();
  const {status, story, ask} = useYear(profileId);
  const {page, idx, count, beat, ending, held, setHeld, run, sun, next, prev, again} = useShow(story, calm, inFront);
  const look = useMemo(() => tvLook(width, height), [width, height]);
  useRouteShown(status !== 'loading');
  // (the posters come up from behind the planet some pages on: they are pictures by then)
  useEffect(() => {
    if (story) artFirst(picturesOf(story, look));
  }, [story, look]);
  // which thing owns the focus: the whole screen (also while loading), the last page's buttons, a state's own
  const mode = status === 'failed' ? 'failed' : status === 'ok' && !story ? 'empty' : ending ? 'ending' : 'page';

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
  }, [calm, next, setHeld]);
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
            if (prev()) uiHit('story.prev'); // [analytics]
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
      [next, prev, calm, setHeld],
    ),
    {deaf: mode !== 'page' || !story},
  );

  if (mode === 'failed') {
    return (
      <View style={st.center}>
        <ErrorState
          message="Can't reach Aurora"
          detail="Check your connection, or give it a moment."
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
        <Empty message="Your sky is still dark" detail="Watch a few things, and your year shows up here." actionLabel="Back" edgeLeft={false} onAction={() => leavePage(navigation)} />
      </View>
    );
  }

  const shown = story && page ? {page, beat, calm, story, look} : null;
  const told = held ? 'Paused. OK to go on.' : idx === 0 && page && beat >= page.beats.length ? (calm ? 'Right for the next page' : 'Right for the next page, OK to pause') : '';
  return (
    <View style={st.root}>
      <Stage at={sun} light={page ? page.light : 0} byHour={story?.byHour} calm={calm} look={look}>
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
          <Btn uiId="wrapped.done" ref={owner} label="Done" primary hasTVPreferredFocus onPress={() => leavePage(navigation)} />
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
