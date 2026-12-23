// What the whole show stands on: the edge of a planet, over it the light of this person's own day (every hour
// as high as it was watched), and on the edge a small sun that has run as far as the show has got. The light
// sinks behind the planet and comes up again as the pages ask. Baked pictures (tools/gen_night.py), moved by
// transforms alone.
import React, {useEffect, useMemo} from 'react';
import {Animated, Image, StyleSheet, View} from 'react-native';
import {tween, useValue} from '../anim';
import {GLOW_SRC} from '../Star';
import theme from '../../theme';
import {edgeAt, Look} from './look';
import {raysOf} from './story';

const EDGE_SRC = require('../../assets/year-edge.png');
const AIR_SRC = require('../../assets/year-air.png');
const GROUND_SRC = require('../../assets/year-ground.png');
const RAY_SRC = require('../../assets/year-ray.png');

const FALL = 56; // how far the edge falls in its own picture
const UP = 72; // how high above the crest that picture reaches
const TALL = 130; // and how tall it is

/** The light of a star. */
export const STARLIGHT = '#c8d8ff';
const STEPS = Array.from({length: 13}, (_, i) => i / 12);

const Rays = React.memo(function RaysView({byHour, look}: {byHour: number[] | undefined; look: Look}) {
  const {width, crest, tall, under} = look;
  const wide = (44 * width) / 960;
  return raysOf(byHour).map((r, i) => (
    <Image
      key={i}
      source={RAY_SRC}
      fadeDuration={0}
      resizeMode="stretch"
      style={{
        position: 'absolute',
        left: r.at * width - wide / 2,
        top: edgeAt(look, r.at * width) - crest + under + tall * (1 - r.tall),
        width: wide,
        height: tall * r.tall,
        opacity: r.light,
        tintColor: r.colour,
      }}
    />
  ));
});

function StageView({at, light, byHour, calm, look, children}: {
  // how far the show has got, 0 to 1
  at: Animated.Value;
  // how high the light stands (0: it is not up yet)
  light: number;
  byHour: number[] | undefined;
  calm: boolean;
  look: Look;
  // Stands on the planet, its feet behind the edge.
  children?: React.ReactNode;
}) {
  const {width, crest, fall, tall, under, sun: glow} = look;
  const v = fall / FALL;
  const level = useValue(calm ? light : 0);
  useEffect(() => {
    if (calm) return level.setValue(light);
    const run = tween(level, light, 1400);
    run.start();
    return () => run.stop();
  }, [light, calm, level]);

  const top = crest - UP * v;
  const picture = {position: 'absolute' as const, left: 0, width, height: TALL * v};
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
  const sun = [styles.sun, {left: -glow / 2, top: crest - glow / 2, width: glow, height: glow, transform: moves.sun}];
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* one texture while it moves, not 64 pictures */}
      <Animated.View
        renderToHardwareTextureAndroid
        style={{
          position: 'absolute', left: 0, top: crest - tall, width, height: tall + fall + under,
          opacity: moves.opacity, transform: moves.rise,
        }}>
        {light > 0 ? <Rays byHour={byHour} look={look} /> : null}
      </Animated.View>
      {glow ? (
        <Animated.View style={sun}>
          <Image source={GLOW_SRC} fadeDuration={0} style={[styles.glow, {width: glow, height: glow}]} />
        </Animated.View>
      ) : null}
      <Image source={AIR_SRC} fadeDuration={0} resizeMode="stretch" style={[picture, {top, opacity: 0.65}]} />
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
      <View style={[styles.ground, {top: Math.floor(top + TALL * v) - 1}]} />
      {glow ? (
        <Animated.View style={sun}>
          <View style={styles.dot} />
        </Animated.View>
      ) : null}
    </View>
  );
}

export default React.memo(StageView);

const styles = StyleSheet.create({
  ground: {position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: theme.colors.bg},
  window: {overflow: 'hidden'},
  sun: {position: 'absolute', alignItems: 'center', justifyContent: 'center'},
  glow: {tintColor: STARLIGHT, opacity: 0.7},
  dot: {width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.white},
});
