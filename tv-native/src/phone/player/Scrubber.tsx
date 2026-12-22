// The line of the film: how far it is, in the light's own colours, which belong to the whole of it and
// are uncovered as it goes. A finger on it, or one drawn sideways over the picture, moves its marker, with
// the picture of that second above. Only transforms move.
import React, {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {AccessibilityActionEvent, Animated, PanResponder, StyleSheet, Text, View} from 'react-native';
import ScrubThumb, {thumbOuterWidth} from '../../playback/ScrubThumb';
import {fmt, Session} from '../../playback/session';
import {FIXED, ramp} from '../theme';
import {Drag, landmarks} from './drag';
import {LINE, ON_FILM} from './look';

const STEP_S = 10;

/** What the finger says, drawn again only when `read` answers something else. */
function useDragged<T>(drag: Drag, read: (at: number | null) => T): T {
  return useSyncExternalStore(drag.at.subscribe, () => read(drag.at.get()));
}

const Time = ({drag, sec, says, end}: {drag: Drag; sec: number; says: (at: number) => string; end?: boolean}) => {
  const words = useDragged(drag, at => says(at ?? sec));
  return (
    <Text style={[s.time, ON_FILM, end && s.end]} maxFontSizeMultiplier={FIXED} importantForAccessibility="no">
      {words}
    </Text>
  );
};

const Tip = ({p, drag, x, wide}: {p: Session; drag: Drag; x: Animated.Value; wide: number}) => {
  const {pics, hint, current} = p.s;
  // (a jump shows where it lands for as long as its words are up)
  const sec = useDragged(drag, at => (at == null ? null : Math.floor(at)));
  const at = sec ?? (hint ? current : null);
  if (at == null || !wide || (sec == null && !pics)) return null;
  const w = pics ? thumbOuterWidth(LINE.thumb) : 80;
  const half = w / 2 / wide;
  const left = half < 0.5 ? x.interpolate({inputRange: [half, 1 - half], outputRange: [0, wide - w], extrapolate: 'clamp'}) : 0;
  return (
    <Animated.View style={[s.tip, {width: w, transform: [{translateX: left}]}]} pointerEvents="none">
      {pics ? <ScrubThumb index={pics.index} sources={pics.sources} t={at} width={LINE.thumb} showTime={false} /> : null}
      <Text style={[s.tipTime, ON_FILM]} maxFontSizeMultiplier={FIXED}>
        {fmt(at)}
      </Text>
    </Animated.View>
  );
};

export default function Scrubber({p, drag}: {p: Session; drag: Drag}) {
  const {current, duration, buffered, marks} = p.s;
  const [wide, setWide] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  const box = useRef({wide: 0, x: 0});
  box.current.wide = wide;

  useEffect(() => {
    // (handed to the native side once: from then on a set value costs no drawing here)
    Animated.timing(x, {toValue: 0, duration: 1, useNativeDriver: true}).start();
    return drag.at.subscribe(() => {
      const at = drag.at.get();
      if (at != null && p.dur) x.setValue(at / p.dur);
    });
  }, [p, drag, x]);
  useEffect(() => {
    if (drag.at.get() == null) x.setValue(duration ? Math.max(0, Math.min(1, current / duration)) : 0);
  }, [drag, x, current, duration, wide]);

  const pan = useMemo(() => {
    const secAt = (px: number) => (Math.max(0, Math.min(1, px / Math.max(1, box.current.wide))) || 0) * p.dur;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => p.dur > 0,
      onMoveShouldSetPanResponder: () => p.dur > 0,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        box.current.x = e.nativeEvent.locationX;
        drag.start(secAt(box.current.x));
      },
      onPanResponderMove: (_, g) => drag.move(secAt(box.current.x + g.dx)),
      onPanResponderRelease: () => drag.end(),
      onPanResponderTerminate: () => drag.cancel(),
    });
  }, [p, drag]);

  const act = (e: AccessibilityActionEvent) => {
    p.looseSeek = true;
    p.seekTo((p.pendingSeek ?? p.cur) + (e.nativeEvent.actionName === 'increment' ? STEP_S : -STEP_S));
    p.show();
  };
  const share = (sec: number) => (duration ? Math.max(0, Math.min(1, sec / duration)) : 0);
  const out = x.interpolate({inputRange: [0, 1], outputRange: [-wide, 0]});
  const back = x.interpolate({inputRange: [0, 1], outputRange: [wide, 0]});
  return (
    <View style={s.row}>
      <Time drag={drag} sec={current} says={fmt} />
      <View
        style={s.track}
        onLayout={e => setWide(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Where the film is"
        accessibilityValue={{text: duration ? `${fmt(current)} of ${fmt(duration)}` : fmt(current)}}
        accessibilityActions={[{name: 'increment'}, {name: 'decrement'}]}
        onAccessibilityAction={act}
        {...pan.panHandlers}>
        <View style={s.line} pointerEvents="none">
          <View style={[s.whole, s.ready, {transform: [{translateX: wide * (share(buffered) - 1)}]}]} />
          <Animated.View style={[s.whole, s.done, {transform: [{translateX: out}]}]}>
            <Animated.View style={[s.whole, s.light, {transform: [{translateX: back}]}]} />
          </Animated.View>
          {marks >= 0 && duration ? landmarks(p).map(t => <View key={t} style={[s.mark, {left: share(t) * wide - 1.5}]} />) : null}
        </View>
        <Animated.View pointerEvents="none" style={[s.dot, {transform: [{translateX: Animated.add(Animated.multiply(x, wide), -LINE.dot / 2)}]}]} />
        <Tip p={p} drag={drag} x={x} wide={wide} />
      </View>
      <Time drag={drag} sec={current} says={at => (duration ? `−${fmt(Math.max(0, duration - at))}` : '')} end />
    </View>
  );
}

const s = StyleSheet.create({
  // (the finger's own room is taller than the row)
  row: {height: LINE.tall, flexDirection: 'row', alignItems: 'center', gap: 10},
  time: {minWidth: 46, fontSize: 14.8, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums']},
  end: {textAlign: 'right'},
  track: {flex: 1, height: LINE.touch, marginVertical: (LINE.tall - LINE.touch) / 2, justifyContent: 'center'},
  line: {height: LINE.line, borderRadius: LINE.line, overflow: 'hidden', backgroundColor: 'rgba(226,222,255,0.24)'},
  whole: {...StyleSheet.absoluteFill},
  ready: {backgroundColor: 'rgba(226,222,255,0.26)'},
  done: {overflow: 'hidden'},
  light: {experimental_backgroundImage: ramp.track},
  mark: {position: 'absolute', top: 0, bottom: 0, width: 3, backgroundColor: 'rgba(4,4,9,0.92)'},
  dot: {position: 'absolute', left: 0, width: LINE.dot, height: LINE.dot, borderRadius: LINE.dot, backgroundColor: '#ffffff', boxShadow: '0 1px 6px rgba(0,0,0,0.5)'},
  tip: {position: 'absolute', left: 0, bottom: LINE.touch, alignItems: 'center', gap: 4},
  tipTime: {fontSize: 16, lineHeight: 22, fontWeight: '700', fontVariant: ['tabular-nums']},
});
