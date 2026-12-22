// The picture that carries a page, cut along the horizon: one title, its name, its facts, its one white
// button, and the light along the edge as far as you are through it. Home's first screen, a title's page.
// Put another title in and the picture, the words and the light move over to it.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Image, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {useDockHeight} from './Dock';
import {useAboveDock} from './foot';
import Icon from './Icon';
import {logoArt} from './Pic';
import Rise from './Rise';
import {artPath, HeroItem, imgSrc, ImgSource} from '../../api';
import Ends from '../../components/Ends';
import {imdbOf} from '../../leadWords';
import AuroraHeroArt from '../../specs/AuroraHeroArtNativeComponent';
import {endsWords} from '../../when';
import {Ink, phoneNative} from '../native';
import {colors, EASE, motion, ramp, size, space, type} from '../theme';

const HUB = 'https://images.metahub.space';
const ART_PX = 1280;
const sized = (url: string | null | undefined, px: number): ImgSource | null => (url ? imgSrc(artPath(url, px) || url) : null);
const headers = (s: ImgSource | null) => (s?.headers ? JSON.stringify(s.headers) : '');

/** Three quarters of the screen; all of it above the dock when the phone lies on its side. */
export const useHeroHeight = () => {
  const {width, height} = useWindowDimensions();
  const dock = useDockHeight();
  return width > height ? Math.max(330, height - dock) : Math.max(520, Math.min(height * 0.74, 620));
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

export type Fact = string | {score: number | string} | {ends: number};
type Props = {
  item: HeroItem;
  /** how far through, 0 to 1: the light, and the sun that stands where it ends */
  share?: number;
  /** how strongly the light shines (a title seen to its end: faintly) */
  power?: number;
  facts?: (Fact | null | undefined | false)[];
  /** the line over the big fact: an episode's number and name */
  small?: string | null;
  big?: string | null;
  /** seconds until it is over, started now: said beside the big fact */
  ends?: number;
  story?: string | null;
  /** the buttons: Btn primary with `wide`, the others beside it */
  children?: React.ReactNode;
  /** under the buttons: a title's tools. More words lie on the picture then, so it is darker and they stand lower. */
  after?: React.ReactNode;
  /** it is on its way: the picture rests, and the light comes up behind the words */
  waiting?: boolean;
};

export default function Hero({item, share = 0, power, facts, small, big, ends, story, children, after, waiting}: Props) {
  const h = useHeroHeight();
  const beside = useSideways();
  const key = item.showId || item.id || item.imdbId;
  const own = !!(after || waiting); // a title's own page: Back stands at its top
  const {by, lift} = useLift(h, size.bend + (beside ? 24 : own ? 26 : 40));
  const {width} = useWindowDimensions();
  const aside = by && beside && own && width > 700 ? size.tap / by : 0; // (past Back, not under it)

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
    <View style={{height: h}}>
      <Art item={item} share={share} power={power} bend={size.bend}>
        {beside ? null : own ? <View style={[StyleSheet.absoluteFill, s.deep]} /> : null}
        {waiting ? <View style={[StyleSheet.absoluteFill, s.rest]} /> : null}
        {waiting ? <Rise /> : null}
      </Art>
      {beside ? <Shade /> : null}
      <Animated.View style={[s.say, own && s.sayLow, beside && s.sayBeside, beside && !!after && s.sayWide, {opacity: up, transform: [{translateX: Animated.multiply(lift, aside)}, {translateY: Animated.subtract(up.interpolate({inputRange: [0, 1], outputRange: [10, 0]}), lift)}]}]}>
        <Say item={item} facts={facts} small={small} big={big} ends={ends} story={beside && by ? null : story} />
        {beside && after ? (
          // (there is no height for two rows of them)
          <View style={s.oneRow}>
            <View style={s.actsFirst}>{children}</View>
            <View style={s.afterBeside}>{after}</View>
          </View>
        ) : (
          <>
            <View style={[s.acts, beside && s.actsBeside]}>{children}</View>
            {after}
          </>
        )}
      </Animated.View>
    </View>
  );
}

/** The catalogue's artwork, else what the title itself has. */
export const heroArt = (item: HeroItem) => sized(imdbOf(item) ? `${HUB}/background/medium/${imdbOf(item)}/img` : item.backdrop, ART_PX);

/** A title's picture, the shade its words lie on, and the horizon it ends at (`bend` 0: no edge of its own). */
export function Art({item, share = 0, power, bend, children}: {item: HeroItem; share?: number; power?: number; bend: number; /** lies on it, cut along its edge */ children?: React.ReactNode}) {
  const first = heroArt(item);
  const poster = item.cover || item.poster;
  const second = sized(item.backdrop || poster, item.backdrop ? ART_PX : 480);
  return (
    <AuroraHeroArt
      style={StyleSheet.absoluteFill}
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
export const Shade = () => <View pointerEvents="none" style={s.shade} />;

/** Its name, its facts and a line or two about it. */
export function Say({item, facts, small, big, ends, story}: Pick<Props, 'item' | 'facts' | 'small' | 'big' | 'ends' | 'story'>) {
  const beside = useSideways();
  const shown = (facts || []).filter((f): f is Fact => !!f);
  return (
    <>
      <Name key={`${item.showId || item.id} ${imdbOf(item)}`} name={item.showTitle || item.title || ''} imdb={imdbOf(item)} left={beside} />
      {shown.length ? <Facts of={shown} left={beside} /> : null}
      {small ? (
        <Text style={[type.name, s.small, beside && s.left]} numberOfLines={2} textBreakStrategy="balanced">
          {small}
        </Text>
      ) : null}
      {big ? (
        <Text style={[type.fact, s.big, !small && shown.length > 0 && s.apart, beside && s.left]}>
          {big}
          {ends ? '\u2002\u2005' : null}
          {ends ? <Ends seconds={ends} style={s.ends} /> : null}
        </Text>
      ) : null}
      {story ? (
        <Text style={[type.body, s.story, beside && s.left]} numberOfLines={2}>
          {story}
        </Text>
      ) : null}
    </>
  );
}

const said = (f: Fact) => (typeof f === 'string' ? f : 'ends' in f ? endsWords(f.ends) : `Score ${f.score}`);
/** What there is to know at a glance, a dot between each: the score with its star, the year, the length. */
export function Facts({of, left}: {of: Fact[]; /** beside something, not in the middle */ left?: boolean}) {
  // where each one stands: the first of a second line has no dot before it (its place stays, or the lines would change)
  const [rows, setRows] = useState<number[]>([]);
  return (
    <View style={[s.facts, left && s.factsLeft]} accessible accessibilityLabel={of.map(said).join(', ')}>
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
const SLOW = 900;
// Every drawn name this run has asked for: its size on screen, or null when the title has none.
type Drawn = {width: number; height: number; ink?: Ink};
const drawn = new Map<string, Drawn | null>();

/** The title's own drawn name; typed when it has none, or while it takes its time. */
export function Name({name, imdb, left}: {name: string; imdb: string | null; /** beside something, not in the middle */ left?: boolean}) {
  const src = imdb ? sized(logoArt(imdb), 640) : null;
  const [box, setBox] = useState(src ? drawn.get(src.uri) : null);
  const [slow, setSlow] = useState(false);
  const waits = !!src && box === undefined;
  useEffect(() => {
    if (!waits) return;
    const t = setTimeout(() => setSlow(true), SLOW);
    return () => clearTimeout(t);
  }, [waits]);
  const learn = (v: Drawn | null) => {
    drawn.set(src!.uri, v);
    setBox(v);
  };
  const long = name.length > 26;
  const typed = (
    <Text style={[s.typed, (long || left) && s.long, left && [s.left, s.typedBeside]]} numberOfLines={4} textBreakStrategy="balanced" maxFontSizeMultiplier={1.1} accessibilityRole="header">
      {name}
    </Text>
  );
  if (!src || box === null) return typed;
  const k = left ? LOW : 1;
  const at = box && {width: box.width * k, height: box.height * k};
  // (drawings come with an empty margin of their own: what is drawn stands in its place, on its line)
  const ink = box?.ink;
  const move = at && ink && {transform: [{translateX: Math.round((left ? -ink.left : 0.5 - (ink.left + ink.right) / 2) * at.width)}, {translateY: Math.round((1 - ink.bottom) * at.height)}]};
  return (
    <View style={[s.room, left && s.roomBeside]} accessible accessibilityRole="header" accessibilityLabel={name}>
      {slow && !box ? typed : null}
      <Image
        source={src}
        resizeMode="contain"
        fadeDuration={box ? 0 : 260}
        style={at ? [at, move] : s.unknown}
        onLoad={e => {
          const {width, height} = e.nativeEvent.source;
          const k = width && height ? Math.min(LOGO.w / width, LOGO.h / height) : 0;
          if (!k) return learn(null);
          const fits = {width: Math.round(width * k), height: Math.round(height * k)};
          phoneNative.inkOf(src).then(
            ink => learn({...fits, ink}),
            () => learn(fits),
          );
        }}
        onError={() => learn(null)}
      />
    </View>
  );
}

const s = StyleSheet.create({
  say: {position: 'absolute', left: space.page, right: space.page, bottom: size.bend + 40, alignItems: 'center'},
  sayLow: {bottom: size.bend + 26},
  deep: {experimental_backgroundImage: ramp.deep},
  rest: {backgroundColor: 'rgba(7,7,13,0.38)'},
  sayBeside: {bottom: size.bend + 24, maxWidth: 440, alignItems: 'flex-start'},
  shade: {...StyleSheet.absoluteFill, experimental_backgroundImage: ramp.beside},
  left: {textAlign: 'left'},
  typedBeside: {maxWidth: 440},
  room: {minHeight: LOGO.h, justifyContent: 'flex-end', alignItems: 'center'},
  roomBeside: {minHeight: LOGO.h * LOW, alignItems: 'flex-start'},
  unknown: {position: 'absolute', bottom: 0, width: LOGO.w, height: LOGO.h},
  typed: {
    color: colors.text,
    fontSize: 40,
    lineHeight: 42,
    fontWeight: '700',
    letterSpacing: -1.6,
    maxWidth: 320,
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowRadius: 18,
    textShadowOffset: {width: 0, height: 4},
  },
  long: {fontSize: 32, lineHeight: 34, letterSpacing: -1.2, maxWidth: 340},
  facts: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 12, rowGap: 4, marginTop: 14},
  factsLeft: {justifyContent: 'flex-start'},
  fact: {flexDirection: 'row', alignItems: 'center', gap: 5},
  dot: {width: 3, height: 3, borderRadius: 2, marginRight: 7, backgroundColor: colors.onPicture, opacity: 0.5},
  noDot: {opacity: 0},
  onPicture: {color: colors.onPicture},
  score: {color: colors.star},
  small: {color: colors.onPicture, textAlign: 'center', marginTop: 14, fontSize: 16},
  big: {marginTop: 1, textAlign: 'center'},
  apart: {marginTop: 12},
  ends: {color: colors.onPicture, fontSize: 16.3, fontWeight: '600', letterSpacing: 0},
  story: {color: '#d5d3e4', textAlign: 'center', marginTop: 8, fontSize: 16.6},
  acts: {alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 18},
  // (the white one keeps a width of its own, the row does not cross the screen)
  actsBeside: {alignSelf: 'flex-start', minWidth: 370},
  sayWide: {maxWidth: 640},
  oneRow: {flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 20},
  actsFirst: {width: 270, flexDirection: 'row'},
  afterBeside: {flex: 1, minWidth: 0},
});
