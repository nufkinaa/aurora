// What the whole show stands on: the edge of a planet, over it the light of this person's own day (every hour
// as high as it was watched), and on the edge a small sun that has run as far as the show has got. The light
// sinks behind the planet and comes up again as the pages ask. Baked pictures (tools/gen_night.py), moved by
// transforms alone.
import React, {useEffect, useMemo} from 'react';
import {Animated, Image, StyleSheet, View} from 'react-native';
import {tween, useValue} from '../anim';
import {GLOW_SRC} from '../Star';
import theme from '../../theme';
import {raysOf} from './story';

const EDGE_SRC = require('../../assets/year-edge.png');
const GROUND_SRC = require('../../assets/year-ground.png');
const RAY_SRC = require('../../assets/year-ray.png');

/** Where the planet stands, for a screen of this size (all of it is a share of the width). */
export const stageOf = (width: number, height: number) => {
  const k = width / 960;
  const fall = 56 * k;
  const crest = height - 88 * k;
  return {
    k,
    // the highest point of the edge, and how far it falls to the sides
    crest,
    fall,
    /** The edge at a place across the screen. */
    edgeAt: (x: number) => crest + fall * (2 * (x / width) - 1) ** 2,
  };
};
const UP = 72; // how high above the crest the edge's own picture reaches
const TALL = 245; // the highest ray
const UNDER = 18; // how deep the rays' feet stand behind the planet

const SUN = 128; // its glow

/** The light of a star. */
export const STARLIGHT = '#c8d8ff';
const STEPS = Array.from({length: 13}, (_, i) => i / 12);

const Rays = React.memo(function RaysView({byHour, width, height}: {byHour: number[] | undefined; width: number; height: number}) {
  const {k, crest, edgeAt} = stageOf(width, height);
  const tall = TALL * k;
  return raysOf(byHour).map((r, i) => (
    <Image
      key={i}
      source={RAY_SRC}
      fadeDuration={0}
      resizeMode="stretch"
      style={{
        position: 'absolute',
        left: r.at * width - 22 * k,
        top: edgeAt(r.at * width) - crest + UNDER * k + tall * (1 - r.tall),
        width: 44 * k,
        height: tall * r.tall,
        opacity: r.light,
        tintColor: r.colour,
      }}
    />
  ));
});

function StageView({at, light, byHour, calm, width, height, children}: {
  // how far the show has got, 0 to 1
  at: Animated.Value;
  // how high the light stands (0: it is not up yet)
  light: number;
  byHour: number[] | undefined;
  calm: boolean;
  width: number;
  height: number;
  // Stands on the planet, its feet behind the edge.
  children?: React.ReactNode;
}) {
  const {k, crest, fall} = stageOf(width, height);
  const level = useValue(calm ? light : 0);
  useEffect(() => {
    if (calm) return level.setValue(light);
    const run = tween(level, light, 1400);
    run.start();
    return () => run.stop();
  }, [light, calm, level]);

  const tall = TALL * k;
  const top = crest - UP * k;
  const picture = {position: 'absolute' as const, left: 0, width, height: 130 * k};
  // (made once: a page's pieces arriving must not touch what is moving)
  const moves = useMemo(
    () => ({
      sun: [
        {translateX: at.interpolate({inputRange: [0, 1], outputRange: [0, width]})},
        {translateY: at.interpolate({inputRange: STEPS, outputRange: STEPS.map(p => fall * (2 * p - 1) ** 2)})},
      ],
      window: [{translateX: at.interpolate({inputRange: [0, 1], outputRange: [-width, 0]})}],
      still: [{translateX: at.interpolate({inputRange: [0, 1], outputRange: [width, 0]})}],
      opacity: level.interpolate({inputRange: [0, 0.35, 1], outputRange: [0, 1, 1]}),
      rise: [{translateY: level.interpolate({inputRange: [0, 1], outputRange: [tall * 0.7, 0]})}],
    }),
    [at, level, width, fall, tall],
  );
  const sun = [styles.sun, {top: crest - SUN / 2, transform: moves.sun}];
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* one texture while it moves, not 64 pictures */}
      <Animated.View
        renderToHardwareTextureAndroid
        style={{
          position: 'absolute', left: 0, top: crest - tall, width, height: tall + fall + UNDER * k,
          opacity: moves.opacity, transform: moves.rise,
        }}>
        {light > 0 ? <Rays byHour={byHour} width={width} height={height} /> : null}
      </Animated.View>
      <Animated.View style={sun}>
        <Image source={GLOW_SRC} fadeDuration={0} style={styles.glow} />
      </Animated.View>
      <Image source={EDGE_SRC} fadeDuration={0} resizeMode="stretch" style={[picture, {top, opacity: 0.22}]} />
      {/* the lit part: a window that slides in from the left, its picture sliding back to stay in place */}
      <Animated.View style={[picture, styles.window, {top, transform: moves.window}]}>
        <Animated.Image
          source={EDGE_SRC}
          fadeDuration={0}
          resizeMode="stretch"
          style={[picture, {top: 0, transform: moves.still}]}
        />
      </Animated.View>
      {children}
      <Image source={GROUND_SRC} fadeDuration={0} resizeMode="stretch" style={[picture, {top}]} />
      <View style={[styles.ground, {top: Math.floor(top + 130 * k) - 1}]} />
      <Animated.View style={sun}>
        <View style={styles.dot} />
      </Animated.View>
    </View>
  );
}

export default React.memo(StageView);

const styles = StyleSheet.create({
  ground: {position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: theme.colors.bg},
  window: {overflow: 'hidden'},
  sun: {position: 'absolute', left: -SUN / 2, width: SUN, height: SUN, alignItems: 'center', justifyContent: 'center'},
  glow: {width: SUN, height: SUN, tintColor: STARLIGHT, opacity: 0.7},
  dot: {width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.white},
});
