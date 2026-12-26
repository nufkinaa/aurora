// Home's first screen: something Aurora suggests, large: its picture, its name, why, what it is, and its
// buttons. Walking along the shelves does not change it (which one it is: useSuggestion.ts). It lives beside
// Home, not in it: another title re-renders two small components and no shelf.
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {Animated, Image, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import AuroraHeroArt, {Commands} from '../specs/AuroraHeroArtNativeComponent';
import Btn from './Btn';
import Ends from './Ends';
import {Film, HeroFilm, useFilm} from './HeroTrailer';
import UndoBtn from './UndoBtn';
import {HeroItem, ImgSource, PartySummary} from '../api';
import {heroArt, heroStandIn, logoArt} from '../cardArt';
import {COL_TOP_ID} from '../homeLayout';
import {useUnderPanel} from '../focus';
import {itemKey} from '../homeMerge';
import type {Lead} from '../lead';
import {goingWords, imdbOf, pickWords} from '../leadWords';
import {listable} from '../myList';
import theme, {EASE, onPicture, tight, useTvMetrics} from '../theme';
import {Stands} from '../title/CopyWords';
import {cardStands} from '../title/formats';
import type {UndoOf} from '../toast';
import {track} from '../usage';
import {useListed} from '../useListed';

const {colors, fontSize, spacing, motion} = theme;

// ---- the picture ------------------------------------------------------------------------------------
type Art = React.ElementRef<typeof AuroraHeroArt>;
const headersOf = (s: ImgSource | null) => (s?.headers ? JSON.stringify(s.headers) : '');

export const HeroArt = React.memo(function HeroArtLayer({lead, link, film, heroH}: {lead: Lead; link: string; film: Film; heroH: number}) {
  const item = useSyncExternalStore(lead.subscribe, lead.get);
  const moving = useFilm(film)?.on === true;
  const {width} = useTvMetrics();
  const place = useMemo(() => standsAt(width, heroH), [width, heroH]);
  const art = useRef<Art>(null);
  useLayoutEffect(() => {
    film.light = (...where) => void (art.current && Commands.film(art.current, ...where));
  }, [film]);
  if (!item) return null;
  return (
    <HeroPicture art={art} item={item} link={link} share={0} moving={moving} h={heroH}>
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
export const HeroPicture = React.memo(function HeroPicture({art, item, link = '', share, power, moving, h, children}: {art?: React.Ref<Art>; item: HeroItem; link?: string; share: number; power?: number; moving?: boolean; /** its height, where that is not a page's own */ h?: number; children?: React.ReactNode}) {
  const {heroH: usual, bend} = useTvMetrics();
  const heroH = h || usual;
  const first = heroArt(item);
  const {src: second, blur} = heroStandIn(item);
  return (
    <AuroraHeroArt
      ref={art}
      style={[styles.art, {height: heroH}]}
      pointerEvents="none"
      link={link}
      uri={first?.uri || ''}
      headersJson={headersOf(first)}
      fallbackUri={second?.uri || ''}
      fallbackHeadersJson={headersOf(second)}
      fallbackBlur={blur ? 14 : 0}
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
const SLOW_MS = 900;
// Every drawn name this run has asked for: its size on screen, or null when the title has none.
const logos = new Map<string, {width: number; height: number} | null>();

/** The title's drawn name; in type when it has none, or while the drawn one takes its time. */
export function Name({name, imdb}: {name: string; imdb: string | null}) {
  const [, redraw] = useState(0);
  // One that did not come this time (the server still fetches it, or starts again): in type while it is on
  // screen, asked for again the next time.
  const [late, setLate] = useState<string | null>(null);
  const src = logoArt(imdb);
  if (late && late !== src?.uri) setLate(null);
  const box = !src || late === src.uri ? null : logos.get(src.uri);
  const waits = src && box === undefined ? src.uri : null;
  const [slow, setSlow] = useState<string | null>(null); // the one that did not come soon
  useEffect(() => {
    if (!waits) return;
    const t = setTimeout(() => setSlow(waits), SLOW_MS);
    return () => clearTimeout(t);
  }, [waits]);
  const learn = (v: {width: number; height: number} | null) => {
    logos.set(src!.uri, v);
    redraw(n => n + 1);
  };
  const typed = (at?: object) => (
    <Text style={[styles.name, name.length > 26 && styles.nameLong, at]} numberOfLines={2}>
      {name}
    </Text>
  );
  if (!src || box === null) return typed();
  return (
    <View style={styles.logoRoom}>
      {waits && slow === waits ? typed(styles.nameWaits) : null}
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
        onError={e => (/\bcode=404\b/.test(String(e.nativeEvent?.error)) ? learn(null) : setLate(src.uri))}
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
/** My List in one press: a plus, or the tick of a title that is on it. */
function Listed({item, lead, profileId, onFocus}: {item: HeroItem; lead: Lead; profileId: string; onFocus: (on: boolean) => void}) {
  const {listed, toggle} = useListed(profileId, item);
  return <Btn uiId="home.hero.mylist" label="" says={listed ? 'Remove from My List' : 'Add to My List'} icon={listed ? 'check' : 'plus'} onFocusChange={onFocus} onPress={() => lead.meant(item) === item && toggle()} />;
}
export const HeroWords = React.memo(function HeroWordsBlock({
  lead,
  heroH,
  profileId,
  film,
  playRef,
  opens,
  onPlay,
  onPage,
  onMore,
  undo,
  onFocus,
  parties,
  onJoin,
}: {
  lead: Lead;
  heroH: number;
  profileId: string;
  // its trailer, while it plays: a button for the sound
  film: Film;
  playRef: React.Ref<unknown>;
  // Home opens with the focus on Play (asked once)
  opens: () => boolean;
  onPlay: Press;
  onPage: Press;
  onMore: Press;
  // takes back the "Not for me" said last
  undo: UndoOf | null;
  // focus came to one of the buttons, or left it; `own`: to one about something else
  onFocus: (on: boolean, own?: boolean) => void;
  parties: PartySummary[];
  onJoin: (p: PartySummary) => void;
}) {
  const under = useUnderPanel(); // (Home comes in while a panel is up: OK there would play the film under it)
  const item = useSyncExternalStore(lead.subscribe, lead.get);
  const playing = useFilm(film);
  const [first] = useState(opens);
  const more = useRef(null);
  const fade = useRef(new Animated.Value(1)).current;
  const key = item ? itemKey(item) : '';
  const seen = useRef(key);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    fade.setValue(0);
    Animated.timing(fade, {toValue: 1, duration: motion.med, easing: EASE, useNativeDriver: true, isInteraction: false}).start();
  }, [key, fade]);
  const joins = (main?: React.Ref<unknown>) =>
    parties.slice(0, 2).map((p, i) => (
      <Btn uiId="home.hero.party" key={p.code} ref={i ? undefined : main} edgeLeft={!!main && !i} label={`${p.mine ? 'Join' : `Join ${p.host}`}: ${p.title.length > 22 ? `${p.title.slice(0, 21)}\u2026` : p.title}`} onFocusChange={on => onFocus(on, true)} onPress={() => onJoin(p)} />
    ));
  // (nothing to suggest: the shelves have the page)
  if (!item) {
    return (
      <View style={parties.length ? styles.party : styles.none} nativeID={COL_TOP_ID} collapsable={false}>
        {parties.length ? <Acts main={playRef}>{joins}</Acts> : null}
      </View>
    );
  }
  const w = pickWords(item);
  return (
    <View style={[styles.words, {height: heroH + GAP}]} nativeID={COL_TOP_ID} collapsable={false}>
      <Animated.View style={{opacity: fade}}>
        <Name name={w.name} imdb={imdbOf(item)} />
        {w.why ? (
          <Text style={styles.why} numberOfLines={2}>
            {w.why}
          </Text>
        ) : null}
        <View style={[styles.factsRow, !w.why && styles.apart]}>
          <Text style={styles.facts} numberOfLines={1}>
            {w.score ? <Text style={styles.star}>{'\u2605 '}</Text> : null}
            {[w.score, ...w.facts].filter(Boolean).join(' \u00b7 ')}
          </Text>
          <Stands {...cardStands(item)} />
        </View>
        {w.story ? (
          <Text style={styles.story} numberOfLines={2}>
            {w.story}
          </Text>
        ) : null}
      </Animated.View>
      <Acts main={playRef}>
        {main => (
          <>
            <Btn uiId="home.hero.play" primary ref={main} icon="play" label="Play" hasTVPreferredFocus={first && !under} edgeLeft onFocusChange={onFocus} onPress={() => onPlay(lead.meant(item))} />
            <Btn uiId="home.hero.details" label="Details" onFocusChange={onFocus} onPress={() => onPage(lead.meant(item))} />
            {listable(item) ? <Listed item={item} lead={lead} profileId={profileId} onFocus={onFocus} /> : null}
            <Btn uiId="home.hero.more" ref={more} label="" says="More" icon="more" onFocusChange={onFocus} onPress={() => onMore(lead.meant(item))} />
            <UndoBtn uiId="home.hero.undo" of={undo} from={more} onFocusChange={onFocus} />
            {playing?.on ? (
              <Btn
                uiId="home.hero.sound"
                label=""
                says={playing.muted ? 'Sound on' : 'Sound off'}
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
            {joins()}
          </>
        )}
      </Acts>
    </View>
  );
});

/** Beside "Continue Watching", for the card the ring rests on: its episode's name, and when it would be over. */
export function Going({of}: {of: Lead}) {
  const item = useSyncExternalStore(of.subscribe, of.get);
  const w = item && goingWords(item);
  if (!w || (!w.called && !w.left)) return null;
  return (
    <Text style={styles.going} numberOfLines={1}>
      {w.called}
      {w.called && w.left ? ' \u00b7 ' : null}
      {w.left ? <Ends seconds={w.left} alone={!w.called} /> : null}
    </Text>
  );
}

export const styles = StyleSheet.create({
  art: {position: 'absolute', top: 0, left: 0, right: 0},
  words: {justifyContent: 'flex-end', paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX, paddingBottom: LOW + GAP},
  name: {...onPicture, color: colors.text, ...tight(fontSize.hero, 51), fontWeight: '800', letterSpacing: -1.5, maxWidth: 520},
  nameLong: tight(38, 42),
  nameWaits: {position: 'absolute', left: 0, bottom: 0, width: 520}, // (by a `maxWidth` alone the room of one line is measured, and the second is cut)
  logoRoom: {height: LOGO.h, justifyContent: 'flex-end', alignItems: 'flex-start'},
  logoUnknown: {width: LOGO.w, height: LOGO.h},
  small: {...onPicture, color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '600', marginTop: 16, maxWidth: 520},
  big: {...onPicture, color: colors.text, fontSize: fontSize.title, lineHeight: 34, fontWeight: '700', letterSpacing: -0.7},
  why: {...onPicture, color: colors.text, fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.2, marginTop: 14, maxWidth: 520},
  factsRow: {flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 3},
  facts: {...onPicture, flexShrink: 1, color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '600', maxWidth: 520},
  apart: {marginTop: 14},
  star: {color: colors.star},
  // (as on a title's page: a pale picture leaves less of a dimmer line; it ends where the shade does)
  story: {...onPicture, color: colors.text, fontSize: 16, lineHeight: 22, marginTop: 6, maxWidth: 480},
  going: {flexShrink: 1, color: colors.textDim, fontSize: 16, lineHeight: 24, fontWeight: '600'},
  // where the first heading stands when the page has gone down to a shelf
  none: {height: spacing.pageY + 12},
  party: {paddingTop: spacing.pageY, paddingBottom: 26, paddingLeft: spacing.contentLeft, paddingRight: spacing.pageX},
  actions: {flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14},
});
