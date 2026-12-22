// The show: a page at a time over the light of this person's own year. A tap goes on, a tap on the left goes
// back, a swipe does either, and a finger that stays holds the show until it leaves. The buttons on the planet
// do the same.
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, AppState, GestureResponderEvent, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useTimers, useValue} from '../../play/anim';
import type {Look} from '../../play/wrapped/look';
import YearPage, {Come, Standing} from '../../play/wrapped/Pages';
import Stage from '../../play/wrapped/Stage';
import {STAMP, Story} from '../../play/wrapped/story';
import {useShow} from '../../play/wrapped/useShow';
import {uiHit} from '../../telemetry';
import {phoneNative} from '../native';
import {colors, EASE, motion, space} from '../theme';
import Btn, {IconBtn} from '../ui/Btn';
import Card, {CardRef} from './Card';
import type {CardWords} from './yearWords';

const HOLD = 220;
const SWIPE = 44;
const TAP = 16;

/** Somebody looks at this: the screen is in front, and so is the app. */
const useLooking = (front: boolean) => {
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    const sub = AppState.addEventListener('change', now => setAwake(now === 'active'));
    return () => sub.remove();
  }, []);
  return front && awake;
};

type Props = {
  // null while it is asked for: the planet is there already
  story: Story | null;
  words: CardWords | null;
  look: Look;
  calm: boolean;
  front: boolean;
  card: CardRef;
  busy: boolean;
  onShare: () => void;
  onNumbers: () => void;
};

export default function Show({story, words, look, calm, front, card, busy, onShare, onNumbers}: Props) {
  const insets = useSafeAreaInsets();
  const looking = useLooking(front);
  const {page, idx, count, beat, ending, held, setHeld, run, sun, next, prev, again} = useShow(story, calm, looking);
  const timers = useTimers();
  const {width} = look;
  const large = useWindowDimensions().fontScale > 1.1; // (three buttons with large words are wider than a phone)

  // nobody touches the phone while it plays
  const plays = !!page && looking && !ending && !calm;
  useEffect(() => {
    if (!plays) return;
    phoneNative.setKeepAwake(true);
    return () => phoneNative.setKeepAwake(false);
  }, [plays]);
  useEffect(() => {
    if (page) AccessibilityInfo.announceForAccessibility(`${idx + 1} of ${count}. ${page.say}`);
  }, [page, idx, count]);
  // the stars come down on the card, and the hand feels them
  const stars = !calm && page?.id === 'stamps' && beat === 1 ? story!.stamps!.shown : 0;
  useEffect(() => {
    const offs = Array.from({length: stars}, (_, i) => timers.after(i * STAMP.step + 90, () => phoneNative.haptic('tick')));
    return () => offs.forEach(off => off());
  }, [stars, timers]);

  // ---------- the finger ----------
  const pull = useValue(0);
  // (the page that was pulled away stays there; the next one stands in the middle)
  useLayoutEffect(() => pull.setValue(0), [idx, pull]);
  const back = () => Animated.timing(pull, {toValue: 0, duration: motion.out, easing: EASE, useNativeDriver: true}).start();
  const down = useRef({x: 0, y: 0, was: false, held: false, off: () => {}});
  const turn = (on: boolean) => {
    const turned = on ? next() : prev();
    if (turned) phoneNative.haptic('tick');
    return turned;
  };
  const press = (e: GestureResponderEvent) => {
    const d = {x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, was: held, held: false, off: () => {}};
    if (!calm && !ending)
      d.off = timers.after(HOLD, () => {
        d.held = true;
        setHeld(true);
      });
    down.current = d;
  };
  const move = (e: GestureResponderEvent) => {
    const dx = e.nativeEvent.pageX - down.current.x;
    const stuck = dx > 0 ? idx === 0 : ending;
    pull.setValue(dx * (stuck ? 0.12 : 0.5));
  };
  const release = (e: GestureResponderEvent) => {
    const d = down.current;
    const [dx, dy] = [e.nativeEvent.pageX - d.x, e.nativeEvent.pageY - d.y];
    d.off();
    if (Math.abs(dx) > SWIPE && turn(dx < 0)) return;
    back();
    if (d.held) return setHeld(d.was);
    if (Math.abs(dx) < TAP && Math.abs(dy) < TAP && !ending) {
      const on = d.x >= width / 3;
      uiHit(on ? 'story.next' : 'story.prev', 'touch');
      turn(on);
    }
  };
  const cancel = () => {
    down.current.off();
    if (down.current.held) setHeld(down.current.was);
    back();
  };

  const shown = story && page ? {page, beat, calm, story, look} : null;
  const {beside} = look;
  const box = look.box.page;
  const high = Math.floor(Math.min(look.height * 0.56, 600, beside ? box.height : box.height - 134));
  const end =
    ending && words ? (
      <View style={beside ? s.beside : s.above}>
        <View style={[s.card, {width: Math.floor((high * 9) / 16), height: high}]}>
          <Card ref={card} words={words} byHour={story!.byHour} width={Math.ceil((high * 9) / 16)} />
        </View>
        <View style={beside ? s.wordsBeside : s.words}>
          <Text style={[look.text.long, s.title]} maxFontSizeMultiplier={look.grow} accessibilityRole="header">
            That was your year
          </Text>
          <View style={[s.acts, beside && s.actsBeside]}>
            <Btn primary label="Share" uiId="wrapped.share" busy={busy} onPress={onShare} style={s.act} />
            <Btn icon={large ? 'replay' : undefined} label={large ? undefined : 'Play again'} says="Play again" uiId="wrapped.replay" onPress={again} style={large ? undefined : s.act} />
            <Btn label="The numbers" uiId="wrapped.all" onPress={onNumbers} style={s.act} />
          </View>
        </View>
      </View>
    ) : null;

  return (
    <View style={s.fill} testID="wrapped.show">
      <Stage at={sun} light={page ? page.light : 0} byHour={story?.byHour} calm={calm} look={look}>
        {shown && (shown.page.id === 'top' || shown.page.id === 'podium') ? <Standing key={`${run}:${idx}`} {...shown} /> : null}
      </Stage>
      <View
        style={StyleSheet.absoluteFill}
        importantForAccessibility="no"
        onStartShouldSetResponder={() => !!story}
        onResponderGrant={press}
        onResponderMove={move}
        onResponderRelease={release}
        onResponderTerminate={cancel}
      />
      {shown ? (
        <Animated.View
          key={`${run}:${idx}`}
          pointerEvents="box-none"
          style={[StyleSheet.absoluteFill, {transform: [{translateX: pull}], opacity: pull.interpolate({inputRange: [-width / 2, 0, width / 2], outputRange: [0.2, 1, 0.2]})}]}>
          <Come on calm={calm} style={s.page}>
            <YearPage {...shown} end={end} />
          </Come>
        </Animated.View>
      ) : null}
      {page ? (
        <>
          <View style={[s.foot, {bottom: insets.bottom, height: look.height - insets.bottom - look.crest - look.fall}]} pointerEvents="box-none">
            <IconBtn icon="chevronLeft" says="Back" uiId="story.prev" color={colors.text} disabled={idx === 0} onPress={prev} style={s.tool} />
            {calm ? null : <IconBtn icon={held ? 'play' : 'pause'} says={held ? 'Play' : 'Pause'} uiId="story.pause" color={colors.text} disabled={ending} onPress={() => setHeld(!held)} style={s.tool} />}
            <IconBtn icon="chevronRight" says="Next" uiId="story.next" color={colors.text} disabled={ending} onPress={next} style={s.tool} />
          </View>
          <IconBtn icon="close" says="Close" uiId="story.close" color={colors.text} onPress={onNumbers} style={[s.close, {top: insets.top + 8, right: space.page - 10 + insets.right}]} />
        </>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  fill: {flex: 1},
  page: {...StyleSheet.absoluteFill, pointerEvents: 'box-none'},
  foot: {position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10},
  tool: {width: 54, height: 50},
  close: {position: 'absolute'},
  card: {borderRadius: 26, overflow: 'hidden', boxShadow: '0 0 0 1px rgba(226,222,255,0.16), 0 24px 60px -12px rgba(0,0,0,0.8)'},
  above: {alignItems: 'center'},
  beside: {flexDirection: 'row', alignItems: 'center', gap: 44},
  words: {alignItems: 'center', marginTop: 18},
  wordsBeside: {alignItems: 'flex-start', flexShrink: 1},
  title: {color: colors.text},
  acts: {flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 16},
  actsBeside: {justifyContent: 'flex-start', flexWrap: 'wrap'},
  act: {paddingHorizontal: 14},
});
