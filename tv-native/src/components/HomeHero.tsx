// Home's first screen: one title, its picture, its name, how much is left, one button, and the
// horizon lit as far as you are through it. The FIRST shelf drives it: rest on a card there and the
// picture, the words and the sun move to that title. It lives beside Home, not in it: a title
// changing here re-renders two small components and no shelf.
import React, {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {Animated, Image, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import AuroraHeroArt from '../specs/AuroraHeroArtNativeComponent';
import Btn from './Btn';
import Ends from './Ends';
import {Film, HeroFilm, useFilm} from './HeroTrailer';
import {artPath, imgSrc, HeroItem, ImgSource, PartySummary} from '../api';
import {COL_TOP_ID} from '../homeLayout';
import {itemKey} from '../homeMerge';
import {imdbOf, leadWords} from '../leadWords';
import {whenSettled} from '../settle';
import theme, {EASE, onPicture, useTvMetrics} from '../theme';
import {track} from '../usage';

const {colors, fontSize, spacing, motion} = theme;

// ---- which title -----------------------------------------------------------------------------------
const REST_MS = 180;
export type Lead<T = HeroItem> = {
  get: () => T | null;
  subscribe: (fn: () => void) => () => void;
  /** This title, now. */
  set: (item: T | null) => void;
  /** This title, once the remote has rested on it: a held key passes the others by. */
  aim: (item: T) => void;
};
export function makeLead<T = HeroItem>(): Lead<T> {
  let shown: T | null = null;
  let off: (() => void) | null = null;
  const subs = new Set<() => void>();
  const set = (item: T | null) => {
    off?.();
    off = null;
    if (item === shown) return;
    shown = item;
    for (const fn of [...subs]) fn();
  };
  return {
    get: () => shown,
    set,
    subscribe: fn => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    aim: item => {
      off?.();
      off = item === shown ? null : whenSettled(() => set(item), REST_MS);
    },
  };
}

// ---- the picture ------------------------------------------------------------------------------------
const HUB = 'https://images.metahub.space';
const HERO_PX = 1280;
const sized = (url: string | null | undefined, px: number): ImgSource | null => (url ? imgSrc(artPath(url, px) || url) : null);
const headersOf = (s: ImgSource | null) => (s?.headers ? JSON.stringify(s.headers) : '');
/** The catalogue's artwork, else what the title itself has. */
export const heroArt = (item: HeroItem): ImgSource | null => {
  const id = imdbOf(item);
  return sized(id ? `${HUB}/background/medium/${id}/img` : item.backdrop, HERO_PX);
};

export const HeroArt = React.memo(function HeroArtLayer({lead, link, film}: {lead: Lead; link: string; film: Film}) {
  const item = useSyncExternalStore(lead.subscribe, lead.get);
  const moving = useFilm(film)?.on === true;
  const {width, heroH} = useTvMetrics();
  const place = useMemo(() => standsAt(width, heroH), [width, heroH]);
  if (!item) return null;
  return (
    <HeroPicture item={item} link={link} share={leadWords(item).share} moving={moving}>
      <HeroFilm film={film} place={place} />
    </HeroPicture>
  );
});

/** The picture stands at the right, whole, and the words beside it on the sky: this much of the width. */
const STANDS = 0.74;
/** Its place, as AuroraHeroArtView.kt works it out. */
const standsAt = (w: number, h: number) => {
  const height = Math.max(h, (w * STANDS * 9) / 16);
  const width = Math.min(w, (height * 16) / 9);
  return {left: w - width, top: -(height - h) * 0.22, width, height};
};

/** The picture over its horizon, lit for `share`. `power`: how strongly (a title seen to its end: faintly). */
export const HeroPicture = React.memo(function HeroPicture({item, link = '', share, power, moving, children}: {item: HeroItem; link?: string; share: number; power?: number; moving?: boolean; children?: React.ReactNode}) {
  const {heroH, bend} = useTvMetrics();
  const first = heroArt(item);
  const poster = item.cover || item.poster;
  const second = sized(item.backdrop || poster, item.backdrop ? HERO_PX : 480);
  return (
    <AuroraHeroArt
      style={[styles.art, {height: heroH}]}
      pointerEvents="none"
      link={link}
      uri={first?.uri || ''}
      headersJson={headersOf(first)}
      fallbackUri={second?.uri || ''}
      fallbackHeadersJson={headersOf(second)}
      // a poster stretched over the screen is only its colours
      fallbackBlur={item.backdrop ? 0 : 14}
      progress={share}
      power={power}
      bend={bend}
      stands={STANDS}
      moving={moving}
      fadeInAt={link ? -Math.round(heroH * 0.3) : 0}
      fadeOutAt={link ? -Math.round(heroH * 0.86) : 0}>
      {children}
    </AuroraHeroArt>
  );
});

// ---- the name ---------------------------------------------------------------------------------------
const LOGO = {w: 390, h: 118};
// Every drawn name this run has asked for: its size on screen, or null when the title has none.
const logos = new Map<string, {width: number; height: number} | null>();

/** The title's drawn name, or its name in type. */
export function Name({name, imdb}: {name: string; imdb: string | null}) {
  const [, redraw] = useState(0);
  const src = imdb ? sized(`${HUB}/logo/medium/${imdb}/img`, 640) : null;
  const box = src ? logos.get(src.uri) : null;
  const learn = (v: {width: number; height: number} | null) => {
    logos.set(src!.uri, v);
    redraw(n => n + 1);
  };
  if (!src || box === null) {
    return (
      <Text style={[styles.name, name.length > 26 && styles.nameLong]} numberOfLines={2}>
        {name}
      </Text>
    );
  }
  return (
    <View style={styles.logoRoom}>
      <Image
        key={src.uri}
        source={src}
        accessibilityLabel={name}
        resizeMode="contain"
        fadeDuration={box ? 0 : 220}
        style={box || styles.logoUnknown}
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

// ---- the words and the buttons -------------------------------------------------------------------------
// between the horizon and the first shelf
export const GAP = 4;
// from the horizon's ends up to the buttons (its middle stands `bend` higher)
const LOW = 46;
/** The row of buttons. Focus that comes up from any card goes to the first one, not to the one above the card. */
export function Acts({main, children}: {main: React.Ref<unknown>; children: (first: React.Ref<unknown>) => React.ReactNode}) {
  const [node, setNode] = useState<unknown>(null);
  const first = useCallback(
    (v: unknown) => {
      if (typeof main === 'function') main(v);
      else if (main) (main as {current: unknown}).current = v;
      if (v) setNode((was: unknown) => was || v);
    },
    [main],
  );
  return (
    <TVFocusGuideView destinations={useMemo(() => (node ? [node as never] : []), [node])} style={styles.actions}>
      {children(first)}
    </TVFocusGuideView>
  );
}
type Press = (item: HeroItem) => void;
export const HeroWords = React.memo(function HeroWordsBlock({
  lead,
  picked,
  meant,
  film,
  playRef,
  onPlay,
  onPage,
  onMore,
  onFocus,
  parties,
  onJoin,
}: {
  lead: Lead;
  // is it one picked for this person: it says so
  picked: (item: HeroItem) => boolean;
  // the title a press was for (turns.ts)
  meant: (item: HeroItem) => HeroItem;
  // its trailer, while it plays: a button for the sound
  film: Film;
  // the first button: where focus goes when it is lost
  playRef: React.Ref<unknown>;
  onPlay: Press;
  onPage: Press;
  onMore: Press;
  // focus came to one of the buttons, or left it (`own`: a button not every title has)
  onFocus: (on: boolean, own?: boolean) => void;
  parties: PartySummary[];
  onJoin: (p: PartySummary) => void;
}) {
  const item = useSyncExternalStore(lead.subscribe, lead.get);
  const playing = useFilm(film);
  const {heroH} = useTvMetrics();
  const fade = useRef(new Animated.Value(1)).current;
  const key = item ? itemKey(item) : '';
  const seen = useRef(key);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    fade.setValue(0);
    Animated.timing(fade, {toValue: 1, duration: motion.med, easing: EASE, useNativeDriver: true, isInteraction: false}).start();
  }, [key, fade]);
  if (!item) return null;
  const w = leadWords(item);
  return (
    <View style={[styles.words, {height: heroH + GAP}]} nativeID={COL_TOP_ID} collapsable={false}>
      <Animated.View style={{opacity: fade}}>
        <Name name={w.name} imdb={w.imdb} />
        {w.score || w.small ? (
          <Text style={styles.small} numberOfLines={1}>
            {picked(item) ? 'Picked for you \u00b7 ' : null}
            {w.score ? <Text style={styles.star}>{'\u2605 '}</Text> : null}
            {[w.score, w.small].filter(Boolean).join(' \u00b7 ')}
          </Text>
        ) : null}
        {w.big ? (
          <View style={styles.bigRow}>
            <Text style={styles.big}>{w.big}</Text>
            {w.left ? <Ends seconds={w.left} style={styles.ends} /> : null}
          </View>
        ) : null}
      </Animated.View>
      <Acts main={playRef}>
        {first => (
          <>
            <Btn uiId="home.hero.play" primary ref={first} icon={w.act === 'Have a look' ? undefined : 'play'} label={w.act} hasTVPreferredFocus edgeLeft onFocusChange={onFocus} onPress={() => onPlay(meant(item))} />
            {w.page ? <Btn uiId="home.hero.details" label={w.page} onFocusChange={on => onFocus(on, true)} onPress={() => onPage(meant(item))} /> : null}
            <Btn uiId="home.hero.more" label="" icon="more" onFocusChange={onFocus} onPress={() => onMore(meant(item))} />
            {playing?.on ? (
              <Btn
                uiId="home.hero.sound"
                label=""
                icon={playing.muted ? 'volumeOff' : 'volume'}
                onFocusChange={on => {
                  film.onButton = on;
                  onFocus(on, true);
                }}
                onPress={() => {
                  if (playing.muted) track('feat', {f: 'trailer_unmute'});
                  film.set({...playing, muted: !playing.muted});
                }}
              />
            ) : null}
            {parties.slice(0, 2).map(p => (
              <Btn uiId="home.hero.party" key={p.code} label={`${p.mine ? 'Join' : `Join ${p.host}`}: ${p.title.length > 22 ? `${p.title.slice(0, 21)}\u2026` : p.title}`} onFocusChange={onFocus} onPress={() => onJoin(p)} />
            ))}
          </>
        )}
      </Acts>
    </View>
  );
});

export const styles = StyleSheet.create({
  art: {position: 'absolute', top: 0, left: 0, right: 0},
  words: {justifyContent: 'flex-end', paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX, paddingBottom: LOW + GAP},
  name: {...onPicture, color: colors.text, fontSize: fontSize.hero, lineHeight: 51, fontWeight: '800', letterSpacing: -1.5, maxWidth: 520},
  nameLong: {fontSize: 38, lineHeight: 42},
  logoRoom: {height: LOGO.h, justifyContent: 'flex-end', alignItems: 'flex-start'},
  logoUnknown: {width: LOGO.w, height: LOGO.h},
  small: {...onPicture, color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '600', marginTop: 16, maxWidth: 520},
  star: {color: colors.star},
  big: {...onPicture, color: colors.text, fontSize: fontSize.title, lineHeight: 34, fontWeight: '700', letterSpacing: -0.7},
  bigRow: {flexDirection: 'row', alignItems: 'baseline', gap: 12},
  ends: {...onPicture, color: colors.text, fontSize: 17, lineHeight: 24, fontWeight: '600'},
  actions: {flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14},
});
