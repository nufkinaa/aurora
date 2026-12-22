// The picture that carries a page, cut along the horizon: one title, its name, its facts, its one white
// button, and the light along the edge as far as you are through it. Home's first screen, a title's page.
// Put another title in and the picture, the words and the light move over to it.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Image, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {useDockHeight} from './Dock';
import Icon from './Icon';
import {logoArt} from './Pic';
import {artPath, HeroItem, imgSrc, ImgSource} from '../../api';
import {imdbOf} from '../../leadWords';
import AuroraHeroArt from '../../specs/AuroraHeroArtNativeComponent';
import {colors, EASE, size, space, type} from '../theme';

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

export type Fact = string | {score: number | string};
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
  story?: string | null;
  /** the buttons: Btn primary with `wide`, the others beside it */
  children?: React.ReactNode;
  /** under the buttons */
  after?: React.ReactNode;
};

export default function Hero({item, share = 0, power, facts, small, big, story, children, after}: Props) {
  const h = useHeroHeight();
  const first = sized(imdbOf(item) ? `${HUB}/background/medium/${imdbOf(item)}/img` : item.backdrop, ART_PX);
  const poster = item.cover || item.poster;
  const second = sized(item.backdrop || poster, item.backdrop ? ART_PX : 480);
  const key = item.showId || item.id || item.imdbId;

  // the words of another title come up in the place of the last ones
  const up = useRef(new Animated.Value(1)).current;
  const was = useRef(key);
  useEffect(() => {
    if (was.current === key) return;
    was.current = key;
    up.setValue(0);
    Animated.timing(up, {toValue: 1, duration: 420, easing: EASE, useNativeDriver: true}).start();
  }, [key, up]);

  const shown = (facts || []).filter((f): f is Fact => !!f);
  return (
    <View style={{height: h}}>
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
        bend={size.bend}
      />
      <Animated.View style={[s.say, {opacity: up, transform: [{translateY: up.interpolate({inputRange: [0, 1], outputRange: [10, 0]})}]}]}>
        <Name key={key} name={item.showTitle || item.title || ''} imdb={imdbOf(item)} />
        {shown.length ? <Facts of={shown} /> : null}
        {small ? (
          <Text style={[type.name, s.small]} numberOfLines={2}>
            {small}
          </Text>
        ) : null}
        {big ? <Text style={[type.fact, s.big]}>{big}</Text> : null}
        {story ? (
          <Text style={[type.body, s.story]} numberOfLines={2}>
            {story}
          </Text>
        ) : null}
        <View style={s.acts}>{children}</View>
        {after}
      </Animated.View>
    </View>
  );
}

/** What there is to know at a glance, a dot between each: the score with its star, the year, the length. */
export function Facts({of, left}: {of: Fact[]; /** beside something, not in the middle */ left?: boolean}) {
  return (
    <View style={[s.facts, left && s.factsLeft]} accessible accessibilityLabel={of.map(f => (typeof f === 'string' ? f : `Score ${f.score}`)).join(', ')}>
      {of.map((f, i) => (
        <View key={i} style={s.fact}>
          {i ? <View style={s.dot} /> : null}
          {typeof f === 'string' ? (
            <Text style={[type.buttonSmall, s.onPicture]}>{f}</Text>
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
const SLOW = 900;
// Every drawn name this run has asked for: its size on screen, or null when the title has none.
const drawn = new Map<string, {width: number; height: number} | null>();

/** The title's own drawn name; typed when it has none, or while it takes its time. */
export function Name({name, imdb}: {name: string; imdb: string | null}) {
  const src = imdb ? sized(logoArt(imdb), 640) : null;
  const [box, setBox] = useState(src ? drawn.get(src.uri) : null);
  const [slow, setSlow] = useState(false);
  const waits = !!src && box === undefined;
  useEffect(() => {
    if (!waits) return;
    const t = setTimeout(() => setSlow(true), SLOW);
    return () => clearTimeout(t);
  }, [waits]);
  const learn = (v: {width: number; height: number} | null) => {
    drawn.set(src!.uri, v);
    setBox(v);
  };
  const long = name.length > 26;
  const typed = (
    <Text style={[s.typed, long && s.long]} numberOfLines={4} textBreakStrategy="balanced" maxFontSizeMultiplier={1.1} accessibilityRole="header">
      {name}
    </Text>
  );
  if (!src || box === null) return typed;
  return (
    <View style={s.room} accessible accessibilityRole="header" accessibilityLabel={name}>
      {slow && !box ? typed : null}
      <Image
        source={src}
        resizeMode="contain"
        fadeDuration={box ? 0 : 260}
        style={box || s.unknown}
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
  say: {position: 'absolute', left: space.page, right: space.page, bottom: size.bend + 40, maxWidth: 560, alignItems: 'center', alignSelf: 'center'},
  room: {minHeight: LOGO.h, justifyContent: 'flex-end', alignItems: 'center'},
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
  factsLeft: {justifyContent: 'flex-start', marginTop: 0},
  fact: {flexDirection: 'row', alignItems: 'center', gap: 5},
  dot: {width: 3, height: 3, borderRadius: 2, marginRight: 7, backgroundColor: colors.onPicture, opacity: 0.5},
  onPicture: {color: colors.onPicture},
  score: {color: colors.star},
  small: {color: colors.onPicture, textAlign: 'center', marginTop: 14, fontSize: 16},
  big: {marginTop: 1},
  story: {color: '#d5d3e4', textAlign: 'center', marginTop: 8, fontSize: 16.6},
  acts: {alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 18},
});
