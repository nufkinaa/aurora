// The picture has ended: how it was, who would like it, and what to watch now.
import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import type {HeroItem} from '../../api';
import {entryItem} from '../../franchiseRules';
import {canNavigate} from '../../navLock';
import {CountLight} from '../../playback/face/Light';
import type {Session} from '../../playback/session';
import AuroraHeroArt from '../../specs/AuroraHeroArtNativeComponent';
import {colors, FIXED, radius, type} from '../theme';
import Btn from '../ui/Btn';
import {heroPictures} from '../ui/Hero';
import Pic, {posterArt} from '../ui/Pic';
import Tap from '../ui/Tap';
import {HowAnswers, People, useCounts} from './Cards';
import {Heading} from './Controls';
import type {Place} from './look';
import {Arrive, Word} from './pieces';
import {titleOf} from './Stage';

const NOTHING_AFTER_MS = 2500;
const Poster = ({it, width}: {it: HeroItem; width: number}) => (
  <View style={[s.poster, {width}]}>
    <Pic from={posterArt(it)} width={width} name={it.title} />
  </View>
);

const Alike = ({p, it, width}: {p: Session; it: HeroItem; width: number}) => (
  <Tap uiId="player.end.like" accessibilityRole="button" accessibilityLabel={it.title} onPress={() => canNavigate(p.navigation) && p.navigation.replace('Detail', {item: it})} style={{width}}>
    <Poster it={it} width={width} />
    <Text style={[type.buttonSmall, s.name]} numberOfLines={2} maxFontSizeMultiplier={FIXED}>
      {it.title}
    </Text>
  </Tap>
);

export default function EndScreen({p, place}: {p: Session; place: Place}) {
  const {how, series, alike} = p.s;
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), NOTHING_AFTER_MS);
    return () => clearTimeout(t);
  }, []);
  const seconds = series?.countdown ?? null;
  const counts = useCounts(seconds);
  const plays = series?.plan.primary === 'play';
  const empty = !how && !series && !alike.length;
  const three = Math.min(place.wide ? 96 : 112, (place.width - 2 * place.side - 24) / 3);
  return (
    <View style={s.screen}>
      <View style={s.art}>
        <AuroraHeroArt style={StyleSheet.absoluteFill} pointerEvents="none" {...heroPictures(titleOf(p))} />
      </View>
      <ScrollView contentContainerStyle={[s.in, place.wide && s.beside, {paddingHorizontal: place.side, paddingTop: place.top + 60, paddingBottom: place.safe.bottom + (place.wide ? 16 : 40)}]} showsVerticalScrollIndicator={false}>
        {how ? (
          <Arrive key={how} style={s.part}>
            <Text style={[type.sheet, s.ask]} accessibilityRole="header">
              {how === 'ask' ? 'How was it?' : 'Who would like it?'}
            </Text>
            {how === 'ask' ? <HowAnswers p={p} middle /> : <People p={p} middle />}
            {how === 'people' ? <Word quiet uiId="player.upnext.dismiss" label="Done" onPress={p.afterHow} /> : null}
          </Arrive>
        ) : null}
        {series ? (
          <Arrive style={s.next}>
            <Poster it={entryItem(series.next.entry)} width={three} />
            <View style={s.words}>
              <Text style={[type.small, s.dim]}>{`${series.next.position} of ${series.next.total} in the series`}</Text>
              <Text style={type.sheet} numberOfLines={3}>
                {series.next.entry.title}
              </Text>
              <Btn
                primary
                icon={plays ? 'play' : undefined}
                uiId={plays ? 'player.franchise.play' : 'player.franchise.open'}
                label={!plays ? 'Open it' : seconds != null ? `Play  ${Math.max(0, seconds)}` : 'Play'}
                onPress={() => p.goSeries(false)}
                style={s.play}
              />
              <Word quiet uiId="player.franchise.dismiss" label="Not now" onPress={p.leave} />
            </View>
          </Arrive>
        ) : alike.length ? (
          <Arrive style={s.part}>
            <Text style={[type.sheet, s.ask]} accessibilityRole="header">
              More like it
            </Text>
            <View style={s.three}>
              {alike.map((it, i) => (
                <Alike key={it.id || it.imdbId || i} p={p} it={it} width={three} />
              ))}
            </View>
          </Arrive>
        ) : null}
        {p.comes ? <Text style={[type.body, s.ask]}>{p.comes}</Text> : null}
        {empty && (late || p.comes) ? (
          <View style={s.part}>
            {p.comes ? null : <Text style={type.sheet}>The end</Text>}
            <Btn label="Done" onPress={p.leave} />
          </View>
        ) : null}
      </ScrollView>
      <View style={s.head} pointerEvents="box-none">
        <Heading p={p} place={place} />
      </View>
      {counts != null ? (
        <View style={s.light} pointerEvents="none">
          <CountLight seconds={counts} width={place.width} height={4} hold={how === 'people'} />
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  screen: {...StyleSheet.absoluteFill, backgroundColor: colors.bg},
  art: {...StyleSheet.absoluteFill, opacity: 0.2},
  head: {position: 'absolute', top: 0, left: 0, right: 0},
  in: {flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 44},
  beside: {flexDirection: 'row', gap: 56},
  part: {alignItems: 'center', gap: 14},
  ask: {textAlign: 'center'},
  next: {flexDirection: 'row', alignItems: 'center', gap: 18, maxWidth: 460},
  words: {flexShrink: 1, alignItems: 'flex-start', gap: 6},
  dim: {color: colors.textDim},
  play: {marginTop: 8},
  three: {flexDirection: 'row', gap: 12},
  poster: {aspectRatio: 2 / 3, borderRadius: radius.picture, overflow: 'hidden', backgroundColor: colors.picture},
  name: {marginTop: 8},
  light: {position: 'absolute', left: 0, right: 0, bottom: 0},
});
