// Before the first picture: the title's art, its name, and after a moment what is being waited for, with
// a light that travels where the film's own light will be. Also where a film that cannot play says so.
import React, {useEffect, useState} from 'react';
import {Image, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import type {HeroItem} from '../../api';
import {heroArt} from '../../cardArt';
import {canNavigate} from '../../navLock';
import theme, {tight, useTvMetrics} from '../../theme';
import {canLower, tryLoading} from '../parts/asks';
import {isEpisode, lineOf, nameOf} from '../parts/label';
import {stillOf} from '../parts/next';
import {swarmNow} from '../parts/swarm';
import {NO_FILE, Session} from '../session';
import {Answer, Hearing} from './Foot';
import {Travelling} from './Light';
import {LINE, LINE_AT, REACH} from './place';

const {colors, fontSize, spacing} = theme;
// Most films are there before this: nothing is said for them.
const SAY_AFTER_MS = 2000;
const LONG_MS = 14000;

export const Art = ({p}: {p: Session}) => {
  // (the server's record of an episode has no picture: its own still, which needs no record)
  const still = !p.stream && isEpisode(p) ? stillOf(p.id) : undefined;
  const it = (p.s.item?.imdbId || p.s.item?.backdrop ? p.s.item : {...p.s.item, imdbId: p.stream?.imdbId, backdrop: p.stream?.backdrop || still}) as HeroItem;
  const src = heroArt(it);
  return (
    <>
      {src ? <Image source={src} style={styles.fill} resizeMode="cover" fadeDuration={220} /> : null}
      <View style={[styles.fill, styles.shade]} />
    </>
  );
};

export default function Stage({p, first}: {p: Session; first: React.Ref<unknown>}) {
  const {loadErr, error, slow, onServer, note} = p.s;
  const {width} = useTvMetrics();
  const [waited, setWaited] = useState(0);
  const wrong = loadErr ? loadErr.title : error;
  // (counted anew when it is tried again)
  useEffect(() => {
    setWaited(0);
    const one = setTimeout(() => setWaited(1), SAY_AFTER_MS);
    const two = setTimeout(() => setWaited(2), LONG_MS);
    return () => {
      clearTimeout(one);
      clearTimeout(two);
    };
  }, [wrong]);
  const again = loadErr ? loadErr.retry !== false : error !== NO_FILE;
  const swarm = p.isTorrent && !wrong ? swarmNow(p) : null;
  const words = wrong
    ? wrong
    : slow === 'big'
      ? 'It may be too big for this connection'
      : slow
        ? 'This one takes longer than usual'
        : swarm
          ? swarm.title
          : waited < 2
            ? onServer && !p.codec.startsWith('copy')
              ? 'Preparing it for this screen'
              : 'Getting it ready'
            : 'This one takes longer than usual. Aurora is on it';
  const line = lineOf(p);
  const sub = loadErr?.detail || (wrong ? null : swarm?.sub || note?.text);
  return (
    <View style={[styles.fill, styles.stage]}>
      <Art p={p} />
      <View style={styles.foot}>
        <Text style={styles.name} numberOfLines={2}>
          {nameOf(p)}
        </Text>
        {line ? <Text style={styles.line}>{line}</Text> : null}
        <View style={styles.now}>
          {waited || wrong || slow ? (
            <Text style={styles.words} numberOfLines={2}>
              {words}
            </Text>
          ) : null}
          {sub && (waited || wrong) ? (
            <Text style={styles.line} numberOfLines={2}>
              {sub}
            </Text>
          ) : null}
        </View>
        {wrong || slow ? (
          <Hearing>
            <TVFocusGuideView key={wrong ? 'wrong' : 'slow'} autoFocus trapFocusUp trapFocusDown trapFocusLeft trapFocusRight style={styles.answers}>
              {wrong ? (
                <>
                  {again ? <Answer first={first} primary uiId="player.retry" label="Try again" onPress={() => tryLoading(p)} /> : null}
                  {loadErr?.again ? <Answer first={first} primary uiId="player.getagain" label="Get it again" onPress={() => canNavigate(p.navigation) && p.navigation.replace('Detail', {item: loadErr.again!, save: true})} /> : null}
                  <Answer first={again || loadErr?.again ? undefined : first} uiId="player.back" label="Back" onPress={p.leave} />
                </>
              ) : (
                <>
                  <Answer first={first} primary uiId="player.slowstart.wait" label="Keep waiting" onPress={p.keepWaiting} />
                  {canLower(p) ? <Answer uiId="player.slowstart.lower" label="Lighter picture" onPress={() => p.lower()} /> : null}
                  <Answer uiId="player.back" label="Back" onPress={p.leave} />
                </>
              )}
            </TVFocusGuideView>
          </Hearing>
        ) : null}
      </View>
      {waited && !wrong && !slow ? (
        <View style={styles.light}>
          <Travelling width={width - 2 * spacing.pageX} height={LINE} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0},
  stage: {backgroundColor: colors.black},
  shade: {experimental_backgroundImage: 'linear-gradient(0deg, rgba(5,5,10,0.96) 0%, rgba(5,5,10,0.72) 36%, rgba(5,5,10,0.4) 100%)'},
  // (its last line stands where the film's own name will be)
  foot: {position: 'absolute', left: spacing.pageX, right: spacing.pageX, bottom: LINE_AT + REACH},
  name: {color: colors.text, ...tight(fontSize.hero, 46), fontWeight: '800', letterSpacing: -1, maxWidth: 620},
  line: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, fontWeight: '500', maxWidth: 620},
  now: {minHeight: 50, marginTop: 12},
  words: {color: colors.text, fontSize: 17, lineHeight: 24, fontWeight: '600', maxWidth: 620},
  answers: {flexDirection: 'row', gap: 10, alignSelf: 'flex-start', marginTop: 8},
  light: {position: 'absolute', left: spacing.pageX, bottom: LINE_AT + (REACH - LINE) / 2},
});
