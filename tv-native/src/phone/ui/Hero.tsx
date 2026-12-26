// The picture that carries a page, cut along the horizon: one title, its name, its facts, its one white
// button, and the light along the edge as far as you are through it. Home's suggestion, a title's page.
// Put another title in and the picture, the words and the light move over to it.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Image, PanResponder, StyleSheet, Text, View, ViewStyle, useWindowDimensions} from 'react-native';
import {useSides} from './sides';
import {cardWidth, GOING_WORDS} from './Card';
import {useDockHeight} from './Dock';
import {useAboveDock} from './foot';
import Icon from './Icon';
import {logoArt} from './Pic';
import Rise from './Rise';
import type {HeroItem, ImgSource} from '../../api';
import {sizedArt} from '../../cardArt';
import Ends from '../../components/Ends';
import {imdbOf} from '../../leadWords';
import AuroraHeroArt from '../../specs/AuroraHeroArtNativeComponent';
import {HereMark, Tags} from '../../title/CopyWords';
import type {Tag} from '../../title/formats';
import {endsWords} from '../../when';
import {colors, EASE, motion, ramp, size, space, tight, type} from '../theme';

const HUB = 'https://images.metahub.space';
const ART_PX = 1280;
const headers = (s: ImgSource | null) => (s?.headers ? JSON.stringify(s.headers) : '');

/** Three quarters of the screen; all of it above the dock when the phone lies on its side. */
const useHeroHeight = () => {
  const {width, height} = useWindowDimensions();
  const dock = useDockHeight();
  return width > height ? Math.max(330, height - dock) : Math.max(520, Math.min(height * 0.74, 620));
};

/** Home's. What somebody is in the middle of stands whole under it, over the dock, so it has what that leaves:
 *  on a small one its words draw closer (`low`), on the smallest still more (`least`: the name keeps clear of the
 *  bar over it). The story is for a tablet's width. (A phone on its side has no room for both.) */
type Low = false | 'low' | 'least';
export type HomeHero = {h: number; low: Low; story: boolean};
const LETTERS = 30 + GOING_WORDS; // the heading, the cards' words
const AIR = 22 + 6 + 12; // the gap, the cards' own air, a breath
export const useHomeHero = () => {
  const {width, height, fontScale} = useWindowDimensions();
  const dock = useDockHeight();
  const usual = useHeroHeight();
  return (going: boolean): HomeHero => {
    // (sideways very large letters leave no room for both: the name ran into the phone's clock)
    if (!going || height < 480) return {h: usual, low: false, story: width >= 600 && (height >= 480 || fontScale <= 1.4)};
    const left = height - dock - AIR - LETTERS * fontScale - (cardWidth(width, true) * 9) / 16;
    const h = Math.round(Math.max(286, Math.min(left, 620)));
    const room = h - 120 * (fontScale - 1); // (larger letters take more of it)
    return {h, low: room < 330 ? 'least' : room < 390 && 'low', story: width >= 600 && h >= 450};
  };
};

/** How far the words go up so the buttons under them stand clear of what is at the foot (a playing TV's bar). */
const useLift = (h: number, foot: number) => {
  const {height} = useWindowDimensions();
  const over = useAboveDock();
  const hidden = h + useDockHeight() + over - height;
  const by = over ? Math.max(0, hidden + 8 - foot) : 0;
  const lift = useRef(new Animated.Value(by)).current;
  useEffect(() => {
    Animated.timing(lift, {toValue: by, duration: motion.in, easing: EASE, useNativeDriver: true}).start();
  }, [by, lift]);
  return {by, lift};
};

/** Sideways the words stand beside the picture, as on the website's wide page. */
export const useSideways = () => {
  const {width, height} = useWindowDimensions();
  return width > height;
};

export type Fact = string | {score: number | string} | {ends: number} | {/** on the server */ here: string} | {tags: Tag[]};
type Props = {
  item: HeroItem;
  /** its drawn name, when that is not the catalogue's: a file on this phone; null: it has none */
  name?: string | null;
  /** how far through, 0 to 1: the light, and the sun that stands where it ends */
  share?: number;
  /** how strongly the light shines (a title seen to its end: faintly) */
  power?: number;
  facts?: (Fact | null | undefined | false)[];
  /** under the facts: is it on the server, and what is it */
  copy?: React.ReactNode;
  /** the line over the big fact: an episode's number and name */
  small?: string | null;
  /** the line over the facts: why it is suggested */
  why?: string | null;
  big?: string | null;
  story?: string | null;
  /** the buttons: Btn primary with `wide`, the others beside it */
  children?: React.ReactNode;
  /** under the buttons: a title's tools. More words lie on the picture then, so it is darker and they stand lower. */
  after?: React.ReactNode;
  /** it is on its way: the picture rests, and the light comes up behind the words */
  waiting?: boolean;
  /** Home's own height; `low`: its words stand close */
  height?: number;
  low?: Low;
  /** a finger drawn across it: to the next one, or back (-1) */
  onSwipe?: (by: 1 | -1) => void;
};

const EDGE = 24; // (from there Android's own gesture begins; x0 is not known yet when it is asked)
const ENOUGH = 56;
/** The words go a little way with the finger. */
function useSwipe(onSwipe: Props['onSwipe']) {
  const {width} = useWindowDimensions();
  const now = useRef({onSwipe, width});
  now.current = {onSwipe, width};
  const [swipe] = useState(() => {
    const dx = new Animated.Value(0);
    const back = () => Animated.timing(dx, {toValue: 0, duration: motion.in, easing: EASE, useNativeDriver: true}).start();
    const pan = PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => !!now.current.onSwipe && g.numberActiveTouches === 1 && g.moveX - g.dx > EDGE && g.moveX - g.dx < now.current.width - EDGE && Math.abs(g.dx) > 12 && Math.abs(g.dx) > 1.6 * Math.abs(g.dy),
      onPanResponderMove: (_, g) => dx.setValue(g.dx),
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_, g) => {
        back();
        if (Math.abs(g.dx) > ENOUGH) now.current.onSwipe?.(g.dx < 0 ? 1 : -1);
      },
      onPanResponderTerminate: back,
    });
    const opacity = dx.interpolate({inputRange: [-200, 0, 200], outputRange: [0.3, 1, 0.3], extrapolate: 'clamp'});
    return {pan: pan.panHandlers, x: Animated.multiply(dx, 0.35), opacity};
  });
  return swipe;
}

export default function Hero({item, name, share = 0, power, facts, copy, small, why, big, story, children, after, waiting, height, low, onSwipe}: Props) {
  const usual = useHeroHeight();
  const h = height || usual;
  const beside = useSideways();
  const key = item.showId || item.id || item.imdbId;
  const own = !!(after || waiting); // a title's own page: Back stands at its top
  const {by, lift} = useLift(h, size.bend + (beside ? 24 : own ? 26 : 40));
  const {out} = useSides();
  const swipe = useSwipe(onSwipe);

  // the words of another title come up in the place of the last ones
  const up = useRef(new Animated.Value(1)).current;
  const was = useRef(key);
  useEffect(() => {
    if (was.current === key) return;
    was.current = key;
    up.setValue(0);
    Animated.timing(up, {toValue: 1, duration: 420, easing: EASE, useNativeDriver: true}).start();
  }, [key, up]);

  return (
    <View style={{height: h}} {...(onSwipe ? swipe.pan : null)}>
      <Art item={item} share={share} power={power} bend={size.bend} out={out}>
        {beside ? null : own ? <View style={[StyleSheet.absoluteFill, s.deep]} /> : null}
        {waiting ? <View style={[StyleSheet.absoluteFill, s.rest]} /> : null}
        {waiting ? <Rise /> : null}
      </Art>
      {beside ? <Shade out={out} /> : null}
      <Animated.View style={[s.say, (own || low) && s.sayLow, low === 'least' && s.sayLeast, beside && s.sayBeside, beside && own && s.sayPast, beside && !!after && s.sayWide, {opacity: Animated.multiply(up, swipe.opacity), transform: [{translateX: swipe.x}, {translateY: Animated.subtract(up.interpolate({inputRange: [0, 1], outputRange: [10, 0]}), lift)}]}]}>
        <Say item={item} name={name} facts={facts} copy={copy} small={small} why={why} low={low} big={big} story={beside && by ? null : story} />
        {beside && after ? (
          // (there is no height for two rows of them)
          <View style={s.oneRow}>
            <View style={s.actsFirst}>{children}</View>
            <View style={s.afterBeside}>{after}</View>
          </View>
        ) : (
          <>
            <View style={[s.acts, low && s.actsLow, beside && s.actsBeside]}>{children}</View>
            {after}
          </>
        )}
      </Animated.View>
    </View>
  );
}

/** The one on this phone, the catalogue's artwork, else what the title itself has. */
export const nameArt = (item: HeroItem) => (imdbOf(item) ? sizedArt(logoArt(imdbOf(item)!), 640) : null);
export const heroArt = (item: HeroItem) => sizedArt(imdbOf(item) && !item.backdrop?.startsWith('file:') ? `${HUB}/background/medium/${imdbOf(item)}/img` : item.backdrop, ART_PX);

/** A title's picture, the shade its words lie on, and the horizon it ends at (`bend` 0: no edge of its own). */
export function Art({item, share = 0, power, bend, out, children}: {item: HeroItem; share?: number; power?: number; bend: number; /** past the camera's strip */ out?: ViewStyle | null; /** lies on it, cut along its edge */ children?: React.ReactNode}) {
  const first = heroArt(item);
  const poster = item.cover || item.poster;
  const second = sizedArt(item.backdrop || poster, item.backdrop ? ART_PX : 480);
  return (
    <AuroraHeroArt
      style={[StyleSheet.absoluteFill, out]}
      pointerEvents="none"
      uri={first?.uri || ''}
      headersJson={headers(first)}
      fallbackUri={second?.uri || ''}
      fallbackHeadersJson={headers(second)}
      // a poster stretched over the screen is only its colours
      fallbackBlur={item.backdrop ? 0 : 18}
      progress={share}
      power={power}
      bend={bend}>
      {children}
    </AuroraHeroArt>
  );
}

/** Under words that stand beside the picture's middle. */
export const Shade = ({out}: {out?: ViewStyle | null}) => <View pointerEvents="none" style={[s.shade, out]} />;

/** Its name, its facts and a line or two about it. */
export function Say({item, name, facts, copy, small, why, low, big, story}: Pick<Props, 'item' | 'name' | 'facts' | 'copy' | 'small' | 'why' | 'low' | 'big' | 'story'>) {
  const beside = useSideways();
  const shown = low && why ? [] : (facts || []).filter((f): f is Fact => !!f); // (there is room for one of them)
  return (
    <>
      <Name key={`${item.showId || item.id} ${imdbOf(item)}`} name={item.showTitle || item.title || ''} imdb={imdbOf(item)} file={name} left={beside} low={low} />
      {why ? (
        <Text style={[type.name, s.why, low && s.whyLow, beside && s.left]} numberOfLines={low === 'least' ? 1 : 2} textBreakStrategy="balanced">
          {why}
        </Text>
      ) : null}
      {shown.length ? <Facts of={shown} left={beside} close={!!why} /> : null}
      {copy}
      {small ? (
        <Text style={[type.name, s.small, beside && s.left]} numberOfLines={2} textBreakStrategy="balanced">
          {small}
        </Text>
      ) : null}
      {big ? (
        <Text style={[type.fact, s.big, !small && shown.length > 0 && s.apart, beside && s.left]}>{big}</Text>
      ) : null}
      {story ? (
        <Text style={[type.body, s.story, beside && s.left]} numberOfLines={2}>
          {story}
        </Text>
      ) : null}
    </>
  );
}

const said = (f: Fact) => (typeof f === 'string' ? f : 'ends' in f ? endsWords(f.ends) : 'here' in f ? f.here : 'tags' in f ? f.tags.map(t => t.words).join(', ') : `Score ${f.score}`);
/** What there is to know at a glance, a dot between each: the score with its star, the year, the length. */
export function Facts({of, left, close}: {of: Fact[]; /** beside something, not in the middle */ left?: boolean; /** under a line it belongs to */ close?: boolean}) {
  // where each one stands: the first of a second line has no dot before it
  const [rows, setRows] = useState<number[]>([]);
  return (
    <View style={[s.facts, left && s.factsLeft, close && s.factsClose]} accessible accessibilityLabel={of.map(said).join(', ')}>
      {of.map((f, i) => (
        <View
          key={i}
          style={s.fact}
          onLayout={e => {
            const {y} = e.nativeEvent.layout;
            if (rows[i] !== y) setRows(r => Object.assign([...r], {[i]: y}));
          }}>
          {i ? <View style={[s.dot, rows[i] > rows[i - 1] + 8 && s.noDot]} /> : null}
          {typeof f === 'string' ? (
            <Text style={[type.buttonSmall, s.onPicture]}>{f}</Text>
          ) : 'ends' in f ? (
            <Ends seconds={f.ends} style={[type.buttonSmall, s.onPicture]} />
          ) : 'here' in f ? (
            <HereMark words={f.here} />
          ) : 'tags' in f ? (
            <Tags of={f.tags} over />
          ) : (
            <>
              <Icon name="star" size={15} color={colors.star} />
              <Text style={[type.buttonSmall, s.score]}>{f.score}</Text>
            </>
          )}
        </View>
      ))}
    </View>
  );
}

// ---- the name ---------------------------------------------------------------------------------------
const LOGO = {w: 280, h: 104};
const LOW = 0.72; // sideways there is less height for it
const LEAST = {w: 210, h: 52};
const SLOW = 900;
// Every drawn name this run has asked for: its size on screen, or null when the title has none.
type Drawn = {width: number; height: number};
const drawn = new Map<string, Drawn | null>();

/** The title's own drawn name; typed when it has none, or while it takes its time. */
export function Name({name, imdb, file, left, low}: {name: string; imdb: string | null; file?: string | null; /** beside something, not in the middle */ left?: boolean; /** there is little height */ low?: Low}) {
  const src = file !== undefined ? sizedArt(file, 640) : imdb ? sizedArt(logoArt(imdb), 640) : null;
  const [got, setGot] = useState<{of?: string; box?: Drawn | null}>({});
  // (the same name from another place, as the connection goes or comes back, is as large as it was)
  const box = !src ? null : got.of === src.uri ? got.box : drawn.has(src.uri) ? drawn.get(src.uri) : got.box || undefined;
  const [slow, setSlow] = useState(false);
  const waits = !!src && box === undefined;
  useEffect(() => {
    if (!waits) return;
    const t = setTimeout(() => setSlow(true), SLOW);
    return () => clearTimeout(t);
  }, [waits]);
  const learn = (v: Drawn | null) => {
    drawn.set(src!.uri, v);
    setGot({of: src!.uri, box: v});
  };
  const long = name.length > 26;
  const typed = (
    <Text style={[s.typed, (long || left || low) && s.long, left && [s.left, s.typedBeside]]} numberOfLines={low === 'least' ? 2 : 4} textBreakStrategy="balanced" maxFontSizeMultiplier={1.1} accessibilityRole="header">
      {name}
    </Text>
  );
  if (!src || box === null) return typed;
  const k = low === 'least' && box ? Math.min(1, LEAST.w / box.width, LEAST.h / box.height) : left || low ? LOW : 1;
  const at = box && {width: box.width * k, height: box.height * k};
  return (
    <View style={[s.room, low && s.roomLow, low === 'least' && s.roomLeast, left && s.roomBeside]} accessible accessibilityRole="header" accessibilityLabel={name}>
      {slow && !box ? typed : null}
      <Image
        source={src}
        resizeMode="contain"
        fadeDuration={box ? 0 : 260}
        style={at || s.unknown}
        onLoad={e => {
          const {width, height} = e.nativeEvent.source;
          const k = width && height ? Math.min(LOGO.w / width, LOGO.h / height) : 0;
          learn(k ? {width: Math.round(width * k), height: Math.round(height * k)} : null);
        }}
        onError={() => learn(null)}
      />
    </View>
  );
}

const s = StyleSheet.create({
  say: {position: 'absolute', left: space.page, right: space.page, bottom: size.bend + 40, alignItems: 'center'},
  sayLow: {bottom: size.bend + 26},
  sayLeast: {bottom: size.bend + 14},
  deep: {experimental_backgroundImage: ramp.deep},
  rest: {backgroundColor: 'rgba(7,7,13,0.38)'},
  sayBeside: {bottom: size.bend + 24, maxWidth: 440, alignItems: 'flex-start'},
  shade: {...StyleSheet.absoluteFill, experimental_backgroundImage: ramp.beside},
  left: {textAlign: 'left'},
  typedBeside: {maxWidth: 440},
  room: {minHeight: LOGO.h, justifyContent: 'flex-end', alignItems: 'center'},
  roomLow: {minHeight: LOGO.h * LOW},
  roomLeast: {minHeight: LEAST.h},
  roomBeside: {minHeight: LOGO.h * LOW, alignItems: 'flex-start'},
  unknown: {position: 'absolute', bottom: 0, width: LOGO.w, height: LOGO.h},
  typed: {
    color: colors.text,
    ...tight(40, 42),
    fontWeight: '700',
    letterSpacing: -1.6,
    maxWidth: 320,
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowRadius: 18,
    textShadowOffset: {width: 0, height: 4},
  },
  long: {...tight(32, 34), letterSpacing: -1.2, maxWidth: 340},
  facts: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 27, rowGap: 4, marginTop: 14},
  factsLeft: {justifyContent: 'flex-start'},
  factsClose: {marginTop: 2},
  why: {color: colors.onPicture, textAlign: 'center', marginTop: 14},
  whyLow: {marginTop: 8},
  fact: {flexDirection: 'row', alignItems: 'center', gap: 5},
  // (in the space between two of them: a line of any length stands in the middle)
  dot: {position: 'absolute', left: -15, width: 3, height: 3, borderRadius: 2, backgroundColor: colors.onPicture, opacity: 0.5},
  noDot: {opacity: 0},
  onPicture: {color: colors.onPicture},
  score: {color: colors.star},
  small: {color: colors.onPicture, textAlign: 'center', marginTop: 14, fontSize: 16},
  big: {marginTop: 1, textAlign: 'center'},
  apart: {marginTop: 12},
  story: {color: '#d5d3e4', textAlign: 'center', marginTop: 8, fontSize: 16.6},
  acts: {alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 18},
  actsLow: {marginTop: 13},
  // (the white one keeps a width of its own, the row does not cross the screen)
  actsBeside: {alignSelf: 'flex-start', minWidth: 370},
  // (Back stands at the page's edge, and there is no height to stand under it)
  sayPast: {left: space.page + size.tap - 8},
  sayWide: {maxWidth: 640},
  oneRow: {flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 20},
  actsFirst: {width: 270, flexDirection: 'row'},
  afterBeside: {flex: 1, minWidth: 0},
});
