// Aurora Play — the living sky of a story (Wrapped 2026), for the TV and the
// phone: the website's aurora curtains (public/js/play/skyroom.js), as cheap
// as they can be made.
//
// ONE small baked picture of a curtain (tools/gen_wrapped_curtain.py: white,
// only its alpha), drawn twice over the room and tinted with a MOOD. When the
// chapter's mood changes the two take turns: the waiting one is given the
// new colour and they cross-fade. When the story moves on the pair slides a
// little sideways (the pan). Both are ONE opacity pair and ONE translate on
// the native driver, for under a second — and between two chapters nothing
// here draws at all: no sway, no loop, no blur. That is what a weak TV GPU
// can afford; the website's slow sway is left out on purpose.
//
// Calm: the mood and the place change at once.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, View} from 'react-native';
import {tween, useValue} from './anim';

export const CURTAIN_SRC = require('../assets/play-curtain.png');

export type Mood = 'green' | 'gold' | 'rose' | 'violet' | 'teal';
export const MOOD_TINT: Record<Mood, string> = {
  green: '#5cf5b8',
  gold: '#ffcd60',
  rose: '#ff86d0',
  violet: '#a083ff',
  teal: '#3ad3e6',
};

const OVER = 0.14; // how much wider than the screen the curtain is: the pan's whole travel
const FADE_MS = 900;

export default function Sky({
  mood,
  pan = 0,
  calm = false,
  width,
  height,
  strength = 0.44,
}: {
  mood: Mood;
  pan?: number; // where the story is, 0 (first chapter) .. 1 (last)
  calm?: boolean;
  width: number;
  height: number;
  strength?: number; // the curtain's opacity when it is the one showing
}) {
  const [tints, setTints] = useState<[Mood, Mood]>([mood, mood]);
  const on = useRef(0);
  const a = useValue(strength);
  const b = useValue(0);
  const slide = useValue(pan);
  const shown = useRef(mood);

  useEffect(() => {
    if (shown.current === mood) return;
    shown.current = mood;
    const next = 1 - on.current;
    on.current = next;
    setTints(t => (next === 0 ? [mood, t[1]] : [t[0], mood]));
    const [up, down] = next === 0 ? [a, b] : [b, a];
    if (calm) {
      up.setValue(strength);
      down.setValue(0);
      return;
    }
    const run = Animated.parallel([tween(up, strength, FADE_MS), tween(down, 0, FADE_MS)]);
    run.start();
    return () => run.stop();
  }, [mood, calm, strength, a, b]);

  useEffect(() => {
    const to = Math.max(0, Math.min(1, pan || 0));
    if (calm) {
      slide.setValue(to);
      return;
    }
    const run = tween(slide, to, FADE_MS);
    run.start();
    return () => run.stop();
  }, [pan, calm, slide]);

  const w = Math.round(width * (1 + OVER));
  const h = Math.round(height * 0.82);
  const box = {position: 'absolute' as const, left: 0, top: -Math.round(height * 0.08), width: w, height: h};
  return (
    <Animated.View
      pointerEvents="none"
      testID="play.sky"
      style={[StyleSheet.absoluteFill, {transform: [{translateX: slide.interpolate({inputRange: [0, 1], outputRange: [0, -Math.round(width * OVER)]})}]}]}>
      <View style={box}>
        <Animated.Image source={CURTAIN_SRC} fadeDuration={0} resizeMode="stretch" style={{width: w, height: h, tintColor: MOOD_TINT[tints[0]], opacity: a}} />
      </View>
      <View style={box}>
        <Animated.Image source={CURTAIN_SRC} fadeDuration={0} resizeMode="stretch" style={{width: w, height: h, tintColor: MOOD_TINT[tints[1]], opacity: b}} />
      </View>
    </Animated.View>
  );
}
