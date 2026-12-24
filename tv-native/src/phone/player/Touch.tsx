// The picture under a finger (gestures.ts says what each touch means), and what answers it: a light where
// it was pressed twice, the seconds it went, how bright or how loud it is.
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, GestureResponderEvent, PanResponder, StyleSheet, Text, View} from 'react-native';
import type {Session} from '../../playback/session';
import {track} from '../../usage';
import {phoneNative} from '../native';
import {FIXED, motion} from '../theme';
import Icon from '../ui/Icon';
import {decideDrag, DragKind, HOLD_MS, levelAfter, makeTaps, pinchVerdict, seekTarget, sideOf, TAP_GAP_MS, TAP_SLOP_PX} from './gestures';
import {BIG, GLASS, ON_FILM} from './look';
import type {PhoneShell} from './usePhoneShell';

const LEVEL_STAYS_MS = 700;
const HINT_MS = 700;
const RIPPLE = 220;
const JUMP_LINE = 34;

type Level = {kind: 'light' | 'sound'; share: number} | null;
const apart = (e: GestureResponderEvent) => {
  const t = e.nativeEvent.touches;
  return t && t.length > 1 ? Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY) : 0;
};

export default function Touch({p, shell}: {p: Session; shell: PhoneShell}) {
  const now = useRef(shell);
  now.current = shell;
  const [level, setLevel] = useState<Level>(null);
  const [ripples, setRipples] = useState<{key: number; x: number; y: number}[]>([]);
  const ripple = useRef(0);

  const {pan, gone} = useMemo(() => {
    const taps = makeTaps();
    let at = {x: 0, y: 0};
    let kind: DragKind | null = null;
    let several = false;
    let pinch = 0;
    let was = {light: 0.5, sound: 0.5};
    let base = 0;
    let hidden = false;
    let later: ReturnType<typeof setTimeout> | null = null;
    let hold: ReturnType<typeof setTimeout> | null = null;
    let levelOff: ReturnType<typeof setTimeout> | null = null;
    let speed: number | null = null; // what it was before it was held

    const stopHold = () => {
      if (hold) clearTimeout(hold);
      hold = null;
    };
    const letGo = () => {
      stopHold();
      if (speed == null) return false;
      p.set({rate: speed});
      speed = null;
      p.hush();
      return true;
    };
    const drop = () => {
      letGo();
      if (kind === 'seek') now.current.drag.cancel();
      kind = null;
      for (const t of [later, levelOff]) if (t) clearTimeout(t);
    };
    const run = (what: ReturnType<typeof taps.tap>['now']) => {
      if (what === 'show') p.show();
      else if (what === 'hide') p.hide();
      else if (what === 'fill') {
        const fit = now.current.fit === 'fill' ? 'fit' : 'fill';
        now.current.setFit(fit);
      } else if (what) {
        phoneNative.haptic('tick');
        const key = ++ripple.current; // (not the time: a busy phone hands over two taps in one millisecond)
        setRipples(l => [...l.slice(-2), {key, x: at.x, y: at.y}]);
        setTimeout(() => setRipples(l => l.filter(r => r.key !== key)), 620);
        p.skip(what.jump);
      }
    };
    const given = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        at = {x: e.nativeEvent.pageX, y: e.nativeEvent.pageY};
        kind = null;
        several = false;
        pinch = 0;
        hidden = !p.s.controls;
        if (now.current.locked || p.s.panel) return;
        // (read ahead, so the first move has something to move from)
        phoneNative.getBrightness().then(v => (was.light = v));
        phoneNative.getVolume().then(v => (was.sound = v));
        if (p.s.paused || p.ours() || !p.s.pictured) return;
        hold = setTimeout(() => {
          speed = p.s.rate;
          p.set({rate: 2});
          p.tell('Double speed while you hold', undefined, 600000);
          phoneNative.haptic('long');
          track('feat', {f: 'hold_fast'});
        }, HOLD_MS);
      },
      onPanResponderMove: (e, g) => {
        const {place, locked} = now.current;
        if (locked || p.s.panel || speed != null) return;
        if (Math.hypot(g.dx, g.dy) > TAP_SLOP_PX) stopHold();
        if ((e.nativeEvent.touches?.length || 0) > 1 && kind !== 'seek') {
          stopHold();
          several = true;
          const d = apart(e);
          if (!pinch) pinch = d;
          const to = pinchVerdict(pinch, d);
          if (to && to !== now.current.fit) {
            phoneNative.haptic('tick');
            now.current.setFit(to);
          }
          return;
        }
        if (several) return;
        if (!kind) {
          kind = decideDrag(g.dx, g.dy, at, place);
          if (!kind) return;
          if (kind === 'seek') {
            if (!p.s.pictured || !p.dur) return void (kind = null);
            now.current.drag.start();
            base = now.current.drag.from();
          }
        }
        if (kind === 'seek') return now.current.drag.move(seekTarget(base, g.dx, place.width, p.dur));
        const share = levelAfter(was[kind], g.dy, place.height);
        if (kind === 'light') now.current.setLight(share);
        else phoneNative.setVolume(share);
        if (levelOff) clearTimeout(levelOff);
        levelOff = null;
        setLevel({kind, share});
      },
      onPanResponderRelease: (e, g) => {
        const did = kind;
        kind = null;
        if (letGo()) return;
        if (did === 'seek') return now.current.drag.end();
        if (did) {
          levelOff = setTimeout(() => setLevel(null), LEVEL_STAYS_MS);
          return;
        }
        if (several || Math.hypot(g.dx, g.dy) > TAP_SLOP_PX) return;
        if (now.current.locked) return now.current.showUnlock();
        if (p.s.panel) return p.close(); // the picture closes what lies on it
        at = {x: e.nativeEvent.pageX, y: e.nativeEvent.pageY};
        if (later) clearTimeout(later);
        later = null;
        const does = taps.tap(p.s.pictured ? sideOf(at.x, now.current.place.width) : 0, e.nativeEvent.timestamp, hidden);
        run(does.now);
        if (does.later) later = setTimeout(() => run(does.later), TAP_GAP_MS);
      },
      onPanResponderTerminate: () => {
        drop();
        setLevel(null);
      },
    });
    return {pan: given, gone: drop};
  }, [p]);
  // The film failed or ended under a finger: nobody hears it lift. It goes on as fast as it was, from where it was.
  useEffect(() => gone, [gone]);

  return (
    <>
      {/* (the controls and their buttons are what a screen reader walks, not the picture) */}
      <View style={StyleSheet.absoluteFill} {...pan.panHandlers} importantForAccessibility="no" testID="picture" />
      {ripples.map(r => (
        <Ripple key={r.key} x={r.x} y={r.y} />
      ))}
      <Jump p={p} wide={shell.place.wide} />
      {level ? <LevelLine level={level} top={shell.place.top + 10} /> : null}
    </>
  );
}

const Ripple = ({x, y}: {x: number; y: number}) => {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(a, {toValue: 1, duration: 560, useNativeDriver: true}).start();
  }, [a]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[s.ripple, {left: x - RIPPLE / 2, top: y - RIPPLE / 2, opacity: a.interpolate({inputRange: [0, 0.2, 1], outputRange: [1, 1, 0]}), transform: [{scale: a.interpolate({inputRange: [0, 1], outputRange: [0.4, 1.25]})}]}]}
    />
  );
};

/** "+10 s", and more while the presses go on: beside the keys, or over them where the screen is narrow. */
const Jump = ({p, wide}: {p: Session; wide: boolean}) => {
  const side = wide ? 0.14 : 0.16;
  const {hint} = p.s;
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!hint) return;
    a.setValue(1);
    Animated.timing(a, {toValue: 0, duration: motion.out, delay: HINT_MS, useNativeDriver: true}).start();
    const t = setTimeout(() => p.s.hint === hint && p.set({hint: null}), HINT_MS + motion.out);
    return () => clearTimeout(t);
  }, [p, a, hint]);
  if (!hint) return null;
  return (
    <Animated.View pointerEvents="none" style={[s.jump, hint.dir < 0 ? {left: `${side * 100 - 20}%`} : {right: `${side * 100 - 20}%`}, !wide && s.jumpOver, {opacity: a}]}>
      <Text style={[s.jumpWords, ON_FILM]} maxFontSizeMultiplier={FIXED}>{`${hint.dir < 0 ? '−' : '+'}${hint.label}`}</Text>
    </Animated.View>
  );
};

const LevelLine = ({level, top}: {level: NonNullable<Level>; top: number}) => (
  <View style={[s.level, {top}]} pointerEvents="none">
    <View style={[GLASS, s.levelIn]} accessibilityLiveRegion="polite" accessibilityLabel={`${level.kind === 'light' ? 'Brightness' : 'Volume'} ${Math.round(level.share * 100)}`}>
      <Icon name={level.kind === 'light' ? 'brightness' : level.share > 0 ? 'volume' : 'volumeOff'} size={22} />
      <View style={s.levelLine}>
        <View style={[s.levelDone, {width: `${level.share * 100}%`}]} />
      </View>
    </View>
  </View>
);

const s = StyleSheet.create({
  ripple: {position: 'absolute', width: RIPPLE, height: RIPPLE, borderRadius: RIPPLE / 2, experimental_backgroundImage: 'radial-gradient(closest-side, rgba(255,255,255,0.28), rgba(255,255,255,0))'},
  jump: {position: 'absolute', top: 0, bottom: 0, width: '40%', alignItems: 'center', justifyContent: 'center'},
  // (twice as far as it goes up: the words stand in the middle of what is left)
  jumpOver: {paddingBottom: BIG.jumpIcon + JUMP_LINE + 24},
  jumpWords: {fontSize: 27, lineHeight: JUMP_LINE, fontWeight: '700', letterSpacing: -0.5},
  level: {position: 'absolute', left: 0, right: 0, alignItems: 'center'},
  levelIn: {width: 232, height: 48, flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 15, paddingRight: 20},
  levelLine: {flex: 1, height: 5, borderRadius: 5, overflow: 'hidden', backgroundColor: 'rgba(226,222,255,0.24)'},
  levelDone: {height: 5, borderRadius: 5, backgroundColor: '#ffffff'},
});
